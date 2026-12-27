import { createContext, useContext } from 'react'

export interface ConfirmRequest {
  message: string
  /** Verb on the affirmative button — "Delete", "Make this a space". Defaults to a neutral one. */
  confirmLabel?: string
  /** Red button. For anything that destroys something or cannot be undone. */
  danger?: boolean
  /** A checkbox under the message, unticked; its state is reported to `onChange`. */
  option?: { label: string; onChange: (checked: boolean) => void }
}

export type Ask = (req: ConfirmRequest) => Promise<boolean>

export const ConfirmContext = createContext<Ask | null>(null)

/** Ask before doing something irreversible. Resolves false on cancel, Escape or a backdrop click.
 *
 *  Replaces `window.confirm`, which cannot be styled, cannot be translated beyond the message
 *  itself, labels its buttons "OK"/"Cancel" whatever the action was, and — the reason it matters
 *  here — some mobile browsers let a site suppress it entirely after the first one. */
export function useConfirm(): Ask {
  const ask = useContext(ConfirmContext)
  if (!ask) throw new Error('useConfirm used outside ConfirmProvider')
  return ask
}
