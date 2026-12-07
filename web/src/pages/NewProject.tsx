import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { callFunction } from '../lib/functions'
import { SLUG_PATTERN, slugify } from '../lib/format'
import { EMAIL_RE, fieldTypeLabel } from '../lib/formFields'
import {
  BLANK_FORM, INVITE_AS, inviteLabel, PRESETS, PROJECT_TYPES, toSettings,
  type FieldDraft, type Form, type InviteAs, type ProjectType, type SetForm, type TeamInvite,
} from '../lib/projectForm'
import {
  FileSettings, FormSettings, ProjectTypeChoices, ReviewIntro, ReviewSettings, ShowSettings, TagsHeading,
} from '../components/SettingsFields'
import ConfirmDialog from '../components/ConfirmDialog'
import { AddFieldRow, FieldEditor, MoveButtons } from './FormFieldsSection'

// New Project, step by step. Picking a type fills in that type's settings;
// every step after Basics is optional, so an owner can create the project as
// soon as the basics are in, or change anything first.
// Site admins create projects directly. Everyone else sends a request with the
// same settings, applied when an admin approves it (the database enforces
// this; see the project_requests and project_types_and_setup migrations).

type StepId = 'type' | 'basics' | 'team' | 'form' | 'review' | 'files' | 'show'
const STEPS: { id: StepId; label: string }[] = [
  { id: 'type', label: 'Project Type' },
  { id: 'basics', label: 'Basics' },
  { id: 'team', label: 'Team' },
  { id: 'form', label: 'Submission Form' },
  { id: 'review', label: 'Reviewing' },
  { id: 'files', label: 'Files' },
  { id: 'show', label: 'Show' },
]
const BASICS_KEYS: (keyof Form)[] = ['name', 'slug', 'closesAt']
const SLUG_RE = new RegExp(`^${SLUG_PATTERN}$`)
const typeLabel = (t: ProjectType) => PROJECT_TYPES.find(([c]) => c === t)![1]

