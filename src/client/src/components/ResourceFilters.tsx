import { useState } from 'react'
import { ChevronRight, FileText, Globe, NotebookPen, Search, X } from 'lucide-react'
import { isUnder } from '@shared/tags.ts'
import { deleteTag, renameTag, type Resource } from '../lib/api.ts'
import { useT } from '../lib/i18n.tsx'
import { errorMessage } from '../lib/errors.ts'
import { useConfirm } from '../hooks/useConfirm.ts'

/** Which subset of the library the list is showing. `space` is a space id, or the two pseudo-values
 *  below — the library's grouping is space tagging, so the filter is built from it rather than from
 *  a second organising concept. */
export interface ResourceFilter {
  text: string
  space: string
  /** A tag path; it matches that tag and everything nested under it. */
  tag: string
  /** What still needs organising, opened from Explore: resources without tags, or notes without links. */
  show: '' | 'noTags' | 'unlinked'
  /** One kind of resource only; '' for all. */
  type: '' | ResourceType
}

/** What a resource is to the user: an uploaded file, an ingested web page (a file whose origin is a
 *  URL), or a note. */
export type ResourceType = 'file' | 'web' | 'note'
export const RESOURCE_TYPES: ResourceType[] = ['file', 'web', 'note']

export function resourceType(r: Pick<Resource, 'kind' | 'origin'>): ResourceType {
  if (r.kind === 'note') return 'note'
  return /^https?:\/\//i.test(r.origin ?? '') ? 'web' : 'file'
}

/** Resources ordered by type (files, web pages, notes), then title: a long list reads as groups. */
export const byTypeThenTitle = <T extends Pick<Resource, 'kind' | 'origin' | 'filename'>>(a: T, b: T) =>
  RESOURCE_TYPES.indexOf(resourceType(a)) - RESOURCE_TYPES.indexOf(resourceType(b)) || a.filename.localeCompare(b.filename)

/** The icon for a resource's type, as in the Resources list. */
export function ResourceTypeIcon({ resource, size = 16, className = '' }: { resource: Pick<Resource, 'kind' | 'origin'>; size?: number; className?: string }) {
  const t = useT()
  const type = resourceType(resource)
  const Icon = type === 'note' ? NotebookPen : type === 'web' ? Globe : FileText
  const colour = type === 'note' ? 'text-amber-400' : type === 'web' ? 'text-sky-400' : 'text-gray-500'
  return <Icon size={size} className={`shrink-0 ${colour} ${className}`} aria-label={t(TYPE_LABEL_KEYS[type])} />
}

/** Chip colours by filter axis, the same in the filter bar and on each row: spaces indigo, tags
 *  green, types sky (the web-page icon's colour). */
export const CHIP_TONES = {
  space: {
    idle: 'bg-indigo-950 text-indigo-300 border-indigo-900 hover:border-indigo-700',
    active: 'bg-indigo-700 text-white border-indigo-500',
  },
  tag: {
    idle: 'bg-emerald-950 text-emerald-300 border-emerald-900 hover:border-emerald-700',
    active: 'bg-emerald-700 text-white border-emerald-500',
  },
  type: {
    idle: 'bg-sky-950 text-sky-300 border-sky-900 hover:border-sky-700',
    active: 'bg-sky-700 text-white border-sky-500',
  },
} as const

export const ALL_SPACES = ''
export const UNTAGGED = '\x00untagged'

export const EMPTY_FILTER: ResourceFilter = { text: '', space: ALL_SPACES, tag: '', show: '', type: '' }

export const isFiltered = (f: ResourceFilter) =>
  f.text.trim() !== '' || f.space !== ALL_SPACES || f.tag !== '' || f.show !== '' || f.type !== ''

/** Chips toggle: clicking the one that applied a filter is the obvious way back out of it, and the
 *  affordance a user reaches for first. Defined here rather than inline at the two call sites so
 *  both axes behave identically and the tests cover what actually ships. */
export const toggleTag = (f: ResourceFilter, tag: string): ResourceFilter =>
  ({ ...f, tag: f.tag === tag ? '' : tag })

export const toggleSpace = (f: ResourceFilter, id: string): ResourceFilter =>
  ({ ...f, space: f.space === id ? ALL_SPACES : id })

/** Filename, summary, tags and topics — what a user would recall about a resource. Content is
 *  deliberately not searched here: that is what the model's semantic search over excerpts is for,
 *  and a substring match against every chunk would return hits the list cannot explain. */
