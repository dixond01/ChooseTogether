// Tag filter state and matching (components/TagFilter is the UI).

export type TagFilterState = { ids: string[]; mode: 'any' | 'all'; noCategory: boolean }
export const EMPTY_TAG_FILTER: TagFilterState = { ids: [], mode: 'any', noCategory: false }

export const tagFilterCount = (f: TagFilterState) => f.ids.length + (f.noCategory ? 1 : 0)

// tagIds: every tag on the act; categoryIds: its category tags.
export function matchesTags(f: TagFilterState, tagIds: string[], categoryIds: string[]) {
  if (tagFilterCount(f) === 0) return true
  if (f.noCategory && categoryIds.length === 0) return true
  if (f.ids.length === 0) return false
  return f.mode === 'any' ? f.ids.some((t) => tagIds.includes(t)) : f.ids.every((t) => tagIds.includes(t))
}
