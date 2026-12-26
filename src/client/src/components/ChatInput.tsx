import { useEffect, useState, useRef, type FormEvent, type KeyboardEvent } from 'react'
import { Send, Paperclip, X, Square, LayoutGrid, ChevronDown, ChevronUp, NotebookPen, Library, EyeOff, BookMarked, FileText } from 'lucide-react'
import { AI_SYSTEM_NOTICE_SHORT } from '../lib/ai-notice.ts'
import { extractFileForContext, uploadFile, tagFileToSpace, fetchFiles, fetchNoteText, fetchSuggestions, type Resource, type CustomTemplate } from '../lib/api.ts'
import { Modal } from './Modal.tsx'
import { TemplateSelector } from './TemplateSelector.tsx'
import { ModelPicker } from './ModelPicker.tsx'
import type { PickableModel } from '@shared/llm-catalogue.ts'
import { useT } from '../lib/i18n.tsx'
import type { TranslationKey } from '@shared/i18n/index.ts'
import { useConfirm } from '../hooks/useConfirm.ts'
import { COLLECTION_MODES, type CollectionMode } from '@shared/context.ts'
import { COLLECTION_MODE_LABEL_KEYS, COLLECTION_MODE_DESC_KEYS } from '../lib/collection-modes.ts'
import { GuideLink } from './GuideView.tsx'

type FocusMode = 'flash' | 'balanced' | 'thorough' | 'image'
type SearchCategory = 'news' | 'science' | 'discussions' | 'tech'

const SEARCH_CATEGORIES: SearchCategory[] = ['news', 'science', 'discussions', 'tech']

interface Props {
  /** `attachedFileIds`: library resources attached as text, so the server can lock the turn for a confidential one. */
  onSubmit: (text: string, attachedFileIds?: string[]) => void
  /** Extra models the user may pick for the next message, and the current pick ('' = default). */
  models?: PickableModel[]
  modelId?: string
  /** The model the default stands for in the current mode. */
  defaultModel?: string
  onModelChange?: (id: string) => void
  /** Most characters of one attachment the chosen model gets; the server cuts the rest. */
  attachmentMaxChars?: number
  onCancel?: () => void
  disabled?: boolean
  focusMode: FocusMode
  onFocusModeChange: (m: FocusMode) => void
  searchCategories: SearchCategory[]
  onSearchCategoriesChange: (cats: SearchCategory[]) => void
  suggestionsEnabled?: boolean
  /** The user's collections, and which are picked for the next message. */
  collections: Array<{ id: string; name: string; offline?: boolean }>
  selectedCollections: string[]
  onCollectionsChange: (ids: string[]) => void
  /** Read every document in the picked collections rather than the excerpts nearest the question. */
  collectionMode?: CollectionMode
  onCollectionModeChange?: (mode: CollectionMode) => void
  /** Resources tagged to the chat's space: a space chat can read them like a collection, with
   *  nothing picked. */
  spaceResources?: number
  /** Explore may also search the web; offered only while Explore is chosen and the turn is not locked. */
  exploreWeb?: boolean
  onExploreWebChange?: (on: boolean) => void
  /** Explore may save notes to the library, marked as the model's drafts; offered while Explore is chosen. */
  exploreNotes?: boolean
  /** One resource read as Explore's document, beside any collections; removable like a pick. */
  scopedDocument?: { id: string; title: string } | null
  onScopedDocumentChange?: (doc: null) => void
  onExploreNotesChange?: (on: boolean) => void
  /** Text to put in the message box, from outside it; a new `n` puts it in again. */
  seed?: { text: string; n: number }
  /** The recipe whose chip is shown; every message carries it until the chip is removed. */
  recipe?: CustomTemplate | null
  onRecipeChange?: (recipe: CustomTemplate | null) => void
  /** "Notes first": answer from the user's own notes before the web. Offered once they have notes. */
  notesAvailable?: boolean
  notesFirst?: boolean
  onNotesFirstChange?: (on: boolean) => void
  /** The chat's space, so a document moved to the library is also tagged to it — a space chat
   *  draws on its own tagged resources, not the whole library. */
  spaceId?: string
  /** A document was added to the library from here; the parent reloads the list. */
  onAddedToLibrary?: () => void
  /** The turn will be locked (its space or chat is, or a confidential collection is picked): no web search,
   *  URL fetching or image generation. Advisory only — the server enforces it — but the controls
   *  should not offer what will be refused. */
  lockedSpace?: boolean
  /** The chat is locked already (its space or itself), so nothing confidential needs asking about. */
  chatLocked?: boolean
  /** The chat has messages, which picking something confidential would put under the lock too. */
  hasHistory?: boolean
  /** Follow-up questions for the last answer. Rendered here rather than above the input so they
   *  collapse with it — on a phone they otherwise eat the message list. */
  related?: string[]
  onRelatedSelect?: (question: string) => void
}

