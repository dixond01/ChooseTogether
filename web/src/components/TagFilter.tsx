// Tag filter for the Submissions and Results lists: pick one or more tags and
// show acts with any (or all) of them. "No Category" finds acts without a
// category tag (e.g. ones submitted before the category field existed).

import type { TagFilterState } from '../lib/tagFilter'

export default function TagFilter({ tags, categoryIds, value, onChange, showNoCategory }: {
  tags: { id: string; name: string }[]
  // The project's category tags, listed first with a marker.
  categoryIds: string[]
  value: TagFilterState
  onChange: (f: TagFilterState) => void
  showNoCategory: boolean
}) {
  const ordered = [...tags].sort(
    (a, b) => Number(categoryIds.includes(b.id)) - Number(categoryIds.includes(a.id)) || a.name.localeCompare(b.name),
  )
  const toggle = (id: string) =>
    onChange({ ...value, ids: value.ids.includes(id) ? value.ids.filter((x) => x !== id) : [...value.ids, id] })

  return (
    <div className="filter-row">
      <span className="label">Tags</span>
      <div className="tag-filter">
        <div className="chips" role="group" aria-label="Tags">
          {showNoCategory && (
            <button
              type="button"
              className="fchip"
              aria-pressed={value.noCategory}
              onClick={() => onChange({ ...value, noCategory: !value.noCategory })}
            >
              No Category
            </button>
          )}
          {ordered.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`fchip${categoryIds.includes(t.id) ? ' category' : ''}`}
              aria-pressed={value.ids.includes(t.id)}
              onClick={() => toggle(t.id)}
            >
              {t.name}
            </button>
          ))}
        </div>
        {value.ids.length > 1 && (
          <div className="segmented" role="radiogroup" aria-label="Match">
            {([['any', 'Any of These'], ['all', 'All of These']] as const).map(([m, label]) => (
              <button key={m} type="button" role="radio" aria-checked={value.mode === m} onClick={() => onChange({ ...value, mode: m })}>
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
