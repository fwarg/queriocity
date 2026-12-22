import type { TranslationKey } from '@shared/i18n/index.ts'
import type { CollectionMode } from '@shared/context.ts'

/** Copy for each way of reading the picked collections, keyed by mode. */
export const COLLECTION_MODE_LABEL_KEYS: Record<CollectionMode, TranslationKey> = {
  auto: 'collection.mode.auto', excerpts: 'collection.mode.excerpts', whole: 'collection.mode.whole', explore: 'collection.mode.explore',
}
export const COLLECTION_MODE_DESC_KEYS: Record<CollectionMode, TranslationKey> = {
  auto: 'collection.modeDesc.auto', excerpts: 'collection.modeDesc.excerpts', whole: 'collection.modeDesc.whole', explore: 'collection.modeDesc.explore',
}