interface Attachment {
  filename: string
  content: string
  /** Set for a library resource (an attached note), whose confidentiality the server must know about. */
  resourceId?: string
  /** A confidential note: sending it locks the chat. */
  confidential?: boolean
  /** Of the whole file, when `content` was cut to the attachment ceiling. */
  totalChars?: number
  /** Kept so a document too long to send whole can go to the library instead. */
  file?: File
}

/** How much of an attachment would reach the model, in thousands of characters; null when all of it does. */
export function attachmentCut({ content, totalChars }: Pick<Attachment, 'content' | 'totalChars'>, maxChars = Infinity): { shown: number; total: number } | null {
  const total = totalChars ?? content.length
  const shown = Math.min(content.length, maxChars)
  return shown < total ? { shown: Math.round(shown / 1000), total: Math.round(total / 1000) } : null
}

const FLASH_MAX = 200

/** One key per mode, so the description and the button label move together in a new catalog. */
const MODE_DESCRIPTION_KEYS: Record<FocusMode, TranslationKey> = {
  flash: 'mode.flashDesc',
  balanced: 'mode.balancedDesc',
  thorough: 'mode.thoroughDesc',
  image: 'mode.imageDesc',
}
const MODE_LABEL_KEYS: Record<FocusMode, TranslationKey> = {
  flash: 'mode.flash',
  balanced: 'mode.balanced',
  thorough: 'mode.thorough',
  image: 'mode.image',
}
const CATEGORY_LABEL_KEYS: Record<SearchCategory, TranslationKey> = {
  news: 'category.news',
  science: 'category.science',
  discussions: 'category.discussions',
  tech: 'category.tech',
}

