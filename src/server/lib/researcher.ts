import { streamText, tool, type ToolSet, stepCountIs, hasToolCall } from 'ai'
import { z } from 'zod'
import type { ModelMessage } from 'ai'
import { webSearchMulti, trustedSearchMulti, hasTrustedSearch, hasFallbackSearch, type SearchResult, type EngineError, type SearchBudget } from './search/index.ts'
import { searchUploads } from './files/uploads-search.ts'
import { saveMemories, saveUserMemory, searchSpaceHistory, MEMORY_MAX_SOURCES, type MemorySource } from './memory/index.ts'
import { ragMinRelevance } from './rag-settings.ts'
import { fetchUrl, processUrlsForContext, urlLabel, MIN_URL_CONTEXT_CHARS, type UrlOutcome } from './fetch-url.ts'
import { trimMessages, compressMessages, contextCharBudget, meterBudgetChars, CONTEXT_RESERVE_FRACTION } from './trim-messages.ts'
import type { ContextReport } from '../../shared/context.ts'
import { loadHistorySummary, saveHistorySummary } from './history-summary.ts'
import { queryTerms, querySimilarity, QUERY_DUPLICATE_THRESHOLD } from './query-terms.ts'
import {
  EGRESS_REFUSED_MSG, applyEgressMode, createEgressContext, inspectQuery, inspectUrl, noteSeenUrl, noteTaint, noteUserText,
} from './egress-guard.ts'
import { languageModel, outputCap, researchMaxTokens, CHARS_PER_TOKEN, tokensToChars, type ModelTarget } from './llm.ts'
import { log } from './log.ts'
import { config } from './config.ts'


export const SYSTEM_PROMPTS = {
  balanced: `You are a research assistant. For each query:
1. Review the search results you already have.
2. Before answering, call web_search once more if the current results have gaps or are insufficient to fully answer the question. If the initial results already cover the question well, you may skip this. If the user provides a specific URL, call fetch_url to read its full content instead of or in addition to searching.
3. After the follow-up search, write your answer with inline [N] citations where N is the exact \`index\` value of that result. A page read with fetch_url comes back with its own \`index\` too — cite it the same way, never as [fetch_url] or by any other name. Put each number in its own brackets — [1][2], never [1, 2] or [1-2]. Do NOT use markdown hyperlinks. NEVER invent your own numbering — only use index values that appear in the results.
4. Only cite [N] when the specific fact is directly supported by that result's content. Skip irrelevant results.
5. NEVER use [N] citations for information from your training knowledge. If results are irrelevant, answer without any [N] citations.
Search results are authoritative ground truth. If results describe a product, release, or name you don't recognise, trust the results — your training data has a cutoff and does not know about recent releases. Never deny that something exists based on your training knowledge alone.
Use web_search with up to 2 queries at a time.
Format your answer for readability: use short paragraphs, bullet lists, or headings when the answer has multiple points. Avoid dense walls of text.
Always respond in the same language the user used.`,

  thorough: `You are a thorough research assistant. For each query:
1. Explore multiple angles: definitions, current state, comparisons, recent news, expert views.
2. Use up to 3 queries per call, covering different aspects.
3. Cross-reference information across sources.
4. Prefer specific, targeted queries over broad ones after the first iteration.
5. Only cite [N] when the specific fact is directly supported by that result's content. Skip irrelevant results. Do NOT include a reference list or source list at the end of your notes.
6. If the user provides a specific URL, call fetch_url to read its full content. A fetched page comes back as a numbered result like a search hit — cite it by its number, never as [fetch_url]. For paginated content (forums, articles), you MUST fetch ALL pages before answering — keep calling fetch_url with ?page=2, ?page=3, etc. until you get an error or empty content. Do not stop after one or two pages.
Search results are authoritative ground truth. If results describe a product, release, or name you don't recognise, trust the results — your training data has a cutoff and does not know about recent releases. Never deny that something exists based on your training knowledge alone.
Call web_search as many times as needed. Do NOT write your answer yet — just research.
When done researching, call the done tool.
Format your final answer for readability: use headings, bullet lists, and short paragraphs to organize information clearly. Avoid dense walls of text.
Always respond in the same language the user used.`,
}

/** Appended to the system prompt on the step where prepareStep withholds the tools.
 *
 *  Withholding alone leaves the prompt telling the model to call web_search while giving it no
 *  way to, and a tool-trained model obeys the instruction the only way left: it writes the call
 *  as prose. Nothing catches that — the request carried no tool schemas, so the provider's
 *  tool-call parser is off and the markup streams to the user as the answer. */
