import { Link } from 'react-router'

// Switches between a project's Review and Settings pages.
export default function ProjectTabs({ projectId, current }: { projectId: string; current: 'review' | 'settings' }) {
  return (
    <nav className="proj-tabs" aria-label="Project">
      <Link to={`/projects/${projectId}/review`} aria-current={current === 'review' ? 'page' : undefined}>
        Review
      </Link>
      <Link to={`/projects/${projectId}/settings`} aria-current={current === 'settings' ? 'page' : undefined}>
        Settings
      </Link>
    </nav>
  )
}
