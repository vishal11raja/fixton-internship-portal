import { BookOpen, ChevronRight, GraduationCap, LayoutGrid, Layers, Ticket, FileText, Award, ShieldCheck, Users, Bell, LogOut, FolderKanban } from 'lucide-react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'

const studentNav = [
  ['/', 'Overview', LayoutGrid], ['/domains', 'Internship Domains', Layers], ['/learning', 'My Learning', BookOpen],
  ['/notes', 'PDF Notes', FileText], ['/projects', 'Final Projects', FolderKanban], ['/certificates', 'Certificates', Award],
]
const adminNav = [
  ['/admin', 'Overview', LayoutGrid], ['/admin/students', 'Students', Users], ['/admin/domains', 'Domains', Layers],
  ['/admin/invites', 'Invite Codes', Ticket], ['/admin/reviews', 'Project Reviews', Bell], ['/admin/certificates', 'Certificates', Award],
]

export function Brand() {
  return <Link className="brand" to="/"><span className="brand-mark"><GraduationCap size={23} /></span><span><strong>FIXTON<span>.</span></strong><small>INTERNSHIP PORTAL</small></span></Link>
}

export function Shell({ admin = false, student, pending, projectUnlocked, onSignOut }) {
  const { pathname } = useLocation()
  const nav = admin ? adminNav : studentNav
  const title = nav.find(([path]) => path === pathname)?.[1] ?? 'Course Workspace'
  const initials = student.name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join('')
  return <div className="shell">
    <aside className="sidebar">
      <Brand />
      <div className="sidebar-content">
        <div className="nav-caption">{admin ? 'ADMIN WORKSPACE' : 'STUDENT WORKSPACE'}</div>
        <nav aria-label={admin ? 'Admin workspace' : 'Student workspace'}>{nav.map(([path, label, Icon]) => {
          const locked = path === '/projects' && !projectUnlocked
          return <NavLink key={path} to={path} end aria-disabled={locked || undefined}
            title={locked ? 'Complete a course to unlock its final project' : undefined}
            onClick={locked ? (event) => event.preventDefault() : undefined}>
            <Icon size={18} />{label}{admin && path.endsWith('reviews') && pending > 0 && <span className="nav-count">{pending}</span>}
          </NavLink>
        })}</nav>
      </div>
      <div className="sidebar-bottom">
        <NavLink to={admin ? '/' : '/admin/login'}><ShieldCheck size={18} />{admin ? 'Student workspace' : 'Admin portal'}</NavLink>
        <button type="button" onClick={onSignOut}><LogOut size={18} />Sign out</button>
      </div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <div className="breadcrumbs"><span>Workspace</span><ChevronRight size={14} /><strong>{title}</strong></div>
        <div className="top-actions">{admin ? <Link aria-label={pending + ' unread project notifications'} className="avatar notification-bell" to="/admin/reviews">
          <Bell size={17} />{pending > 0 && <span aria-hidden="true">{pending > 99 ? '99+' : pending}</span>}
        </Link>
          : <span title={student.name} className="avatar">{initials}</span>}</div>
      </header>
      <main><Outlet /></main>
      <footer><span>© {new Date().getFullYear()} Fixton Technologies</span><span>Internship Learning Platform</span></footer>
    </div>
  </div>
}

export function PageTitle({ title, children }) {
  return <header className="page-title"><h1>{title}</h1>{children && <p>{children}</p>}</header>
}

export function Empty({ icon: Icon = LockIcon, title, children }) {
  return <section className="panel empty"><span className="icon-box"><Icon size={23} /></span><h3>{title}</h3>{children}</section>
}

function LockIcon({ size }) { return <Ticket size={size} /> }

