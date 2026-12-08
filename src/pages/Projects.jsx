import { useCallback, useState } from 'react'
import { ArrowDownToLine, ArrowUpRight, Award, Bell, FolderKanban } from 'lucide-react'
import { Empty, PageTitle } from '../components/Shell.jsx'
import { useLearningRequest } from '../lib/learning.js'
import { assignmentUrl, loadProjectQueue, projectLabels, projectRpc, uploadAssignment, useProjectChanges } from '../lib/projects.js'
import { LearningNotice } from './Student.jsx'

function Assignment({ path, url, download = false }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const label = download ? 'Download assignment' : 'Open assignment PDF'
  if (!path) return url ? <a className="button secondary" href={url} target="_blank" rel="noreferrer" download={download || undefined}>
    {download && <ArrowDownToLine size={16} />}{label}</a> : null

  return <><button type="button" className="button secondary" disabled={busy} onClick={async () => {
    const tab = download ? null : window.open('about:blank', '_blank')
    if (!tab && !download) return setError('Allow pop-ups to open the assignment.')
    if (tab) tab.opener = null
    setError('')
    setBusy(true)
    try {
      const link = await assignmentUrl(path, download)
      if (tab) tab.location.replace(link)
      else window.location.assign(link)
    } catch (failure) {
      tab?.close()
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }}>{download && <ArrowDownToLine size={16} />}{busy ? 'Opening PDF…' : label}</button>
    {error && <p role="alert">{error}</p>}</>
}

export function StudentProjects({ kind, request, domains }) {
  const certificates = kind === 'certificates'
  return <><PageTitle title={certificates ? 'Certificates' : 'Final Projects'}>{certificates
    ? 'Track approval and certificate issuance for your internship.'
    : 'Complete every lesson and assessment to unlock your assignment.'}</PageTitle>
    {!request.data ? <LearningNotice request={request} /> : !request.data.length
      ? <Empty icon={certificates ? Award : FolderKanban} title="No enrolled domains" />
      : <div className="stack">{request.data.map((project) => <StudentProject key={project.domain_id} project={project}
        name={domains.find((domain) => domain.id === project.domain_id)?.title ?? project.domain_id}
        certificates={certificates} refresh={request.refresh} />)}</div>}
  </>
}

function StudentProject({ project, name, certificates, refresh }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState(false)
  const canSubmit = project.eligible && project.form_ready && ['ready', 'corrections'].includes(project.status)

  async function openForm() {
    if (busy) return
    const tab = window.open('about:blank', '_blank')
    if (!tab) {
      setError(true)
      setMessage('Allow pop-ups to open the final project form.')
      return
    }
    tab.opener = null
    setBusy(true)
    setMessage('')
    try {
      const { form_url, entry_id, token } = await projectRpc('issue_project_token', { p_project_id: project.project_id })
      const url = new URL(form_url)
      if (url.origin !== 'https://docs.google.com' || !url.pathname.startsWith('/forms/')) throw new Error('The configured Google Form URL is invalid.')
      url.searchParams.set('entry.' + entry_id, token)
      tab.location.replace(url.href)
      setError(false)
      setMessage('Submit using your verified Fixton email. This page updates after Google Forms verifies the submission.')
    } catch (failure) {
      tab.close()
      setError(true)
      setMessage(failure.message)
      refresh()
    } finally {
      setBusy(false)
    }
  }

  return <section className="panel resource stack"><h2>{name}</h2>
    <p className="with-icon">{certificates && <Award size={18} />}{projectLabels[project.status]}</p>
    {project.feedback && <p>Administrator feedback: {project.feedback}</p>}
    {project.issued_at && <p>Issued {new Date(project.issued_at).toLocaleDateString()}{project.certificate_reference ? ' · ' + project.certificate_reference : ''}</p>}
    {!certificates && project.eligible && <>
      {project.title && <h3>{project.title}</h3>}
      <div className="actions">
        <Assignment path={project.pdf_storage_path} url={project.pdf_url} />
        <Assignment path={project.pdf_storage_path} url={project.pdf_url} download />
        {canSubmit && <button className="button primary" disabled={busy} onClick={openForm}>
          {busy ? 'Preparing form…' : project.status === 'corrections' ? 'Resubmit Final Project' : 'Submit Final Project'} <ArrowUpRight size={16} />
        </button>}
      </div>
      {!project.form_ready && <p>The administrator has not configured the final project form.</p>}
    </>}
    {message && canSubmit && <p role={error ? 'alert' : 'status'}>{message}</p>}
  </section>
}

export function AdminProjectEditor({ domain }) {
  const load = useCallback((signal) => projectRpc('admin_project_config', { p_domain_id: domain.id }, signal), [domain.id])
  const request = useLearningRequest(load)
  if (!request.data) return <LearningNotice request={request} />
  return <ProjectSettings key={domain.id} domain={domain} project={request.data} refresh={request.refresh} />
}

function ProjectSettings({ domain, project, refresh }) {
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  async function save(event) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const data = new FormData(form)
    const field = (name) => String(data.get(name) ?? '').trim()
    const file = data.get('pdf')
    setBusy(true)
    setNotice(null)
    try {
      const formUrl = new URL(field('form'))
      formUrl.search = ''
      formUrl.hash = ''
      if (formUrl.origin !== 'https://docs.google.com' || !/^\/forms\/d\/(e\/)?[A-Za-z0-9_-]+\/viewform$/.test(formUrl.pathname)) {
        throw new Error('Use the full Google Forms respondent URL ending in /viewform.')
      }
      const formId = field('form_id')
      const entryId = field('entry_id').replace(/^entry\./, '')
      const reviewBase = 'https://docs.google.com/forms/d/' + formId + '/edit'
      const reviewUrl = field('review') || reviewBase + '#responses'
      if (!/^[A-Za-z0-9_-]{5,200}$/.test(formId) || !/^\d{1,20}$/.test(entryId) ||
        ![reviewBase, reviewBase + '#responses'].includes(reviewUrl)) throw new Error('Check the form ID, token entry ID, and matching Google Forms review URL.')
      const pdfUrl = file?.size ? null : field('pdf_url') || null
      const storagePath = file?.size ? await uploadAssignment(domain.id, file) : pdfUrl ? null : project.pdf_storage_path ?? null
      if (!pdfUrl && !storagePath) throw new Error('Upload an assignment PDF or enter an HTTPS PDF URL.')
      await projectRpc('admin_save_project', {
        p_domain_id: domain.id, p_title: field('title'), p_pdf_url: pdfUrl, p_storage_path: storagePath,
        p_form_url: formUrl.href, p_form_id: formId, p_entry_id: entryId, p_review_url: reviewUrl,
      })
      form.elements.pdf.value = ''
      if (file?.size) form.elements.pdf_url.value = ''
      setNotice({ text: 'Final project configuration saved.' })
      refresh()
    } catch (error) {
      setNotice({ error: true, text: error.message })
    } finally {
      setBusy(false)
    }
  }
  return <section className="panel resource stack"><h2>Final Project</h2>
    <form className="form-grid" onSubmit={save} aria-busy={busy}>
      <label>Project title<input name="title" defaultValue={project.title} required /></label>
      <label>Upload private assignment PDF (up to 10 MB)<input name="pdf" type="file" accept=".pdf,application/pdf" /></label>
      <label>External HTTPS PDF URL<input name="pdf_url" type="url" defaultValue={project.pdf_url ?? ''} /></label>
      <label>Google Form respondent URL<input name="form" type="url" defaultValue={project.form_url} required /></label>
      <label>Google Form ID<input name="form_id" defaultValue={project.google_form_id} required /></label>
      <label>Token field entry ID<input name="entry_id" defaultValue={project.token_entry_id} required /></label>
      <label>Admin response-review URL<input name="review" type="url" defaultValue={project.response_review_url} /></label>
      <div className="actions"><button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save final project'}</button>
        <Assignment path={project.pdf_storage_path} url={project.pdf_url} />
      </div>
      {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
    </form>
  </section>
}

export function AdminProjectReviews({ certificates = false, onChange }) {
  const request = useLearningRequest(loadProjectQueue)
  useProjectChanges('review', request.refresh)
  const records = request.data?.filter((row) => !certificates || (row.is_current && ['approved', 'certificate_issued'].includes(row.status)))
  return <><PageTitle title={certificates ? 'Certificate management' : 'Project reviews'}>{certificates
    ? 'Record certificates you have created and sent outside the portal.' : 'Review responses verified by Google Forms.'}</PageTitle>
    {!records ? <LearningNotice request={request} /> : !records.length ? <Empty icon={Bell} title={certificates ? 'No approved projects' : 'No verified submissions'} />
      : <div className="stack">{records.map((row) => <Review key={row.notification_id} row={row} certificates={certificates}
        refresh={() => { request.refresh(); onChange() }} />)}</div>}
  </>
}

function Review({ row, certificates, refresh }) {
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)

  async function act(name, params, text) {
    if (busy) return
    setBusy(true)
    setNotice(null)
    try {
      if (await projectRpc(name, params) === false) throw new Error('This response is no longer awaiting that action.')
      setNotice({ text })
    } catch (error) {
      setNotice({ text: error.message, error: true })
    } finally {
      refresh()
      setBusy(false)
    }
  }

  return <section className="panel resource stack"><div className="record"><div>
    <h2>{row.student_name || row.email}</h2>
    <p>{[row.email, row.college, row.department].filter(Boolean).join(' · ')}</p>
    <p>{row.domain_title} · {row.completion_percent}% complete · {new Date(row.submitted_at).toLocaleString()}</p>
  </div><span className="badge">{row.is_current ? projectLabels[row.status] : 'Previous response'}</span></div>
    {!certificates && <><p>Google response ID: {row.form_response_id}</p>
      <div className="actions"><a className="button secondary" href={row.review_url} target="_blank" rel="noreferrer">Open Google Form responses <ArrowUpRight size={16} /></a>
        {!row.read_at && <button className="button secondary" disabled={busy}
          onClick={() => act('admin_mark_project_read', { p_notification_id: row.notification_id }, 'Notification marked as read.')}>Mark as read</button>}
      </div>
    </>}
    {row.feedback && <p>Feedback: {row.feedback}</p>}
    {!certificates && row.is_current && row.status === 'pending' && <form className="stack" onSubmit={(event) => {
      event.preventDefault()
      const approve = event.nativeEvent.submitter?.value === 'approve'
      void act('admin_review_verified_project', {
        p_notification_id: row.notification_id, p_approve: approve, p_feedback: new FormData(event.currentTarget).get('feedback'),
      }, approve ? 'Project approved.' : 'Corrections requested.')
    }}>
      <label>Administrator feedback<textarea name="feedback" rows={3} maxLength={4000} /></label>
      <div className="actions"><button className="button primary" value="approve" disabled={busy}>Approve Project</button>
        <button className="button secondary" value="correct" disabled={busy}>Request Correction</button></div>
    </form>}
    {certificates && !row.issued_at && <form className="stack" onSubmit={(event) => {
      event.preventDefault()
      void act('admin_mark_certificate_issued', {
        p_submission_id: row.submission_id, p_reference: new FormData(event.currentTarget).get('reference'),
      }, 'Certificate marked as issued.')
    }}>
      <label>Certificate reference ID (optional)<input name="reference" maxLength={200} /></label>
      <button className="button primary" disabled={busy}>Mark Certificate as Issued</button>
    </form>}
    {row.issued_at && <p>Issued {new Date(row.issued_at).toLocaleDateString()}{row.certificate_reference ? ' · ' + row.certificate_reference : ''}</p>}
    {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
  </section>
}