export function ChatInput({ models = [], modelId = '', defaultModel, onModelChange, attachmentMaxChars, onSubmit, onCancel, disabled, focusMode, onFocusModeChange, searchCategories, onSearchCategoriesChange, collections, selectedCollections, onCollectionsChange, collectionMode = 'auto', onCollectionModeChange, spaceResources = 0, exploreWeb = false, onExploreWebChange, exploreNotes = false, onExploreNotesChange, seed, recipe, onRecipeChange, scopedDocument = null, onScopedDocumentChange, notesAvailable = false, notesFirst = false, onNotesFirstChange, suggestionsEnabled, lockedSpace = false, chatLocked = false, hasHistory = false, related = [], onRelatedSelect, spaceId, onAddedToLibrary }: Props) {
  const t = useT()
  const confirm = useConfirm()
  const [value, setValue] = useState('')
  // Keyed on `n`, so the same text can be put in twice.
  useEffect(() => { if (seed) setValue(seed.text) }, [seed?.n])
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [extractStatus, setExtractStatus] = useState<'idle' | 'loading' | 'error'>('idle')
  const [extractError, setExtractError] = useState('')
  const [libraryNotice, setLibraryNotice] = useState('')
  const [pickingNote, setPickingNote] = useState(false)
  const [showTemplates, setShowTemplates] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [visibleDesc, setVisibleDesc] = useState<TranslationKey | null>(null)
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [suggestions, setSuggestions] = useState<string[]>([])
  const fileRef = useRef<HTMLInputElement>(null)
  const descTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const suggestTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Bumped on every fetch request and on submit, so a debounced or in-flight suggestion fetch
  // whose turn has passed can't repopulate the list after the user has sent the query.
  const suggestReqRef = useRef(0)
  // Aborted along with the bump, so a stale request stops occupying the model instead of running
  // to its timeout — on a one-request-at-a-time local model it would delay the real answer.
  const suggestAbortRef = useRef<AbortController | null>(null)

  /** Drops any pending or in-flight suggestion fetch; returns the id for the next one. */
  function cancelSuggestion(): number {
    if (suggestTimerRef.current) clearTimeout(suggestTimerRef.current)
    suggestAbortRef.current?.abort()
    suggestAbortRef.current = null
    return ++suggestReqRef.current
  }

  // A run can also start from a follow-up chip, which bypasses handleSubmit.
  useEffect(() => { if (disabled) cancelSuggestion() }, [disabled])

  function handleModeChange(m: FocusMode) {
    onFocusModeChange(m)
    if (descTimerRef.current) clearTimeout(descTimerRef.current)
    setVisibleDesc(MODE_DESCRIPTION_KEYS[m])
    descTimerRef.current = setTimeout(() => setVisibleDesc(null), 2500)
  }

  const pickedCloud = models.find(m => m.id === modelId && m.kind === 'cloud')
  const isFlash = focusMode === 'flash'
  const isOverLimit = isFlash && value.length > FLASH_MAX

  // Categories narrow a web search, so they are offered only where one happens; collections are
  // local and offered everywhere. Either alone is enough to show the picker, which then renders
  // whichever groups apply — the trigger names what is currently in force.
  const categoriesAvailable = !lockedSpace && (focusMode === 'balanced' || focusMode === 'thorough')
  const notesOffered = notesAvailable && focusMode !== 'image' && !!onNotesFirstChange
  // A scoped document is read like a space's resources: the read mode applies with no collection picked.
  const spaceReadable = (spaceResources > 0 || !!scopedDocument) && focusMode !== 'image'
  const readMode = shownReadMode(collectionMode, selectedCollections.length > 0 || !!scopedDocument)
  const sourcesPicker = categoriesAvailable || collections.length > 0 || notesOffered || spaceReadable
  const sourcesActive = searchCategories.length > 0 || selectedCollections.length > 0 || (notesOffered && notesFirst)
  const pickedNames = [
    ...(notesOffered && notesFirst ? [t('notesFirst.label')] : []),
    ...(categoriesAvailable && searchCategories.length > 0 ? [searchCategories.map(c => t(CATEGORY_LABEL_KEYS[c])).join('+')] : []),
    ...collections.filter(c => selectedCollections.includes(c.id)).map(c => c.name),
    ...(focusMode !== 'image' && (selectedCollections.length > 0 ? readMode !== 'auto' : spaceReadable && readMode !== 'excerpts') ? [t(COLLECTION_MODE_LABEL_KEYS[readMode])] : []),
    ...(focusMode !== 'image' && readMode === 'explore' && exploreWeb && !lockedSpace ? [t('collection.exploreWeb')] : []),
    ...(focusMode !== 'image' && readMode === 'explore' && exploreNotes ? [t('collection.exploreNotes')] : []),
  ]
  // "All" is a statement about categories only, and unqualified it reads as "everything" once
  // collections share the button — no collection is picked by default.
  const sourcesLabel = pickedNames.length > 0
    ? pickedNames.join(' · ')
    : categoriesAvailable
      ? t(collections.length > 0 ? 'category.allCategories' : 'category.all')
      : t('collection.plural')

  function handleSuggestionFetch(text: string) {
    const reqId = cancelSuggestion()
    // While an answer is being generated the model is busy with it; a suggestion would only queue.
    if (!suggestionsEnabled || disabled || focusMode === 'flash' || text.trim().length < 8) {
      setSuggestions([])
      return
    }
    suggestTimerRef.current = setTimeout(async () => {
      const ctrl = new AbortController()
      suggestAbortRef.current = ctrl
      try {
        const results = await fetchSuggestions(text.trim(), ctrl.signal)
        if (suggestReqRef.current === reqId) setSuggestions(results)
      } catch { if (suggestReqRef.current === reqId) setSuggestions([]) }
    }, 500)
  }

  /** Asks before something confidential locks the chat for good; true when the chat is or will be
   *  locked anyway, or the user agrees. */
  async function confirmLock(name: string): Promise<boolean> {
    const willLock = chatLocked
      || collections.some(c => c.offline && selectedCollections.includes(c.id))
      || attachments.some(a => a.confidential)
    if (willLock) return true
    const agreed = await confirm({
      message: t(hasHistory ? 'chat.lockConfirmExisting' : 'chat.lockConfirmNew', { name }),
      confirmLabel: t('chat.lockConfirmAction'),
    })
    return agreed
  }

  async function pickCollections(ids: string[]) {
    const added = collections.find(c => c.offline && ids.includes(c.id) && !selectedCollections.includes(c.id))
    if (added && !await confirmLock(added.name)) return
    onCollectionsChange(ids)
  }

  /** Takes on a recipe's chip and the settings it names; a collection since deleted is dropped. */
  async function applyRecipe(r: CustomTemplate) {
    onRecipeChange?.(r)
    const { collectionIds, collectionMode: readMode, exploreWeb: web } = r.settings
    const ids = collectionIds?.filter(id => collections.some(c => c.id === id))
    if (ids?.length) await pickCollections(ids)
    if (readMode) onCollectionModeChange?.(readMode)
    if (web !== undefined) onExploreWebChange?.(web)
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const text = value.trim()
    if ((!text && attachments.length === 0) || disabled || isOverLimit) return

    let fullText = text
    for (const att of attachments) {
      fullText += `\n\n---\n[${att.filename}]\n${att.content}`
    }

    const resourceIds = attachments.flatMap(att => att.resourceId ? [att.resourceId] : [])
    onSubmit(fullText, resourceIds.length ? resourceIds : undefined)
    setValue('')
    setAttachments([])
    // The query is sent: any suggestion for how to phrase it is now obsolete. Cancel a pending
    // debounce and abort an in-flight fetch so neither can repopulate the list afterwards.
    cancelSuggestion()
    setSuggestions([])
  }

  function handleKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSubmit(e as unknown as FormEvent)
    }
  }

  async function attachNote(id: string) {
    setPickingNote(false)
    setExtractStatus('loading')
    setExtractError('')
    try {
      const note = await fetchNoteText(id)
      if (note.confidential && !await confirmLock(note.filename)) { setExtractStatus('idle'); return }
      setAttachments(prev => [...prev, { ...note, resourceId: id }])
      setExtractStatus('idle')
    } catch (err: unknown) {
      setExtractStatus('error')
      setExtractError(err instanceof Error ? err.message : t('input.readFileFailed'))
      setTimeout(() => setExtractStatus('idle'), 4000)
    }
  }

  /** Swaps a cut-short attachment for the whole document in the library, where questions find the
   *  relevant parts. Not offered in a locked space: the library is reachable from every chat. */
  async function moveToLibrary(index: number) {
    const att = attachments[index]
    if (!att?.file) return
    setExtractStatus('loading')
    setExtractError('')
    try {
      const { fileId } = await uploadFile(att.file)
      if (spaceId) await tagFileToSpace(spaceId, fileId)
      setAttachments(prev => prev.filter((_, j) => j !== index))
      setLibraryNotice(t('input.addedToLibrary', { filename: att.filename }))
      setExtractStatus('idle')
      onAddedToLibrary?.()
    } catch (err: unknown) {
      setExtractStatus('error')
      setExtractError(err instanceof Error ? err.message : t('input.readFileFailed'))
      setTimeout(() => setExtractStatus('idle'), 4000)
    }
  }

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setExtractStatus('loading')
    setExtractError('')
    try {
      const att = await extractFileForContext(file)
      setAttachments(prev => [...prev, { ...att, file }])
      setExtractStatus('idle')
    } catch (err: unknown) {
      setExtractStatus('error')
      setExtractError(err instanceof Error ? err.message : t('input.readFileFailed'))
      setTimeout(() => setExtractStatus('idle'), 4000)
    } finally {
      e.target.value = ''
    }
  }

  return (
    <form onSubmit={handleSubmit} className="relative flex flex-col border-t border-gray-800">
      <button
        type="button"
        onClick={() => setCollapsed(v => !v)}
        className="flex justify-center py-1 text-gray-700 hover:text-gray-400 transition-colors"
        aria-label={t(collapsed ? 'input.expand' : 'input.collapse')}
      >
        {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {/* max-h is the transition target, not a layout budget — it must clear the tallest case
          (follow-up chips wrapping to several lines on a phone) or overflow-hidden clips it. */}
      <div className={`overflow-hidden transition-all duration-300 flex flex-col gap-2 px-4 ${collapsed ? 'max-h-0' : 'max-h-[34rem] pb-4'}`}>
      {showTemplates && (
        <TemplateSelector
          onSelect={(text, mode, whole, picked) => {
            setValue(text)
            onFocusModeChange(mode)
            setShowTemplates(false)
            // Opened too, so the collection to read is picked where the switch is.
            if (whole && onCollectionModeChange) { onCollectionModeChange('whole'); setSourcesOpen(true) }
            if (picked) applyRecipe(picked)
          }}
          onClose={() => setShowTemplates(false)}
        />
      )}
      <div className={`overflow-hidden text-xs text-gray-500 flex items-center transition-all duration-500 ${visibleDesc ? 'max-h-7 opacity-100' : 'max-h-0 opacity-0'}`}>
        {visibleDesc && t(visibleDesc)}
      </div>
      {/* Wraps rather than a fixed second row: the sources button carries the picked names, so its
          width is content, not layout. On a phone it drops below the modes; on a wide screen the
          row stays one line. */}
      <div className="flex items-center gap-2 gap-y-1.5 text-xs flex-wrap">
        {/* One bordered group, because the modes are a choice of one — which is what separates them
            from the sources button beside them, a choice of many. Inactive modes are transparent so
            the container carries the grouping rather than four grey blocks. */}
        <div className="flex items-center gap-0.5 rounded-lg border border-gray-800 bg-gray-900/70 p-0.5">
        {(['flash', 'balanced', 'thorough', 'image'] as const).map(m => {
          // Image generation sends the prompt to the diffusion server, which is egress like any
          // other, so a locked space refuses it. Disabled rather than hidden to keep the row stable.
          const blocked = lockedSpace && m === 'image'
          return (
            <button
              key={m}
              type="button"
              disabled={blocked}
              onClick={() => handleModeChange(m)}
              title={blocked ? t('mode.blockedLocked') : undefined}
              className={`px-2 py-1 rounded-md capitalize ${focusMode === m ? 'bg-blue-600 text-white' : blocked ? 'text-gray-600 cursor-not-allowed' : 'text-gray-400 hover:bg-gray-800 hover:text-gray-200'}`}
            >
              {t(MODE_LABEL_KEYS[m])}
            </button>
          )
        })}
        </div>
        {onModelChange && <ModelPicker models={models} value={modelId} onChange={onModelChange} defaultModel={defaultModel} />}
        <span className="flex-1" />
        {isFlash && (
          <span className={isOverLimit ? 'text-red-400' : 'text-gray-500'} title={t('input.flashLimit', { max: FLASH_MAX })}>
            {isOverLimit && `${t('input.flashTooLong')} `}{value.length}/{FLASH_MAX}
          </span>
        )}
        {sourcesPicker && (
          <button
            type="button"
            onClick={() => setSourcesOpen(o => !o)}
            className={`flex items-center gap-1 px-2 py-1 rounded text-xs min-w-0 max-w-[16rem] ${sourcesActive ? 'bg-indigo-700 text-white' : 'bg-gray-800 text-gray-400 hover:bg-gray-700'}`}
          >
            <span className="truncate">{sourcesLabel}</span>
            <span className="opacity-60 shrink-0">{sourcesOpen ? '▴' : '▾'}</span>
          </button>
        )}
      </div>
      {/* Visible, not only a tooltip: a phone never shows a title, and this is what leaves the network. */}
      {pickedCloud && <p className="text-xs text-amber-400">{t('model.cloudNote', { provider: pickedCloud.providerLabel })}</p>}
      {/* One expander, two groups: where the answer may look. Categories narrow the web search;
          collections add the user's own resources. Both are picked per request, not stored on the
          chat, so they belong beside the research mode rather than in the space. */}
      {sourcesPicker && sourcesOpen && (
        <div className="flex flex-col gap-1.5">
          {categoriesAvailable && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs text-gray-500 mr-0.5">{t('category.group')}</span>
              {SEARCH_CATEGORIES.map(cat => (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={searchCategories.includes(cat)}
                  onClick={() => {
                    const next = searchCategories.includes(cat)
                      ? searchCategories.filter(c => c !== cat)
                      : [...searchCategories, cat]
                    onSearchCategoriesChange(next)
                  }}
                  className={`px-2 py-0.5 rounded capitalize text-xs ${searchCategories.includes(cat) ? 'bg-indigo-600 text-white' : 'bg-gray-700 text-gray-400 hover:bg-gray-600 hover:text-gray-200'}`}
                >
                  {t(CATEGORY_LABEL_KEYS[cat])}
                </button>
              ))}
            </div>
          )}
          {notesOffered && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs text-gray-500 mr-0.5">{t('notesFirst.group')}</span>
              <button
                type="button"
                aria-pressed={notesFirst}
                title={t('notesFirst.title')}
                onClick={() => onNotesFirstChange?.(!notesFirst)}
                className={`px-2 py-0.5 rounded text-xs ${notesFirst ? 'bg-emerald-700 text-white' : 'bg-gray-700 text-gray-400 hover:bg-gray-600 hover:text-gray-200'}`}
              >
                {t('notesFirst.label')}
              </button>
            </div>
          )}
          {(collections.length > 0 || spaceReadable) && (
            <CollectionsGroup
              collections={collections}
              selected={selectedCollections}
              onChange={pickCollections}
              spaceReadable={spaceReadable}
              web={!lockedSpace && onExploreWebChange ? { on: exploreWeb, onChange: onExploreWebChange } : undefined}
              notes={onExploreNotesChange ? { on: exploreNotes, onChange: onExploreNotesChange } : undefined}
              mode={focusMode !== 'image' ? readMode : undefined}
              onModeChange={onCollectionModeChange}
            />
          )}
        </div>
      )}
      {related.length > 0 && !disabled && (
        <div className="flex flex-wrap gap-1.5">
          {related.map((q, i) => (
            <button
              key={i}
              type="button"
              onClick={() => onRelatedSelect?.(q)}
              className="rounded-full border border-gray-700 bg-gray-800/60 px-2.5 py-1 text-xs text-left text-gray-300 hover:border-gray-600 hover:text-gray-100"
            >
              {q}
            </button>
          ))}
        </div>
      )}
      {libraryNotice && (
        <div className="flex items-center gap-2 text-xs text-emerald-400">
          <Library size={12} className="shrink-0" /> <span>{libraryNotice}</span>
          <button type="button" onClick={() => setLibraryNotice('')} aria-label={t('common.close')} className="text-gray-500 hover:text-gray-300"><X size={11} /></button>
        </div>
      )}
      {suggestions.length > 0 && (
        <div className="flex items-center gap-1.5 flex-wrap">
          {suggestions.map((s, i) => (
            <button
              key={i}
              type="button"
              onClick={() => { setValue(s); setSuggestions([]) }}
              title={s}
              className="px-2 py-0.5 rounded-full text-xs bg-gray-700 text-gray-300 hover:bg-gray-600 hover:text-gray-50 border border-gray-600 truncate max-w-60"
            >
              {s}
            </button>
          ))}
        </div>
      )}
      {recipe && <RecipeChip recipe={recipe} onRemove={() => onRecipeChange?.(null)} />}
      {scopedDocument && <DocumentChip title={scopedDocument.title} onRemove={() => onScopedDocumentChange?.(null)} />}
      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {attachments.map((att, i) => { const cut = attachmentCut(att, attachmentMaxChars); return (
            <div key={i} className="flex flex-wrap items-center gap-1 px-2 py-1 rounded bg-gray-700 text-xs text-gray-200">
              <Paperclip size={10} className="shrink-0 text-gray-400" />
              <span className="truncate max-w-40">{att.filename}</span>
              {cut && (
                <span className="text-amber-400" title={t('input.truncatedTitle')}>
                  {t('input.truncated', cut)}
                </span>
              )}
              {cut && att.file && !lockedSpace && (
                <button type="button" onClick={() => moveToLibrary(i)} disabled={extractStatus === 'loading'}
                  className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-gray-600 text-gray-100 hover:bg-gray-500 disabled:opacity-50">
                  <Library size={10} /> {t('input.toLibrary')}
                </button>
              )}
              <button
                type="button"
                onClick={() => setAttachments(prev => prev.filter((_, j) => j !== i))}
                className="text-gray-400 hover:text-gray-50 ml-0.5"
              >
                <X size={10} />
              </button>
            </div>
          ) })}
        </div>
      )}
      {extractStatus === 'loading' && (
        <div className="text-xs text-gray-400 animate-pulse">{t('input.readingFile')}</div>
      )}
      {extractStatus === 'error' && (
        <div className="text-xs text-red-400">{extractError}</div>
      )}
      <div className="flex gap-2">
        <textarea
          className="flex-1 resize-none rounded bg-gray-900 border border-gray-700 p-2 text-sm focus:outline-none focus:border-blue-500"
          rows={3}
          value={value}
          onChange={e => { setValue(e.target.value); handleSuggestionFetch(e.target.value) }}
          onKeyDown={handleKey}
          placeholder={t('input.placeholder')}
          aria-label={t('input.label')}
          disabled={disabled}
        />
        {/* 2×2 rather than a column of four: stacked, these ran far taller than the three-row
            textarea beside them and that height was pure margin on a phone. Send sits bottom-right,
            where it is reached last and hardest to hit by accident. */}
        <div className="grid grid-cols-2 gap-2 content-start">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={isFlash || extractStatus === 'loading'}
            className="p-2 rounded bg-gray-800 hover:bg-gray-700 disabled:opacity-50"
            title={t(isFlash ? 'input.attachBlockedFlash' : 'input.attachTitle')}
            aria-label={t(isFlash ? 'input.attachBlockedFlashLabel' : 'input.attach')}
          >
            <Paperclip size={16} className={extractStatus === 'loading' ? 'animate-pulse' : ''} />
          </button>
          <button
            type="button"
            onClick={() => setShowTemplates(v => !v)}
            className={`p-2 rounded ${showTemplates ? 'bg-blue-700 hover:bg-blue-600' : 'bg-gray-800 hover:bg-gray-700'}`}
            title={t('input.templateTitle')}
            aria-label={t('input.templates')}
          >
            <LayoutGrid size={16} />
          </button>
          <button
            type="button"
            onClick={() => setPickingNote(true)}
            disabled={isFlash || extractStatus === 'loading'}
            className="p-2 rounded bg-gray-800 hover:bg-gray-700 disabled:opacity-50"
            title={t(isFlash ? 'input.attachBlockedFlash' : 'note.attach')}
            aria-label={t(isFlash ? 'input.attachBlockedFlashLabel' : 'note.attach')}
          >
            <NotebookPen size={16} />
          </button>
          {disabled && onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              className="p-2 rounded bg-red-700 hover:bg-red-600"
              title={t('input.stop')}
              aria-label={t('input.stop')}
            >
              <Square size={16} />
            </button>
          ) : (
            <button
              type="submit"
              disabled={disabled || (!value.trim() && attachments.length === 0) || isOverLimit}
              className="p-2 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-50"
              aria-label={t('input.send')}
            >
              <Send size={16} />
            </button>
          )}
        </div>
        <input ref={fileRef} type="file" className="hidden" onChange={handleFile} />
      </div>
      </div>
      {/* Outside the collapsible block, so it stays visible and does not eat into that block's
          max-height budget. A session restored from a cookie or the PWA never passes the login
          screen, so this is the only AI notice such a user sees. */}
      <p className="pb-1 text-center text-[11px] text-gray-600">{t(AI_SYSTEM_NOTICE_SHORT)}</p>
      {pickingNote && <NotePicker onPick={attachNote} onClose={() => setPickingNote(false)} />}
    </form>
  )
}

