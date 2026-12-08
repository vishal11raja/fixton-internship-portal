import { useEffect, useState } from 'react'
import { ArrowRight, Bell, Layers, Ticket, Users } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Empty, PageTitle } from '../components/Shell.jsx'
import { webUrl } from '../data/portal.js'
import { createInvite, inviteStatus } from '../lib/enrollment.js'
import { supabase } from '../lib/supabase.js'
import { AdminCourse, CourseInventory } from './AdminContent.jsx'
import { AdminProjectEditor } from './Projects.jsx'

const titles = { home: 'Admin overview', students: 'Student management', domains: 'Domain management', invites: 'Invite codes', reviews: 'Project reviews', certificates: 'Certificate management' }

async function saveRow(query, refresh) {
  try {
    const { data, error } = await query.select('id').abortSignal(AbortSignal.timeout(15000)).maybeSingle()
    if (error?.code === '23503') return 'This domain is referenced by existing records and cannot be removed.'
    if (error || !data) return 'Could not confirm the change. Refresh and check your administrator access.'
    refresh()
  } catch {
    return 'Could not confirm the change. Try again.'
  }
}

export function Admin({ section, data, domains, notifications, refresh }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (section !== 'home' && section !== 'invites') return
    const timer = window.setInterval(() => setNow(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [section])

  const pending = notifications.data ?? 0
  const domainNames = new Map(domains.map(({ id, title }) => [id, title]))
  const enrollmentsByStudent = new Map()
  for (const row of data.enrollments) {
    if (!enrollmentsByStudent.has(row.student_id)) enrollmentsByStudent.set(row.student_id, [])
    enrollmentsByStudent.get(row.student_id).push(row)
  }
  const stats = [
    [Users, 'Students', data.students.length], [Layers, 'Domains', domains.length],
    [Ticket, 'Unused invites', data.invites.filter((invite) => inviteStatus(invite, now) === 'Available').length],
    [Bell, 'Unread project notifications', notifications.data ?? '—'],
  ]

  return <><PageTitle title={titles[section]}>{section === 'students' ? 'Student profiles and enrollments from Supabase.' : 'Manage the Fixton internship workspace.'}</PageTitle>
    {section === 'home' && <>
      <div className="stats admin-stats">{stats.map(([Icon, label, value]) => <div className="panel stat" key={label}><span className="icon-box violet"><Icon size={20} /></span><div><strong>{value}</strong><span>{label}</span></div></div>)}</div>
      <section className="panel resource stack"><h2>Project notifications</h2><p>{notifications.error ? notifications.error : pending ? pending + ' unread notifications.' : notifications.data === undefined ? 'Loading notifications…' : 'You are up to date.'}</p><Link className="button primary" to="/admin/reviews">Open review queue <ArrowRight size={16} /></Link></section>
    </>}
    {section === 'students' && (data.students.length ? <div className="stack">{data.students.map((student) => {
      const enrollments = enrollmentsByStudent.get(student.id) ?? []
      return <section className="panel resource stack" key={student.id}><h2>{student.name || student.email || 'Student'}</h2>
        <p>{[student.email, student.college, student.department].filter(Boolean).join(' · ')}</p>
        <details><summary>Edit student profile</summary><div className="details-body">
          <Fields values={student} fields={ [['name', 'Full name'], ['college', 'College name', 'text', true], ['department', 'Department', 'text', true]] }
            onSave={(changes) => saveRow(supabase.from('profiles').update(changes).eq('id', student.id), refresh)} />
        </div></details>
        <p>{enrollments.length ? enrollments.length + ' enrolled domain' + (enrollments.length === 1 ? '' : 's') : 'No enrollments.'}</p>
        {enrollments.map((row) => <div className="record" key={row.domain_id}><strong>{domainNames.get(row.domain_id) ?? row.domain_id}</strong></div>)}
      </section>
    })}</div> : <Empty icon={Users} title="No student profiles" />)}
    {section === 'domains' && <div className="stack">
      <section className="panel resource stack"><h2>Add a domain</h2>
        <Fields fields={ [['title', 'Domain name']] } action="Add domain" layout="stack"
          onSave={(changes) => saveRow(supabase.from('domains').insert({ id: crypto.randomUUID(), ...changes }), refresh)} />
      </section>
      <CourseInventory domains={domains} />
    </div>}
    {section === 'invites' && <InviteManager domains={domains} invites={data.invites} domainNames={domainNames} now={now} refresh={refresh} />}
  </>
}

function InviteManager({ domains, invites, domainNames, now, refresh }) {
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  const [issued, setIssued] = useState(null)

  async function generate(event) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const values = new FormData(form)
    const domainId = values.get('domain')
    const email = values.get('email').trim()
    setBusy(true)
    setNotice(null)
    try {
      const code = await createInvite(domainId, email)
      setIssued({ code, email, domainId })
      setNotice({ text: 'Invite created. Copy it now and send it to the recipient.' })
      form.reset()
    } catch (error) {
      setNotice({ error: true, text: error.message })
    } finally {
      refresh()
      setBusy(false)
    }
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(issued.code)
      setNotice({ text: 'Invite code copied.' })
    } catch {
      setNotice({ error: true, text: 'Clipboard unavailable. Select and copy the displayed code.' })
    }
  }

  return <div className="stack">
    <form className="panel resource stack" onSubmit={generate} aria-busy={busy}>
      <h2>Generate a single-use invite</h2>
      <label>Internship domain<select name="domain" required disabled={busy}>{domains.map((domain) => <option key={domain.id} value={domain.id}>{domain.title}</option>)}</select></label>
      <label>Recipient email<input name="email" type="email" required maxLength={254} disabled={busy} /></label>
      <button className="button primary" disabled={busy || !domains.length}>{busy ? 'Generating…' : 'Generate code'}</button>
    </form>
    {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
    {issued && <div className="panel resource record">
      <div><h3>New invite</h3><code>{issued.code}</code><p>{domainNames.get(issued.domainId)} · {issued.email} · Expires in seven days</p></div>
      <button className="button secondary" onClick={copyCode}>Copy code</button>
    </div>}
    {!invites.length && <Empty icon={Ticket} title="No invites issued" />}
    {invites.map((invite) => <div className="panel resource record" key={invite.id}>
      <div><h3>{domainNames.get(invite.domain_id) ?? invite.domain_id}</h3><p>{invite.recipient_email} · {inviteStatus(invite, now)}</p></div>
      <p>Expires {new Date(invite.expires_at).toLocaleString()}</p>
    </div>)}
  </div>
}

