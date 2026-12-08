import { Navigate, Route, Routes } from 'react-router-dom'
import { Empty, Shell } from './components/Shell.jsx'
import { useEnrollmentData } from './lib/enrollment.js'
import { loadLearningOverview, useLearningRequest } from './lib/learning.js'
import { loadStudentProjects, loadUnreadProjects, useProjectChanges } from './lib/projects.js'
import { Admin, DomainEditor } from './pages/Admin.jsx'
import { StudentHome, StudentLibrary } from './pages/Student.jsx'
import Course from './pages/Course.jsx'
import { AdminProjectReviews, StudentProjects } from './pages/Projects.jsx'

const emptyNotifications = async () => 0

export default function AuthenticatedPortal({ auth }) {
  const isAdmin = auth.role === 'admin'
  const { data, error, refresh } = useEnrollmentData(auth.profile.id, isAdmin)
  const learning = useLearningRequest(loadLearningOverview)
  const projects = useLearningRequest(loadStudentProjects)
  const notifications = useLearningRequest(isAdmin ? loadUnreadProjects : emptyNotifications)
  useProjectChanges(isAdmin ? 'notifications' : 'student', isAdmin ? notifications.refresh : projects.refresh, auth.profile.id)
  const domains = data?.domains ?? []
  const enrollments = Object.create(null)
  for (const row of data?.enrollments ?? []) {
    if (row.student_id === auth.profile.id) {
      enrollments[row.domain_id] = row
    }
  }
  const student = { name: auth.profile.name?.trim() || 'Student', enrollments }
  const props = { data, domains, notifications, refresh }
  const studentProps = { domains, student, learning, projects, refresh: () => { refresh(); learning.refresh(); projects.refresh() } }
  const projectUnlocked = projects.data?.some((row) => row.eligible)
  const landing = auth.role === 'admin' ? '/admin' : '/'
  const notice = error ? <Empty title="Enrollment data unavailable"><p role="alert">{error}</p><button className="button secondary" onClick={refresh}>Try again</button></Empty> :
    !data ? <Empty title="Loading enrollment data"><p role="status">Connecting to Supabase…</p></Empty> : null
  const show = (screen) => data ? <>{notice}{screen}</> : notice

  return <Routes>
    {['/login', '/register', '/admin/login'].map((path) => <Route key={path} path={path} element={<Navigate to={landing} replace />} />)}
    <Route element={<Shell student={student} projectUnlocked={projectUnlocked} onSignOut={auth.signOut} />}>
      <Route index element={show(<StudentHome key="overview" {...studentProps} />)} />
      <Route path="domains" element={show(<StudentHome key="catalog" catalog {...studentProps} />)} />
      {['learning', 'notes'].map((kind) => <Route key={kind} path={kind} element={show(<StudentLibrary kind={kind} {...studentProps} />)} />)}
      {['projects', 'certificates'].map((kind) => <Route key={kind} path={kind} element={show(<StudentProjects kind={kind} request={projects} domains={domains} />)} />)}
      <Route path="learn/:domainId/:lessonId?" element={show(<Course student={student} domains={domains} accountId={auth.profile.id}
        onProgress={() => { learning.refresh(); projects.refresh() }} />)} />
    </Route>
    <Route path="admin" element={auth.role === 'admin'
      ? <Shell admin student={student} pending={notifications.data ?? 0} onSignOut={auth.signOut} />
      : <Navigate to="/" replace />}>
      <Route index element={show(<Admin key="home" section="home" {...props} />)} />
      {['students', 'domains', 'invites'].map((section) => <Route key={section} path={section} element={show(<Admin key={section} section={section} {...props} />)} />)}
      <Route path="reviews" element={show(<AdminProjectReviews onChange={notifications.refresh} />)} />
      <Route path="certificates" element={show(<AdminProjectReviews key="certificates" certificates onChange={notifications.refresh} />)} />
      <Route path="domains/:domainId" element={show(<DomainEditor {...props} />)} />
      <Route path="domains/:domainId/test/:sessionId/:lessonId?" element={show(<Course testing student={student} domains={domains} />)} />
      <Route path="*" element={<Navigate to={landing} replace />} />
    </Route>
    <Route path="*" element={<Navigate to={landing} replace />} />
  </Routes>
}


