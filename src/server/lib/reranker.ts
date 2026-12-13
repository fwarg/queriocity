import { getNumberSetting } from './db.ts'
import { log } from './log.ts'
import { config, envString } from './config.ts'

// Read per call rather than at load, like the model config in llm.ts, so the env in force is the
// one used — a test configuring a fake reranker cannot be outrun by another file importing first.
const rerankConfig = () => ({
  url: rerankBaseUrl(),
  model: envString('RERANK_MODEL'),
  // Falls back to CHAT_API_KEY, mirroring EMBED/SMALL/THINKING in llm.ts, then to a
  // placeholder for a keyless local server. Needed when the reranker is reached
  // through an authenticated gateway (e.g. LiteLLM with a master key set).
  apiKey: envString('RERANK_API_KEY') ?? envString('CHAT_API_KEY') ?? 'none',
})

/** The reranker's endpoint; it shares BASE_URL with the models when it has none of its own. */
export const rerankBaseUrl = (): string | undefined => envString('RERANK_BASE_URL') ?? envString('BASE_URL')

export const rerankEnabled = (): boolean => !!envString('RERANK_MODEL')
// Reranking is an optimisation, and the caller already falls back to the original order,
// so a slow reranker should give up quickly rather than delay the answer.
const RERANK_TIMEOUT_MS = config.rerankTimeoutMs

// A cross-encoder concatenates query + document into one sequence for scoring. A document long
// enough to push that past the server's physical batch size fails — and observed in practice
// (llama.cpp), that failure isn't scoped to the one oversized item: the whole /rerank call comes
// back as an HTTP error, so every candidate in the request loses ranking, not just the long one.
// 1200 chars (~300 tokens at the usual ~4 chars/token) leaves headroom under common 512-token
// batch configs for the query text and the reranker's own prompt template.
const RERANK_MAX_DOC_CHARS = config.rerankMaxInputChars

/** Orders search results by relevance, best-first, and prunes to the configured `rerank_top_n`.
 *  Without a reranker (or when it fails) the order is kept and the prune still applies, so callers
 *  need no branch of their own. Pruning is as much the point as ordering: everything kept here is
 *  paid for in the prompt downstream — so the input should already be interleaved across queries
 *  (interleaveBatches) for a plain cut to keep something from each. */
export async function rerankSearchResults<T extends { content: string }>(query: string, results: T[]): Promise<T[]> {
  if (results.length === 0 || !query) return results
  if (!rerankEnabled()) {
    const n = await getNumberSetting('rerank_top_n', 15)
    if (results.length > n) log.debug(`  [search] no reranker: ${results.length} → ${n} sources in search order`)
    return results.slice(0, n)
  }
  const t = performance.now()
  const indices = await rerank(query, results.map(r => r.content))
  const ranked = indices.map(i => results[i]).filter(Boolean)
  log.debug(`  [reranker] ${results.length} → ${ranked.length} sources in ${Math.round(performance.now() - t)}ms`)
  return ranked
}

/** Sorts best-first, drops anything below `minScore`, then caps at `topN` — split out from
 *  `rerank` so the ordering/filtering logic is testable without the `rerankEnabled` gate or a
 *  network call. `minScore` drops results below a relevance floor before the cap — used by
 *  document/resource retrieval to keep a barely-related file from being injected just to fill
 *  top-K. Omitted by callers (web-source and space-memory reranking) that want today's
 *  slice-only behavior, since it has no model-agnostic equivalent once the reranker is disabled. */
export function selectRerankedIndices(
  results: Array<{ index: number; relevance_score: number }>,
  topN: number,
  minScore?: number,
): number[] {
  return results
    .slice()
    .sort((a, b) => b.relevance_score - a.relevance_score)
    .filter(r => minScore == null || r.relevance_score >= minScore)
    .slice(0, topN)
    .map(r => r.index)
}

/** Caps each document to `maxChars`, split out for testing without the `rerankEnabled` gate or a
 *  network call. See the comment on `RERANK_MAX_DOC_CHARS` for why this exists at all. */
export function truncateForRerank(documents: string[], maxChars: number): { truncated: string[]; numTruncated: number } {
  const truncated = documents.map(d => d.length > maxChars ? d.slice(0, maxChars) : d)
  const numTruncated = truncated.reduce((n, d, i) => n + (d.length !== documents[i].length ? 1 : 0), 0)
  return { truncated, numTruncated }
}

/** Scores as 0–1 relevance. Cross-encoders served raw (llama.cpp's /rerank) return logits —
 *  unbounded, often all negative — while others return probabilities already. A response with any
 *  score outside 0–1 is taken as logits and passed through a sigmoid: same order, but a floor such
 *  as `rag_min_relevance` then means the same thing on either kind of server. */
export function normaliseScores<T extends { relevance_score: number }>(results: T[]): T[] {
  if (results.every(r => r.relevance_score >= 0 && r.relevance_score <= 1)) return results
  return results.map(r => ({ ...r, relevance_score: 1 / (1 + Math.exp(-r.relevance_score)) }))
}

/** Relevance (0–1) of each document to `query`, in input order; null when no reranker is
 *  configured or the call failed, so a caller can fall back to a measure of its own. */
export async function rerankScores(query: string, documents: string[], floor?: number): Promise<number[] | null> {
  if (!rerankEnabled() || documents.length === 0) return null
  const { truncated, numTruncated } = truncateForRerank(documents, RERANK_MAX_DOC_CHARS)
  if (numTruncated > 0) {
    log.warn(`  [reranker] truncated ${numTruncated}/${documents.length} documents to ${RERANK_MAX_DOC_CHARS} chars to stay under the server's batch size`)
  }
  const { url, model, apiKey } = rerankConfig()
  try {
    const res = await fetch(`${url}/rerank`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, query, documents: truncated }),
      signal: AbortSignal.timeout(RERANK_TIMEOUT_MS),
    })
    if (!res.ok) throw new Error(`reranker HTTP ${res.status}`)
    const data = await res.json() as { results: Array<{ index: number; relevance_score: number }> }
    const results = normaliseScores(data.results)
    // Scores, best-first — logged (not just kept/dropped counts) so a real relevance floor can be
    // picked from observed distributions instead of guessed at.
    const sorted = results.map(r => r.relevance_score).sort((a, b) => b - a).map(v => v.toFixed(3))
    log.debug(`  [reranker] "${query.slice(0, 60)}" scores: [${sorted.join(', ')}]${floor != null ? ` (floor ${floor})` : ''}`)
    const scores: number[] = documents.map(() => 0)
    for (const r of results) if (r.index >= 0 && r.index < scores.length) scores[r.index] = r.relevance_score
    return scores
  } catch (e) {
    log.warn('  [reranker] failed:', e)
    return null
  }
}

/** Reranks documents by relevance to query: indices best-first, capped at `topN` (default the
 *  `rerank_top_n` setting) and floored at `minScore`. Identity order when no reranker is
 *  configured; original order capped at `topN` when the call fails. */
export async function rerank(query: string, documents: string[], topN?: number, minScore?: number): Promise<number[]> {
  if (!rerankEnabled() || documents.length === 0) return documents.map((_, i) => i)
  const n = topN ?? await getNumberSetting('rerank_top_n', 15)
  const scores = await rerankScores(query, documents, minScore)
  // A failed call keeps the original order but still honours the cap, as no reranker at all does.
  if (!scores) return documents.map((_, i) => i).slice(0, n)
  return selectRerankedIndices(scores.map((relevance_score, index) => ({ index, relevance_score })), n, minScore)
}
