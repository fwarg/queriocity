import { useState, type FormEvent } from 'react'
import { changePassword } from '../lib/api.ts'
import { errorMessage } from '../lib/errors.ts'
import { useT } from '../lib/i18n.tsx'
import { PRIMARY_BTN } from './ui.tsx'

/** Shown when the server requires a password change (after an admin issued a temporary password).
 *  No other view is reachable: the server refuses every other authenticated request until this
 *  succeeds. */
export function ForcePasswordChange({ onChanged }: { onChanged: () => void }) {
  const t = useT()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setMessage('')
    setFailed(false)
    try {
      await changePassword(currentPassword, newPassword)
      onChanged()
    } catch (err) {
      setFailed(true)
      setMessage(errorMessage(t, err, t('settings.passwordChangeFailed')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-screen items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-lg bg-gray-900 border border-gray-700 p-5 flex flex-col gap-3">
        <p className="text-sm text-amber-200">{t('auth.tempPasswordBanner')}</p>
        <p className="text-xs text-gray-500">{t('settings.passwordDesc')}</p>
        <input
          type="password"
          autoComplete="current-password"
          placeholder={t('settings.currentPassword')}
          value={currentPassword}
          onChange={e => setCurrentPassword(e.target.value)}
          className="rounded bg-gray-800 border border-gray-700 px-2 py-1.5 text-sm focus:outline-none focus:border-blue-500"
        />
        <input
          type="password"
          autoComplete="new-password"
          placeholder={t('settings.newPassword')}
          value={newPassword}
          onChange={e => setNewPassword(e.target.value)}
          className="rounded bg-gray-800 border border-gray-700 px-2 py-1.5 text-sm focus:outline-none focus:border-blue-500"
        />
        {message && <p className={`text-xs ${failed ? 'text-red-400' : 'text-green-400'}`}>{message}</p>}
        <button type="submit" disabled={busy || !currentPassword || !newPassword} className={PRIMARY_BTN}>
          {busy ? t('settings.changingPassword') : t('settings.changePassword')}
        </button>
      </form>
    </div>
  )
}
