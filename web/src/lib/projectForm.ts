// Project settings as the inputs hold them, shared by New Project (with the
// type presets) and Settings. Converted to/from DB columns here.
import type { Enums, Tables } from './database.types'
import { toLocalInput } from './format'
import { MEDIA_KINDS, type FieldType, type FileRequirement, type MediaKind } from './formFields'

type Project = Tables<'projects'>
export type ProjectType = Enums<'project_type'>

export type Form = {
  name: string
  slug: string
  closesAt: string // datetime-local value
  projectType: ProjectType
  limitParticipants: boolean
  maxParticipants: string
  maxMinutes: string
  agreement: string
  titleLabel: string
  descriptionLabel: string
  participantLabel: string
  participantsLabel: string
  fileLabel: string
  fileRequirement: FileRequirement
  acceptedKinds: string // comma list in MEDIA_KINDS order, so it compares as a plain value
  reviewers: number
  decisionRule: Enums<'decision_rule'>
  scoreRequired: boolean
  retention: Enums<'retention_policy'>
  graceDays: string
  targetMinutes: string
  faqEnabled: boolean
  faq: string // JSON of FaqItem[], so it compares as a plain value
}

export type SetForm = <K extends keyof Form>(key: K, value: Form[K]) => void

// One question on the project's public FAQ page.
export type FaqItem = { question: string; answer: string }

export function parseFaq(v: unknown): FaqItem[] {
  const list = typeof v === 'string' ? JSON.parse(v) : v
  if (!Array.isArray(list)) return []
  return list.map((x) => ({ question: String(x?.question ?? ''), answer: String(x?.answer ?? '') }))
}
export const joinFaq = (items: FaqItem[]) =>
  JSON.stringify(items.map(({ question, answer }) => ({ question, answer })))

// A custom form field before it's saved.
export type FieldDraft = {
  label: string
  type: FieldType
  required: boolean
  placeholder: string | null
  options: string[] | null
  // Single/multiple choice only: every option is a tag (the category field).
  is_category?: boolean
  // Options with answers that are left off the form.
  hidden_options?: string[]
}

// What a manager picks when inviting someone. Stored as role + in_review_rotation
// (a member with rotation on is a Reviewer, off is a Viewer).
export type InviteAs = 'co_manager' | 'reviewer' | 'viewer'
export const INVITE_AS: [InviteAs, string][] = [
  ['reviewer', 'Reviewer'],
  ['viewer', 'Viewer'],
  ['co_manager', 'Co-Manager'],
]
export function inviteRole(a: InviteAs): { role: 'co_manager' | 'member'; inReviewRotation: boolean } {
  if (a === 'co_manager') return { role: 'co_manager', inReviewRotation: false }
  return { role: 'member', inReviewRotation: a === 'reviewer' }
}
export const inviteLabel = (a: InviteAs) => INVITE_AS.find(([c]) => c === a)![1]

// Someone to invite when the project is created (New Project's Team step).
export type TeamInvite = { email: string; as: InviteAs }

// Codes are stored; labels live only in the UI.
export const PROJECT_TYPES: [ProjectType, string][] = [
  ['show', 'Show'],
  ['contest', 'Contest'],
  ['applications', 'Applications'],
  ['other', 'Custom'],
]
export const DECISION_RULES: [Enums<'decision_rule'>, string][] = [
  ['any_disagreement_to_owner', 'Owner Decides'],
  ['majority', 'Majority Wins'],
]
export const RETENTION: [Enums<'retention_policy'>, string][] = [
  ['until_results_sent', 'Keep Until Results Are Sent'],
  ['after_conversion', 'Delete After Conversion'],
  ['forever', 'Keep Forever'],
]
export const MAX_REVIEWERS = 10

export const LABEL_KEYS = ['titleLabel', 'descriptionLabel', 'participantLabel', 'participantsLabel', 'fileLabel'] as const
export const LABEL_NAMES: Record<(typeof LABEL_KEYS)[number], string> = {
  titleLabel: 'Title',
  descriptionLabel: 'Description',
  participantLabel: 'One Participant',
  participantsLabel: 'Several Participants',
  fileLabel: 'Choose One File',
}

export function joinKinds(kinds: MediaKind[]) {
  return MEDIA_KINDS.map(([k]) => k).filter((k) => kinds.includes(k)).join(',')
}
export const splitKinds = (v: string) => (v ? v.split(',') : []) as MediaKind[]
export const acceptsTimed = (f: Form) =>
  f.fileRequirement !== 'none' && splitKinds(f.acceptedKinds).some((k) => k === 'video' || k === 'audio')

// Blank = null (no limit / not set). Minutes are stored as whole seconds.
export const minutesToSeconds = (v: string) => (v.trim() === '' ? null : Math.round(Number(v) * 60))

