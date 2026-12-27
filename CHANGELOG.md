# Changelog

> **Note:** This changelog was reconstructed retroactively from the Git commit history. All entries up to this point were compiled from commits and tags after the fact rather than written as changes were made. Wording, grouping, and completeness may therefore differ from the original development notes.

The format follows [Keep a Changelog](https://keepachangelog.com/). Releases are grouped by Git tag; untagged version bumps are included with the next tagged release. Dependency updates are summarized rather than listed individually.

## [0.42.1]

### Added

- Forced password-change screen and enforcement of `mustChangePassword` in auth middleware with a narrow allowlist.
- Cancellation-safe SSE helper that aborts background work when the client disconnects.
- Admin model browser, default chat/thinking/small model selection without restart, and per-model context/output settings.
- Admin **Context use** limits based on a share of the running model's context plus optional ceilings, covering attachments, web pages, RSS feeds, and whole-collection reads.
- Per-monitor model selection, with budget and locked-space rules applied.
- Background monitor runs with running/failed state reporting and joining of already-active runs.

### Changed

- History PATCH, history memory recreation, monitor run triggers, SSE streams, and other costly endpoints are rate-limited.
- Memory recreation extracts first and replaces memories only after extraction succeeds; always-keep and manual memories are preserved, with rollback on failure.
- Memory vectors, chat indexes, and images are cleaned up immediately on runtime deletion/replacement instead of waiting for a restart.
- Active stream runs are no longer evicted by the capacity sweep, and stream event buffers are bounded while preserving resumable event IDs.
- Partial PATCH requests for templates and monitors no longer inject create-schema defaults.
- Private monitors honor explicit timezones and reschedule consistently when the timezone changes, including via user settings.
- History pagination parameters are validated and clamped.
- Monitor runs can be started without keeping the page open; finished messages no longer re-render unnecessarily.
- Split-into-notes and admin configuration/context-management flows were refined.
- Test suite expanded and code cleanup/refactoring performed.

### Fixed

- Monitor context overflow when building runs with large RSS/context inputs.
- RSS feeds now skip old articles based on monitor interval (minimum three days) while keeping undated items manageable.

### Security

- Enforced forced password changes for accounts that require them.
- Rate limitations and request validation added to additional expensive/background endpoints.

## [0.42.0] - 2026-12-13

### Added

- Answer feedback collection.
- Privacy information screen and expanded privacy documentation.

### Changed

- Embedding model configuration now supports configurable prefixes and rebuilds vectors when the model changes, not only when dimensions change.
- Result cutoff and similarity-score floor now work correctly when no reranker is enabled.
- Reformulation prompt tweaks and guards for bad title-reformulation responses.
- Database queries, configuration handling, and several UI/security details cleaned up.

### Fixed

- Various UI and security fixes across chats, resources, and server routes.
- Dependency updates.

## [0.40.0] - 2026-10-20

### Added

- Open Knowledge Format (OKF) export and note provenance.
- Recipes: template-based reusable instruction sets, including instruction notes, recipe editing, and collection-style recipes.
- Improved note extraction from collections and single documents, including atomic split notes and deletion of unwanted notes.
- Tag ranking and tag-matching settings for suggestions.
- Better chat titles.

### Changed

- Notes provenance handling and collection-note elicitation improved.
- Memory library, database access/search, configuration, and App.tsx refactored.
- Prompts moved to editable constants; schema migration scripts and consistency helpers added.
- Better server error handling and responses when the server is down.
- Documentation updates.

### Fixed

- Dream-mode overflow and chunker bugs.
- Image-sweep optimization and upload file-type validation.
- Notes provenance/references, stacked headings, and Firefox dialog issues.
- Authentication middleware reuse, chat-search escaping, redundant index removal, and space deletion errors.
- Dependency updates.

## [0.37.0] - 2026-10-17

### Added

- Collection research modes are available in spaces.
- Explore can also search the web, with a web-search toggle.
- Resource view and workspace polish.

### Fixed

- Reference/excerpt bugs in collection research.
- UI issues in space research.

## [0.36.0] - 2026-10-16

### Added

- Collection research modes, including map-reduce handling for large collections and agent search over collections.
- Confidential documents, confidential collections/resources, and expanded locking behavior.
- Scoring floor and scoring against model searches for collections.

### Fixed

- Timeout and other collection/research issues.
- Collection-explore behavior with weaker models.
- Basic library/CI compatibility fix.

## [0.34.0] - 2026-10-14

### Added

- Cloud LLM support: cloud providers, model selection, per-user cloud configuration, budgets/metering, model badges, and cost handling.
- Per-message/per-chat model switching behavior and safeguards for model availability.
- Model configuration updates for nested cloud fields, reasoning, and OpenRouter costs.

### Changed

- Monitors aligned with the chat execution path; monitor modes simplified.
- Refactoring in preparation for cloud LLM support and chat retrieval.
- E-ink/light theme color refinements.

### Fixed

- Model-provider UI and model-selection issues.
- Dependency updates, including AI SDK and Vite PWA plugin bumps.

## [0.31.0] - 2026-10-11

### Added

- Light mode and e-ink mode.

## [0.30.0] - 2026-10-10

### Added

- Provenance tracking for memories.
- Notes: tags, links, links/connections between notes, note updates, connections and similar content, topic map, and note scanning/splitting improvements.
- Full export, saving answers as notes, splitting answers into notes, note deduplication, and moving large attachments to the library.
- Explore view and moving monitors into Chats.
- Context-window information, chat section pinning, cached compression, and removal of interrupted turns.
- Search provider management refactor, quotas, per-question web-search limits, SearXNG infoboxes, and API engine failure warnings.
- Spejaren search provider support.
- Admin reranking tool.

### Changed

- Reranker used for resource similarity and reranking bugs fixed.
- Search budget/logging and graph canvas sizing improved.
- Documentation and README updates.

### Fixed

- Interrupted queries, math rendering, note rendering/references, and note-splitting bugs.
- Dependency updates.

## [0.26.2] - 2026-08-30

### Fixed

- Citation fixes and `fetch_url` reference bugs.
- Query suggestions occasionally sticking and not clearing.
- Image-generation bad model output, no-response, and prompt-leak cases.
- Version bumps after bug fixes.

## [0.26.0] - 2026-08-26

### Added

- Notes as first-class resources, including re-embedding when the embedding model changes.
- Collections for grouping resources.
- User guide.

### Changed

- Resource management and URL resource headings improved.
- Input area/UI consistency refinements.

### Fixed

- Resource visibility bug.
- Collection bugs and resource reference links.
- Reranker bug for resources.
- Dependency updates, including Zod 4, Tesseract, and AI SDK bumps.

## [0.22.0] - 2026-08-16

### Added

- Language mechanism with English and Swedish translations.
- Image cleanup for deleted users and orphaned images.
- Configurable attachment character limits.

### Changed

- Startup cleanup logging improved.
- Test mocks and memory-conflict tests improved.
- Tool descriptions/tagline localized.

### Fixed

- Multiple bugs found during code review.
- Bad translation fix and lint/test fixes.
- Dependency updates.

## [0.21.0] - 2026-08-11

### Added

- AI-generated content disclosure for chat and images.
- New image API and image-generation fixes for quality/seed propagation on edits.
- Data-leakage security guards and locked spaces for security-sensitive document analysis.
- Embedding configuration improvements and embedding request-count fix.

### Fixed

- Image generation and editing issues.
- Dependency updates and lint fixes.

## [0.17.0] - 2026-08-09

### Added

- Better progress feedback in the UI.

### Fixed

- Empty-answer safeguard.
- Follow-up question UI and unavailable-search warnings.
- Image-generation keepalive bugs.
- Final-step tool-call bug introduced after the AI library update.
- Multiple fixes across the four mode pipelines.
- Proxy buffering fix.
- Missing admin setting for the user memory budget.

## [0.15.0] - 2026-08-04

### Changed

- Updated memory handling and user preference memories.
- Prompt and documentation updates.

## [0.14.0] - 2026-08-03

### Changed

- Migrated to AI SDK v7, including staged migration and `prepareStep` usage.
- Adjusted balanced-mode max steps.
- CI updated with audit checks and dependency automation.
- Dependency updates, including Drizzle, React types, and package updates.

### Fixed

- Memory bug and JWT test configuration issue.

## [0.13.0] - 2026-08-02

### Added

- Output cap for potentially runaway tasks.
- Sources count in the answer status line.
- Mojeek API search support.
- PDF export and a new tool for better space context.
- Improved password management, timeouts, config validation, Playwright reuse, cache cleanup, and SQLite pragmas.

### Changed

- Improved search reformulation and search exhaustion handling.
- Fetch limits tightened to avoid oversized pages.
- Better warnings when search engines are blocked.
- Context-window handling for long conversations improved.
- Documentation updates.

### Fixed

- Fetch-url search-exhaustion bug.
- Researcher now stops when no more results are available.
- Balanced-mode keep-alive fix.

### Security

- SSRF protection, user isolation, improved rate limiting, and security headers.

## [0.12.1] - 2026-06-07

### Added

- `fetch_url` functionality with more browser-like fetching.
- URL ingestion, search category filtering, YouTube transcript support, and fine-grained resource tagging in spaces.
- Text-to-speech support.
- Files section expanded into Resources with URL support.

### Changed

- Templates UI improved with a one-column mobile selector, collapsible input area, and fading help text.
- Chat deletion now asks for confirmation.
- Query suggestion clearing improved.

### Fixed

- Tool-call limit overflow and empty-answer monitor bug.
- Research-step exhaustion and missing results attachment issues.
- Monitor graduation bug.
- Dependency/version updates.

## [0.10.0] - 2026-05-07

### Added

- Search in chats.
- Re-index button in the admin panel.
- Collapsible first query (default for monitors).

### Changed

- RAG chunking improvements.
- Global monitor time presentation improved.
- Monitor trigger bug fixed.
- Documentation and version updates.

## [0.9.0] - 2026-04-27

### Changed

- Monitor scheduling and update bugs fixed.
- News monitor updates and additional monitor fixes.
- Font size made relative to screen size.
- Documentation and version updates.

## [0.8.0] - 2026-04-26

### Added

- Monitors: recurring searches/news monitoring with schedules, time settings, run count, and latest-run display.
- Image mode.
- Custom template builder.

### Fixed

- SearXNG errors are surfaced instead of failing silently.
- Monitor round-limit and scheduling bugs.
- Documentation and version updates.

## [0.7.2] - 2026-04-22

### Added

- Image generation, persistent per-user authenticated image storage, and image editing.
- SVG support and text-input fix.
- Claude import script.

### Changed

- Sensible context-length truncation for long chats.
- Deep dream/deep sleep prompts and token-limit tuning.
- Improved chat search and large-chat display.
- Updated documentation and version bumps.

### Fixed

- Deep dream/sleep behavior and citation issue in balanced mode.
- Double image display bug.
- Missing `updatedAt` bump for new chat messages.
- Import script bugs.

## [0.5.0] - 2026-04-13

### Added

- File RAG for normal chats and dream mode.

### Fixed

- Reranking in the RAG pipeline.
- Documentation and version updates.

## [0.4.0] - 2026-04-12

### Added

- Spaces for grouping chats, starting chats in spaces, and moving chats between spaces.
- `save_to_memory` and post-hoc memory extraction for spaces.
- RAG for spaces (memory and files), chat RAG replacing the earlier memory implementation, and RAG answer generation.
- Editable header and Markdown export.
- Settings-driven configuration for parameters previously set via environment variables.
- Favicon.

### Fixed

- Markdown link handling in exports.
- Memory UI and cross-space chat/memory behavior.
- Lint fixes and version bumps.

## [0.2.1] - 2026-04-08

Initial public baseline.

### Added

- LLM-powered research/search app with separate chat and embedding models.
- Multiple research modes, including fast, flash, balanced, and thorough, with mode explanations and intermediate-result output.
- Query reformulation, iterative researcher loop, references/citations, and date-grounding support.
- Thinking-output display and language instructions for prompts.
- User management and knowledge base vs. chat attachment separation.
- PDF upload, configurable attachment limits, and library browsing.
- Optional reranker.
- PWA manifest, logos, Docker support, and responsive/mobile fixes.
- Formula rendering and syntax highlighting.
- Lint setup, basic tests, CI workflow, environment template, and license.

### Changed

- Prompt tuning, researcher reliability improvements, and model checks.
- Abort handling, timeouts, and cancellation support.
- Security, performance, stability, maintainability, and UX pass:
  - JWT hard-fail, rate limiting, CORS origin lock, foreign-key constraints, upload size checks, and settings parsing guards.
  - Database indices, history pagination, streaming render batching, and transactional message persistence.
  - SIGTERM handling, non-root Docker user, startup preflight, extracted stream draining, shared UI components/constants.
  - Session search, bidirectional citation highlighting, error surfaces, accessibility labels, modal focus trap, and server-provided session titles.
- Documentation and environment template updates.

### Fixed

- SQLite, PDF upload, thinking-output, citation, layout, mobile display, and streaming issues.
