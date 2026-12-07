import { useEffect, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router'
import { supabase } from '../lib/supabase'
import { callFunction } from '../lib/functions'
import type { Enums, Tables, TablesUpdate } from '../lib/database.types'
import { faqUrl, formatDeadline, formatShortDate, publicFormUrl, SLUG_PATTERN } from '../lib/format'
import { isTemplateDirty, type Drafts, type Template } from '../lib/emailTemplates'
import {
  minutesToSeconds, parseFaq, splitKinds, toForm, LABEL_KEYS, type Form, type SetForm,
} from '../lib/projectForm'
import {
  FaqSettings, FileSettings, FormSettings, ProjectTypeChoices, ReviewIntro, ReviewSettings, ShowSettings, TagsHeading,
} from '../components/SettingsFields'
import EmailTemplates from './EmailTemplates'
import ReviewGroupsSection from './ReviewGroupsSection'
import FormFieldsSection from './FormFieldsSection'
import TeamSection from './TeamSection'
import ConfirmDialog from '../components/ConfirmDialog'

type Project = Tables<'projects'>
// A tag in the project's shared pool: who added it (null for tags from before
// authors were recorded) and how many acts it's on.
type Tag = { id: string; name: string; createdBy: string | null; creatorLeft: boolean; uses: number }
const TAG_SELECT = 'id, name, creator:project_members!tags_created_by_fkey(email, revoked_at), submission_tags(submission_id, discarded_at)'
type TagRow = {
  id: string
  name: string
  creator: { email: string; revoked_at: string | null } | { email: string; revoked_at: string | null }[] | null
  submission_tags: { submission_id: string; discarded_at: string | null }[]
}
function toTag(r: TagRow): Tag {
  const c = Array.isArray(r.creator) ? r.creator[0] ?? null : r.creator
  return {
    id: r.id,
    name: r.name,
    createdBy: c?.email ?? null,
    creatorLeft: !!c?.revoked_at,
    uses: new Set(r.submission_tags.filter((x) => !x.discarded_at).map((x) => x.submission_id)).size,
  }
}

type SectionId = 'basics' | 'team' | 'form' | 'faq' | 'review' | 'groups' | 'emails' | 'files' | 'show'

const SECTIONS: { id: SectionId; label: string; save?: string; keys: (keyof Form)[] }[] = [
  { id: 'basics', label: 'Basics', save: 'Save Basics', keys: ['name', 'slug', 'closesAt', 'projectType'] },
  { id: 'team', label: 'Team', keys: [] }, // each invite/removal saves on its own
  {
    id: 'form', label: 'Submission Form', save: 'Save Form Settings',
    keys: [
      'limitParticipants', 'maxParticipants', 'maxMinutes', 'agreement', 'titleLabel', 'descriptionLabel',
      'participantLabel', 'participantsLabel', 'fileLabel', 'fileRequirement', 'acceptedKinds',
    ],
  },
  { id: 'faq', label: 'FAQ Page', save: 'Save FAQ Page', keys: ['faqEnabled', 'faq'] },
  { id: 'review', label: 'Reviewing', save: 'Save Review Rules', keys: ['reviewers', 'decisionRule', 'scoreRequired'] },
  { id: 'groups', label: 'Review Groups', keys: [] }, // each change saves on its own
  { id: 'emails', label: 'Emails', keys: [] }, // templates save one status at a time
  { id: 'files', label: 'Files', save: 'Save File Settings', keys: ['retention', 'graceDays'] },
  { id: 'show', label: 'Show', save: 'Save Show Settings', keys: ['targetMinutes'] },
]

// Sections merged into others keep working as old links.
const MOVED: Record<string, SectionId> = { fields: 'form', tags: 'review' }

function toUpdate(section: SectionId, f: Form): TablesUpdate<'projects'> {
  switch (section) {
    case 'basics':
      return {
        name: f.name.trim(),
        slug: f.slug,
        submissions_close_at: new Date(f.closesAt).toISOString(),
        project_type: f.projectType,
      }
    case 'form':
      return {
        max_participants: f.limitParticipants ? Number(f.maxParticipants) : null,
        max_duration_seconds: minutesToSeconds(f.maxMinutes),
        agreement_text: f.agreement.trim() || null,
        title_label: f.titleLabel.trim(),
        description_label: f.descriptionLabel.trim(),
        participant_label: f.participantLabel.trim(),
        participants_label: f.participantsLabel.trim(),
        file_label: f.fileLabel.trim(),
        file_requirement: f.fileRequirement,
        // Unchanged when there's no file, so switching back keeps the old choice.
        accepted_kinds: splitKinds(f.acceptedKinds),
      }
    case 'faq':
      return {
        faq_enabled: f.faqEnabled,
        faq: parseFaq(f.faq)
          .map((x) => ({ question: x.question.trim(), answer: x.answer.trim() }))
          .filter((x) => x.question || x.answer),
      }
    case 'review':
      return {
        reviewers_per_submission: f.reviewers,
        decision_rule: f.decisionRule,
        score_required: f.scoreRequired,
      }
    case 'files':
      return { retention_policy: f.retention, retention_grace_days: Number(f.graceDays || 0) }
    case 'show':
      return { target_show_seconds: minutesToSeconds(f.targetMinutes) }
    default:
      return {}
  }
}

function pick(f: Form, keys: (keyof Form)[]): Partial<Form> {
  return Object.fromEntries(keys.map((k) => [k, f[k]]))
}

export default function ProjectSettings() {
  const { projectId = '', section: sectionParam } = useParams()
  // A message from the page that sent us here (New Project: invite emails that failed).
  const notice = (useLocation().state as { notice?: string } | null)?.notice
  const [project, setProject] = useState<Project | null>(null)
  const [saved, setSaved] = useState<Form | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [role, setRole] = useState<Enums<'member_role'> | null>(null)
  const [tags, setTags] = useState<Tag[]>([])
  const [templates, setTemplates] = useState<Template[]>([])
  const [drafts, setDrafts] = useState<Drafts>({})
  const [organizerEmail, setOrganizerEmail] = useState('')
  const [loadError, setLoadError] = useState<string | null>(null)
  // UI only; RLS is what actually enforces these.
  const canEdit = role === 'owner' || role === 'co_manager'
  const isOwner = role === 'owner'

  useEffect(() => {
    async function load() {
      const [p, myRole, t, et, owner] = await Promise.all([
        supabase.from('projects').select('*').eq('id', projectId).maybeSingle(),
        supabase.rpc('my_role', { p_project_id: projectId }),
        supabase.from('tags').select(TAG_SELECT).eq('project_id', projectId).order('name'),
        supabase.from('email_templates').select('id, status, subject, body').eq('project_id', projectId),
        supabase.from('project_members').select('email').eq('project_id', projectId).eq('role', 'owner').maybeSingle(),
      ])
      if (p.error || !p.data) {
        setLoadError(p.error?.message ?? 'Project not found, or you no longer have access.')
        return
      }
      setProject(p.data)
      setSaved(toForm(p.data))
      setForm(toForm(p.data))
      setRole(myRole.data ?? null)
      setTags(((t.data ?? []) as TagRow[]).map(toTag))
      setTemplates(et.data ?? [])
      setDrafts(Object.fromEntries((et.data ?? []).map((x) => [x.status, { subject: x.subject, body: x.body }])))
      setOrganizerEmail(owner.data?.email ?? '')
    }
    load()
  }, [projectId])

  if (sectionParam && MOVED[sectionParam]) {
    return <Navigate to={`/projects/${projectId}/settings/${MOVED[sectionParam]}`} replace />
  }
  const section = SECTIONS.find((s) => s.id === sectionParam)
  if (sectionParam && !section) return <Navigate to={`/projects/${projectId}/settings`} replace />
  const current = section ?? SECTIONS[0]

  if (loadError) {
    return (
      <main className="page">
        <Link to="/" className="back">← Projects</Link>
        <p className="error">{loadError}</p>
      </main>
    )
  }
  if (!project || !form || !saved) return <p className="loading">Loading…</p>
  // Settings are for managers; everyone else reviews.
  if (!canEdit) return <Navigate to={`/projects/${projectId}/review`} replace />
  // Show settings are for shows (the type saved in Basics).
  const visibleSections = SECTIONS.filter((s) => s.id !== 'show' || saved.projectType === 'show')
  if (!visibleSections.includes(current)) return <Navigate to={`/projects/${projectId}/settings`} replace />

  const isDirty = (id: SectionId) =>
    id === 'emails'
      ? templates.some((t) => isTemplateDirty(t, drafts))
      : SECTIONS.find((s) => s.id === id)!.keys.some((k) => form[k] !== saved[k])
  const closed = new Date(project.submissions_close_at) < new Date()

  function onSaved(p: Project, keys: (keyof Form)[]) {
    // A new type rewords the templates nobody has edited (a database trigger),
    // so reload them, keeping any unsaved template edits.
    if (p.project_type !== project?.project_type) reloadTemplates()
    const fresh = toForm(p)
    setProject(p)
    setSaved(fresh)
    // Only reset this section's inputs; other sections keep their unsaved edits.
    setForm((f) => ({ ...f!, ...pick(fresh, keys) }))
  }

  async function reloadTemplates() {
    const { data } = await supabase.from('email_templates').select('id, status, subject, body').eq('project_id', projectId)
    if (!data) return
    setDrafts((d) =>
      Object.fromEntries(
        data.map((t) => {
          const old = templates.find((x) => x.status === t.status)
          const edited = old && isTemplateDirty(old, d)
          return [t.status, edited ? d[t.status] : { subject: t.subject, body: t.body }]
        }),
      ),
    )
    setTemplates(data)
  }

  return (
    <div className="settings">
      <aside className="side">
        <Link to="/" className="back">← Projects</Link>
        <h2 className="proj">{project.name}</h2>
        <div className="closes">
          <span className={closed ? 'dot closed' : 'dot'} />
          {closed ? 'Closed' : 'Closes'} {formatShortDate(project.submissions_close_at)}
        </div>
        <nav className="nav" aria-label="Settings sections">
          {visibleSections.map((s) => (
            <Link
              key={s.id}
              to={`/projects/${projectId}/settings/${s.id}`}
              aria-current={s.id === current.id ? 'page' : undefined}
            >
              {s.label}
              {isDirty(s.id) && <span className="dirty" aria-label="Unsaved changes" />}
            </Link>
          ))}
        </nav>
      </aside>

      <main className="page">
        <h1 className="page-title">{current.label}</h1>
        {current.id === 'review' && <ReviewIntro />}
        {current.id === 'team' && notice && <p className="error notice">{notice}</p>}
        {current.id === 'team' ? (
          <TeamSection projectId={projectId} canEdit={canEdit} />
        ) : current.id === 'groups' ? (
          <ReviewGroupsSection projectId={projectId} canEdit={canEdit} />
        ) : current.id === 'emails' ? (
          <EmailTemplates
            templates={templates}
            setTemplates={setTemplates}
            drafts={drafts}
            setDrafts={setDrafts}
            canEdit={canEdit}
            projectName={project.name}
            organizerEmail={organizerEmail}
            projectType={project.project_type}
            titleLabel={project.title_label}
          />
        ) : (
          <SectionForm
            key={current.id}
            projectId={projectId}
            section={current}
            form={form}
            setForm={setForm}
            saved={saved}
            dirty={isDirty(current.id)}
            canEdit={canEdit}
            onSaved={onSaved}
          />
        )}
        {current.id === 'form' && (
          <section className="subsection">
            <h2 className="subhead">Form Fields</h2>
            <FormFieldsSection projectId={projectId} canEdit={canEdit} />
          </section>
        )}
        {current.id === 'review' && (
          <section className="subsection">
            <TagsHeading />
            <TagsSection projectId={projectId} tags={tags} setTags={setTags} canEdit={canEdit} />
          </section>
        )}
        {current.id === 'basics' && isOwner && (
          <DeleteProject projectId={projectId} projectName={project.name} />
        )}
      </main>
    </div>
  )
}

type SectionFormProps = {
  projectId: string
  section: (typeof SECTIONS)[number]
  form: Form
  setForm: Dispatch<SetStateAction<Form | null>>
  saved: Form
  dirty: boolean
  canEdit: boolean
  onSaved: (p: Project, keys: (keyof Form)[]) => void
}

function SectionForm({ projectId, section, form, setForm, saved, dirty, canEdit, onSaved }: SectionFormProps) {
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [editingDeadline, setEditingDeadline] = useState(false)
  const [copied, setCopied] = useState(false)
  const [groupMode, setGroupMode] = useState(false)

  useEffect(() => {
    if (section.id !== 'review') return
    supabase
      .from('review_groups')
      .select('id', { count: 'exact', head: true })
      .eq('project_id', projectId)
      .eq('untagged', false)
      .then(({ count }) => setGroupMode(!!count))
  }, [projectId, section.id])

  const set: SetForm = (key, value) => {
    setForm((f) => ({ ...f!, [key]: value }))
    setMessage(null)
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    const { data, error } = await supabase
      .from('projects')
      .update(toUpdate(section.id, form))
      .eq('id', projectId)
      .select()
      .single()
    setSaving(false)
    if (error) {
      setMessage({ ok: false, text: error.code === '23505' ? 'That form link is already taken.' : error.message })
      return
    }
    onSaved(data, section.keys)
    setEditingDeadline(false)
    setMessage({ ok: true, text: 'Saved' })
  }

  function discard() {
    setForm((f) => ({ ...f!, ...pick(saved, section.keys) }))
    setEditingDeadline(false)
    setMessage(null)
  }

  async function copyLink(url: string) {
    await navigator.clipboard.writeText(url)
    setCopied(true)
  }

  return (
    <form onSubmit={onSubmit}>
      <fieldset disabled={!canEdit} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <div className="fields">
          {section.id === 'basics' && (
            <>
              <div className="field">
                <label className="label" htmlFor="name">Project Name</label>
                <div className="input">
                  <input id="name" required value={form.name} onChange={(e) => set('name', e.target.value)} />
                </div>
              </div>

              <div className="field">
                <span className="label">Submissions Close</span>
                {editingDeadline ? (
                  <div className="input date">
                    <input
                      type="datetime-local"
                      required
                      aria-label="Submissions close"
                      value={form.closesAt}
                      onChange={(e) => set('closesAt', e.target.value)}
                    />
                  </div>
                ) : (
                  <div className="value">
                    <strong>{formatDeadline(new Date(form.closesAt).toISOString())}</strong>
                    {canEdit && (
                      <button type="button" className="textbtn" onClick={() => setEditingDeadline(true)}>
                        Change
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="field">
                <span className="label">Public Form</span>
                <div className="value">
                  <code>{publicFormUrl(saved.slug)}</code>
                  <button type="button" className="textbtn" onClick={() => copyLink(publicFormUrl(saved.slug))}>
                    {copied ? 'Copied' : 'Copy Link'}
                  </button>
                </div>
                {canEdit && (
                  <details open={form.slug !== saved.slug || undefined}>
                    <summary>Change Link</summary>
                    <div className="field">
                      <div className="input" style={{ maxWidth: 340 }}>
                        <span className="unit prefix">/f/</span>
                        <input
                          required
                          aria-label="Form link"
                          pattern={SLUG_PATTERN}
                          title="Lowercase letters, numbers and single dashes"
                          value={form.slug}
                          onChange={(e) => set('slug', e.target.value)}
                        />
                      </div>
                      <p className="warn">Changing this breaks links you've already shared.</p>
                    </div>
                  </details>
                )}
              </div>

              <div className="field">
                <span className="label">Project Type</span>
                <ProjectTypeChoices value={form.projectType} onChange={(t) => set('projectType', t)} />
              </div>
            </>
          )}

          {section.id === 'form' && (
            <FormSettings form={form} set={set} labelsOpen={LABEL_KEYS.some((k) => form[k] !== saved[k])} />
          )}
          {section.id === 'faq' && saved.faqEnabled && parseFaq(saved.faq).length > 0 && (
            <div className="field">
              <span className="label">Public FAQ</span>
              <div className="value">
                <code>{faqUrl(saved.slug)}</code>
                <button type="button" className="textbtn" onClick={() => copyLink(faqUrl(saved.slug))}>
                  {copied ? 'Copied' : 'Copy Link'}
                </button>
                <a className="textbtn" href={faqUrl(saved.slug)} target="_blank" rel="noreferrer">Open</a>
              </div>
            </div>
          )}
          {section.id === 'faq' && <FaqSettings form={form} set={set} />}
          {section.id === 'review' && (
            <ReviewSettings
              form={form}
              set={set}
              groupsLink={groupMode ? <Link to={`/projects/${projectId}/settings/groups`}>Change</Link> : undefined}
            />
          )}
          {section.id === 'files' && <FileSettings form={form} set={set} />}
          {section.id === 'show' && <ShowSettings form={form} set={set} />}
        </div>
      </fieldset>

      {canEdit ? (
        <div className="actions">
          <button className="btn" type="submit" disabled={!dirty || saving}>
            {saving ? 'Saving…' : section.save}
          </button>
          {dirty && !saving && <button type="button" className="textbtn" onClick={discard}>Discard</button>}
          {message && <span className={message.ok ? 'status-msg' : 'error'}>{message.text}</span>}
        </div>
      ) : (
        <p className="muted" style={{ marginTop: 48 }}>Only the owner and co-managers can change settings.</p>
      )}
    </form>
  )
}

type TagsProps = {
  projectId: string
  tags: Tag[]
  setTags: Dispatch<SetStateAction<Tag[]>>
  canEdit: boolean
}

function TagsSection({ projectId, tags, setTags, canEdit }: TagsProps) {
  const [newTag, setNewTag] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<Tag | null>(null)

  async function addTag(e: FormEvent) {
    e.preventDefault()
    const name = newTag.trim().replace(/\s+/g, ' ')
    if (!name) return
    if (tags.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
      setError(`"${name}" is already a tag.`)
      return
    }
    const { data: id, error } = await supabase.rpc('add_tag', { p_project_id: projectId, p_name: name })
    if (error || !id) {
      setError(error?.message ?? 'The tag couldn’t be added.')
      return
    }
    const { data } = await supabase.from('tags').select(TAG_SELECT).eq('id', id).single()
    if (data) setTags((t) => [...t, toTag(data as TagRow)].sort((a, b) => a.name.localeCompare(b.name)))
    setNewTag('')
    setError(null)
  }

  async function removeTag(tag: Tag) {
    setDeleting(null)
    const { error } = await supabase.from('tags').delete().eq('id', tag.id)
    if (error) {
      setError(error.message)
      return
    }
    setTags((t) => t.filter((x) => x.id !== tag.id))
    setError(null)
  }

  return (
    <div className="fields">
      {tags.length === 0 ? (
        <p className="muted">No tags yet.</p>
      ) : (
        <ul className="tag-rows">
          {tags.map((t) => (
            <li key={t.id}>
              <span className="tag">{t.name}</span>
              <span className="muted tag-by">
                {t.createdBy && <>Added by {t.createdBy}{t.creatorLeft && ' (Left Team)'}</>}
              </span>
              <span className="muted tag-uses">{t.uses} {t.uses === 1 ? 'Act' : 'Acts'}</span>
              {canEdit && (
                <button
                  type="button"
                  className="textbtn"
                  aria-label={`Delete ${t.name}`}
                  onClick={() => (t.uses > 0 ? setDeleting(t) : removeTag(t))}
                >
                  Delete
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form className="addtag" onSubmit={addTag}>
          <div className="input">
            <input
              placeholder="New Tag"
              aria-label="New tag"
              maxLength={40}
              value={newTag}
              onChange={(e) => {
                setNewTag(e.target.value)
                setError(null)
              }}
            />
          </div>
          <button className="btn" type="submit">Add</button>
        </form>
      )}
      {error && <p className="error">{error}</p>}
      <ConfirmDialog
        open={!!deleting}
        title={`Delete “${deleting?.name ?? ''}”?`}
        onClose={() => setDeleting(null)}
        actions={[
          { label: 'Delete Tag', kind: 'primary', onClick: () => removeTag(deleting!) },
          { label: 'Cancel', kind: 'text', onClick: () => setDeleting(null) },
        ]}
      >
        <p>
          It will be removed from {deleting?.uses} {deleting?.uses === 1 ? 'act' : 'acts'}. This can’t be undone.
        </p>
      </ConfirmDialog>
    </div>
  )
}

// Owner only (delete_project() enforces it). Deleting cascades to members,
// tags, submissions, participants, media rows and jobs; the delete-project
// Edge Function then removes the project's files from R2.
function DeleteProject({ projectId, projectName }: { projectId: string; projectName: string }) {
  const navigate = useNavigate()
  const [confirm, setConfirm] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const matches = confirm.trim() === projectName.trim()

  async function onDelete(e: FormEvent) {
    e.preventDefault()
    if (!matches) return
    setDeleting(true)
    setError(null)
    const res = await callFunction<{ ok: boolean }>('delete-project', { project_id: projectId })
    setDeleting(false)
    if (res.error) {
      setError(res.error)
      return
    }
    navigate('/', { replace: true })
  }

  return (
    <details className="danger-zone">
      <summary>Delete Project</summary>
      <form className="fields" onSubmit={onDelete}>
        <p className="warn">
          This permanently deletes the project, its team, tags and all submissions. It can't be undone.
        </p>
        <div className="field">
          <label className="label" htmlFor="confirm-delete">Type the Project Name to Confirm</label>
          <div className="input">
            <input
              id="confirm-delete"
              autoComplete="off"
              placeholder={projectName}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </div>
        </div>
        <div className="row">
          <button className="btn danger" type="submit" disabled={!matches || deleting}>
            {deleting ? 'Deleting…' : 'Delete Project'}
          </button>
          {error && <p className="error">{error}</p>}
        </div>
      </form>
    </details>
  )
}
