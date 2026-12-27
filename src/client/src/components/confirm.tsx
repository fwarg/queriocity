import { useCallback, useEffect, useRef, useState } from 'react'
import { useT } from '../lib/i18n.tsx'
import { ConfirmContext, type Ask, type ConfirmRequest } from '../hooks/useConfirm.ts'

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const t = useT()
  const [pending, setPending] = useState<{ req: ConfirmRequest; resolve: (ok: boolean) => void } | null>(null)

  const ask = useCallback<Ask>(req => new Promise(resolve => setPending({ req, resolve })), [])
  // A backdrop click cancels only when it also began there: a dialog opened on mousedown — by a field
  // that submits on blur — would otherwise be cancelled by the mouseup of the very click that opened it.
  const pressedBackdrop = useRef(false)
  const cancelRef = useRef<HTMLButtonElement>(null)

  // Cancel takes focus a tick late: a dialog opened by Enter in a field would otherwise get the rest
  // of that keystroke, and Firefox, which presses a button on keypress, would cancel it unseen.
  useEffect(() => {
    if (!pending) return
    const id = setTimeout(() => cancelRef.current?.focus())
    return () => clearTimeout(id)
  }, [pending])

  const settle = (ok: boolean) => {
    pending?.resolve(ok)
    setPending(null)
  }

  useEffect(() => {
    if (!pending) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { pending.resolve(false); setPending(null) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pending])

  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      {/* Rendered after the children, so it sits above a Modal at the same z-index — several of
          these are asked from inside one. */}
      {pending && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onMouseDown={e => { pressedBackdrop.current = e.target === e.currentTarget }}
          onClick={e => { if (pressedBackdrop.current && e.target === e.currentTarget) settle(false) }}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="bg-gray-900 border border-gray-700 rounded-lg p-5 flex flex-col gap-4 w-full max-w-sm shadow-xl"
            onClick={e => e.stopPropagation()}
          >
            <p className="text-sm text-gray-200 whitespace-pre-line">{pending.req.message}</p>
            {pending.req.option && (
              <label className="flex items-start gap-2 text-sm text-gray-300">
                <input type="checkbox" className="mt-0.5" onChange={e => pending.req.option?.onChange(e.target.checked)} />
                {pending.req.option.label}
              </label>
            )}
            <div className="flex justify-end gap-2">
              {/* Cancel takes focus: Enter on a dialog you did not expect should not confirm it. */}
              <button
                ref={cancelRef}
                onClick={() => settle(false)}
                className="px-3 py-1.5 rounded text-sm bg-gray-700 hover:bg-gray-600 text-gray-200"
              >
                {t('common.cancel')}
              </button>
              <button
                onClick={() => settle(true)}
                className={`px-3 py-1.5 rounded text-sm text-white ${pending.req.danger ? 'bg-red-700 hover:bg-red-600' : 'bg-blue-600 hover:bg-blue-500'}`}
              >
                {pending.req.confirmLabel ?? t('common.confirm')}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  )
}
