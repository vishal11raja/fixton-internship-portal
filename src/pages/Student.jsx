import { useCallback, useState } from 'react'
import { ArrowDownToLine, ArrowRight, ArrowUpRight, Award, BookOpen, FileText, Layers, LockKeyhole, Search, Sparkles, Ticket, UnlockKeyhole, CircleCheck, Brain, CodeXml, ChartNoAxesCombined, ShieldCheck, Cloud, PenTool, Smartphone, Cpu, Bot, BriefcaseBusiness, Terminal } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Empty, PageTitle } from '../components/Shell.jsx'
import { webUrl } from '../data/portal.js'
import { redeemInvite } from '../lib/enrollment.js'
import { learningProgress, loadNotes, noteUrl, useLearningRequest } from '../lib/learning.js'

const icons = { Brain, CodeXml, ChartNoAxesCombined, ShieldCheck, Cloud, PenTool, Smartphone, Cpu, Bot, BriefcaseBusiness, Layers }

export function StudentHome({ student, domains, refresh, learning, projects, catalog = false }) {
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const enrolled = domains.filter((domain) => student.enrollments[domain.id])
  const stats = [
    [Layers, 'Available domains', domains.length, 'violet'],
    [BookOpen, 'Enrolled domains', enrolled.length, 'blue'],
    [CircleCheck, 'Lessons completed', learning.data ? learning.data.reduce((total, row) => total + Number(row.passed), 0) : '—', 'green'],
    [Award, 'Certificates issued', projects.data ? projects.data.filter((row) => row.issued_at).length : '—', 'amber'],
  ]

  async function redeem(event) {
    event.preventDefault()
    const form = event.currentTarget
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      const domainId = await redeemInvite(new FormData(form).get('code'))
      const title = domains.find((domain) => domain.id === domainId)?.title
      setMessage(title ? title + ' unlocked.' : 'Enrollment confirmed.')
      form.reset()
    } catch (error) {
      setMessage(error.message)
    } finally {
      refresh()
      setBusy(false)
    }
  }

  const filtered = domains.filter((domain) => (domain.title + ' ' + domain.description).toLowerCase().includes(query.trim().toLowerCase()))
  return <>
    {catalog ? <PageTitle title="Internship domains">Browse the catalog and unlock a track with your invite code.</PageTitle> :
      <section className="hero">
        <div className="hero-copy"><span className="eyebrow"><Sparkles size={14} /> STUDENT DASHBOARD</span>
          <h1>Welcome back,<br /><em>{student.name.split(/\s+/)[0]}.</em></h1>
          <p>Build practical skills, track your progress, and work toward your internship certificate.</p>
          <Link className="button hero-button" to="/domains">Explore domains <ArrowRight size={16} /></Link>
        </div>
        <div className="hero-art" aria-hidden="true"><div className="orbit orbit-one" /><div className="orbit orbit-two" /><div className="terminal"><div className="terminal-bar"><i /><i /><i /><span>workspace.js</span></div><div className="terminal-body"><div><b>const</b> internship = {'{'}</div><div> &nbsp; mode: <em>'hands-on'</em>,</div><div> &nbsp; progress: <strong>0</strong>,</div><div> &nbsp; status: <em>'ready'</em></div><div>{'}'}</div></div></div><span className="float float-code"><CodeXml /></span><span className="float float-terminal"><Terminal size={19} /></span></div>
      </section>}
    {!catalog && <div className="stats">{stats.map(([Icon, label, value, color]) => <article className="panel stat" key={label}><span className={'icon-box ' + color}><Icon size={20} /></span><div><strong>{value}</strong><span>{label}</span></div></article>)}</div>}
    {learning.error && <LearningNotice request={learning} />}
    <section className="panel invite" id="invite">
      <span className="icon-box violet"><Ticket size={23} /></span><div><h2>Have an invite code?</h2><p>Redeem your unique code to unlock your internship domain.</p></div>
      <form onSubmit={redeem} aria-busy={busy}><input aria-label="Internship invite code" name="code" placeholder="Enter invite code" autoComplete="off" spellCheck={false} required /><button className="button primary" disabled={busy}><UnlockKeyhole size={15} /> {busy ? 'Redeeming…' : 'Unlock domain'}</button></form>
      <small className="invite-hint" role="status">{message || 'Use the code issued to your verified email address.'}</small>
    </section>
    <div className="section-heading"><div><h2>Internship Domains</h2><p>{domains.length} tracks to explore</p></div><label className="search"><Search size={17} /><input aria-label="Search domains" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search domains…" /></label></div>
    {filtered.length ? <div className="domain-grid">{filtered.map((domain) => {
      const Icon = icons[domain.icon] ?? Layers
      const enrollment = student.enrollments[domain.id]
      const summary = learning.data?.find((row) => row.domain_id === domain.id)
      const { percent } = learningProgress(summary?.total, summary?.passed)
      return <article key={domain.id} className="panel domain" style={{ '--track': domain.color }}>
        <div className="domain-top"><span className="icon-box track-icon"><Icon size={23} /></span><span className={'badge ' + (enrollment ? 'available' : '')}>{enrollment ? <CircleCheck size={12} /> : <LockKeyhole size={12} />}{enrollment ? 'Enrolled' : 'Locked'}</span></div>
        <h3>{domain.title}</h3><p>{domain.description}</p>
        <div className="domain-footer"><span><BookOpen size={15} /> {enrollment ? !domain.published_at ? 'Course unpublished' : summary ? percent + '% complete' : 'Progress unavailable' : 'Enrollment required'}</span>{enrollment && domain.published_at && <Link aria-label={'Open ' + domain.title} to={'/learn/' + domain.id}><ArrowUpRight size={18} /></Link>}</div>
      </article>
    })}</div> : <Empty icon={Search} title="No matching domains"><p>Try a different search term.</p></Empty>}
  </>
}