/** Picks a note to inject in full into the next message.
 *
 *  Notes only: a file's text is stored as overlapping chunks, so attaching one would repeat passages
 *  — the paperclip already covers sending a document whole. */
function NotePicker({ onPick, onClose }: { onPick: (id: string) => void; onClose: () => void }) {
  const t = useT()
  const [notes, setNotes] = useState<Resource[] | null>(null)

  useEffect(() => {
    fetchFiles()
      .then(rs => setNotes(rs.filter(r => r.kind === 'note')))
      .catch(() => setNotes([]))
  }, [])

  return (
    <Modal title={t('note.attach')} onClose={onClose}>
      {notes === null && <p className="text-sm text-gray-500">{t('common.loading')}</p>}
      {notes?.length === 0 && <p className="text-sm text-gray-500">{t('note.attachEmpty')}</p>}
      <div className="flex flex-col gap-1.5">
        {notes?.map(note => (
          <button
            key={note.id}
            type="button"
            onClick={() => onPick(note.id)}
            className="text-left px-3 py-2 rounded bg-gray-800 hover:bg-gray-700"
          >
            <div className="text-sm text-gray-100 truncate">{note.filename}</div>
            {note.summary && <div className="text-xs text-gray-500 line-clamp-1">{note.summary}</div>}
          </button>
        ))}
      </div>
    </Modal>
  )
}