function Fields({ fields, values = {}, onSave, action = 'Save changes', layout = 'form-grid' }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <form className={layout} aria-busy={busy} onSubmit={async (event) => {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const data = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]))
    for (const [name, label, type, optional] of fields) {
      if (!data[name] && !optional) return setError(label + ' is required.')
      if (type === 'url' && data[name] && !webUrl(data[name])) return setError(label + ' must use HTTP or HTTPS.')
    }
    setBusy(true)
    setError('')
    try {
      const result = await onSave(data)
      setError(result || 'Saved.')
      if (action.startsWith('Add') && !result) form.reset()
    } catch {
      setError('Could not save. Try again.')
    } finally {
      setBusy(false)
    }
  }}>{fields.map(([name, label, type, optional]) => <label key={name}>{label}{type === 'textarea' ? <textarea name={name} defaultValue={values[name]} required={!optional} rows={3} /> :
    <input name={name} defaultValue={values[name]} required={!optional} type={type || 'text'} min={type === 'number' ? 1 : undefined} />}</label>)}
    <div className="actions"><button className="button primary" disabled={busy}>{busy ? 'Saving…' : action}</button>{error && <small role="status">{error}</small>}</div>
  </form>
}

export function DomainEditor({ domains, refresh }) {
  const { domainId } = useParams()
  const navigate = useNavigate()
  const [deleteError, setDeleteError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const domain = domains.find((item) => item.id === domainId)
  if (!domain) return <Empty title="Domain unavailable"><Link to="/admin/domains">Back to domains</Link></Empty>
  return <><Link className="back-link" to="/admin/domains">← Domain management</Link><PageTitle title={domain.title} />
    <div className="stack">
      <section className="panel resource stack"><h2>Domain details</h2>
        <Fields key={domainId} values={domain} fields={ [['title', 'Domain name'], ['description', 'Description', 'textarea', true]] }
          onSave={(changes) => saveRow(supabase.from('domains').update(changes).eq('id', domainId), refresh)} />
        <button className="button secondary" disabled={deleting} onClick={async () => {
          if (!window.confirm('Delete this domain from the live catalog?')) return
          setDeleting(true)
          setDeleteError('')
          const error = await saveRow(supabase.from('domains').delete().eq('id', domainId), refresh)
          setDeleting(false)
          if (error) setDeleteError(error)
          else navigate('/admin/domains')
        }}>{deleting ? 'Deleting…' : 'Delete domain'}</button>
        {deleteError && <p role="alert">{deleteError}</p>}
      </section>
      <AdminCourse key={domainId} domainId={domainId} refreshCatalog={refresh} />
      <AdminProjectEditor domain={domain} />
    </div>
  </>
}



