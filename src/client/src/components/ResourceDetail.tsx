import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, ChevronRight, ExternalLink, Eye, EyeOff, MessageSquare, NotebookPen, Plus, Scissors, ScrollText, X } from 'lucide-react'
import { ResourceTypeIcon } from './ResourceFilters.tsx'
import { NoteEditor } from './NoteEditor.tsx'
import { NoteMarkdown } from './NoteMarkdown.tsx'
import { TagEditor } from './TagEditor.tsx'
import { LocalGraph } from './LocalGraph.tsx'
import { RelatedResources, useRelated, withSharedTags } from './RelatedResources.tsx'
import { LinkSuggestions } from './LinkSuggestions.tsx'
import { SplitNotesDialog } from './SplitNotesDialog.tsx'
import { NoteTrustSection } from './NoteTrust.tsx'
import { NoteRevisions } from './NoteRevisions.tsx'
import {
  fetchResource, fetchCustomTemplates, fetchSpaces, renameResource, setResourceConfidential, setResourceTags, tagFileToSpace, transformResource, untagFileFromSpace,
  type CustomTemplate, type ResourceDetail as Detail, type ResourceRef, type Space, type TransformOperation,
} from '../lib/api.ts'
import { useLang, useT } from '../lib/i18n.tsx'
import { errorMessage } from '../lib/errors.ts'
import type { TranslationKey } from '@shared/i18n/index.ts'
import { HUMAN_AUTHOR } from '@shared/note-trust.ts'
import { GuideLink } from './GuideView.tsx'
import { useConfirm } from '../hooks/useConfirm.ts'
import type { TopicId } from '@shared/guide/index.ts'

const OPERATIONS: TransformOperation[] = ['summarize', 'keypoints', 'questions', 'outline']
/** Notes shorter than this are one idea already; splitting is offered only above it. */
const SPLIT_MIN_CHARS = 1500

/** Built-in transform labels are assembled at runtime; i18n.test.ts holds the catalogue to the list
 *  above so a fifth operation cannot ship without its label. */
const operationKey = (op: TransformOperation) => `transform.${op}` as TranslationKey

interface Props {
  id: string
  onBack: () => void
  onChanged: () => void
  /** Follow a provenance chip or a link to another resource. */
  onOpen: (id: string) => void
  /** Open the chat a note was saved from. */
  /** `messageId`: the answer to scroll to, when known. */
  onOpenChat: (id: string, title: string, messageId?: string) => void
  /** An inline `#tag` in the note was tapped: show the library filtered on it. */
  onTag?: (tag: string) => void
  /** Open a chat that explores this document and saves notes from it. */
  onSaveNotes?: (resource: { id: string; filename: string; confidential: boolean }) => void
  onNewRecipe?: (note: { id: string; title: string }) => void
}

/** What a stored resource actually contains: its summary, the spaces it feeds, and the excerpts
 *  retrieval works from. Notes are editable here; every resource can be transformed into one. */
