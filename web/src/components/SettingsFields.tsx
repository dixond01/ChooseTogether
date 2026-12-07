// Project setting inputs, shared by New Project and Settings. Each group
// edits a Form (lib/projectForm) through set(); saving is up to the page.
import type { ReactNode } from 'react'
import { FILE_REQUIREMENTS, MEDIA_KINDS } from '../lib/formFields'
import {
  acceptsTimed, DECISION_RULES, joinFaq, joinKinds, LABEL_KEYS, LABEL_NAMES, MAX_REVIEWERS, parseFaq, PROJECT_TYPES,
  RETENTION, splitKinds, type FaqItem, type Form, type ProjectType, type SetForm,
} from '../lib/projectForm'
import { AddFieldRow, MoveButtons } from '../pages/FormFieldsSection'

type Props = { form: Form; set: SetForm }

// What reviewing is, under the Reviewing title (Settings and New Project).
export function ReviewIntro() {
  return (
    <p className="section-intro">
      When submissions close, each one is assigned to reviewers on your team, never to someone who is a participant
      on it. Each reviewer looks it over and votes Selected, Waitlisted, Not Selected or Maybe, and sees the other votes
      only after voting. Once everyone assigned has voted, the rule below decides what happens next. Owners and
      co-managers can change any submission's status at any time.
    </p>
  )
}

// What each decision rule does, shown for the selected one.
const RULE_EXPLANATIONS: Record<Form['decisionRule'], string> = {
  any_disagreement_to_owner:
    'If every reviewer votes the same way, the submission gets that status. If they disagree or anyone votes Maybe, it waits for the owner or a co-manager to decide.',
  majority:
    'If more than half the votes are for the same status, the submission gets it. Maybe votes never count toward a majority. Without a majority, it waits for the owner or a co-manager to decide.',
}

// The Tags heading, with a note that the pool grows during review.
export function TagsHeading() {
  return (
    <div className="subhead-row">
      <h2 className="subhead">Tags</h2>
      <span className="muted">Reviewers can add new tags to the project while they review.</span>
    </div>
  )
}

export function ProjectTypeChoices({ value, onChange }: { value: ProjectType | null; onChange: (t: ProjectType) => void }) {
  return (
    <div className="choices" role="radiogroup" aria-label="Project type">
      {PROJECT_TYPES.map(([code, label]) => (
        <label key={code} className="choice">
          <input type="radio" name="project_type" checked={value === code} onChange={() => onChange(code)} />
          {label}
        </label>
      ))}
    </div>
  )
}

// labelsOpen: open "Change Field Labels" (e.g. when a label has unsaved edits).
export function FormSettings({ form, set, labelsOpen }: Props & { labelsOpen?: boolean }) {
  return (
    <>
      <div className="field">
        <span className="label">File Upload</span>
        <div className="choices" role="radiogroup">
          {FILE_REQUIREMENTS.map(([code, label]) => (
            <label key={code} className="choice">
              <input
                type="radio"
                name="file_requirement"
                checked={form.fileRequirement === code}
                onChange={() => set('fileRequirement', code)}
              />
              {label}
            </label>
          ))}
        </div>
      </div>
      {form.fileRequirement !== 'none' && (
        <div className="field">
          <span className="label">Accepted Files</span>
          <div className="choices">
            {MEDIA_KINDS.map(([kind, label]) => {
              const kinds = splitKinds(form.acceptedKinds)
              const on = kinds.includes(kind)
              return (
                <label key={kind} className="choice">
                  <input
                    type="checkbox"
                    checked={on}
                    // At least one kind stays selected.
                    disabled={on && kinds.length === 1}
                    onChange={() =>
                      set('acceptedKinds', joinKinds(on ? kinds.filter((k) => k !== kind) : [...kinds, kind]))
                    }
                  />
                  {label}
                </label>
              )
            })}
          </div>
        </div>
      )}
      <div className="pair">
        <div className="field">
          <span className="label">Participants per Submission</span>
          <label className="switch">
            <input
              type="checkbox"
              checked={form.limitParticipants}
              onChange={(e) => set('limitParticipants', e.target.checked)}
            />
            Set a Limit
          </label>
          {form.limitParticipants && (
            <div className="input narrow" style={{ width: 170 }}>
              <input
                type="number"
                min={1}
                required
                aria-label="Max participants"
                value={form.maxParticipants}
                onChange={(e) => set('maxParticipants', e.target.value)}
              />
              <span className="unit">people</span>
            </div>
          )}
        </div>
        <div className="field" hidden={!acceptsTimed(form)}>
          <label className="label" htmlFor="len">Max Video / Audio Length</label>
          <div className="input narrow">
            <input
              id="len"
              type="number"
              min={0.5}
              step="any"
              placeholder="None"
              value={form.maxMinutes}
              onChange={(e) => set('maxMinutes', e.target.value)}
            />
            <span className="unit">min</span>
          </div>
        </div>
      </div>
      <div className="field">
        <label className="label" htmlFor="agree">Agreement Checkbox Text</label>
        <div className="input wide">
          <textarea id="agree" rows={5} value={form.agreement} onChange={(e) => set('agreement', e.target.value)} />
        </div>
      </div>
      <details open={labelsOpen || undefined}>
        <summary>Change Field Labels</summary>
        <div className="pair">
          {LABEL_KEYS.filter((k) => k !== 'fileLabel' || form.fileRequirement !== 'none').map((k) => (
            <div className="field" key={k}>
              <label className="label" htmlFor={k}>{LABEL_NAMES[k]}</label>
              <div className="input">
                <input id={k} required maxLength={60} value={form[k]} onChange={(e) => set(k, e.target.value)} />
              </div>
            </div>
          ))}
        </div>
      </details>
    </>
  )
}

