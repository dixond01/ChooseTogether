// Settings → Review Groups (spec/review-workflow.md "Review Groups"): each
// group has tags and reviewers, and every reviewer in a group reviews every
// act carrying one of its tags. The database creates the Untagged group with
// the first group, and keeps acts' reviewers in step once assignment has run.
// Each change saves on its own.
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import ConfirmDialog from '../components/ConfirmDialog'

type Group = { id: string; name: string; untagged: boolean }
type Member = { id: string; email: string; reviewing: boolean }
type Data = {
  groups: Group[]
  groupTags: { group_id: string; tag_id: string }[]
  groupMembers: { group_id: string; member_id: string }[]
  tags: { id: string; name: string }[]
  members: Member[]
  // The category field's options, offered first.
  optionNames: string[]
  // Each open act's category tags.
  acts: string[][]
}

async function load(projectId: string): Promise<Data | string> {
  const [g, gt, gm, t, m, f, st, s] = await Promise.all([
    supabase.from('review_groups').select('id, name, untagged').eq('project_id', projectId).order('created_at'),
    supabase.from('review_group_tags').select('group_id, tag_id, review_groups!inner(project_id)').eq('review_groups.project_id', projectId),
    supabase.from('review_group_members').select('group_id, member_id, review_groups!inner(project_id)').eq('review_groups.project_id', projectId),
    supabase.from('tags').select('id, name').eq('project_id', projectId).order('name'),
    supabase.from('project_members').select('id, email, in_review_rotation, revoked_at').eq('project_id', projectId).order('email'),
    supabase.from('project_fields').select('options').eq('project_id', projectId).eq('is_category', true).is('archived_at', null),
    supabase
      .from('submission_tags')
      .select('submission_id, tag_id, submissions!inner(project_id)')
      .eq('submissions.project_id', projectId)
      .eq('category', true)
      .is('discarded_at', null),
    supabase.from('submissions').select('id').eq('project_id', projectId),
  ])
  const failed = [g, gt, gm, t, m, f, st, s].find((r) => r.error)
  if (failed?.error) return failed.error.message
  const bySub = new Map<string, string[]>((s.data ?? []).map((x) => [x.id, []]))
  for (const r of st.data ?? []) bySub.get(r.submission_id)?.push(r.tag_id)
  return {
    groups: [...(g.data ?? [])].sort((a, b) => Number(a.untagged) - Number(b.untagged)),
    groupTags: (gt.data ?? []).map(({ group_id, tag_id }) => ({ group_id, tag_id })),
    groupMembers: (gm.data ?? []).map(({ group_id, member_id }) => ({ group_id, member_id })),
    tags: t.data ?? [],
    members: (m.data ?? [])
      .filter((x) => !x.revoked_at)
      .map((x) => ({ id: x.id, email: x.email, reviewing: x.in_review_rotation })),
    optionNames: f.data?.[0]?.options ?? [],
    acts: [...bySub.values()],
  }
}