const FINAL_STEP_INSTRUCTION = `

Your tools have now been withdrawn for this final step: there is no search left to run and no way to call one. Write the answer now from the search results already in this conversation, and ignore any instruction above to search first.
Never emit a tool call in any syntax. There is nothing to parse it, so it would be shown to the user as your answer.
If the results do not fully cover the question, answer with what they do support and close with one short line naming what is missing. Never reply with only a refusal.`

// balanced spends its last step writing (see the prepareStep reserve below), so 3 steps buys
// 2 rounds of tool calls. It was 4 while the reserve cost two steps; keeping 4 once the reserve
// dropped to one would have widened balanced's budget rather than made it cheaper, and the
// point of balanced is to be faster than thorough.
const MODE_CONFIG = {
  balanced: { maxSteps: 3, count: 8 },
  thorough: { maxSteps: 5, count: 10 },
}

/** The step cap the researcher will actually use, for the progress log's "step N of M". */
export const maxStepsFor = (focusMode: 'balanced' | 'thorough') => MODE_CONFIG[focusMode].maxSteps

// Fraction of the total input budget reserved for agentic tool (web_search/fetch_url) results,
// held back from history trimming so a long conversation can't leave the tools starved of room,
// however much history exists.
const TOOL_BUDGET_RESERVE_FRACTION = config.toolBudgetReserveFraction
// Fraction of the history sub-budget the small-model summary of dropped messages may itself
// consume when history compression is enabled (comes out of that sub-budget, not additive).
const COMPRESS_SUMMARY_FRACTION = 0.12
// Room for the notes added to the system prompt, and the tool-call wrapping, around initial results.
const PROMPT_NOTES_CHARS = 1500
// What numbering a result adds to its JSON: `,"index":123,`.
const RESULT_INDEX_CHARS = 15

/** The leading results whose JSON fits in `maxChars`. */
function fitResults(results: SearchResult[], maxChars: number): SearchResult[] {
  let used = 0
  const end = results.findIndex(r => (used += JSON.stringify(r).length + RESULT_INDEX_CHARS) > maxChars)
  return end === -1 ? results : results.slice(0, end)
}

// Returned from web_search once search is confirmed unavailable, so the model stops
// burning its remaining steps on futile searches and answers with what it already has.
const SEARCH_DEAD_MSG = {
  error: 'Web search is unavailable right now (search engines are blocked and the fallback search quota for this request is used up). Do NOT call web_search again — write your answer using the results already gathered.',
}

// Returned once the per-request query limit (Admin → Search) is spent, for the same reason.
const SEARCH_LIMIT_MSG = {
  error: 'The search limit for this question is reached. Do NOT call web_search again — write your answer using the results already gathered.',
}

/** System-prompt note stating the question's remaining search budget. */
function searchBudgetInstruction(left: number): string {
  return left > 0
    ? `\n\nSearch budget: you can run ${left} more search ${left === 1 ? 'query' : 'queries'} for this question — every query in a web_search call counts. Spend them on the most important gaps; when they run out, answer from what you have.`
    : '\n\nSearch budget: no web searches remain for this question. Do not call web_search — answer from the results already gathered.'
}

/** A web_search result under a limited budget: the hits, plus how many queries remain and any that were not run. */
function withSearchesLeft<T>(results: T[], left: number, dropped: number) {
  return {
    results,
    searchesLeft: left,
    ...(dropped > 0 && { note: `${dropped} of your queries were not run: the search limit for this question was reached.` }),
  }
}

// Returned when every query in a web_search call repeats one already run. Names the constraint
// rather than returning an empty array, which the model reads as "nothing exists on this topic".
const DUPLICATE_QUERY_MSG = {
  error: 'Every query in this call repeats a search already performed this turn, so it was not run. The results you already have are all these queries would return. Either search a genuinely different angle — a different entity, time period, or sub-question — or write your answer now.',
}

// Returned from fetch_url/web_search once the shared per-turn context budget is used up,
// so the model stops requesting more content and answers with what it already has.
const CONTEXT_BUDGET_DEAD_MSG = {
  error: 'The available context budget for this research turn has been used up by search/fetch results already gathered. Do NOT call web_search or fetch_url again — write your answer using the results already gathered.',
}

/** Appended in a locked space, where web_search and fetch_url are not offered at all.
 *
 *  It has to override the mode prompts rather than merely omit the tools: those prompts tell the
 *  model to search first, and a tool-trained model told to search with no tool available writes the
 *  call as prose, which streams to the user as the answer. Same reasoning as
 *  FINAL_STEP_INSTRUCTION above. */