export function ResourceDetail({ id, onBack, onChanged, onOpen, onOpenChat, onTag, onSaveNotes, onNewRecipe }: Props) {
  const t = useT()
  const { lang } = useLang()
  const [detail, setDetail] = useState<Detail | null>(null)
  const [loadError, setLoadError] = useState('')
  const [editing, setEditing] = useState(false)
  const [splitting, setSplitting] = useState(false)
  // A note being created from a link to a title nothing has yet.
  const [creating, setCreating] = useState<string | null>(null)

  const load = useCallback(() => {
    setLoadError('')
    fetchResource(id)
      .then(setDetail)
      .catch(err => setLoadError(errorMessage(t, err, t('resource.loadFailed'))))
  }, [id, t])

  useEffect(() => { load() }, [load])
  const related = useRelated(detail)

  if (loadError) return <Panel onBack={onBack}><p className="text-sm text-red-400">{loadError}</p></Panel>
  if (!detail) return <Panel onBack={onBack}><p className="text-sm text-gray-500">{t('common.loading')}</p></Panel>

  const isNote = detail.kind === 'note'
  const stamp = new Date((detail.updatedAt ?? detail.createdAt) * 1000).toLocaleDateString(lang)
  const changed = () => { load(); onChanged() }
  /** A wikilink in the body: open its resource, or offer to create the note it names. */
  const followLink = (title: string) => {
    const target = detail.links.find(l => l.title.toLowerCase() === title.toLowerCase())?.target
    if (target) onOpen(target.id)
    else setCreating(title)
  }

  return (
    <Panel onBack={onBack}>
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-2 min-w-0">
          <ResourceTypeIcon resource={detail} size={18} className="mt-0.5" />
          <div className="min-w-0">
            <ResourceTitle
              key={detail.id}
              detail={detail}
              onRenamed={() => { load(); onChanged() }}
            />
            <p className="text-xs text-gray-500">
              {isNote ? t('note.kind') : detail.mimeType} · {stamp} · {t('resource.chunks', { count: detail.chunks.length })}
            </p>
            {detail.confidentialVia.length > 0 && (
              <p className="text-xs text-amber-400">{t('resource.confidentialVia', { names: detail.confidentialVia.join(', ') })}</p>
            )}
          </div>
        </div>
        <div className="flex gap-2 shrink-0">
          <ConfidentialToggle detail={detail} onChanged={changed} />
          {isNote && (
            <button
              onClick={() => setEditing(true)}
              className="px-3 py-1.5 rounded bg-gray-700 hover:bg-gray-600 text-sm"
            >
              {t('common.edit')}
            </button>
          )}
        </div>
      </div>

      {detail.origin && detail.origin !== detail.filename && (
        <Section title={t('resource.origin')}>
          <ResourceOrigin origin={detail.origin} />
        </Section>
      )}

      {detail.originChat && (
        <Section title={t('note.fromChat')}>
          <button
            onClick={() => { const chat = detail.originChat; if (chat) onOpenChat(chat.id, chat.title, chat.messageId ?? undefined) }}
            className="flex items-center gap-1.5 px-2 py-1.5 rounded text-sm bg-gray-800 text-gray-300 border border-gray-700 hover:border-gray-500 hover:text-gray-100 self-start max-w-full"
          >
            <MessageSquare size={13} className="shrink-0 text-indigo-400" />
            <span className="truncate">{detail.originChat.title}</span>
          </button>
        </Section>
      )}

      {isNote && (
        <Section title={t('trust.title')}>
          <NoteTrustSection note={detail} onChanged={changed} />
        </Section>
      )}

      <Section title={t('resource.summary')}>
        {detail.summary
          ? <p className="text-sm text-gray-300">{detail.summary}</p>
          : <p className="text-sm text-gray-500">{t('resource.noSummary')}</p>}
      </Section>

      <Section title={t('tags.title')}>
        <TagEditor
          tags={detail.tags}
          suggestions={withSharedTags(detail.suggestedTags, related?.tags)}
          onChange={async tags => { await setResourceTags(detail.id, tags); changed() }}
        />
      </Section>

      {isNote && detail.body && (
        <Section title={t('note.body')}>
          <NoteMarkdown body={detail.body} onWikilink={followLink} onTag={onTag} />
          <div className="flex flex-wrap gap-2">
            {detail.body.length >= SPLIT_MIN_CHARS && (
              <button onClick={() => setSplitting(true)} className="flex items-center gap-1.5 px-2 py-1.5 rounded text-sm text-gray-300 border border-gray-700 hover:border-gray-500">
                <Scissors size={13} className="text-amber-300" /> {t('split.fromNote')}
              </button>
            )}
            {onNewRecipe && (
              <button onClick={() => onNewRecipe({ id: detail.id, title: detail.filename })} title={t('recipe.fromNoteTitle')}
                className="flex items-center gap-1.5 px-2 py-1.5 rounded text-sm text-gray-300 border border-gray-700 hover:border-gray-500">
                <ScrollText size={13} className="text-amber-300" /> {t('recipe.fromNote')}
              </button>
            )}
          </div>
        </Section>
      )}
      {splitting && detail.body && (
        <SplitNotesDialog
          title={detail.filename}
          body={detail.body}
          options={{ derivedFrom: detail.id, tags: detail.tags }}
          fromNoteId={detail.id}
          onClose={() => setSplitting(false)}
          onSaved={() => { setSplitting(false); changed() }}
        />
      )}

      <LinksSection detail={detail} onOpen={onOpen} onCreate={setCreating}>
        {detail.kind === 'note' && <LinkSuggestions key={`${detail.id}:${detail.updatedAt}`} noteId={detail.id} onChanged={changed} onOpen={onOpen} />}
      </LinksSection>

      {detail.derivedFrom && (
        <Section title={t('resource.derivedFrom')}>
          <ResourceChip resource={detail.derivedFrom} onOpen={onOpen} />
        </Section>
      )}

      {detail.derived.length > 0 && (
        <Section title={t('resource.derivedNotes')}>
          <div className="flex flex-wrap gap-1.5">
            {detail.derived.map(note => <ResourceChip key={note.id} resource={note} onOpen={onOpen} />)}
          </div>
        </Section>
      )}

      {!isNote && detail.chunks.length > 0 && onSaveNotes && <SavedNotesSection detail={detail} onOpen={onOpen} onSaveNotes={onSaveNotes} />}

      {/* Keyed on what can change the neighbourhood, so a new link redraws it. */}
      <LocalGraph
        key={`${detail.id}:${detail.updatedAt}:${detail.links.length}:${detail.backlinks.length}`}
        rootId={detail.id}
        onOpen={onOpen}
        onOpenChat={onOpenChat}
      />

      <Section title={t('resource.taggedTo')}>
        <SpaceTags detail={detail} onChanged={changed} />
      </Section>

      {related && <RelatedResources detail={detail} related={related.related} onOpen={onOpen} onChanged={changed} />}

      <TransformPanel id={id} sourceTitle={detail.filename} onSaved={onChanged} />

      <IndexedExcerpts chunks={detail.chunks} />

      {detail.digests.length > 0 && <Digests digests={detail.digests} />}

      {isNote && <NoteRevisions noteId={detail.id} version={detail.updatedAt} onRestored={changed} />}

      {editing && (
        <NoteEditor
          id={detail.id}
          initialTitle={detail.filename}
          initialBody={detail.body ?? ''}
          initialTags={detail.tags}
          unreviewed={detail.kind === 'note' && detail.generatedBy !== HUMAN_AUTHOR && detail.verifiedAt === null}
          onClose={() => setEditing(false)}
          onSaved={() => { setEditing(false); changed() }}
        />
      )}

      {creating !== null && (
        <NoteEditor
          initialTitle={creating}
          onClose={() => setCreating(null)}
          onSaved={() => { setCreating(null); changed() }}
        />
      )}
    </Panel>
  )
}