export function matchesFilter(resource: Resource, filter: ResourceFilter): boolean {
  const text = filter.text.trim().toLowerCase()
  if (text) {
    const haystack = [resource.filename, resource.summary ?? '', ...resource.tags, ...resource.topics].join(' ').toLowerCase()
    if (!haystack.includes(text)) return false
  }
  if (filter.tag && !resource.tags.some(tag => isUnder(tag, filter.tag))) return false
  if (filter.type && resourceType(resource) !== filter.type) return false
  if (filter.show === 'noTags' && resource.tags.length > 0) return false
  if (filter.show === 'unlinked' && (resource.kind !== 'note' || resource.linkCount > 0)) return false
  if (filter.space === UNTAGGED) return resource.spaces.length === 0
  if (filter.space !== ALL_SPACES) return resource.spaces.some(s => s.id === filter.space)
  return true
}

/** The tags one level below `parent` ('' for the top level), each counted by how many resources
 *  carry it or anything under it — so `ml` counts a resource tagged only `ml/rag`. */
export function tagLevel(resources: Resource[], parent: string): Array<{ path: string; count: number }> {
  const depth = parent ? parent.split('/').length + 1 : 1
  const counts = new Map<string, number>()
  for (const r of resources) {
    const here = new Set(r.tags
      .filter(tag => !parent || (tag !== parent && isUnder(tag, parent)))
      .map(tag => tag.split('/').slice(0, depth).join('/')))
    for (const path of here) counts.set(path, (counts.get(path) ?? 0) + 1)
  }
  return [...counts].map(([path, count]) => ({ path, count })).sort((a, b) => a.path.localeCompare(b.path))
}

interface Props {
  resources: Resource[]
  filter: ResourceFilter
  onChange: (filter: ResourceFilter) => void
  /** How many resources survive the filter, so an empty result is obviously a filter and not a bug. */
  shown: number
  /** A tag was renamed or deleted; the parent reloads the list. */
  onTagsChanged: () => void
}

export function ResourceFilters({ resources, filter, onChange, shown, onTagsChanged }: Props) {
  const t = useT()

  // Counted from every resource rather than the filtered set: a chip that showed 0 the moment you
  // picked another one would be unusable for switching between spaces.
  const counts = new Map<string, number>()
  for (const r of resources) for (const space of r.spaces) counts.set(space.id, (counts.get(space.id) ?? 0) + 1)
  const spaceNames = new Map(resources.flatMap(r => r.spaces.map(s => [s.id, s.name] as const)))
  const untagged = resources.filter(r => r.spaces.length === 0).length

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
        <input
          type="search"
          value={filter.text}
          onChange={e => onChange({ ...filter, text: e.target.value })}
          placeholder={t('files.filterPlaceholder')}
          aria-label={t('files.filterPlaceholder')}
          className="w-full text-sm bg-gray-800 border border-gray-700 rounded pl-9 pr-3 py-1.5 text-gray-100 focus:outline-none focus:border-blue-500"
        />
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-gray-500">{t('nav.workspaces')}:</span>
        <FilterChip active={filter.space === ALL_SPACES} onClick={() => onChange({ ...filter, space: ALL_SPACES })}>
          {t('files.filterAll', { count: resources.length })}
        </FilterChip>
        {[...counts].map(([id, count]) => (
          <FilterChip key={id} active={filter.space === id} onClick={() => onChange({ ...filter, space: id })}>
            {spaceNames.get(id)} {count}
          </FilterChip>
        ))}
        {untagged > 0 && (
          <FilterChip active={filter.space === UNTAGGED} onClick={() => onChange({ ...filter, space: UNTAGGED })}>
            {t('files.filterUntagged')} {untagged}
          </FilterChip>
        )}
      </div>

      <TypeChips resources={resources} type={filter.type} onChange={type => onChange({ ...filter, type })} />

      <TagLevels resources={resources} filter={filter} onChange={onChange} onTagsChanged={onTagsChanged} />

      {filter.show && (
        <div className="flex flex-wrap items-center gap-1.5">
          <FilterChip active onClick={() => onChange({ ...filter, show: '' })} tone="tag">
            {t(filter.show === 'noTags' ? 'explore.untagged' : 'explore.unlinked')}<X size={11} className="inline align-[-1px] ml-0.5" />
          </FilterChip>
        </div>
      )}

      {isFiltered(filter) && (
        <div className="flex items-center gap-2 text-xs text-gray-500">
          <span>{t('files.filterShowing', { count: shown })}</span>
          <button onClick={() => onChange(EMPTY_FILTER)} className="text-gray-400 hover:text-gray-200 underline">
            {t('files.filterClear')}
          </button>
        </div>
      )}
    </div>
  )
}

const TYPE_LABEL_KEYS = { file: 'resource.type.file', web: 'resource.type.web', note: 'resource.type.note' } as const