export default function NewProject() {
  const navigate = useNavigate()
  const { session } = useAuth()
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null)
  const [picked, setPicked] = useState(false) // a type has been chosen
  const [form, setForm] = useState<Form>(BLANK_FORM)
  const [fields, setFields] = useState<FieldDraft[]>([])
  const [tags, setTags] = useState<string[]>([])
  const [invites, setInvites] = useState<TeamInvite[]>([])
  const [note, setNote] = useState('')
  // Settings changed away from the preset, so switching type would lose them.
  const [customized, setCustomized] = useState(false)
  const [switchTo, setSwitchTo] = useState<ProjectType | null>(null)
  const [stepId, setStepId] = useState<StepId>('type')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const stepForm = useRef<HTMLFormElement>(null)

  useEffect(() => {
    supabase.rpc('is_site_admin').then(({ data }) => setIsAdmin(data ?? false))
  }, [])

  if (isAdmin === null) return <p className="loading">Loading…</p>

  const steps = STEPS.filter((s) => s.id !== 'show' || form.projectType === 'show')
  const index = Math.max(0, steps.findIndex((s) => s.id === stepId))
  const step = steps[index]
  const isLast = index === steps.length - 1
  const basicsDone =
    !!form.name.trim() && SLUG_RE.test(form.slug) && !!form.closesAt && (isAdmin || !!note.trim())
  const createLabel = isAdmin ? (saving ? 'Creating…' : 'Create Project') : saving ? 'Sending…' : 'Send Request'

  const set: SetForm = (key, value) => {
    setForm((f) => ({ ...f, [key]: value }))
    if (!BASICS_KEYS.includes(key)) setCustomized(true)
    setError(null)
  }

  function applyPreset(t: ProjectType) {
    const preset = PRESETS[t]
    setForm((f) => ({ ...BLANK_FORM, ...preset.form, name: f.name, slug: f.slug, closesAt: f.closesAt, projectType: t }))
    setFields(preset.fields)
    setTags(preset.tags)
    setCustomized(false)
    setPicked(true)
  }

  function pickType(t: ProjectType) {
    if (picked && t === form.projectType) return
    if (customized) setSwitchTo(t)
    else applyPreset(t)
  }

  function go(id: StepId) {
    setStepId(id)
    setError(null)
    window.scrollTo(0, 0)
  }

  function onNext(e: FormEvent) {
    e.preventDefault()
    if (isLast) create()
    else go(steps[index + 1].id)
  }

  // "Create Project" before the last step: this step's inputs still have to be valid.
  function createNow() {
    if (stepForm.current?.reportValidity()) create()
  }

  async function create() {
    if (!basicsDone) {
      go('basics')
      setError('Fill in the basics first.')
      return
    }
    setSaving(true)
    setError(null)
    const closes = new Date(form.closesAt).toISOString()
    const settings = toSettings(form, fields, tags, invites)

    if (isAdmin) {
      const { data, error } = await supabase.rpc('create_project', {
        p_name: form.name.trim(),
        p_slug: form.slug,
        p_submissions_close_at: closes,
        p_settings: settings,
      })
      if (error) {
        setSaving(false)
        if (error.code === '23505') {
          go('basics')
          setError('That form link is already taken.')
        } else setError(error.message)
        return
      }
      // The database added the invitees to the team; email each a sign-in
      // link (invite-member's resend, which checks we're a manager).
      const failed: string[] = []
      for (const i of invites) {
        const res = await callFunction('invite-member', {
          projectId: data.id,
          email: i.email,
          resend: true,
          redirectTo: window.location.origin + import.meta.env.BASE_URL,
        })
        if (res.error) failed.push(i.email)
      }
      setSaving(false)
      navigate(`/projects/${data.id}/settings/team`, {
        state: failed.length
          ? { notice: `The project was created, but sign-in emails failed for ${failed.join(', ')}. Use Resend to try again.` }
          : undefined,
      })
      return
    }

    const res = await callFunction('request-project', {
      name: form.name.trim(), slug: form.slug, closesAt: closes, note: note.trim(), settings,
    })
    setSaving(false)
    if (res.error) {
      setError(res.error)
      return
    }
    navigate('/') // the pending request shows on the Projects page
  }

  return (
    <div className="settings">
      <aside className="side">
        <Link to="/" className="back">← Projects</Link>
        <h2 className="proj">{form.name.trim() || (isAdmin ? 'New Project' : 'Request a Project')}</h2>
        {picked && <div className="closes">{typeLabel(form.projectType)}</div>}
        <nav className="nav" aria-label="Setup steps">
          {steps.map((s) => (
            <button
              key={s.id}
              type="button"
              disabled={!picked && s.id !== 'type'}
              aria-current={s.id === step.id ? 'step' : undefined}
              onClick={() => go(s.id)}
            >
              {s.label}
            </button>
          ))}
        </nav>
      </aside>

      <main className="page">
        <h1 className="page-title">{step.id === 'type' ? (isAdmin ? 'New Project' : 'Request a Project') : step.label}</h1>
        {step.id === 'type' && (
          <p className="section-intro">
            You can change everything you set up here later in the project's settings, except the type of a custom
            form field. To change a field's type, add a new field and delete the old one. Once a field has answers, it
            can only be hidden, not deleted.
          </p>
        )}
        {step.id === 'review' && <ReviewIntro />}
        {step.id === 'team' && (
          <p className="section-intro">
            {isAdmin
              ? 'Everyone you add here gets a sign-in link by email as soon as you create the project.'
              : 'Everyone you add here gets a sign-in link by email when your project is approved.'}
          </p>
        )}

        <form id="step-form" ref={stepForm} onSubmit={onNext}>
          <div className="fields">
            {step.id === 'type' && (
              <div className="field">
                <span className="label">Project Type</span>
                <ProjectTypeChoices value={picked ? form.projectType : null} onChange={pickType} />
              </div>
            )}

            {step.id === 'basics' && (
              <>
                <div className="field">
                  <label className="label" htmlFor="name">Project Name</label>
                  <div className="input" style={{ maxWidth: 420 }}>
                    <input
                      id="name"
                      required
                      autoFocus
                      maxLength={200}
                      placeholder={form.projectType === 'show' ? 'Talent Show 2027' : 'Project Name'}
                      value={form.name}
                      onChange={(e) => {
                        set('name', e.target.value)
                        // The link follows the name until it's changed to something else.
                        if (!form.slug || form.slug === slugify(form.name)) set('slug', slugify(e.target.value))
                      }}
                    />
                  </div>
                </div>
                <div className="field">
                  <label className="label" htmlFor="slug">Form Link</label>
                  <div className="input" style={{ maxWidth: 340 }}>
                    <span className="unit prefix">/f/</span>
                    <input
                      id="slug"
                      required
                      pattern={SLUG_PATTERN}
                      title="Lowercase letters, numbers and single dashes"
                      value={form.slug}
                      onChange={(e) => set('slug', e.target.value)}
                    />
                  </div>
                </div>
                <div className="field">
                  <label className="label" htmlFor="closes">Submissions Close</label>
                  <div className="input date">
                    <input
                      id="closes"
                      type="datetime-local"
                      required
                      value={form.closesAt}
                      onChange={(e) => set('closesAt', e.target.value)}
                    />
                  </div>
                </div>
                {!isAdmin && (
                  <div className="field">
                    <label className="label" htmlFor="note">What's It For?</label>
                    <div className="input wide">
                      <textarea
                        id="note"
                        rows={4}
                        required
                        maxLength={2000}
                        placeholder="Who's running it, and about how many submissions you expect"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                      />
                    </div>
                  </div>
                )}
              </>
            )}

            {step.id === 'form' && <FormSettings form={form} set={set} />}
            {step.id === 'review' && <ReviewSettings form={form} set={set} />}
            {step.id === 'files' && <FileSettings form={form} set={set} />}
            {step.id === 'show' && <ShowSettings form={form} set={set} />}
          </div>
        </form>

        {/* Outside the step form: the field editor is a form of its own. */}
        {step.id === 'form' && (
          <section className="subsection">
            <h2 className="subhead">Form Fields</h2>
            <DraftFields
              fields={fields}
              tagNames={tags}
              onChange={(f) => {
                setFields(f)
                setCustomized(true)
              }}
            />
          </section>
        )}
        {step.id === 'team' && (
          <DraftTeam
            invites={invites}
            ownerEmail={session?.user.email ?? ''}
            onChange={setInvites}
          />
        )}
        {step.id === 'review' && (
          <section className="subsection">
            <TagsHeading />
            <DraftTags
              tags={tags}
              onChange={(t) => {
                setTags(t)
                setCustomized(true)
              }}
            />
          </section>
        )}

        <div className="actions">
          <button className="btn" type="submit" form="step-form" disabled={!picked || saving}>
            {isLast ? createLabel : 'Next'}
          </button>
          {index > 0 && (
            <button type="button" className="textbtn" onClick={() => go(steps[index - 1].id)}>Back</button>
          )}
          {!isLast && basicsDone && step.id !== 'type' && (
            <button type="button" className="textbtn" disabled={saving} onClick={createNow}>{createLabel}</button>
          )}
          {error && <p className="error">{error}</p>}
        </div>
      </main>

      <ConfirmDialog
        open={!!switchTo}
        title={switchTo ? `Switch to ${typeLabel(switchTo)}?` : ''}
        onClose={() => setSwitchTo(null)}
        actions={[
          {
            label: switchTo ? `Use ${typeLabel(switchTo)} Settings` : '',
            kind: 'primary',
            onClick: () => {
              applyPreset(switchTo!)
              setSwitchTo(null)
            },
          },
          { label: 'Keep My Settings', kind: 'text', onClick: () => setSwitchTo(null) },
        ]}
      >
        <p>The settings you've changed will be replaced with the {switchTo && typeLabel(switchTo)} defaults.</p>
      </ConfirmDialog>
    </div>
  )
}

