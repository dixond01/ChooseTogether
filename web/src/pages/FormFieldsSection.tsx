// Settings → Form Fields: the project's custom fields (Documents/spec/submission-form.md).
// Each field saves on its own. The database protects submitted answers: a
// field's type never changes, options with answers can only grow, and a field
// with answers can only be hidden, not deleted.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { supabase } from '../lib/supabase'
import type { Tables } from '../lib/database.types'
import type { FieldDraft } from '../lib/projectForm'
import { FIELD_TYPES, fieldTypeLabel, hasOptions, hasPlaceholder, type FieldType } from '../lib/formFields'

type Field = Tables<'project_fields'>

export default function FormFieldsSection({ projectId, canEdit }: { projectId: string; canEdit: boolean }) {
  const [fields, setFields] = useState<Field[] | null>(null)
  // A field id, 'new', or null (nothing open).
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tagNames, setTagNames] = useState<string[]>([])

  useEffect(() => {
    supabase
      .from('tags')
      .select('name')
      .eq('project_id', projectId)
      .order('name')
      .then(({ data }) => setTagNames((data ?? []).map((t) => t.name)))
  }, [projectId, fields])

  useEffect(() => {
    supabase
      .from('project_fields')
      .select('*')
      .eq('project_id', projectId)
      .order('position')
      .then(({ data, error }) => {
        if (error) setError(error.message)
        setFields(data ?? [])
      })
  }, [projectId])

  if (!fields) return <p className="muted">Loading…</p>

  async function move(index: number, by: -1 | 1) {
    const next = [...fields!]
    ;[next[index], next[index + by]] = [next[index + by], next[index]]
    const { error } = await supabase.rpc('reorder_project_fields', {
      p_project_id: projectId,
      p_ids: next.map((f) => f.id),
    })
    if (error) return setError(error.message)
    setFields(next.map((f, i) => ({ ...f, position: i + 1 })))
    setError(null)
  }

  async function setHidden(field: Field, hidden: boolean) {
    const { data, error } = await supabase
      .from('project_fields')
      .update({ archived_at: hidden ? new Date().toISOString() : null })
      .eq('id', field.id)
      .select()
      .single()
    if (error) return setError(fieldError(error))
    replace(data)
  }

  async function remove(field: Field) {
    const { error } = await supabase.from('project_fields').delete().eq('id', field.id)
    if (error) {
      setError(error.code === '23503' ? `"${field.label}" already has answers, so it can only be hidden.` : error.message)
      return
    }
    setFields((fs) => fs!.filter((f) => f.id !== field.id))
    setEditing(null)
    setError(null)
  }

  function replace(field: Field) {
    setFields((fs) => fs!.map((f) => (f.id === field.id ? field : f)))
    setError(null)
  }

  return (
    <div className="fields">
      {fields.length === 0 && !canEdit ? (
        <p className="muted">No custom fields yet.</p>
      ) : (
        <ol className="form-fields">
          {fields.map((f, i) => (
            <li key={f.id} className={f.archived_at ? 'is-hidden' : undefined}>
              {editing === f.id ? (
                <FieldEditor
                  field={f}
                  fieldId={f.id}
                  tagNames={tagNames}
                  onSave={async ({ label, required, placeholder, options, hidden_options }) => {
                    // The type (and whether options are tags) can't change once a field is saved.
                    const { data, error } = await supabase
                      .from('project_fields')
                      .update({ label, required, placeholder, options, hidden_options: hidden_options ?? [] })
                      .eq('id', f.id)
                      .select()
                      .single()
                    if (error) return fieldError(error)
                    replace(data)
                    setEditing(null)
                    return null
                  }}
                  onCancel={() => setEditing(null)}
                  onDelete={() => remove(f)}
                />
              ) : (
                <div className="ff-row">
                  {canEdit && (
                    <MoveButtons label={f.label} index={i} count={fields.length} onMove={(by) => move(i, by)} />
                  )}
                  <span className="ff-label">{f.label}</span>
                  <span className="pill">{fieldTypeLabel(f.type)}</span>
                  {f.is_category && <span className="pill">Tags</span>}
                  {f.required && <span className="pill">Required</span>}
                  {f.archived_at && <span className="pill">Hidden</span>}
                  {canEdit && (
                    <span className="team-actions">
                      <button type="button" className="textbtn" onClick={() => setEditing(f.id)}>Edit</button>
                      <button type="button" className="textbtn" onClick={() => setHidden(f, !f.archived_at)}>
                        {f.archived_at ? 'Show on Form' : 'Hide'}
                      </button>
                    </span>
                  )}
                </div>
              )}
            </li>
          ))}
          {canEdit && (
            <AddFieldRow open={editing === 'new'} onOpen={() => setEditing('new')}>
              <FieldEditor
                field={null}
                tagNames={tagNames}
                onSave={async (values) => {
                  // A new field has no answers, so nothing to hide.
                  delete values.hidden_options
                  const { data, error } = await supabase
                    .from('project_fields')
                    .insert({ ...values, project_id: projectId, position: Math.max(0, ...fields.map((f) => f.position)) + 1 })
                    .select()
                    .single()
                  if (error) return fieldError(error)
                  setFields((fs) => [...fs!, data])
                  setEditing(null)
                  setError(null)
                  return null
                }}
                onCancel={() => setEditing(null)}
              />
            </AddFieldRow>
          )}
        </ol>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  )
}

// Database errors a manager can act on, in plain words.
function fieldError(error: { code?: string; message: string }) {
  if (error.code === '23505') return 'Only one field on the form can use tags as options.'
  return error.message
}

// Up/down arrows for reordering. A lone field has nothing to move past, so it
// gets an empty column instead, keeping labels lined up with the Add Field row.
export function MoveButtons({ label, index, count, onMove }: {
  label: string
  index: number
  count: number
  onMove: (by: -1 | 1) => void
}) {
  if (count < 2) return <span className="ff-move" aria-hidden="true" />
  return (
    <span className="ff-move">
      <button type="button" aria-label={`Move ${label} up`} disabled={index === 0} onClick={() => onMove(-1)}>
        <Chevron up />
      </button>
      <button type="button" aria-label={`Move ${label} down`} disabled={index === count - 1} onClick={() => onMove(1)}>
        <Chevron />
      </button>
    </span>
  )
}

// The list's last row: "Add Field", which opens the new-field editor in place.
export function AddFieldRow({ open, onOpen, children, label = 'Add Field' }: {
  open: boolean
  onOpen: () => void
  children?: ReactNode
  label?: string
}) {
  return (
    <li className="ff-add">
      {open ? (
        children
      ) : (
        <button type="button" className="ff-add-btn" onClick={onOpen}>
          <span className="ff-move" aria-hidden="true">
            <svg width="12" height="12" viewBox="0 0 12 12">
              <path d="M6 1 V11 M1 6 H11" fill="none" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </span>
          {label}
        </button>
      )}
    </li>
  )
}

export function Chevron({ up = false }: { up?: boolean }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d={up ? 'M2 8 L6 4 L10 8' : 'M2 4 L6 8 L10 4'} fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

type EditorProps = {
  field: FieldDraft | null // null = new field
  // A saved field's id: its options with answers are locked. New Project's
  // unsaved fields have none.
  fieldId?: string
  // Saves the values (the type only matters for a new field). Returns an error message, or null.
  onSave: (values: FieldDraft) => Promise<string | null>
  onCancel: () => void
  onDelete?: () => void
  // Unsaved fields (New Project) can still change type, so no warning there.
  draft?: boolean
  // The project's tag names, offered as options of a category field.
  tagNames?: string[]
}

const OTHER = 'Other'
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

// Adds or edits one custom field. Settings saves it to the database; New
// Project keeps it in a list until the project is created.
export function FieldEditor({ field, fieldId, onSave, onCancel, onDelete, draft, tagNames = [] }: EditorProps) {
  const [label, setLabel] = useState(field?.label ?? '')
  const [type, setType] = useState<FieldType>(field?.type ?? 'short_text')
  const [required, setRequired] = useState(field?.required ?? false)
  const [placeholder, setPlaceholder] = useState(field?.placeholder ?? '')
  const [isCategory, setIsCategory] = useState(field?.is_category ?? false)
  const [options, setOptions] = useState<string[]>(field?.options ?? ['', ''])
  const [hidden, setHidden] = useState<string[]>(field?.hidden_options ?? [])
  const [newOption, setNewOption] = useState('')
  // Options already saved on a field with answers are locked (only new ones can be added).
  const [lockedCount, setLockedCount] = useState(0)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A saved field's category setting can't change.
  const categoryFixed = !!fieldId

  useEffect(() => {
    if (!field || !fieldId || !hasOptions(field.type)) return
    supabase
      .from('submission_answers')
      .select('field_id', { count: 'exact', head: true })
      .eq('field_id', fieldId)
      .then(({ count }) => {
        if (count) setLockedCount(field.options?.length ?? 0)
      })
  }, [field, fieldId])

  const category = hasOptions(type) && isCategory
  const cleanOptions = options.map((o) => o.trim().replace(/\s+/g, ' ')).filter(Boolean)
  const duplicate = new Set(cleanOptions.map((o) => o.toLowerCase())).size !== cleanOptions.length
  const visibleCount = cleanOptions.filter((o) => !hidden.includes(o)).length
  const valid = label.trim() && (!hasOptions(type) || (cleanOptions.length >= 2 && !duplicate && visibleCount >= 1))
  const dirty =
    !field ||
    label !== field.label ||
    required !== field.required ||
    placeholder !== (field.placeholder ?? '') ||
    category !== (field.is_category ?? false) ||
    (hasOptions(type) && cleanOptions.join('\n') !== (field.options ?? []).join('\n')) ||
    hidden.join('\n') !== (field.hidden_options ?? []).join('\n')

  function toggleCategory(on: boolean) {
    setIsCategory(on)
    const filled = options.map((o) => o.trim()).filter(Boolean)
    if (on) setOptions(filled.some((o) => sameName(o, OTHER)) ? filled : [...filled, OTHER])
    else if (filled.length < 2) setOptions([...filled, ...Array(2 - filled.length).fill('')])
  }

  function addOption() {
    const name = newOption.trim().replace(/\s+/g, ' ')
    if (!name) return
    if (cleanOptions.some((o) => sameName(o, name))) {
      setError(`"${name}" is already an option.`)
      return
    }
    // Reuse the pool's spelling so "dance" picks the existing "Dance" tag.
    const existing = tagNames.find((t) => sameName(t, name))
    const filled = options.filter((o) => o.trim())
    // Keep Other last.
    const otherAt = filled.findIndex((o) => sameName(o, OTHER))
    const insertAt = otherAt >= lockedCount && otherAt !== -1 ? otherAt : filled.length
    setOptions([...filled.slice(0, insertAt), existing ?? name, ...filled.slice(insertAt)])
    setNewOption('')
    setError(null)
  }

  function toggleHidden(o: string) {
    setHidden((h) => (h.includes(o) ? h.filter((x) => x !== o) : [...h, o]))
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!valid) return
    setSaving(true)
    const err = await onSave({
      label: label.trim(),
      type,
      required,
      placeholder: hasPlaceholder(type) ? placeholder.trim() || null : null,
      options: hasOptions(type) ? cleanOptions : null,
      is_category: category,
      hidden_options: hasOptions(type) ? hidden.filter((o) => cleanOptions.includes(o)) : [],
    })
    setSaving(false)
    setError(err)
  }

  const unusedTags = tagNames.filter((t) => !cleanOptions.some((o) => sameName(o, t)))

  return (
    <form className="ff-editor fields" onSubmit={onSubmit}>
      <div className="field">
        <label className="label" htmlFor="ff-label">Label</label>
        <div className="input">
          <input
            id="ff-label"
            required
            autoFocus
            maxLength={120}
            placeholder={category ? 'Category' : 'Stage & Equipment Needs'}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </div>
      </div>

      <div className="field">
        <span className="label">Type</span>
        {fieldId ? (
          <div className="value"><strong>{fieldTypeLabel(type)}</strong></div>
        ) : (
          <div className="choices" role="radiogroup">
            {FIELD_TYPES.map(([code, name]) => (
              <label key={code} className="choice">
                <input type="radio" name="ff-type" checked={type === code} onChange={() => setType(code)} />
                {name}
              </label>
            ))}
          </div>
        )}
      </div>

      {hasOptions(type) && !categoryFixed && (
        <label className="switch">
          <input type="checkbox" checked={isCategory} onChange={(e) => toggleCategory(e.target.checked)} />
          Options Are Tags
        </label>
      )}

      {hasOptions(type) && (
        <div className="field">
          <span className="label">{category ? 'Tag Options' : 'Options'}</span>
          <ul className="ff-options">
            {options.map((o, i) => {
              const locked = i < lockedCount
              const isHidden = hidden.includes(o.trim())
              return (
                <li key={i}>
                  {category ? (
                    <span className={`tag${isHidden ? ' is-hidden' : ''}`}>{o}</span>
                  ) : (
                    <div className="input">
                      <input
                        aria-label={`Option ${i + 1}`}
                        placeholder={`Option ${i + 1}`}
                        value={o}
                        readOnly={locked}
                        onChange={(e) => setOptions((os) => os.map((x, j) => (j === i ? e.target.value : x)))}
                      />
                    </div>
                  )}
                  {locked ? (
                    <button type="button" className="textbtn" onClick={() => toggleHidden(o)}>
                      {isHidden ? 'Show on Form' : 'Hide'}
                    </button>
                  ) : (
                    (category || options.length > 2) && (
                      <button
                        type="button"
                        className="textbtn"
                        onClick={() => setOptions((os) => os.filter((_, j) => j !== i))}
                      >
                        Remove
                      </button>
                    )
                  )}
                  {isHidden && <span className="pill">Hidden</span>}
                </li>
              )
            })}
          </ul>
          {category ? (
            <div className="addtag">
              <div className="input">
                <input
                  aria-label="New option"
                  placeholder="Pick or Type a Tag"
                  list="ff-tag-pool"
                  maxLength={40}
                  value={newOption}
                  onChange={(e) => {
                    setNewOption(e.target.value)
                    setError(null)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      addOption()
                    }
                  }}
                />
                <datalist id="ff-tag-pool">
                  {unusedTags.map((t) => <option key={t} value={t} />)}
                </datalist>
              </div>
              <button type="button" className="btn" disabled={!newOption.trim()} onClick={addOption}>Add</button>
            </div>
          ) : (
            <div>
              <button type="button" className="textbtn" onClick={() => setOptions((os) => [...os, ''])}>Add Option</button>
            </div>
          )}
          {lockedCount > 0 && <p className="warn">This field has answers, so its options can be hidden but not changed or removed.</p>}
          {duplicate && <p className="error">Each option must be different.</p>}
          {category && cleanOptions.length < 2 && <p className="muted">Add at least two options.</p>}
        </div>
      )}

      {hasPlaceholder(type) && (
        <div className="field">
          <label className="label" htmlFor="ff-ph">Placeholder</label>
          <div className="input">
            <input
              id="ff-ph"
              maxLength={200}
              placeholder="e.g. 2 handheld mics, piano, chair"
              value={placeholder}
              onChange={(e) => setPlaceholder(e.target.value)}
            />
          </div>
        </div>
      )}

      <label className="switch">
        <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} />
        {type === 'checkbox' ? 'Must Be Checked' : 'Required'}
      </label>

      {!field && !draft && <p className="warn">A field's type can't be changed after it's added.</p>}

      <div className="row">
        <button className="btn" type="submit" disabled={!valid || !dirty || saving}>
          {saving ? 'Saving…' : field ? 'Save Field' : 'Add Field'}
        </button>
        <button type="button" className="textbtn" onClick={onCancel}>Cancel</button>
        {onDelete && (
          <button type="button" className="textbtn danger" style={{ marginLeft: 'auto' }} onClick={onDelete}>
            Delete Field
          </button>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </form>
  )
}