export function toForm(p: Project): Form {
  return {
    name: p.name,
    slug: p.slug,
    closesAt: toLocalInput(p.submissions_close_at),
    projectType: p.project_type,
    limitParticipants: p.max_participants !== null,
    maxParticipants: String(p.max_participants ?? 6),
    maxMinutes: p.max_duration_seconds ? String(p.max_duration_seconds / 60) : '',
    agreement: p.agreement_text ?? '',
    titleLabel: p.title_label,
    descriptionLabel: p.description_label,
    participantLabel: p.participant_label,
    participantsLabel: p.participants_label,
    fileLabel: p.file_label,
    fileRequirement: p.file_requirement,
    acceptedKinds: joinKinds(p.accepted_kinds),
    reviewers: p.reviewers_per_submission,
    decisionRule: p.decision_rule,
    scoreRequired: p.score_required,
    retention: p.retention_policy,
    graceDays: String(p.retention_grace_days),
    targetMinutes: p.target_show_seconds ? String(p.target_show_seconds / 60) : '',
    faqEnabled: p.faq_enabled,
    faq: joinFaq(parseFaq(p.faq)),
  }
}

// ---------- presets ----------

// The database defaults: what "Custom" starts from.
export const BLANK_FORM: Form = {
  name: '',
  slug: '',
  closesAt: '',
  projectType: 'other',
  limitParticipants: false,
  maxParticipants: '6',
  maxMinutes: '',
  agreement: '',
  titleLabel: 'Title',
  descriptionLabel: 'Description',
  participantLabel: 'Participant',
  participantsLabel: 'Participants',
  fileLabel: 'File',
  fileRequirement: 'required',
  acceptedKinds: 'video,audio,image,text',
  reviewers: 2,
  decisionRule: 'any_disagreement_to_owner',
  scoreRequired: false,
  retention: 'until_results_sent',
  graceDays: '0',
  targetMinutes: '',
  faqEnabled: false,
  faq: '[]',
}

type Preset = { form: Partial<Form>; fields: FieldDraft[]; tags: string[] }

export const PRESETS: Record<ProjectType, Preset> = {
  show: {
    form: {
      titleLabel: 'Act Title',
      descriptionLabel: 'Act Description',
      participantLabel: 'Performer',
      participantsLabel: 'Performers',
      fileLabel: 'Audition Video',
      acceptedKinds: 'video',
      maxMinutes: '5',
      scoreRequired: true,
      targetMinutes: '90',
    },
    fields: [
      {
        label: 'Stage & Equipment Needs',
        type: 'long_text',
        required: false,
        placeholder: 'e.g. 2 handheld mics, piano, chair',
        options: null,
      },
    ],
    tags: ['Solo', 'Group', 'Music', 'Singing', 'Humor'],
  },
  contest: {
    form: {
      titleLabel: 'Entry Title',
      participantLabel: 'Entrant',
      participantsLabel: 'Entrants',
      fileLabel: 'Entry',
      reviewers: 3,
      decisionRule: 'majority',
      scoreRequired: true,
    },
    fields: [],
    tags: [],
  },
  applications: {
    form: {
      titleLabel: 'Application Title',
      descriptionLabel: 'About You',
      participantLabel: 'Applicant',
      participantsLabel: 'Applicants',
      limitParticipants: true,
      maxParticipants: '1',
      fileLabel: 'Supporting Document',
      fileRequirement: 'optional',
      acceptedKinds: 'image,text',
      scoreRequired: true,
    },
    fields: [],
    tags: [],
  },
  other: { form: {}, fields: [], tags: [] },
}

// The settings object create_project() and project requests take
// (see apply_project_settings() in the database).
export function toSettings(f: Form, fields: FieldDraft[], tags: string[], invites: TeamInvite[] = []) {
  return {
    project_type: f.projectType,
    title_label: f.titleLabel.trim(),
    description_label: f.descriptionLabel.trim(),
    participant_label: f.participantLabel.trim(),
    participants_label: f.participantsLabel.trim(),
    file_label: f.fileLabel.trim(),
    file_requirement: f.fileRequirement,
    accepted_kinds: splitKinds(f.acceptedKinds),
    max_participants: f.limitParticipants ? Number(f.maxParticipants) : null,
    max_duration_seconds: acceptsTimed(f) ? minutesToSeconds(f.maxMinutes) : null,
    agreement_text: f.agreement.trim() || null,
    reviewers_per_submission: f.reviewers,
    decision_rule: f.decisionRule,
    score_required: f.scoreRequired,
    retention_policy: f.retention,
    retention_grace_days: Number(f.graceDays || 0),
    target_show_seconds: f.projectType === 'show' ? minutesToSeconds(f.targetMinutes) : null,
    fields,
    tags,
    invites: invites.map((i) => {
      const { role, inReviewRotation } = inviteRole(i.as)
      return { email: i.email, role, in_review_rotation: inReviewRotation }
    }),
  }
}