/** One chip per kind of resource present, counted from `resources`; the active one clears on a
 *  second click, like the other chips. Shared with the space's tag picker. */
export function TypeChips({ resources, type, onChange }: {
  resources: Array<Pick<Resource, 'kind' | 'origin'>>
  type: '' | ResourceType
  onChange: (type: '' | ResourceType) => void
}) {
  const t = useT()
  const counts = new Map<ResourceType, number>()
  for (const r of resources) counts.set(resourceType(r), (counts.get(resourceType(r)) ?? 0) + 1)
  // One kind alone is not a choice.
  if (counts.size < 2 && !type) return null
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('resource.type.group')}>
      <span className="text-xs text-gray-500">{t('resource.type.group')}:</span>
      {RESOURCE_TYPES.filter(k => counts.has(k) || k === type).map(k => (
        <FilterChip key={k} active={type === k} onClick={() => onChange(type === k ? '' : k)} tone="type">
          {t(TYPE_LABEL_KEYS[k])} {counts.get(k) ?? 0}
        </FilterChip>
      ))}
    </div>
  )
}

function FilterChip({ active, onClick, title, tone = 'space', children }: {
  active: boolean
  onClick: () => void
  title?: string
  tone?: keyof typeof CHIP_TONES
  children: React.ReactNode
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      title={title}
      className={`px-2 py-0.5 rounded-full text-xs border transition-colors ${CHIP_TONES[tone][active ? 'active' : 'idle']}`}
    >
      {children}
    </button>
  )
}

/** The tag axis as a drill-down: the top level, or the picked tag's ancestors, itself and its
 *  children. One row of chips at a time rather than a whole tree, which on a phone would push the
 *  list off screen. The picked tag can be renamed (its subtree moves with it) or deleted. */
function TagLevels({ resources, filter, onChange, onTagsChanged }: Omit<Props, 'shown'>) {
  const t = useT()
  const confirm = useConfirm()
  const [renaming, setRenaming] = useState<string | null>(null)
  const [error, setError] = useState('')
  const selected = filter.tag
  const children = tagLevel(resources, selected)
  if (!selected && children.length === 0) return null

  const ancestors = selected ? selected.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/')) : []
  const pick = (tag: string) => { setRenaming(null); setError(''); onChange({ ...filter, tag }) }

  async function rename(from: string, to: string) {
    setRenaming(null)
    if (!to.trim() || to.trim() === from) return
    try {
      await renameTag(from, to)
      onChange({ ...filter, tag: '' })
      onTagsChanged()
    } catch (err: unknown) { setError(errorMessage(t, err, t('tags.renameFailed'))) }
  }

  async function remove(tag: string) {
    if (!await confirm({ message: t('tags.deleteConfirm', { tag }), confirmLabel: t('tags.delete'), danger: true })) return
    await deleteTag(tag).catch(() => {})
    onChange({ ...filter, tag: '' })
    onTagsChanged()
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-gray-500">{t('tags.filterBy')}:</span>
        {ancestors.map(tag => (
          <span key={tag} className="flex items-center gap-1">
            <FilterChip active={tag === selected} onClick={() => pick(tag === selected ? '' : tag)} tone="tag">
              #{tag.split('/').pop()}{tag === selected && <X size={11} className="inline align-[-1px] ml-0.5" />}
            </FilterChip>
            <ChevronRight size={12} className="text-gray-600" />
          </span>
        ))}
        {children.map(({ path, count }) => (
          <FilterChip key={path} active={false} onClick={() => pick(path)} tone="tag">
            #{selected ? path.slice(selected.length + 1) : path} {count}
          </FilterChip>
        ))}
      </div>
      {selected && (renaming === null ? (
        <div className="flex items-center gap-3 text-xs">
          <button onClick={() => setRenaming(selected)} className="py-1 text-gray-400 hover:text-gray-200 underline">{t('tags.rename')}</button>
          <button onClick={() => remove(selected)} className="py-1 text-gray-400 hover:text-red-300 underline">{t('tags.delete')}</button>
        </div>
      ) : (
        <input
          autoFocus
          defaultValue={selected}
          aria-label={t('tags.renameTo', { tag: selected })}
          placeholder={t('tags.renameTo', { tag: selected })}
          autoCapitalize="none"
          onBlur={e => rename(selected, e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') rename(selected, e.currentTarget.value)
            if (e.key === 'Escape') setRenaming(null)
          }}
          className="text-sm bg-gray-800 border border-emerald-700 rounded px-3 py-1.5 text-gray-100 focus:outline-none"
        />
      ))}
      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  )
}