/** The title, renameable in place for every kind of resource.
 *
 *  An uploaded file arrives named by whoever made it and a URL by its address — neither is reliably
 *  descriptive. Since this column is also the label every retrieval citation carries, renaming is
 *  how a resource comes to say what it is in the answers that quote it. */
function ResourceTitle({ detail, onRenamed }: { detail: Detail; onRenamed: () => void }) {
  const t = useT()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(detail.filename)
  const [error, setError] = useState('')

  async function save() {
    const name = draft.trim()
    setEditing(false)
    if (!name || name === detail.filename) { setDraft(detail.filename); return }
    try {
      await renameResource(detail.id, name)
      onRenamed()
    } catch (err: unknown) {
      setDraft(detail.filename)
      setError(errorMessage(t, err, t('resource.renameFailed')))
    }
  }

  if (editing) {
    return (
      <input
        autoFocus
        value={draft}
        maxLength={200}
        onChange={e => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={e => {
          if (e.key === 'Enter') save()
          if (e.key === 'Escape') { setDraft(detail.filename); setEditing(false) }
        }}
        aria-label={t('resource.rename')}
        className="w-full text-lg font-semibold bg-transparent border-b border-indigo-500 text-gray-100 focus:outline-none"
      />
    )
  }

  return (
    <>
      <h2 className="text-lg font-semibold text-gray-200 break-words flex items-start gap-1.5">
        <span className="break-words">{detail.filename}</span>
        <button
          onClick={() => { setDraft(detail.filename); setError(''); setEditing(true) }}
          className="text-gray-600 hover:text-gray-400 text-sm shrink-0 mt-0.5"
          aria-label={t('resource.rename')}
          title={t('resource.rename')}
        >
          ✎
        </button>
      </h2>
      {error && <p className="text-xs text-red-400">{error}</p>}
    </>
  )
}

/** Where a resource came from. A link only for http(s) — an upload's origin is a bare filename, and
 *  anything else parsed as a URL would be a scheme this app never ingests. */
function ResourceOrigin({ origin }: { origin: string }) {
  const url = (() => {
    try {
      const parsed = new URL(origin)
      return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null
    } catch { return null }
  })()

  if (!url) return <p className="text-sm text-gray-400 break-words">{origin}</p>
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer noopener"
      className="text-sm text-blue-400 hover:text-blue-300 break-all inline-flex items-start gap-1.5"
    >
      <ExternalLink size={13} className="shrink-0 mt-0.5" />
      <span className="break-all">{origin}</span>
    </a>
  )
}

