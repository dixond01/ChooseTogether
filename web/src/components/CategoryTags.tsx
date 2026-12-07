// An act's category tags (spec/review-workflow.md "Review Groups"): from the
// form's category field, or set by a manager. They decide which review groups
// review the act, so reviewers only see them; managers add and remove them,
// which saves right away and may change the act's reviewers.
import { useState } from 'react'
import { supabase } from '../lib/supabase'

type Tag = { id: string; name: string }

export default function CategoryTags({ submissionId, tags, categoryIds, current, canEdit, onSaved }: {
  submissionId: string
  tags: Tag[]
  // The project's category tags.
  categoryIds: string[]
  // The act's category tags.
  current: string[]
  canEdit: boolean
  onSaved: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const name = (id: string) => tags.find((t) => t.id === id)?.name ?? ''
  const available = categoryIds
    .filter((id) => !current.includes(id))
    .sort((a, b) => name(a).localeCompare(name(b)))

  async function save(next: string[]) {
    setSaving(true)
    setError(null)
    const { error } = await supabase.rpc('set_submission_categories', {
      p_submission_id: submissionId,
      p_tag_ids: next,
    })
    setSaving(false)
    if (error) return setError(error.message)
    onSaved()
  }

  if (!canEdit && current.length === 0) return <p className="muted">None.</p>

  return (
    <div className="fields tag-fields">
      {current.length === 0 ? (
        <p className="muted">None.</p>
      ) : (
        <ul className="tags">
          {current.map((id) => (
            <li key={id} className="tag category">
              {name(id)}
              {canEdit && (
                <button type="button" aria-label={`Remove ${name(id)}`} disabled={saving}
                  onClick={() => save(current.filter((x) => x !== id))}>
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && available.length > 0 && (
        <div className="chips add-tags">
          {available.map((id) => (
            <button key={id} type="button" className="add-tag" aria-label={`Add ${name(id)}`} disabled={saving}
              onClick={() => save([...current, id])}>
              <span className="plus" aria-hidden="true">+</span>
              {name(id)}
            </button>
          ))}
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  )
}