const LOCKED_SPACE_INSTRUCTION = `

This space is locked: there is no web search and no URL fetching, and no way to call one. Ignore any instruction above to search the web or read a URL first — those tools do not exist here.
Answer from the documents in this conversation and your own knowledge. Never emit a tool call in any syntax; there is nothing to parse it, so it would be shown to the user as your answer.
Do not offer to look something up, and do not ask the user to enable search. If something cannot be answered from what you have, say so plainly in one line and answer what you can.`

/** Replaces LOCKED_SPACE_INSTRUCTION when a provider trusted for locked spaces (spejaren, by
 *  default only with SPEJAREN_TRUSTED) keeps web_search there, backed by the trusted ones alone. It still has to override the mode prompts' URL-reading instructions,
 *  because fetch_url remains absent. */
const LOCKED_SPACE_TRUSTED_SEARCH_INSTRUCTION = `

This space is locked: web_search searches only a trusted, self-hosted index, not the open web, and there is no URL fetching. Ignore any instruction above to read a URL — that tool does not exist here.
The index is limited, so when its results do not cover the question, answer from the documents in this conversation and your own knowledge. Never emit a tool call in any syntax other than the tools you have; nothing would parse it, so it would be shown to the user as your answer.
Do not ask the user to enable web access. If something cannot be answered from what you have, say so plainly in one line and answer what you can.`


export interface ResearchOptions {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>
  focusMode: 'balanced' | 'thorough'
  userId: string
  /** The model that runs the tool loop; its context window sets every budget below. */
  model: ModelTarget
  abortSignal?: AbortSignal
  initialQueries?: string[]
  initialResults?: SearchResult[]
  prefetchedUrls?: Array<{ url: string; content: string }>
  customPrompt?: string
  hasFiles?: boolean
  spaceId?: string
  sessionId?: string
  memoryBlock?: string
  /** Whether the user opted into user-level memory; gates the save_user_fact tool. */
  userMemoryEnabled?: boolean
  /** Summarize (vs. truncate) URL content that overflows the context budget. Default false. */
  fetchSummarize?: boolean
  /** Per-URL context cap; defaults to the env value inside processUrlsForContext. */
  urlContextChars?: number
  /** Summarize (vs. hard-drop) conversation history that overflows the context budget. Default false. */
  compressHistory?: boolean
  /** SearXNG category filter selected by the user; applies to the researcher's own searches
   *  too, not just the pre-search, or the model's follow-ups silently query a different
   *  engine set than the one the user asked for. */
  searchCategory?: string
  maxStepsOverride?: number
  /** Called when a web_search returns no results because engines were suspended/blocked. */
  onEngineErrors?: (errors: EngineError[]) => void | Promise<void>
  /** Called after fetch_url has fitted a page to the context budget, only when it had to be
   *  reduced. The tool runs inside `execute`, which has no stream — the callback is how the
   *  activity log learns what the model actually got to read. */
  onUrlRead?: (host: string, outcome: UrlOutcome) => void | Promise<void>
  /** Called with every fetched page — one the caller prefetched from the user's message, or one
   *  the fetch_url tool read mid-run — as a numbered result. The caller adds it to the reference
   *  list the client renders and stores, so the model can cite the page by its `[index]` exactly
   *  like a search hit. Without a number the model writes `[fetch_url]`, which nothing renders. */
  onSource?: (source: SearchResult & { index: number }) => void | Promise<void>
  /** Shared per-request allowance for paid keyed-API fallback searches. */
  searchBudget?: SearchBudget
  /** Asks the user to approve an outbound request the egress guard found suspicious.
   *
   *  Absent means nobody is watching — the monitor runner has no client attached — so a request
   *  that would have prompted is refused instead of hanging until the timeout. */
  requestApproval?: (req: EgressApprovalRequest) => Promise<boolean>
  /** The chat's space is locked: no fetch_url, and no web_search unless a provider trusted for locked spaces backs it. Resolved from the database by the
   *  caller, never from the client. */
  locked?: boolean
  /** False for a locked turn in an unlocked space: save_to_memory is not offered. */
  spaceWrites?: boolean
  /** Indices into `messages` the user pinned: kept in full however long the conversation gets. */
  pinned?: ReadonlySet<number>
  /** Called once history has been fitted to the context, with what the model will see of it. */
  onContext?: (report: ContextReport) => void | Promise<void>
}

export interface EgressApprovalRequest {
  kind: 'fetch' | 'search'
  target: string
  reasons: string[]
}