function Panel({ children, onBack }: { children: React.ReactNode; onBack: () => void }) {
  const t = useT()
  return (
    <div className="flex flex-col flex-1 overflow-y-auto p-6 gap-5">
      <button onClick={onBack} className="flex items-center gap-1.5 text-sm text-gray-400 hover:text-gray-200 self-start">
        <ArrowLeft size={14} /> {t('resource.back')}
      </button>
      {children}
    </div>
  )
}

/** Tagging a resource to a space, from the resource rather than from the space.
 *
 *  Both directions now exist: the space panel still tags from its side, which suits setting a space
 *  up, while this suits filing a document you are already looking at — the case that made a large
 *  library tedious to organise, since it previously meant leaving the Resources view entirely. */
function SpaceTags({ detail, onChanged }: { detail: Detail; onChanged: () => void }) {
  const t = useT()
  const [spaces, setSpaces] = useState<Space[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { fetchSpaces().then(setSpaces).catch(() => {}) }, [])

  const tagged = new Set(detail.spaces.map(s => s.id))
  const available = spaces.filter(s => !tagged.has(s.id))

  async function change(action: Promise<void>) {
    setBusy(true)
    setError('')
    try { await action } catch (e) { setError(errorMessage(t, e, t('resource.spaceTagFailed'))) }
    // Reloaded either way: a failure may have left the change half-made.
    finally { setBusy(false); onChanged() }
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {detail.spaces.length === 0 && <p className="text-sm text-gray-500">{t('resource.taggedToNone')}</p>}
      {detail.spaces.map(space => (
        <span key={space.id} className="flex items-center gap-1 px-2 py-0.5 rounded text-xs bg-indigo-900/50 text-indigo-300 border border-indigo-800">
          {space.name}
          <button
            onClick={() => change(untagFileFromSpace(space.id, detail.id))}
            disabled={busy}
            className="text-indigo-400 hover:text-red-300 disabled:opacity-50"
            aria-label={t('resource.untagFrom', { name: space.name })}
          >
            <X size={12} />
          </button>
        </span>
      ))}
      {available.length > 0 && (
        <select
          value=""
          disabled={busy}
          onChange={e => { if (e.target.value) change(tagFileToSpace(e.target.value, detail.id)) }}
          aria-label={t('resource.tagTo')}
          className="rounded bg-gray-800 border border-gray-700 px-2 py-0.5 text-xs text-gray-300 focus:outline-none focus:border-blue-500"
        >
          <option value="">+ {t('resource.tagTo')}</option>
          {/* Both kinds tag the same way — `space_files` does not care — but they read differently
              to a user, so the list says which is which. */}
          {available.map(space => (
            <option key={space.id} value={space.id}>
              {space.name} · {space.kind === 'collection' ? t('collection.kind') : t('space.kind')}
            </option>
          ))}
        </select>
      )}
      {error && <p role="alert" className="w-full text-xs text-red-400">{error}</p>}
    </div>
  )
}

