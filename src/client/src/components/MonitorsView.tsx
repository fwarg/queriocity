import { useState, useEffect, useRef } from 'react'
import { SectionHeader } from './SectionHeader.tsx'
import { useConfirm } from '../hooks/useConfirm.ts'
import { EmptyState, ErrorBanner, PRIMARY_BTN, RowAction } from './ui.tsx'
import { errorMessage } from '../lib/errors.ts'
import { Plus, Pencil, Trash2, Play, X, ChevronDown, ChevronRight } from 'lucide-react'
import {
  fetchMonitors, createMonitor, updateMonitor, deleteMonitor,
  triggerMonitorRun, fetchMonitorRuns, fetchGlobalMonitors,
  subscribeMonitor, unsubscribeMonitor, type Monitor, type MonitorRun, type Space,
} from '../lib/api.ts'
import { MonitorEditor } from './MonitorEditor.tsx'
import { useT, type TFunction } from '../lib/i18n.tsx'
import type { TranslationKey } from '@shared/i18n/index.ts'
import { MODE_COLORS, type FocusMode } from '../lib/templates.ts'

const MODE_LABEL_KEYS: Record<FocusMode, TranslationKey> = {
  flash: 'mode.flash',
  balanced: 'mode.balanced',
  thorough: 'mode.thorough',
  image: 'mode.image',
}

/** How often the list is reloaded while a run is under way. */
const RUN_POLL_MS = 5000

interface Props {
  spaces: Space[]
  isAdmin: boolean
  timezone?: string
  cloudConsent: () => Promise<boolean>
  onOpenSession: (sessionId: string, title: string) => void
  onCountChange?: (n: number) => void
}

/** The three time labels take `t` rather than calling useT: they are plain functions, and passing
 *  the translator keeps them that way. */
function formatInterval(t: TFunction, minutes: number, preferredHour?: number | null): string {
  const hourSuffix = preferredHour != null ? t('monitor.atHour', { hour: String(preferredHour).padStart(2, '0') }) : ''
  if (minutes % 1440 === 0) {
    const d = minutes / 1440
    return (d === 1 ? t('monitor.daily') : t('monitor.everyDays', { count: d })) + hourSuffix
  }
  if (minutes % 60 === 0) return t('monitor.everyHours', { count: minutes / 60 })
  return t('monitor.everyMinutes', { count: minutes })
}

function relativeTime(t: TFunction, ts: number): string {
  const diff = Date.now() / 1000 - ts
  if (diff < 60) return t('monitor.justNow')
  if (diff < 3600) return t('monitor.minutesAgo', { count: Math.floor(diff / 60) })
  if (diff < 86400) return t('monitor.hoursAgo', { count: Math.floor(diff / 3600) })
  return t('monitor.daysAgo', { count: Math.floor(diff / 86400) })
}

function nextRunLabel(t: TFunction, ts: number | undefined): string {
  if (!ts) return t('monitor.notScheduled')
  const diff = ts - Date.now() / 1000
  if (diff <= 0) return t('monitor.overdue')
  if (diff < 60) return t('monitor.inUnderMinute')
  if (diff < 3600) return t('monitor.inMinutes', { count: Math.floor(diff / 60) })
  if (diff < 86400) return t('monitor.inHours', { count: Math.floor(diff / 3600) })
  return t('monitor.inDays', { count: Math.floor(diff / 86400) })
}

interface MonitorCardProps {
  monitor: Monitor
  onEdit: (m: Monitor) => void
  onDelete: (id: string) => void
  onRun: (m: Monitor) => Promise<void>
  onOpenSession: (sessionId: string, title: string) => void
  isGlobalCard?: boolean
  onUnsubscribe?: (id: string) => void
}