/** The active recipe. Warns, without blocking, when an instruction note is one nobody has reviewed:
 *  a model-written style guide steers every answer of the chat. */
function RecipeChip({ recipe, onRemove }: { recipe: CustomTemplate; onRemove: () => void }) {
  const t = useT()
  const unreviewed = recipe.instructions.some(n => n.trust === 'unreviewed' || n.trust === 'unknown')
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <span className="inline-flex items-center gap-1 max-w-full px-2 py-1 rounded bg-teal-900 text-teal-100">
        <BookMarked size={12} className="shrink-0" />
        <span className="truncate">{t('recipe.chip', { name: recipe.name })}</span>
        <button type="button" onClick={onRemove} aria-label={t('recipe.chipRemove')} className="shrink-0 text-teal-300 hover:text-white ml-0.5"><X size={12} /></button>
      </span>
      {unreviewed && <span className="text-amber-300">{t('recipe.unreviewed')}</span>}
    </div>
  )
}

/** The one document this chat reads, from "Save notes from this document". */
function DocumentChip({ title, onRemove }: { title: string; onRemove: () => void }) {
  const t = useT()
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <span className="inline-flex items-center gap-1 max-w-full px-2 py-1 rounded bg-emerald-900 text-emerald-100">
        <FileText size={12} className="shrink-0" />
        <span className="truncate">{t('chat.documentChip', { name: title })}</span>
        <button type="button" onClick={onRemove} aria-label={t('chat.documentRemove')} className="shrink-0 text-emerald-300 hover:text-white ml-0.5"><X size={12} /></button>
      </span>
    </div>
  )
}