/** `[[links]]` out of a note and the notes linking in. A link to a title nothing has yet is offered
 *  as a note to create — the usual way a Zettelkasten grows. Hidden for a file nothing links to. */
function LinksSection({ detail, onOpen, onCreate, children }: { detail: Detail; onOpen: (id: string) => void; onCreate: (title: string) => void; children?: React.ReactNode }) {
  const t = useT()
  if (detail.kind !== 'note' && detail.backlinks.length === 0) return null
  const none = detail.links.length === 0 && detail.backlinks.length === 0

  return (
    <Section title={t('links.title')}>
      {none && <p className="text-sm text-gray-500">{t('links.none')}</p>}
      {detail.links.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-gray-500">{t('links.to')}:</span>
          {detail.links.map(link => link.target
            ? <ResourceChip key={link.title} resource={link.target} onOpen={onOpen} />
            : (
              <button
                key={link.title}
                onClick={() => onCreate(link.title)}
                title={t('links.missing', { title: link.title })}
                className="flex items-center gap-1 px-2 py-1 rounded text-xs text-gray-400 border border-dashed border-gray-600 hover:text-amber-300 hover:border-amber-700 max-w-full"
              >
                <Plus size={12} className="shrink-0" />
                <span className="truncate">{t('links.create', { title: link.title })}</span>
              </button>
            ))}
        </div>
      )}
      {detail.backlinks.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-gray-500">{t('links.from')}:</span>
          {detail.backlinks.map(ref => <ResourceChip key={ref.id} resource={ref} onOpen={onOpen} />)}
        </div>
      )}
      {children}
    </Section>
  )
}

/** A provenance link. The Resources view holds the open resource in state rather than in the URL,
 *  so this asks the parent to switch rather than rendering an anchor. */
function ResourceChip({ resource, onOpen }: { resource: ResourceRef; onOpen: (id: string) => void }) {
  return (
    <button
      onClick={() => onOpen(resource.id)}
      className="flex items-center gap-1.5 px-2 py-1 rounded text-xs bg-gray-800 text-gray-300 border border-gray-700 hover:border-gray-500 hover:text-gray-100 max-w-full"
    >
      <ResourceTypeIcon resource={resource} size={12} />
      <span className="truncate">{resource.filename}</span>
    </button>
  )
}

/** The excerpts retrieval works from, folded away: looking at them is for understanding the
 *  indexing, not for reading the resource. */
function IndexedExcerpts({ chunks }: { chunks: string[] }) {
  const t = useT()
  return (
    <details className="group">
      <summary className="cursor-pointer list-none text-xs font-medium uppercase tracking-wide text-gray-500 hover:text-gray-300 flex items-center gap-1">
        <ChevronRight size={12} className="transition-transform group-open:rotate-90" />
        {t('resource.chunks', { count: chunks.length })}
      </summary>
      {chunks.length === 0
        ? <p className="text-sm text-gray-500 mt-1.5">{t('resource.noChunks')}</p>
        : (
          <>
            <p className="text-xs text-gray-500 mt-1.5">{t('resource.chunksIntro')}</p>
            <div className="flex flex-col gap-2 mt-1">
              {chunks.map((chunk, i) => (
                <pre key={i} className="text-xs text-gray-400 bg-gray-800 rounded p-3 whitespace-pre-wrap break-words">{chunk}</pre>
              ))}
            </div>
          </>
        )}
    </details>
  )
}