// Custom fields before the project exists: same editor as Settings, kept in a list.
function DraftFields({ fields, tagNames, onChange }: {
  fields: FieldDraft[]
  tagNames: string[]
  onChange: (f: FieldDraft[]) => void
}) {
  const [editing, setEditing] = useState<number | 'new' | null>(null)

  function move(i: number, by: -1 | 1) {
    const next = [...fields]
    ;[next[i], next[i + by]] = [next[i + by], next[i]]
    onChange(next)
  }

  return (
    <div className="fields">
      <ol className="form-fields">
        {fields.map((f, i) => (
          <li key={i}>
            {editing === i ? (
              <FieldEditor
                draft
                field={f}
                tagNames={tagNames}
                onSave={async (v) => {
                  onChange(fields.map((x, j) => (j === i ? v : x)))
                  setEditing(null)
                  return null
                }}
                onCancel={() => setEditing(null)}
                onDelete={() => {
                  onChange(fields.filter((_, j) => j !== i))
                  setEditing(null)
                }}
              />
            ) : (
              <div className="ff-row">
                <MoveButtons label={f.label} index={i} count={fields.length} onMove={(by) => move(i, by)} />
                <span className="ff-label">{f.label}</span>
                <span className="pill">{fieldTypeLabel(f.type)}</span>
                {f.is_category && <span className="pill">Tags</span>}
                {f.required && <span className="pill">Required</span>}
                <span className="team-actions">
                  <button type="button" className="textbtn" onClick={() => setEditing(i)}>Edit</button>
                </span>
              </div>
            )}
          </li>
        ))}
        <AddFieldRow open={editing === 'new'} onOpen={() => setEditing('new')}>
          <FieldEditor
            draft
            field={null}
            tagNames={tagNames}
            onSave={async (v) => {
              onChange([...fields, v])
              setEditing(null)
              return null
            }}
            onCancel={() => setEditing(null)}
          />
        </AddFieldRow>
      </ol>
    </div>
  )
}

