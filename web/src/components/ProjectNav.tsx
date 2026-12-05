import { NavLink, Navigate, useParams } from 'react-router'
import { useAccess } from '../lib/useAccess'

// The project's sections, shown in the top bar on every project page.
// Overview and Settings are for managers; RLS enforces the rest.
export default function ProjectNav({ projectId }: { projectId: string }) {
  const access = useAccess(projectId)
  const base = `/projects/${projectId}`
  const cls = ({ isActive }: { isActive: boolean }) => (isActive ? 'active' : undefined)
  return (
    <nav className="project-nav" aria-label="Project">
      {access?.isManager && <NavLink to={`${base}/overview`} className={cls}>Overview</NavLink>}
      <NavLink to={`${base}/review`} className={cls}>Submissions</NavLink>
      <NavLink to={`${base}/results`} className={cls}>Results</NavLink>
      {access?.isManager && <NavLink to={`${base}/settings`} className={cls}>Settings</NavLink>}
    </nav>
  )
}

// /projects/:id lands managers on the Overview and everyone else on Submissions.
export function ProjectHome() {
  const { projectId = '' } = useParams()
  const access = useAccess(projectId)
  if (!access) return <p className="loading">Loading…</p>
  return <Navigate to={access.isManager ? 'overview' : 'review'} replace />
}