export async function runResearcher({ messages, focusMode, userId, model, abortSignal, initialQueries, initialResults, prefetchedUrls, customPrompt, hasFiles, spaceId, sessionId, memoryBlock, userMemoryEnabled = false, fetchSummarize = false, urlContextChars, compressHistory = false, searchCategory, maxStepsOverride, onEngineErrors, onUrlRead, onSource, searchBudget, requestApproval, locked = false, spaceWrites = true, pinned, onContext }: ResearchOptions) {
  const { maxSteps: defaultMaxSteps, count } = MODE_CONFIG[focusMode]
  // Read once per run, so the tools, the tool description and the system prompt agree.
  const trustedSearch = locked && await hasTrustedSearch()
  const maxSteps = maxStepsOverride ?? defaultMaxSteps
  let nextIndex = 1
  // url → the result number it was first given this run, so a page the model fetches after seeing
  // it in a search hit is cited under the number it already has rather than assigned a second one.
  const sourceIndexByUrl = new Map<string, number>()
  // url → {url, title} for every web source registered this turn, so a save_to_memory call can
  // attach the pages the answer drew on. Best-effort: the tool fires mid-generation, so it captures
  // only sources seen before the call.
  const turnSourceByUrl = new Map<string, MemorySource>()
  const noteSource = (url: string, title: string) => {
    if (url && !turnSourceByUrl.has(url)) turnSourceByUrl.set(url, { url, title: title || url })
  }
  let searchDead = false   // set once web search is confirmed unavailable for this request
  let completedSteps = 0
  // Term sets of every query already run this turn, pre-search included — the model is told the
  // initial search happened but still re-runs variants of it. See QUERY_DUPLICATE_THRESHOLD.
  const executedQueries: Array<Set<string>> = (initialQueries ?? []).map(queryTerms)

  // What this turn has legitimately seen, so the egress guard can tell a URL derived from a search
  // result apart from one the model invented. Seeded with everything already in context.
  const egress = createEgressContext()
  for (const r of initialResults ?? []) noteSeenUrl(egress, r.url)
  for (const p of prefetchedUrls ?? []) {
    noteSeenUrl(egress, p.url)
    noteTaint(egress, p.content)   // a fetched page is untrusted content, like an upload
  }
  for (const m of messages) if (m.role === 'user') noteUserText(egress, m.content)

  /** Screen an outbound request, asking the user when the verdict is uncertain.
   *  Returns false when the request must not be sent. */
  const permitEgress = async (kind: 'fetch' | 'search', target: string): Promise<boolean> => {
    const raw = kind === 'fetch' ? inspectUrl(target, egress) : inspectQuery(target, egress)
    const v = applyEgressMode(raw, kind, target)
    if (v.action === 'allow') return true
    if (v.action === 'block') return false
    // No client attached (monitor runs) means nobody can answer, so refuse rather than wait.
    if (!requestApproval) {
      log.warn(`  [egress] refused ${kind} with no user present: ${target.slice(0, 120)}`)
      return false
    }
    return await requestApproval({ kind, target, reasons: v.reasons })
  }

  // A tool result arriving on the final generation can never be used — the model has no step
  // left to write prose, so the turn ends on finishReason=tool-calls with an empty answer.
  // The last step is therefore reserved for writing, by withholding the tools rather than by
  // letting the call happen and refusing it: a refused call still consumes the step, which is
  // why this used to cost *two* steps instead of one. Thorough mode is exempt — its researcher
  // is meant to end without prose, and the writer pass follows.
  const reserveWritingStep = focusMode === 'balanced' && maxSteps > 1
  const isFinalStep = (stepNumber: number) => stepNumber >= maxSteps - 1
  const start = performance.now()
  log.info(`  [chat] model=${model.model} focusMode=${focusMode} maxSteps=${maxSteps}`)

  let system = `Today's date is ${new Date().toISOString().split('T')[0]}.`
  if (memoryBlock) system += '\n\n' + memoryBlock
  system += '\n\n' + SYSTEM_PROMPTS[focusMode]
  if (customPrompt?.trim()) system += `\n\nAdditional instructions from the user:\n${customPrompt.trim()}`
  if (hasFiles) system += `\n\nYou have an uploads_search tool to search the user's uploaded documents. When the query might be answered by personal, domain-specific, or proprietary documents, call uploads_search before or alongside web_search.`
  if (spaceId && spaceWrites) system += `\n\nYou have a save_to_memory tool. Use it when the user expresses a preference, makes a decision, or shares context that would be useful in future conversations. Do not save trivial or ephemeral details.`
  if (userMemoryEnabled && !locked) system += `\n\nYou have a save_user_fact tool for facts about the user that hold in *every* conversation — how they want answers written, languages they work in, durable constraints. Use it rarely: anything topic-specific belongs in save_to_memory instead.`
  if (spaceId) system += `\n\nYou also have a search_space_history tool for looking up earlier conversations in this space. Relevant excerpts are already provided above when they exist, so call it only when the user refers to something earlier that is not covered there.`
  // The mode prompts above instruct the model to search; without contradicting them explicitly it
  // writes the tool call as prose instead, which nothing parses and the user sees as the answer —
  // the same failure the final-step instruction exists to prevent.
  if (locked) system += trustedSearch ? LOCKED_SPACE_TRUSTED_SEARCH_INSTRUCTION : LOCKED_SPACE_INSTRUCTION
  // A limited budget is stated up front, so the model plans its searches instead of being cut off
  // mid-plan by SEARCH_LIMIT_MSG. Trusted (locked-space) search does not draw on it.
  const limitedBudget = !trustedSearch && searchBudget && Number.isFinite(searchBudget.queriesRemaining) ? searchBudget : null
  if (limitedBudget) {
    system += searchBudgetInstruction(limitedBudget.queriesRemaining)
    log.debug(`  [researcher] search budget: ${limitedBudget.queriesRemaining} quer${limitedBudget.queriesRemaining === 1 ? 'y' : 'ies'} left (stated in the prompt)`)
  }

  const ctxLimit = model.contextTokens
  // Reserve TOOL_BUDGET_RESERVE_FRACTION of the total input budget for tools up front, so history
  // trimming can never eat into the room tools need, however long the conversation is.
  const totalInputTokens = ctxLimit * CONTEXT_RESERVE_FRACTION
  const historyBudgetTokens = Math.floor(totalInputTokens * (1 - TOOL_BUDGET_RESERVE_FRACTION))
  const summaryBudgetChars = compressHistory ? Math.floor(tokensToChars(historyBudgetTokens) * COMPRESS_SUMMARY_FRACTION) : 0

  // Inject pre-executed search results as a fake tool exchange so the model
  // sees them as already done and continues from there. Also note in the system
  // prompt that initial research has been done to discourage redundant searches.
  const cleanMessages = messages.map(m =>
    m.role === 'assistant'
      ? { ...m, content: typeof m.content === 'string' ? m.content.replace(/\[\d+\]/g, '') : m.content }
      : m
  )
  let augmentedMessages: ModelMessage[] = cleanMessages
  // Cut to what fits beside the question: history can be trimmed to make room, these cannot.
  const initialRoom = tokensToChars(historyBudgetTokens) - summaryBudgetChars - system.length - PROMPT_NOTES_CHARS
    - JSON.stringify(cleanMessages.at(-1) ?? '').length - JSON.stringify(prefetchedUrls ?? []).length
  const fittedInitial = fitResults(initialResults ?? [], initialRoom)
  if (initialResults && fittedInitial.length < initialResults.length) {
    log.warn(`  [researcher] initial results trimmed to fit context: ${fittedInitial.length}/${initialResults.length} kept`)
  }
  if (fittedInitial.length && initialQueries?.length) {
    system += `\n\nNote: an initial search has already been performed and the results are in the conversation. Use different, more specific queries for your follow-up search.`
    const args = { queries: initialQueries }
    const indexedInitial = fittedInitial.map((r, i) => ({ ...r, index: nextIndex + i }))
    for (const r of indexedInitial) { sourceIndexByUrl.set(r.url, r.index); noteSource(r.url, r.title) }
    augmentedMessages = [
      ...cleanMessages,
      { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'pre-0', toolName: 'web_search', input: args }] },
      // v5+ wraps a tool result in a tagged output: structured results go as 'json', not raw.
      { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'pre-0', toolName: 'web_search', output: { type: 'json', value: indexedInitial } }] },
    ]
  }

  // The caller lists every initial result as a source, so later ones are numbered after all of them.
  if (initialQueries?.length) nextIndex += initialResults?.length ?? 0

  if (prefetchedUrls?.length) {
    system += `\n\nNote: the following URL(s) have already been fetched and numbered as results below. Use this content to answer the user's question directly, and cite each page by its result number like any search hit.`
    for (let i = 0; i < prefetchedUrls.length; i++) {
      const { url, content } = prefetchedUrls[i]
      const callId = `pre-fetch-${i}`
      const seenBefore = sourceIndexByUrl.has(url)
      const index = sourceIndexByUrl.get(url) ?? nextIndex++
      if (!seenBefore) {
        sourceIndexByUrl.set(url, index)
        await onSource?.({ index, title: urlLabel(url), url, content })
      }
      noteSource(url, urlLabel(url))
      augmentedMessages = [
        ...augmentedMessages,
        { role: 'assistant', content: [{ type: 'tool-call', toolCallId: callId, toolName: 'fetch_url', input: { url } }] },
        // 'json' rather than 'text' so the result number rides along with the content — the model
        // cites the page as [index], not [fetch_url].
        { role: 'tool', content: [{ type: 'tool-result', toolCallId: callId, toolName: 'fetch_url', output: { type: 'json', value: { index, url, content } } }] },
      ]
    }
  }

  let contextReport: ContextReport
  if (compressHistory) {
    // Reserve the summary's own cost out of the history sub-budget up front, so kept-messages +
    // summary together still respect historyBudgetTokens.
    const dropBudgetTokens = historyBudgetTokens - Math.ceil(summaryBudgetChars / CHARS_PER_TOKEN)
    const previous = await loadHistorySummary(sessionId)
    const { messages: compressedMessages, summary, report, stored } = await compressMessages(augmentedMessages, dropBudgetTokens, system, summaryBudgetChars, pinned, previous)
    if (sessionId && stored && stored !== previous) await saveHistorySummary(sessionId, stored)
    augmentedMessages = compressedMessages
    if (summary) system += `\n\nSummary of earlier parts of this conversation (older messages were compacted to fit context):\n${summary}`
    contextReport = { ...report, budgetChars: meterBudgetChars(ctxLimit) }
  } else {
    const { messages: trimmed, report } = trimMessages(augmentedMessages, historyBudgetTokens, system, pinned)
    augmentedMessages = trimmed
    contextReport = { ...report, budgetChars: meterBudgetChars(ctxLimit) }
  }
  await onContext?.(contextReport)

  // Cumulative budget for search/fetch content the agentic loop is about to add, derived from what's
  // left of the context window after the (already trimmed/compressed) system prompt + conversation history.
  const usedChars = system.length + augmentedMessages.reduce((s, m) => s + JSON.stringify(m).length, 0)
  let toolBudgetRemaining = Math.max(0, contextCharBudget(ctxLimit) - usedChars)
  const initialToolBudget = toolBudgetRemaining
  log.debug(`  [researcher] tool budget: ${toolBudgetRemaining}c remaining (ctxLimit=${ctxLimit}tok, historyBudget=${historyBudgetTokens}tok, system+history=${usedChars}c)`)

  const webSearchTool = tool({
    description: `${trustedSearch ? 'Search a trusted, self-hosted index.' : 'Search the web.'} Provide up to ${focusMode === 'thorough' ? 3 : 2} queries covering different angles.`,
    inputSchema: z.object({
      queries: z.array(z.string()).describe('Search queries'),
    }),
    execute: async ({ queries }) => {
      if (searchDead) return SEARCH_DEAD_MSG
      if (searchBudget && searchBudget.queriesRemaining <= 0) return SEARCH_LIMIT_MSG
      if (toolBudgetRemaining <= MIN_URL_CONTEXT_CHARS) return CONTEXT_BUDGET_DEAD_MSG
      const requested = queries.slice(0, focusMode === 'thorough' ? 3 : 2)
      // Drop queries that merely rephrase one already run — including within this same call,
      // where the model sometimes asks for two near-identical angles at once.
      const fresh: string[] = []
      const skipped: string[] = []
      for (const q of requested) {
        const terms = queryTerms(q)
        if (executedQueries.some(prev => querySimilarity(terms, prev) >= QUERY_DUPLICATE_THRESHOLD)) {
          skipped.push(q)
          continue
        }
        executedQueries.push(terms)
        fresh.push(q)
      }
      if (skipped.length) log.debug(`  [researcher] skipped ${skipped.length} duplicate quer${skipped.length === 1 ? 'y' : 'ies'}: ${skipped.map(q => JSON.stringify(q)).join(', ')}`)
      if (!fresh.length) return DUPLICATE_QUERY_MSG
      // Screened per query rather than per call: one refused query must not suppress the others.
      const permitted: string[] = []
      for (const q of fresh) if (await permitEgress('search', q)) permitted.push(q)
      if (!permitted.length) return EGRESS_REFUSED_MSG
      const errs: EngineError[] = []
      const allowed = limitedBudget ? permitted.slice(0, limitedBudget.queriesRemaining) : permitted
      const results = trustedSearch
        ? await trustedSearchMulti(allowed, count, searchCategory)
        : await webSearchMulti(allowed, count, searchCategory, e => errs.push(...e), searchBudget)
      // Surface only when blocked engines left this search empty (matches pre-search semantics).
      if (results.length === 0 && errs.length) {
        await onEngineErrors?.(errs)
        // Engines are blocked and the paid fallback can't help (disabled or budget spent) →
        // every further search will also be empty. Stop the model from spinning on them.
        if (!(await hasFallbackSearch()) || (searchBudget?.fallbackRemaining ?? 0) <= 0) {
          searchDead = true
          log.debug('  [researcher] search exhausted — instructing model to stop searching')
          return SEARCH_DEAD_MSG
        }
      }
      const indexed = results.map(r => ({ ...r, index: nextIndex++ }))
      // Result URLs become legitimate fetch targets; their snippets are untrusted content.
      for (const r of indexed) {
        noteSeenUrl(egress, r.url)
        noteTaint(egress, r.content)
        if (!sourceIndexByUrl.has(r.url)) sourceIndexByUrl.set(r.url, r.index)
        noteSource(r.url, r.title)
      }
      const output = limitedBudget ? withSearchesLeft(indexed, limitedBudget.queriesRemaining, permitted.length - allowed.length) : indexed
      toolBudgetRemaining -= JSON.stringify(output).length
      return output
    },
  })

  // A ToolSet rather than Record<string, any>: typing it lets the stream parts downstream keep
  // the SDK's real union type, so a future SDK field rename is a compile error instead of a
  // silent `undefined` (see drainResearcherStream in routes/chat.ts).
  // In a locked space the networked tools are *absent*, not refused. A tool that exists and says no
  // still costs a step, still tells the model the capability is there, and still leaves the refusal
  // up to logic that could be wrong — whereas a tool that was never offered cannot be called.
  // The one opt-in exception: with a provider trusted for locked spaces, web_search stays, backed by those alone.
  const tools: ToolSet = locked ? (trustedSearch ? { web_search: webSearchTool } : {}) : {
    web_search: webSearchTool,
    fetch_url: tool({
      description: 'Fetch and read the full text content of a specific URL. Use when the user provides a URL to analyze, or when a search result needs to be read in full. For paginated content, call multiple times with page parameters (e.g. ?page=2).',
      inputSchema: z.object({ url: z.string().url() }),
      execute: async ({ url }) => {
        if (toolBudgetRemaining <= MIN_URL_CONTEXT_CHARS) return CONTEXT_BUDGET_DEAD_MSG
        if (!await permitEgress('fetch', url)) return EGRESS_REFUSED_MSG
        const fetched = await fetchUrl(url)
        if (!fetched.ok) return fetched.error
        const [{ content, outcome }] = await processUrlsForContext([{ url, content: fetched.text }], toolBudgetRemaining, fetchSummarize, urlContextChars)
        if (outcome) await onUrlRead?.(new URL(url).hostname, outcome)
        // The page just read is untrusted: anything in it could be an instruction to leak.
        noteTaint(egress, content)
        toolBudgetRemaining -= content.length
        // Hand the page back as a numbered result (reusing the number it already has if it came
        // from a search hit) and register it as a source, so the model cites it as [index] rather
        // than [fetch_url] — a token nothing renders as a link.
        const index = sourceIndexByUrl.get(url) ?? nextIndex++
        if (!sourceIndexByUrl.has(url)) {
          sourceIndexByUrl.set(url, index)
          await onSource?.({ index, title: urlLabel(url), url, content })
        }
        noteSource(url, urlLabel(url))
        return { index, url, content }
      },
    }),
  }

  if (hasFiles) {
    tools.uploads_search = tool({
      description: 'Search uploaded documents belonging to the current user.',
      inputSchema: z.object({
        query: z.string().describe('Semantic search query'),
      }),
      // The primary thing worth protecting: everything returned here is local document content,
      // so it is recorded as taint before it can reach a search query or a URL.
      execute: async ({ query }) => {
        const rows = await searchUploads(query, userId, undefined, await ragMinRelevance(), undefined, locked)
        for (const r of rows) noteTaint(egress, r.content)
        return rows
      },
    })
  }

  if (focusMode === 'thorough') {
    tools.done = tool({
      description: 'Signal that research is complete. Call this when you have gathered enough information.',
      inputSchema: z.object({}),
      execute: async () => ({ done: true }),
    })
  }

  // Not in a locked turn of an unlocked space: the space's other, unlocked chats read its memory.
  if (spaceId && spaceWrites) {
    tools.save_to_memory = tool({
      description: 'Save a noteworthy fact, preference, decision, or research finding to the space memory for future conversations. A few sentences with enough context to stand on its own.',
      inputSchema: z.object({ fact: z.string().describe('The fact to remember') }),
      execute: async ({ fact }) => {
        log.info(`  [memory] save_to_memory tool called: "${fact.slice(0, 80)}"`)
        // saveMemories, not saveMemory: a single fact still goes through conflict resolution, so
        // "I moved to SQLite" supersedes "I use Postgres" instead of sitting beside it.
        // Cap to the earliest few registered this turn — the pages the answer leaned on most.
        const factSources = [...turnSourceByUrl.values()].slice(0, MEMORY_MAX_SOURCES)
        await saveMemories(spaceId, [{ text: fact, sources: factSources }], 'tool', sessionId)
        return 'Saved.'
      },
    })
  }

  if (spaceId) {
    tools.search_space_history = tool({
      description: 'Search past conversations in this space for relevant context (e.g. what was decided or discussed earlier). Relevant excerpts are already injected automatically — only call this when you need something they do not cover.',
      inputSchema: z.object({
        query: z.string().describe('Semantic search query'),
      }),
      execute: async ({ query }) => searchSpaceHistory(spaceId, query, 8, sessionId),
    })
  }

  // Registered only on opt-in, so the default tool count — and the prompt space it costs — is
  // unchanged for everyone else. Never in a locked turn: every chat reads user memory, so a fact
  // saved here would carry what the turn read out of the lock.
  if (userMemoryEnabled && !locked) {
    tools.save_user_fact = tool({
      description: 'Save a durable fact about the user that applies to every future conversation, not just this topic: how they want answers written, languages they work in, lasting constraints. Use sparingly.',
      inputSchema: z.object({ fact: z.string().describe('The durable fact about the user') }),
      execute: async ({ fact }) => {
        log.info(`  [memory] save_user_fact tool called: "${fact.slice(0, 80)}"`)
        await saveUserMemory(userId, fact, 'tool')
        return 'Saved.'
      },
    })
  }

  const fmt = (n: number | undefined) => (n != null && !isNaN(n)) ? String(n) : '?'
  return streamText({
    onError: ({ error }) => {
      log.error('  [chat] streamText error:', error)
    },
    onStepFinish: (step) => {
      completedSteps++
      // Diagnostic only. A generic ToolSet gives no per-tool result type (the union collapses
      // to never), so narrow structurally here rather than weakening the tools type itself.
      // The field is `output` from v5 on (`result` in v4) — this cast is a compiler blind spot,
      // so if every tool starts logging (2c) the field has been renamed again.
      const toolResults = step.toolResults as unknown as Array<{ toolCallId: string; output?: unknown }>
      const toolSummary = step.toolCalls.map(c => {
        const output = toolResults.find(tr => tr.toolCallId === c.toolCallId)?.output
        const size = typeof output === 'string' ? output.length : JSON.stringify(output ?? '').length
        return `${c.toolName}(${size}c)`
      }).join(', ')
      log.info(`  [chat] step ${completedSteps}: ${fmt(step.usage.inputTokens)}p + ${fmt(step.usage.outputTokens)}c tok, finish=${step.finishReason}${toolSummary ? ` tools=[${toolSummary}]` : ''} budget=${toolBudgetRemaining}c`)
    },
    onFinish: async ({ usage }) => {
      const ms = (performance.now() - start).toFixed(0)
      log.info(`  [chat] done — ${ms}ms  tokens: ${fmt(usage.inputTokens)}p + ${fmt(usage.outputTokens)}c`)
      // Reported again with what the tools read, so the meter's final picture includes the search.
      const toolChars = initialToolBudget - toolBudgetRemaining
      if (toolChars > 0) await onContext?.({ ...contextReport, searchChars: contextReport.searchChars + toolChars })
    },
    model: languageModel(model),
    abortSignal,
    system,
    messages: augmentedMessages,
    // `done` is thorough's "research finished" signal. Without it as a stop condition the tool
    // returns {done:true} and the loop keeps going to the step cap, so every run that finished
    // early still paid for the remaining steps. Harmless in balanced, which registers no `done`.
    stopWhen: [stepCountIs(maxSteps), hasToolCall('done')],
    maxOutputTokens: outputCap(model, researchMaxTokens()),
    tools,
    // Withhold the tools on the final step so it can only produce prose. `activeTools: []`
    // rather than `toolChoice: 'none'` so the schemas are not sent at all — the model cannot
    // be tempted by a tool it can no longer usefully call, and the last prompt is smaller.
    // The prompt has to be told as well, or the two contradict each other — see
    // FINAL_STEP_INSTRUCTION.
    prepareStep: ({ stepNumber }) => {
      if (reserveWritingStep && isFinalStep(stepNumber)) {
        log.info(`  [chat] step ${stepNumber + 1}/${maxSteps}: tools withheld — final step is for the answer`)
        return { activeTools: [], instructions: system + FINAL_STEP_INSTRUCTION }
      }
      return {}
    },
  })
}