export function StudentLibrary({ kind, student, domains, learning }) {
  const enrolled = domains.filter((domain) => student.enrollments[domain.id])
  const notes = kind === 'notes'
  const published = enrolled.filter((domain) => domain.published_at)
  const Icon = notes ? FileText : BookOpen
  return <><PageTitle title={notes ? 'PDF Notes' : 'My Learning'}>{notes
    ? 'Download study resources for your enrolled tracks.' : 'Resume your enrolled internship tracks.'}</PageTitle>
    {!enrolled.length ? <Empty icon={Icon} title="No enrolled domains"><p>Redeem an invite code to get started.</p><Link className="button primary" to="/domains">Browse domains <ArrowRight size={16} /></Link></Empty>
      : notes ? published.length
        ? <Notes key={JSON.stringify(published.map((domain) => domain.id))} enrolled={published} />
        : <Empty icon={FileText} title="No published notes"><p>Notes become available when your course is published.</p></Empty>
      : <>
        {!learning.data && <LearningNotice request={learning} />}
        <div className="stack">{enrolled.map((domain) => {
          const summary = learning.data?.find((row) => row.domain_id === domain.id)
          const progress = summary && learningProgress(Number(summary.total), Number(summary.passed))
          return <section className="panel resource stack" key={domain.id}>
            <h2>{domain.title}</h2>
            {domain.published_at ? <>
              {progress && <><p>{progress.passed} of {progress.total} lessons completed · {progress.percent}%</p><progress value={progress.passed} max={progress.total || 1} /></>}
              <Link className="button primary" to={'/learn/' + domain.id}>Open course <ArrowRight size={16} /></Link>
            </> : <p>Course unpublished. Your progress is saved.</p>}
          </section>
        })}</div>
      </>}
  </>
}

export function LearningNotice({ request }) {
  return request.error
    ? <Empty title="Learning data unavailable"><p role="alert">{request.error}</p><button className="button secondary" onClick={request.refresh}>Try again</button></Empty>
    : <Empty title="Loading learning data"><p role="status">Contacting Supabase…</p></Empty>
}

function Notes({ enrolled }) {
  const [ids] = useState(() => enrolled.map((domain) => domain.id))
  const load = useCallback((signal) => loadNotes(ids, signal), [ids])
  const request = useLearningRequest(load)
  if (!request.data) return <LearningNotice request={request} />
  return <div className="stack">{enrolled.map((domain) => {
    const notes = request.data.filter((note) => note.domain_id === domain.id)
    return <section key={domain.id} className="panel resource stack"><h2>{domain.title}</h2>
      {notes.length ? notes.map((note) => <Note key={note.id} note={note} />) : <p>No notes published yet.</p>}
    </section>
  })}</div>
}

function Note({ note }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function open(download) {
    const tab = download ? null : window.open('about:blank', '_blank')
    if (!download && !tab) return setError('Allow this site to open a tab to view the PDF.')
    if (tab) tab.opener = null
    setBusy(true)
    setError('')
    try {
      const url = await noteUrl(note.storage_path, download)
      if (tab) tab.location.replace(url)
      else window.location.assign(url)
    } catch {
      tab?.close()
      setError('Could not open this private PDF. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const url = webUrl(note.pdf_url)
  return <div className="record"><strong>{note.title}</strong><div className="actions">
    {note.storage_path ? <>
      <button className="button secondary" disabled={busy} onClick={() => open(false)}>View PDF</button>
      <button className="button secondary" disabled={busy} onClick={() => open(true)}><ArrowDownToLine size={16} /> Download PDF</button>
    </> : url ? <>
      <a className="button secondary" href={url} target="_blank" rel="noreferrer">View PDF</a>
      <a className="button secondary" href={url} target="_blank" rel="noreferrer" download><ArrowDownToLine size={16} /> Download PDF</a>
    </> : <p>PDF link unavailable.</p>}
    {error && <p role="alert">{error}</p>}
  </div></div>
}

