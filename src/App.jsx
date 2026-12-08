import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Brand, PageTitle } from './components/Shell.jsx'
import { useAuth } from './lib/auth.js'
import Access from './pages/Access.jsx'

const AuthenticatedPortal = lazy(() => import('./AuthenticatedPortal.jsx'))

function AuthNotice({ auth }) {
  return <div className="access"><Brand /><section className="panel access-card">
    <PageTitle title={auth.status === 'loading' ? 'Please wait' : 'Portal access unavailable'} />
    <p role={auth.status === 'loading' ? 'status' : 'alert'}>{auth.message}</p>
    {auth.status === 'error' && <div className="access-links">
      {!auth.signOutOnly && <button className="button secondary" onClick={auth.retry}>Try again</button>}
      <button className="button secondary" onClick={auth.signOut}>Sign out</button>
    </div>}
  </section></div>
}

function AuthEntry({ auth }) {
  const { pathname } = useLocation()
  const mode = pathname === '/admin/login' ? 'admin' : pathname === '/register' ? 'register' : 'student'
  if (auth.status !== 'anonymous') return <AuthNotice auth={auth} />
  return <Access key={mode} mode={mode} initialError={auth.message} />
}

export default function App() {
  const auth = useAuth()
  return <BrowserRouter>
    {auth.status === 'ready' ? <Suspense fallback={<AuthNotice auth={{ status: 'loading', message: 'Loading your workspace…' }} />}><AuthenticatedPortal key={auth.profile.id} auth={auth} /></Suspense> :
      <Routes>
        {['/login', '/register', '/admin/login'].map((path) => <Route key={path} path={path} element={<AuthEntry auth={auth} />} />)}
        <Route path="/admin/*" element={auth.status === 'anonymous' ? <Navigate to="/admin/login" replace /> : <AuthNotice auth={auth} />} />
        <Route path="*" element={auth.status === 'anonymous' ? <Navigate to="/login" replace /> : <AuthNotice auth={auth} />} />
      </Routes>}
  </BrowserRouter>
}