/** The mode as shown: with nothing picked only a space's resources are read, and there Auto is
 *  excerpts — choosing per message would cost a call on every one (the server does the same). */
function shownReadMode(mode: CollectionMode, picked: boolean): CollectionMode {
  return !picked && mode === 'auto' ? 'excerpts' : mode
}

/** The collection chips, and once one is picked — or in a space chat, always — how to read them.
 *  `mode` is undefined where the choice does not apply (image mode). The chosen mode's description is
 *  shown, not only in a tooltip: a phone never shows a title. */
function CollectionsGroup({ collections, selected, onChange, spaceReadable, web, notes, mode, onModeChange }: {
  collections: Array<{ id: string; name: string; offline?: boolean }>
  selected: string[]
  onChange: (ids: string[]) => void
  spaceReadable: boolean
  /** The Explore web opt-in; undefined where it is not offered (a locked turn). */
  web?: { on: boolean; onChange: (on: boolean) => void }
  /** The Explore note-saving opt-in. */
  notes?: { on: boolean; onChange: (on: boolean) => void }
  mode?: CollectionMode
  onModeChange?: (mode: CollectionMode) => void
}) {
  const t = useT()
  const picked = selected.length > 0
  return (
    <div className="flex flex-col gap-1.5">
      {collections.length > 0 && <div className="flex items-center gap-1.5 flex-wrap">
        <span className="text-xs text-gray-500 mr-0.5">{t('collection.plural')}</span>
        {collections.map(collection => {
          const on = selected.includes(collection.id)
          return (
            <button
              key={collection.id}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(on ? selected.filter(id => id !== collection.id) : [...selected, collection.id])}
              title={collection.offline ? t('collection.confidentialChipTitle') : undefined}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs ${on ? 'bg-amber-700 text-white' : 'bg-gray-700 text-gray-400 hover:bg-gray-600 hover:text-gray-200'}`}
            >
              {collection.offline && <EyeOff size={10} aria-label={t('resource.confidential')} />}
              {collection.name}
            </button>
          )
        })}
      </div>}
      {(picked || spaceReadable) && mode !== undefined && onModeChange && (
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-1 flex-wrap" role="radiogroup" aria-label={t(picked ? 'collection.modeGroup' : 'collection.modeGroupSpace')}>
            <span className="text-xs text-gray-500 mr-0.5">{t(picked ? 'collection.modeGroup' : 'collection.modeGroupSpace')}</span>
            {COLLECTION_MODES.filter(m => picked || m !== 'auto').map(m => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                onClick={() => onModeChange(m)}
                className={`px-2 py-0.5 rounded text-xs ${mode === m ? 'bg-amber-700 text-white' : 'bg-gray-700 text-gray-400 hover:bg-gray-600 hover:text-gray-200'}`}
              >
                {t(COLLECTION_MODE_LABEL_KEYS[m])}
              </button>
            ))}
            {/* Beside the chips rather than a row of its own: it qualifies Explore, and the mode's
                description below says what it does. */}
            {mode === 'explore' && web && (
              <label className="ml-1 inline-flex items-center gap-1 text-xs text-gray-400 cursor-pointer" title={t('collection.exploreWebDesc')}>
                <input type="checkbox" checked={web.on} onChange={e => web.onChange(e.target.checked)} className="accent-amber-600 cursor-pointer" />
                {t('collection.exploreWeb')}
              </label>
            )}
            {mode === 'explore' && notes && (
              <label className="ml-1 inline-flex items-center gap-1 text-xs text-gray-400 cursor-pointer" title={t('collection.exploreNotesDesc')}>
                <input type="checkbox" checked={notes.on} onChange={e => notes.onChange(e.target.checked)} className="accent-amber-600 cursor-pointer" />
                {t('collection.exploreNotes')}
              </label>
            )}
          </div>
          <p className="text-xs text-gray-500">{t(COLLECTION_MODE_DESC_KEYS[mode])} <GuideLink topic="collectionModes" /></p>

        </div>
      )}
    </div>
  )
}