/** Marks the resource confidential, so only locked chats read it, or unmarks it at any time. */
function ConfidentialToggle({ detail, onChanged }: { detail: Detail; onChanged: () => void }) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function toggle() {
    setBusy(true)
    setError('')
    try {
      await setResourceConfidential(detail.id, !detail.confidentialOwn)
      onChanged()
    } catch (e) {
      setError(errorMessage(t, e, t('resource.confidentialFailed')))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
    {error && <span role="alert" className="self-center text-xs text-red-400">{error}</span>}
    <button
      onClick={toggle}
      disabled={busy}
      title={t(detail.confidentialOwn ? 'resource.unmarkConfidentialTitle' : 'resource.markConfidentialTitle')}
      aria-pressed={detail.confidentialOwn}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-sm disabled:opacity-50 ${detail.confidentialOwn ? 'bg-amber-700 hover:bg-amber-600 text-white' : 'bg-gray-700 hover:bg-gray-600'}`}
    >
      {detail.confidentialOwn ? <EyeOff size={14} /> : <Eye size={14} />}
      {t('resource.confidential')}
    </button>
    </>
  )
}

/** The digests whole-collection answers read in place of this resource when the collection was too
 *  large to send in full; folded away like the excerpts, and shown only once one exists. */
function Digests({ digests }: { digests: Detail['digests'] }) {
  const t = useT()
  const { lang } = useLang()
  return (
    <details className="group">
      <summary className="cursor-pointer list-none text-xs font-medium uppercase tracking-wide text-gray-500 hover:text-gray-300 flex items-center gap-1">
        <ChevronRight size={12} className="transition-transform group-open:rotate-90" />
        {t('resource.digests', { count: digests.length })}
      </summary>
      <p className="text-xs text-gray-500 mt-1.5">{t('resource.digestsIntro')}</p>
      <div className="flex flex-col gap-2 mt-1">
        {digests.map(d => (
          <div key={d.model} className="bg-gray-800 rounded p-3">
            <p className="text-xs text-gray-500 mb-1">{d.model} · {new Date(d.createdAt * 1000).toLocaleDateString(lang)}</p>
            <pre className="text-xs text-gray-400 whitespace-pre-wrap break-words">{d.digest}</pre>
          </div>
        ))}
      </div>
    </details>
  )
}

function Section({ title, topic, children }: { title: string; topic?: TopicId; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-xs font-medium uppercase tracking-wide text-gray-500 flex items-center gap-2">
        {title}
        {topic && <span className="normal-case tracking-normal font-normal"><GuideLink topic={topic} /></span>}
      </h3>
      {children}
    </div>
  )
}

/** Runs a prompt over the resource and offers the result for saving. The result is held in state
 *  rather than written straight to a note: a transform that came back wrong should cost nothing. */
function TransformPanel({ id, sourceTitle, onSaved }: { id: string; sourceTitle: string; onSaved: () => void }) {
  const t = useT()
  const [templates, setTemplates] = useState<CustomTemplate[]>([])
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<{ label: string; content: string } | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => { fetchCustomTemplates().then(setTemplates).catch(() => {}) }, [])

  async function run(target: { operation: TransformOperation } | { templateId: string }, label: string) {
    setRunning(true)
    setError('')
    setResult(null)
    try {
      const { content } = await transformResource(id, target)
      setResult({ label, content })
    } catch (err: unknown) {
      setError(errorMessage(t, err, t('resource.transformFailed')))
    } finally {
      setRunning(false)
    }
  }

  return (
    <Section title={t('resource.transform')} topic="notes">
      <p className="text-xs text-gray-500">{t('resource.transformIntro')}</p>
      <div className="flex flex-wrap gap-2 mt-1">
        {OPERATIONS.map(op => (
          <button
            key={op}
            disabled={running}
            onClick={() => run({ operation: op }, t(operationKey(op)))}
            className="px-3 py-1.5 rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-50 text-sm"
          >
            {t(operationKey(op))}
          </button>
        ))}
        {templates.length > 0 && (
          <select
            disabled={running}
            value=""
            onChange={e => {
              const template = templates.find(tpl => tpl.id === e.target.value)
              if (template) run({ templateId: template.id }, template.name)
            }}
            aria-label={t('resource.useTemplate')}
            className="rounded bg-gray-700 border border-gray-600 px-2 py-1.5 text-sm text-gray-100 focus:outline-none focus:border-blue-500"
          >
            <option value="">{t('resource.useTemplate')}</option>
            {templates.map(tpl => <option key={tpl.id} value={tpl.id}>{tpl.name}</option>)}
          </select>
        )}
      </div>

      {running && <p className="text-xs text-gray-400 animate-pulse mt-1">{t('resource.transformRunning')}</p>}
      {error && <p className="text-xs text-red-400 mt-1">{error}</p>}

      {result && (
        <div className="flex flex-col gap-2 mt-2 p-3 rounded-lg bg-gray-800 border border-gray-700">
          <div className="max-h-80 overflow-y-auto">
            <NoteMarkdown body={result.content} />
          </div>
          <div className="flex justify-end">
            <button onClick={() => setSaving(true)} className="px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-500 text-sm font-medium">
              {t('resource.saveAsNote')}
            </button>
          </div>
        </div>
      )}

      {saving && result && (
        <NoteEditor
          // The title carries the source too, because it is the label every search hit and citation
          // shows — "Open questions" on its own says nothing about which document they concern.
          initialTitle={`${result.label} — ${sourceTitle}`}
          // The provenance line is part of the text, not just metadata: a note is often read as a
          // retrieved excerpt with everything around it stripped away, and the stored link below
          // cannot travel that far. Editable like the rest, since it is only a first line.
          initialBody={`> ${t('resource.derivedFromLine', { operation: result.label, source: sourceTitle })}\n\n${result.content}`}
          derivedFrom={id}
          author="model"
          onClose={() => setSaving(false)}
          onSaved={() => { setSaving(false); setResult(null); onSaved() }}
        />
      )}
    </Section>
  )
}

/** The notes saved from this document, which mark it as done, and the way to save them (again). A
 *  second run asks first, so it is not repeated by mistake; deleting the notes clears the mark. */
function SavedNotesSection({ detail, onOpen, onSaveNotes }: { detail: Detail; onOpen: (id: string) => void; onSaveNotes: NonNullable<Props['onSaveNotes']> }) {
  const t = useT()
  const { lang } = useLang()
  const confirm = useConfirm()
  const saved = detail.notesSaved
  const latest = saved[0]
  async function start() {
    if (saved.length && !await confirm({ message: t('resource.saveNotesAgain', { count: saved.length }), confirmLabel: t('resource.saveNotesAgainAction') })) return
    onSaveNotes({ id: detail.id, filename: detail.filename, confidential: detail.confidentialOwn || detail.confidentialVia.length > 0 })
  }
  return (
    <Section title={t('resource.notesSaved')}>
      {latest && (
        <>
          <p className="text-xs text-gray-500">{t('resource.notesSavedBy', { count: saved.length, model: latest.generatedBy ?? '', date: new Date(latest.createdAt * 1000).toLocaleDateString(lang) })}</p>
          <div className="flex flex-wrap gap-1.5">
            {saved.map(note => <ResourceChip key={note.id} resource={note} onOpen={onOpen} />)}
          </div>
        </>
      )}
      <button onClick={start} title={t('resource.saveNotesTitle')} className="self-start flex items-center gap-1.5 px-2 py-1.5 rounded text-sm text-gray-300 border border-gray-700 hover:border-gray-500">
        <NotebookPen size={13} className="text-emerald-400" /> {t(saved.length ? 'resource.saveNotesAgainAction' : 'resource.saveNotes')}
      </button>
    </Section>
  )
}
