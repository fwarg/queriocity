import { runFlashTurn } from './flash.ts'
import { runImageTurn } from './image.ts'
import { runResearchTurn } from './research.ts'
import { runCollectionTurn } from './collection.ts'
import { runCollectionAgent } from './collection-agent.ts'
import { collectionModeFor } from './collection-mode.ts'
import { thinkingFor } from './prepare.ts'
import { withAttachmentLimit } from '../context-limits.ts'
import type { TurnContext, TurnResult, TurnSink } from './context.ts'

export * from './context.ts'
export { toSearxngCategories } from './prepare.ts'
export { toStoredSource } from './research.ts'

/** Runs one turn in its focus mode, writing events to `sink`; the caller emits `session` first and persists after. */
export async function runTurn(turn: TurnContext, sink: TurnSink): Promise<TurnResult> {
  const ctx = { ...turn, msgs: await withAttachmentLimit(turn.msgs, smallestContext(turn)) }
  // A space chat reads its space's resources in these modes too, with nothing picked.
  if ((ctx.collections.length || ctx.spaceId || ctx.documentIds?.length) && ctx.focusMode !== 'image') {
    const mode = await collectionModeFor(ctx, sink)
    if (mode === 'whole') return runCollectionTurn(ctx, sink)
    if (mode === 'explore') return runCollectionAgent(ctx, sink)
  }
  switch (ctx.focusMode) {
    case 'flash': return runFlashTurn(ctx, sink)
    case 'image': return runImageTurn(ctx, sink)
    default: return runResearchTurn(ctx, sink)
  }
}

/** The smallest window that reads the conversation: a thorough turn may research on one model and write on another. */
const smallestContext = (ctx: TurnContext): number =>
  ctx.focusMode === 'flash' ? ctx.models.flash.contextTokens
    : Math.min(thinkingFor(ctx).researchModel.contextTokens, ctx.models.chat.contextTokens)
