import type { ReactNode } from 'react'
import { HashRouter, Link, Navigate, Route, Routes, useMatch } from 'react-router'
import { AuthProvider, useAuth } from './auth/AuthProvider'
import { supabase } from './lib/supabase'
import SignIn from './pages/SignIn'
import Projects from './pages/Projects'
import NewProject from './pages/NewProject'
import ProjectSettings from './pages/ProjectSettings'
import AdminRequests from './pages/AdminRequests'
import PublicForm from './pages/PublicForm'
import PublicFaq from './pages/PublicFaq'
import ReviewList from './pages/ReviewList'
import ReviewDetail, { ReviewQueue } from './pages/ReviewDetail'
import Results from './pages/Results'
import Overview from './pages/Overview'
import Decide from './pages/Decide'
import ProjectNav, { ProjectHome } from './components/ProjectNav'

import { LOGO_URL } from './lib/format'

// Hash router: GitHub Pages can't serve deep links, so routes live after /#/.
export default function App() {
  return (
    <AuthProvider>
      <HashRouter>
        <Routes>
          <Route path="/sign-in" element={<SignInRoute />} />
          {/* Public: performers and other submitters never sign in. */}
          <Route path="/f/:slug" element={<PublicForm />} />
          <Route path="/f/:slug/faq" element={<PublicFaq />} />
          <Route path="/" element={<RequireAuth><Projects /></RequireAuth>} />
          <Route path="/projects/new" element={<RequireAuth><NewProject /></RequireAuth>} />
          <Route
            path="/projects/:projectId/settings/:section?"
            element={<RequireAuth><ProjectSettings /></RequireAuth>}
          />
          <Route path="/projects/:projectId" element={<RequireAuth><ProjectHome /></RequireAuth>} />
          <Route path="/projects/:projectId/overview" element={<RequireAuth><Overview /></RequireAuth>} />
          <Route path="/projects/:projectId/review" element={<RequireAuth><ReviewList /></RequireAuth>} />
          <Route path="/projects/:projectId/review/queue" element={<RequireAuth><ReviewQueue /></RequireAuth>} />
          <Route path="/projects/:projectId/results" element={<RequireAuth><Results /></RequireAuth>} />
          <Route path="/projects/:projectId/decide/:submissionId" element={<RequireAuth><Decide /></RequireAuth>} />
          <Route
            path="/projects/:projectId/review/:submissionId"
            element={<RequireAuth><ReviewDetail /></RequireAuth>}
          />
          <Route path="/admin/requests" element={<RequireAuth><AdminRequests /></RequireAuth>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </HashRouter>
    </AuthProvider>
  )
}

function SignInRoute() {
  const { session, loading } = useAuth()
  if (loading) return <p className="loading">Loading…</p>
  return session ? <Navigate to="/" replace /> : <SignIn />
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading } = useAuth()
  const match = useMatch('/projects/:projectId/*')
  const projectId = match?.params.projectId !== 'new' ? match?.params.projectId : undefined
  if (loading) return <p className="loading">Loading…</p>
  if (!session) return <Navigate to="/sign-in" replace />
  return (
    <>
      <header className="topbar">
        <Link to="/" className="brand">
          <img src={LOGO_URL} alt="" />
          ChooseTogether
        </Link>
        {projectId && <ProjectNav projectId={projectId} />}
        <span className="who">{session.user.email}</span>
        <button className="textbtn" onClick={() => supabase.auth.signOut()}>Sign Out</button>
      </header>
      {children}
    </>
  )
}
