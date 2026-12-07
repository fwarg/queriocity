/** Server settings from environment variables (README lists them all).
 *
 *  `config` holds what is read once, at startup: changing these needs a restart. Settings that tests
 *  or an operator change while the server runs (model endpoints, search providers, embedding
 *  prefixes, the egress mode, image model and storage) are read at call time by their modules,
 *  through the same parsers, so a value is parsed one way wherever it is read.
 *
 *  The parsers treat an empty value as unset: docker's env_file sets `NAME=` to the empty string,
 *  which a bare parseInt turns into NaN. */

/** The trimmed value, or undefined when unset or empty. */
export function envString(name: string): string | undefined {
  return process.env[name]?.trim() || undefined
}

/** An integer, or `fallback` when unset, unparseable or below `min`. */
export function envInt(name: string, fallback: number, min = Number.NEGATIVE_INFINITY): number {
  const n = parseInt(envString(name) ?? '', 10)
  return Number.isFinite(n) && n >= min ? n : fallback
}

/** A number, or `fallback` when unset, unparseable or below `min`. */
export function envFloat(name: string, fallback: number, min = Number.NEGATIVE_INFINITY): number {
  const n = parseFloat(envString(name) ?? '')
  return Number.isFinite(n) && n >= min ? n : fallback
}

/** `true`/`false` (any case), or `fallback` for anything else. */
export function envFlag(name: string, fallback = false): boolean {
  const value = envString(name)?.toLowerCase()
  return value === 'true' ? true : value === 'false' ? false : fallback
}

export const config = Object.freeze({
  port: envInt('PORT', 3000, 1),
  dbPath: envString('DB_PATH') ?? 'queriocity.db',
  jwtSecret: envString('JWT_SECRET'),
  cookieSecure: envFlag('COOKIE_SECURE', true),
  trustProxy: envFlag('TRUST_PROXY'),
  contentSecurityPolicy: process.env.CONTENT_SECURITY_POLICY,
  allowedOrigin: process.env.ALLOWED_ORIGIN,
  logLevel: process.env.LOG_LEVEL,

  // Streams and approvals
  streamResumeGraceMs: envInt('STREAM_RESUME_GRACE_MS', 90_000, 0),
  egressApprovalTimeoutMs: envInt('EGRESS_APPROVAL_TIMEOUT_MS', 60_000, 0),

  // Page fetching
  fetchMaxChars: envInt('FETCH_MAX_CHARS', 100_000, 1),
  fetchTimeoutMs: envInt('FETCH_TIMEOUT_MS', 10_000, 1),
  fetchProxyUrl: envString('FETCH_PROXY_URL'),
  fetchMaxPages: envInt('FETCH_MAX_PAGES', 8, 1),
  fetchSummarizeMaxChunks: envInt('FETCH_SUMMARIZE_MAX_CHUNKS', 6, 1),
  fetchMaxUrlContextChars: envInt('FETCH_MAX_URL_CONTEXT_CHARS', 40_000, 1),
  fetchAllowPrivateHosts: envFlag('FETCH_ALLOW_PRIVATE_HOSTS'),

  // Models and tokens
  researchMaxTokens: envInt('RESEARCH_MAX_TOKENS', 6000, 1),
  flashMaxTokens: envInt('FLASH_MAX_TOKENS', 400, 1),
  charsPerToken: envFloat('CHARS_PER_TOKEN', 4, Number.MIN_VALUE),
  /** EMBED_MAX_CHARS is the superseded name, honoured so an existing setting keeps working. */
  embedMaxInputChars: envInt('EMBED_MAX_INPUT_CHARS', envInt('EMBED_MAX_CHARS', 2500, 1), 1),
  embedDimensions: envInt('EMBED_DIMENSIONS', 1536, 1),
  toolBudgetReserveFraction: envFloat('TOOL_BUDGET_RESERVE_FRACTION', 0.3, 0),

  // Retrieval
  reformulateTimeoutMs: envInt('REFORMULATE_TIMEOUT_MS', 8000, 1),
  reformulateUserCtx: envInt('REFORMULATE_USER_CTX', 300, 0),
  reformulateAssistantCtx: envInt('REFORMULATE_ASSISTANT_CTX', 800, 0),
  queryDuplicateThreshold: envFloat('QUERY_DUPLICATE_THRESHOLD', 0.8, 0),
  memoryMaxSources: envInt('MEMORY_MAX_SOURCES', 5, 1),
  rerankTimeoutMs: envInt('RERANK_TIMEOUT_MS', 30_000, 1),
  rerankMaxInputChars: envInt('RERANK_MAX_INPUT_CHARS', 1200, 1),

  // Images
  imageApi: envString('IMAGE_API')?.toLowerCase() === 'sdapi' ? 'sdapi' as const : 'openai' as const,
  imageTimeoutMs: envInt('IMAGE_TIMEOUT_MS', 300_000, 1),
  imageSteps: { draft: envInt('IMAGE_STEPS_DRAFT', 8, 1), balanced: envInt('IMAGE_STEPS_BALANCED', 16, 1), high: envInt('IMAGE_STEPS_HIGH', 24, 1) },
  /** Only meaningful under `sdapi`; unset leaves the image server's own default. */
  imageCfgScale: envString('IMAGE_CFG_SCALE') === undefined ? undefined : envFloat('IMAGE_CFG_SCALE', Number.NaN),

  // Rate limits per user per minute; 0 disables a limit.
  rateLimitChatPerMin: envInt('RATE_LIMIT_CHAT_PER_MIN', 30, 0),
  rateLimitSuggestPerMin: envInt('RATE_LIMIT_SUGGEST_PER_MIN', 60, 0),
  rateLimitIngestPerMin: envInt('RATE_LIMIT_INGEST_PER_MIN', 10, 0),
})