function MonitorCard({ monitor, onEdit, onDelete, onRun, onOpenSession, isGlobalCard, onUnsubscribe }: MonitorCardProps) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  const [runs, setRuns] = useState<MonitorRun[]>([])
  const [loadingRuns, setLoadingRuns] = useState(false)
  const [starting, setStarting] = useState(false)
  const running = starting || !!monitor.running
  const startedHere = useRef(false)
  const [runError, setRunError] = useState('')

  // A newer run (from the schedule, seen on refetch) makes the loaded list stale.
  const lastRunAt = monitor.lastRunAt
  const expandedRef = useRef(expanded)
  expandedRef.current = expanded
  useEffect(() => {
    if (expandedRef.current) fetchMonitorRuns(monitor.id).then(setRuns).catch(() => {})
    else setRuns([])
  }, [monitor.id, lastRunAt])

  useEffect(() => {
    if (monitor.running) return
    if (monitor.runFailed) setRunError(t('monitor.runFailed'))
    else if (startedHere.current) {
      setExpanded(true)
      fetchMonitorRuns(monitor.id).then(setRuns).catch(() => {})
    }
    startedHere.current = false
  }, [monitor.id, monitor.running, monitor.runFailed, t])

  async function toggleExpand() {
    if (!expanded && runs.length === 0) {
      setLoadingRuns(true)
      fetchMonitorRuns(monitor.id).then(r => { setRuns(r); setLoadingRuns(false) }).catch(() => setLoadingRuns(false))
    }
    setExpanded(v => !v)
  }

  async function handleRun() {
    setStarting(true)
    setRunError('')
    try {
      await onRun(monitor)
      startedHere.current = true
    } catch (err) {
      setRunError(errorMessage(t, err, t('monitor.actionFailed')))
    } finally {
      setStarting(false)
    }
  }

  return (
    <div className="rounded-lg bg-gray-800 border border-gray-700 overflow-hidden">
      <div className="flex items-start gap-2 p-3">
        <button
          type="button"
          onClick={toggleExpand}
          className="mt-0.5 text-gray-500 hover:text-gray-300 shrink-0"
          aria-label={t(expanded ? 'monitor.collapse' : 'monitor.expand')}
        >
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-medium text-gray-50 truncate">{monitor.name}</span>
            <span className={`shrink-0 text-[10px] px-1.5 py-0.5 rounded font-medium ${MODE_COLORS[monitor.focusMode as FocusMode] ?? 'bg-gray-700 text-gray-300'}`}>
              {t(MODE_LABEL_KEYS[monitor.focusMode])}
            </span>
            {!monitor.enabled && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-700 text-gray-400">{t('monitor.paused')}</span>
            )}
          </div>
          <div className="text-xs text-gray-500 mt-0.5">
            {formatInterval(t, monitor.intervalMinutes, monitor.preferredHour)}
            {monitor.lastRunAt ? ` · ${t('monitor.lastRun', { when: relativeTime(t, monitor.lastRunAt) })}` : ` · ${t('monitor.neverRun')}`}
            {' · '}{t('monitor.next', { when: nextRunLabel(t, monitor.nextRunAt) })}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleRun}
            disabled={running}
            className="p-1.5 rounded shrink-0 text-gray-600 hover:text-green-400 disabled:opacity-40 transition-colors"
            aria-label={t(running ? 'monitor.running' : 'monitor.runNow')}
            title={t(running ? 'monitor.running' : 'monitor.runNow')}
          >
            {running ? <span className="text-xs">…</span> : <Play size={14} />}
          </button>
          {!isGlobalCard && (
            <>
              <RowAction icon={<Pencil size={14} />} label={t('monitor.edit')} persistent onClick={() => onEdit(monitor)} />
              <RowAction icon={<Trash2 size={14} />} tone="danger" label={t('monitor.delete')} persistent onClick={() => onDelete(monitor.id)} />
            </>
          )}
          {isGlobalCard && onUnsubscribe && (
            <RowAction
              icon={<X size={14} />}
              tone="danger"
              persistent
              label={t('monitor.unsubscribe')}
              onClick={() => onUnsubscribe(monitor.id)}
            />
          )}
        </div>
      </div>

      <ErrorBanner message={runError} onDismiss={() => setRunError('')} className="mx-3 mb-3" />

      {expanded && (
        <div className="border-t border-gray-700 px-3 py-2">
          {loadingRuns ? (
            <EmptyState dense>{t('monitor.loadingRuns')}</EmptyState>
          ) : runs.length === 0 ? (
            <EmptyState dense>{t('monitor.noRuns')}</EmptyState>
          ) : (
            <ul className="flex flex-col gap-1">
              {runs.map(r => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => onOpenSession(r.sessionId, monitor.name)}
                    className="text-xs text-blue-400 hover:text-blue-300 hover:underline"
                  >
                    {relativeTime(t, r.runAt)}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

export function MonitorsView({ spaces, isAdmin, timezone, cloudConsent, onOpenSession, onCountChange }: Props) {
  const t = useT()
  const confirm = useConfirm()
  const [monitors, setMonitors] = useState<Monitor[]>([])
  const [globalMonitors, setGlobalMonitors] = useState<Monitor[]>([])
  const [editor, setEditor] = useState<'new' | Monitor | null>(null)
  const [globalEditor, setGlobalEditor] = useState<'new' | Monitor | null>(null)
  const [globalExpanded, setGlobalExpanded] = useState(false)
  const [adminExpanded, setAdminExpanded] = useState(false)
  const [error, setError] = useState('')

  /** Runs a list action, showing its failure instead of leaving the list as if it had worked. */
  async function guarded(action: () => Promise<void>) {
    setError('')
    try { await action() } catch (err) { setError(errorMessage(t, err, t('monitor.actionFailed'))) }
  }

  useEffect(() => {
    fetchMonitors().then(setMonitors).catch(err => setError(errorMessage(t, err, t('common.loadFailed'))))
  }, [])

  // Monitors run on the server's schedule, so coming back to the tab is when new results may exist.
  useEffect(() => {
    const reload = () => { if (document.visibilityState === 'visible') fetchMonitors().then(setMonitors).catch(() => {}) }
    document.addEventListener('visibilitychange', reload)
    window.addEventListener('focus', reload)
    return () => { document.removeEventListener('visibilitychange', reload); window.removeEventListener('focus', reload) }
  }, [])

  const anyRunning = monitors.some(m => m.running)
  useEffect(() => {
    if (!anyRunning) return
    const timer = setInterval(() => { fetchMonitors().then(setMonitors).catch(() => {}) }, RUN_POLL_MS)
    return () => clearInterval(timer)
  }, [anyRunning])

  useEffect(() => { onCountChange?.(monitors.length) }, [monitors.length, onCountChange])

  useEffect(() => {
    if ((globalExpanded || adminExpanded) && globalMonitors.length === 0) {
      fetchGlobalMonitors().then(setGlobalMonitors).catch(() => {})
    }
  }, [globalExpanded, adminExpanded])

  async function handleSave(data: Parameters<typeof createMonitor>[0]) {
    if (editor === 'new') {
      const created = await createMonitor(data)
      setMonitors(prev => [created, ...prev])
    } else if (editor) {
      await updateMonitor((editor as Monitor).id, data)
      setMonitors(prev => prev.map(m => m.id === (editor as Monitor).id ? { ...m, ...data } : m))
    }
    setEditor(null)
  }

  async function handleGlobalSave(data: Parameters<typeof createMonitor>[0]) {
    const { createGlobalMonitor, updateGlobalMonitor } = await import('../lib/api.ts')
    if (globalEditor === 'new') {
      const created = await createGlobalMonitor({ ...data, isGlobal: true } as Parameters<typeof createGlobalMonitor>[0])
      setGlobalMonitors(prev => [created, ...prev])
    } else if (globalEditor) {
      await updateGlobalMonitor((globalEditor as Monitor).id, data)
      setGlobalMonitors(prev => prev.map(m => m.id === (globalEditor as Monitor).id ? { ...m, ...data } : m))
    }
    setGlobalEditor(null)
  }

  async function handleDelete(id: string) {
    if (!await confirm({ message: t('monitor.deleteConfirm'), confirmLabel: t('common.delete'), danger: true })) return
    await guarded(async () => {
      await deleteMonitor(id)
      setMonitors(prev => prev.filter(m => m.id !== id))
    })
  }

  async function handleGlobalDelete(id: string) {
    if (!await confirm({ message: t('monitor.deleteGlobalConfirm'), confirmLabel: t('common.delete'), danger: true })) return
    const { deleteGlobalMonitor } = await import('../lib/api.ts')
    await guarded(async () => {
      await deleteGlobalMonitor(id)
      setGlobalMonitors(prev => prev.filter(m => m.id !== id))
    })
  }

  async function handleRun(monitor: Monitor) {
    // Not guarded: the card reports why its run could not start.
    await triggerMonitorRun(monitor.id)
    setMonitors(prev => prev.map(m => m.id === monitor.id ? { ...m, running: true, runFailed: false } : m))
  }

  async function handleSubscribe(id: string) {
    await guarded(async () => {
      await subscribeMonitor(id)
      const sub = globalMonitors.find(m => m.id === id)
      if (sub) setMonitors(prev => [...prev, { ...sub, subscribed: true }])
    })
  }

  async function handleUnsubscribe(id: string) {
    await guarded(async () => {
      await unsubscribeMonitor(id)
      setMonitors(prev => prev.filter(m => m.id !== id))
    })
  }

  const subscribedIds = new Set(monitors.filter(m => m.subscribed).map(m => m.id))
  const ownMonitors = monitors.filter(m => !m.subscribed)
  const subscribedMonitors = monitors.filter(m => m.subscribed)

  return (
    <div className="flex-1 overflow-y-auto p-6 w-full">
      <div className="mb-4">
        <SectionHeader
          title={t('nav.monitors')}
          intro={t('monitor.intro')}
          about={t('monitor.aboutTitle')}
          topic="monitors"
        >
          <button
            type="button"
            onClick={() => setEditor('new')}
            className={`flex items-center gap-1.5 ${PRIMARY_BTN}`}
          >
            <Plus size={14} />
            {t('monitor.new')}
          </button>
        </SectionHeader>
      </div>
      <ErrorBanner message={error} onDismiss={() => setError('')} className="mb-4" />

      {ownMonitors.length === 0 && subscribedMonitors.length === 0 ? (
        <EmptyState>{t('monitor.none')}</EmptyState>
      ) : (
        <div className="flex flex-col gap-3">
          {ownMonitors.map(m => (
            <MonitorCard
              key={m.id}
              monitor={m}
              onEdit={setEditor}
              onDelete={handleDelete}
              onRun={handleRun}
              onOpenSession={onOpenSession}
            />
          ))}

          {subscribedMonitors.length > 0 && (
            <>
              <p className="text-xs text-gray-500 mt-2 px-1">{t('monitor.subscribed')}</p>
              {subscribedMonitors.map(m => (
                <MonitorCard
                  key={m.id}
                  monitor={m}
                  onEdit={setEditor}
                  onDelete={() => {}}
                  onRun={handleRun}
                  onOpenSession={onOpenSession}
                  isGlobalCard
                  onUnsubscribe={handleUnsubscribe}
                />
              ))}
            </>
          )}
        </div>
      )}

      {/* Global monitors browse section */}
      <div className="mt-6">
        <button
          type="button"
          onClick={() => setGlobalExpanded(v => !v)}
          className="flex items-center gap-1.5 text-xs text-gray-500 hover:text-gray-300 transition-colors"
        >
          {globalExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          {t('monitor.browseGlobal')}
        </button>

        {globalExpanded && (
          <div className="mt-2 flex flex-col gap-2">
            {globalMonitors.length === 0 ? (
              <EmptyState dense>{t('monitor.noGlobal')}</EmptyState>
            ) : (
              globalMonitors.map(m => {
                const alreadySubscribed = subscribedIds.has(m.id)
                return (
                  <div key={m.id} className="flex items-center gap-2 p-2.5 rounded bg-gray-800 border border-gray-700">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-gray-50 truncate">{m.name}</div>
                      <div className="text-xs text-gray-500">{formatInterval(t, m.intervalMinutes, m.preferredHour)}</div>
                    </div>
                    {alreadySubscribed ? (
                      <span className="text-xs text-gray-500">{t('monitor.subscribed')}</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleSubscribe(m.id)}
                        className="px-2 py-1 rounded bg-blue-700 hover:bg-blue-600 text-xs text-white transition-colors"
                      >
                        {t('monitor.subscribe')}
                      </button>
                    )}
                  </div>
                )
              })
            )}
          </div>
        )}
      </div>

      {/* Admin global monitor management */}
      {isAdmin && (
        <div className="mt-4 border-t border-gray-800 pt-4">
          <button
            type="button"
            onClick={() => setAdminExpanded(v => !v)}
            className="flex items-center gap-1.5 text-xs text-gray-500 hover:text-gray-300 transition-colors"
          >
            {adminExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            {t('monitor.manageGlobal')}
          </button>

          {adminExpanded && (
            <div className="mt-2 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => setGlobalEditor('new')}
                className="self-start flex items-center gap-1.5 px-2.5 py-1 rounded border border-dashed border-gray-600 text-xs text-gray-500 hover:text-gray-300 hover:border-gray-400 transition-colors"
              >
                <Plus size={12} />
                {t('monitorEdit.newGlobal')}
              </button>
              {globalMonitors.map(m => (
                <div key={m.id} className="flex items-center gap-2 p-2.5 rounded bg-gray-800 border border-gray-700">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-gray-50 truncate">{m.name}</div>
                    <div className="text-xs text-gray-500">{formatInterval(t, m.intervalMinutes)}</div>
                  </div>
                  <RowAction icon={<Pencil size={14} />} label={t('monitor.edit')} persistent onClick={() => setGlobalEditor(m)} />
                  <RowAction icon={<Trash2 size={14} />} tone="danger" label={t('monitor.delete')} persistent onClick={() => handleGlobalDelete(m.id)} />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {editor !== null && (
        <MonitorEditor
          initial={editor === 'new' ? undefined : editor as Monitor}
          spaces={spaces}
          timezone={timezone}
          cloudConsent={cloudConsent}
          onSave={handleSave}
          onClose={() => setEditor(null)}
        />
      )}

      {globalEditor !== null && (
        <MonitorEditor
          initial={globalEditor === 'new' ? undefined : globalEditor as Monitor}
          spaces={[]}
          onSave={handleGlobalSave}
          onClose={() => setGlobalEditor(null)}
          isGlobal
        />
      )}
    </div>
  )
}