// groupsLink: set when the project has review groups, which decide who
// reviews each act instead of the stepper.
export function ReviewSettings({ form, set, groupsLink }: Props & { groupsLink?: ReactNode }) {
  return (
    <>
      <div className="field">
        <span className="label">Reviewers per Submission</span>
        {groupsLink ? (
          <div className="value">Everyone in the Act's Review Groups {groupsLink}</div>
        ) : (
        <div className="stepper">
          <button
            type="button"
            aria-label="Fewer reviewers"
            disabled={form.reviewers <= 1}
            onClick={() => set('reviewers', form.reviewers - 1)}
          >−</button>
          <output aria-live="polite">{form.reviewers}</output>
          <button
            type="button"
            aria-label="More reviewers"
            disabled={form.reviewers >= MAX_REVIEWERS}
            onClick={() => set('reviewers', form.reviewers + 1)}
          >+</button>
        </div>
        )}
      </div>
      <div className="field">
        <span className="label">When Reviewers Disagree</span>
        <div className="choices" role="radiogroup">
          {DECISION_RULES.map(([code, label]) => (
            <label key={code} className="choice">
              <input
                type="radio"
                name="decision_rule"
                checked={form.decisionRule === code}
                onChange={() => set('decisionRule', code)}
              />
              {label}
            </label>
          ))}
        </div>
        <p className="muted rule-explain">{RULE_EXPLANATIONS[form.decisionRule]}</p>
      </div>
      <div className="field">
        <span className="label">Scoring</span>
        <label className="switch">
          <input type="checkbox" checked={form.scoreRequired} onChange={(e) => set('scoreRequired', e.target.checked)} />
          Score Each Vote 1–5
        </label>
      </div>
    </>
  )
}

export function FileSettings({ form, set }: Props) {
  return (
    <>
      <div className="field">
        <span className="label">Original Uploads</span>
        <div className="choices" role="radiogroup">
          {RETENTION.map(([code, label]) => (
            <label key={code} className="choice">
              <input
                type="radio"
                name="retention"
                checked={form.retention === code}
                onChange={() => set('retention', code)}
              />
              {label}
            </label>
          ))}
        </div>
      </div>
      {form.retention === 'after_conversion' && (
        <div className="field">
          <label className="label" htmlFor="grace">Wait Before Deleting</label>
          <div className="input narrow">
            <input
              id="grace"
              type="number"
              min={0}
              required
              value={form.graceDays}
              onChange={(e) => set('graceDays', e.target.value)}
            />
            <span className="unit">days</span>
          </div>
          <p className="warn">Once originals are deleted, Reprocess no longer works for those files.</p>
        </div>
      )}
    </>
  )
}

export function ShowSettings({ form, set }: Props) {
  return (
    <div className="field">
      <label className="label" htmlFor="target">Target Show Length</label>
      <div className="input narrow">
        <input
          id="target"
          type="number"
          min={1}
          step="any"
          placeholder="None"
          value={form.targetMinutes}
          onChange={(e) => set('targetMinutes', e.target.value)}
        />
        <span className="unit">min</span>
      </div>
    </div>
  )
}

// The FAQ page: a switch, then the questions in page order. Saved with the
// section's Save button like other settings.
export function FaqSettings({ form, set }: Props) {
  const items = parseFaq(form.faq)
  const setItems = (next: FaqItem[]) => set('faq', joinFaq(next))
  const edit = (i: number, patch: Partial<FaqItem>) => setItems(items.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  const blank = (x: FaqItem) => !x.question.trim() && !x.answer.trim()

  function toggle(on: boolean) {
    set('faqEnabled', on)
    // Start with an empty question to fill in; turning it off drops untouched ones.
    if (on && items.length === 0) setItems([{ question: '', answer: '' }])
    if (!on) setItems(items.filter((x) => !blank(x)))
  }

  function move(i: number, by: -1 | 1) {
    const next = [...items]
    ;[next[i], next[i + by]] = [next[i + by], next[i]]
    setItems(next)
  }

  return (
    <>
      <label className="switch">
        <input type="checkbox" checked={form.faqEnabled} onChange={(e) => toggle(e.target.checked)} />
        Show FAQ Page
      </label>
      {form.faqEnabled && (
        <ol className="form-fields faq-edit">
          {items.map((x, i) => (
            <li key={i}>
              <MoveButtons label={x.question.trim() || `Question ${i + 1}`} index={i} count={items.length} onMove={(by) => move(i, by)} />
              <div className="faq-edit-fields">
                <div className="input wide">
                  <input
                    required
                    autoFocus={blank(x) && i === items.length - 1 && items.length > 1}
                    maxLength={300}
                    aria-label={`Question ${i + 1}`}
                    placeholder="Question"
                    value={x.question}
                    onChange={(e) => edit(i, { question: e.target.value })}
                  />
                </div>
                <div className="input wide">
                  <textarea
                    required
                    rows={3}
                    maxLength={5000}
                    aria-label={`Answer ${i + 1}`}
                    placeholder="Answer"
                    value={x.answer}
                    onChange={(e) => edit(i, { answer: e.target.value })}
                  />
                </div>
              </div>
              <button
                type="button"
                className="textbtn"
                aria-label={`Remove question ${i + 1}`}
                onClick={() => setItems(items.filter((_, j) => j !== i))}
              >
                Remove
              </button>
            </li>
          ))}
          {items.length < 100 && (
            <AddFieldRow open={false} label="Add Question" onOpen={() => setItems([...items, { question: '', answer: '' }])} />
          )}
        </ol>
      )}
    </>
  )
}