// People to invite, before the project exists. The database adds them to the
// team when the project is created; the sign-in emails go out then (or on approval).
function DraftTeam({ invites, ownerEmail, onChange }: {
  invites: TeamInvite[]
  ownerEmail: string
  onChange: (i: TeamInvite[]) => void
}) {
  const [email, setEmail] = useState('')
  const [as, setAs] = useState<InviteAs>('reviewer')
  const [error, setError] = useState<string | null>(null)

  function add(e: FormEvent) {
    e.preventDefault()
    const clean = email.trim().toLowerCase()
    if (!EMAIL_RE.test(clean)) return setError('Enter a valid email address.')
    if (clean === ownerEmail.toLowerCase()) return setError('You’re the owner, so you’re already on the team.')
    if (invites.some((i) => i.email === clean)) return setError(`${clean} is already on the list.`)
    onChange([...invites, { email: clean, as }])
    setEmail('')
    setError(null)
  }

  return (
    <div className="fields">
      <form className="fields invite" onSubmit={add}>
        <div className="field">
          <label className="label" htmlFor="invite-email">Email</label>
          <div className="input" style={{ maxWidth: 420 }}>
            <input
              id="invite-email"
              type="email"
              autoFocus
              placeholder="name@example.com"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value)
                setError(null)
              }}
            />
          </div>
        </div>
        <div className="field">
          <span className="label">Role</span>
          <div className="choices" role="radiogroup">
            {INVITE_AS.map(([code, label]) => (
              <label key={code} className="choice">
                <input type="radio" name="invite_as" checked={as === code} onChange={() => setAs(code)} />
                {label}
              </label>
            ))}
          </div>
        </div>
        <div className="row">
          <button className="btn" type="submit" disabled={!email.trim()}>Add to Team</button>
          {error && <p className="error">{error}</p>}
        </div>
      </form>

      <ul className="team">
        <li>
          <span className="team-email">{ownerEmail}</span>
          <span className="team-role">Owner</span>
        </li>
        {invites.map((i) => (
          <li key={i.email}>
            <span className="team-email">{i.email}</span>
            <span className="team-role">{inviteLabel(i.as)}</span>
            <span className="team-actions">
              <button
                type="button"
                className="textbtn"
                onClick={() => onChange(invites.filter((x) => x.email !== i.email))}
              >
                Remove
              </button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

// Starter tags. Reviewers can add more later.
function DraftTags({ tags, onChange }: { tags: string[]; onChange: (t: string[]) => void }) {
  const [newTag, setNewTag] = useState('')
  const [error, setError] = useState<string | null>(null)

  function add() {
    const name = newTag.trim().replace(/\s+/g, ' ')
    if (!name) return
    if (tags.some((t) => t.toLowerCase() === name.toLowerCase())) {
      setError(`"${name}" is already a tag.`)
      return
    }
    onChange([...tags, name])
    setNewTag('')
    setError(null)
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      add()
    }
  }

  return (
    <div className="fields">
      {tags.length === 0 ? (
        <p className="muted">No tags yet.</p>
      ) : (
        <ul className="tags">
          {tags.map((t) => (
            <li key={t} className="tag">
              {t}
              <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(tags.filter((x) => x !== t))}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="addtag">
        <div className="input">
          <input
            placeholder="New Tag"
            aria-label="New tag"
            maxLength={40}
            value={newTag}
            onKeyDown={onKeyDown}
            onChange={(e) => {
              setNewTag(e.target.value)
              setError(null)
            }}
          />
        </div>
        <button type="button" className="btn" onClick={add}>Add</button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  )
}
