import { useCallback } from 'react'
import { useConfirm } from './useConfirm.ts'
import { useT } from '../lib/i18n.tsx'

/** Asks once, before a user's first cloud model, whether they accept that the prompt leaves the
 *  server; resolves to whether they do. `onAcknowledge` stores the answer with their settings. */
export function useCloudConsent(acknowledged: boolean, onAcknowledge: () => Promise<void>): () => Promise<boolean> {
  const t = useT()
  const confirm = useConfirm()
  return useCallback(async () => {
    if (acknowledged) return true
    if (!await confirm({ message: t('model.ackMessage'), confirmLabel: t('model.ackConfirm') })) return false
    await onAcknowledge()
    return true
  }, [acknowledged, onAcknowledge, confirm, t])
}