export default function ReviewGroupsSection({ projectId, canEdit }: { projectId: string; canEdit: boolean }) {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState<Group | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)

  const reload = useCallback(() => {
    load(projectId).then((r) => {
      if (typeof r === 'string') setError(r)
      else setData(r)
    })
  }, [projectId])
  useEffect(reload, [reload])

  if (!data) return error ? <p className="error">{error}</p> : <p className="muted">Loading…</p>

  // Runs one change, then reloads (the database may have moved reviewers).
  async function run(change: PromiseLike<{ error: { message: string; code?: string } | null }>) {
    setBusy(true)
    setError(null)
    const { error } = await change
    setBusy(false)
    if (error) {
      setError(error.code === '23505' ? 'A group with that name already exists.' : error.message)
      return false
    }
    reload()
    return true
  }

  async function addGroup(e: FormEvent) {
    e.preventDefault()
    const name = newName.trim().replace(/\s+/g, ' ')
    if (!name) return
    if (name.toLowerCase() === 'untagged') return setError('“Untagged” is the group for acts without a grouped tag.')
    if (await run(supabase.from('review_groups').insert({ project_id: projectId, name }))) setNewName('')
  }

  async function rename(e: FormEvent) {
    e.preventDefault()
    const name = renaming!.name.trim().replace(/\s+/g, ' ')
    if (!name) return
    if (await run(supabase.from('review_groups').update({ name }).eq('id', renaming!.id))) setRenaming(null)
  }

  const tagName = (id: string) => data.tags.find((t) => t.id === id)?.name ?? ''
  const groupedTagIds = new Set(data.groupTags.map((x) => x.tag_id))
  const isOption = (id: string) => data.optionNames.some((o) => o.toLowerCase() === tagName(id).toLowerCase())
  // Tags not in any group yet: the form's options first.
  const freeTags = data.tags
    .filter((t) => !groupedTagIds.has(t.id))
    .sort((a, b) => Number(isOption(b.id)) - Number(isOption(a.id)) || a.name.localeCompare(b.name))
  const groupOf = (tagId: string) => data.groupTags.find((x) => x.tag_id === tagId)?.group_id
  // Acts per group: an act with no grouped tag is Untagged; one in two groups counts in both.
  const actCount = (g: Group) =>
    data.acts.filter((tags) => {
      const groups = new Set(tags.map(groupOf).filter(Boolean))
      return g.untagged ? groups.size === 0 : groups.has(g.id)
    }).length
  const membersOf = (g: Group) =>
    data.groupMembers.filter((x) => x.group_id === g.id).map((x) => data.members.find((m) => m.id === x.member_id)).filter((m): m is Member => !!m)

  return (
    <div className="fields groups">
      {data.groups.length === 0 && <p className="muted">No review groups. Each act goes to the reviewers with the fewest acts.</p>}

      {data.groups.map((g) => {
        const tagIds = data.groupTags.filter((x) => x.group_id === g.id).map((x) => x.tag_id)
        const members = membersOf(g)
        const addable = data.members.filter((m) => m.reviewing && !members.some((x) => x.id === m.id))
        const count = actCount(g)
        return (
          <section key={g.id} className="group">
            <div className="group-head">
              {renaming?.id === g.id ? (
                <form className="addtag" onSubmit={rename}>
                  <div className="input">
                    <input
                      aria-label="Group name"
                      autoFocus
                      maxLength={60}
                      value={renaming.name}
                      onChange={(e) => setRenaming({ id: g.id, name: e.target.value })}
                    />
                  </div>
                  <button className="btn" type="submit" disabled={busy || !renaming.name.trim()}>Save</button>
                  <button type="button" className="textbtn" onClick={() => setRenaming(null)}>Cancel</button>
                </form>
              ) : (
                <h2 className="subhead">{g.name}</h2>
              )}
              <span className="pill">{count} {count === 1 ? 'Act' : 'Acts'}</span>
              {canEdit && !g.untagged && renaming?.id !== g.id && (
                <span className="team-actions">
                  <button type="button" className="textbtn" onClick={() => setRenaming({ id: g.id, name: g.name })}>Rename</button>
                  <button type="button" className="textbtn" onClick={() => setDeleting(g)}>Delete</button>
                </span>
              )}
            </div>

            {!g.untagged && (
              <div className="field">
                <span className="label">Tags</span>
                <ul className="tags">
                  {tagIds.map((id) => (
                    <li key={id} className="tag category">
                      {tagName(id)}
                      {canEdit && (
                        <button type="button" aria-label={`Remove ${tagName(id)}`} disabled={busy}
                          onClick={() => run(supabase.from('review_group_tags').delete().eq('group_id', g.id).eq('tag_id', id))}>
                          ×
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                {canEdit && freeTags.length > 0 && (
                  <div className="chips add-tags">
                    {freeTags.map((t) => (
                      <button key={t.id} type="button" className="add-tag" aria-label={`Add ${t.name} to ${g.name}`} disabled={busy}
                        onClick={() => run(supabase.from('review_group_tags').insert({ group_id: g.id, tag_id: t.id }))}>
                        <span className="plus" aria-hidden="true">+</span>
                        {t.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="field">
              <span className="label">Reviewers</span>
              {members.length > 0 && (
                <ul className="tags">
                  {members.map((m) => (
                    <li key={m.id} className="tag">
                      {m.email}
                      {!m.reviewing && <span className="muted">&nbsp;(Not Reviewing)</span>}
                      {canEdit && (
                        <button type="button" aria-label={`Remove ${m.email} from ${g.name}`} disabled={busy}
                          onClick={() => run(supabase.from('review_group_members').delete().eq('group_id', g.id).eq('member_id', m.id))}>
                          ×
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {canEdit && addable.length > 0 && (
                <div className="chips add-tags">
                  {addable.map((m) => (
                    <button key={m.id} type="button" className="add-tag" aria-label={`Add ${m.email} to ${g.name}`} disabled={busy}
                      onClick={() => run(supabase.from('review_group_members').insert({ group_id: g.id, member_id: m.id }))}>
                      <span className="plus" aria-hidden="true">+</span>
                      {m.email}
                    </button>
                  ))}
                </div>
              )}
              {!members.some((m) => m.reviewing) && (
                <p className="warn">No one in this group is reviewing, so its acts won't be reviewed.</p>
              )}
            </div>
          </section>
        )
      })}

      {canEdit && (
        <form className="addtag" onSubmit={addGroup}>
          <div className="input">
            <input
              placeholder="New Group"
              aria-label="New group name"
              maxLength={60}
              value={newName}
              onChange={(e) => {
                setNewName(e.target.value)
                setError(null)
              }}
            />
          </div>
          <button className="btn" type="submit" disabled={busy || !newName.trim()}>Add Group</button>
        </form>
      )}
      {error && <p className="error">{error}</p>}

      <ConfirmDialog
        open={!!deleting}
        title={`Delete “${deleting?.name ?? ''}”?`}
        onClose={() => setDeleting(null)}
        actions={[
          {
            label: 'Delete Group',
            kind: 'primary',
            onClick: () => {
              const g = deleting!
              setDeleting(null)
              run(supabase.from('review_groups').delete().eq('id', g.id))
            },
          },
          { label: 'Cancel', kind: 'text', onClick: () => setDeleting(null) },
        ]}
      >
        {data.groups.filter((g) => !g.untagged).length > 1 ? (
          <p>Its acts move to the groups of their other tags, or to Untagged. Reviewers who haven't voted on them yet come off. Votes already cast stay.</p>
        ) : (
          <p>This is the last group, so Untagged goes too and acts go back to the usual number of reviewers per submission. Reviewers already on acts stay.</p>
        )}
      </ConfirmDialog>
    </div>
  )
}
