import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, BookOpen, CircleCheck, Clock, LockKeyhole, Play } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Empty, PageTitle } from '../components/Shell.jsx'
import CourseVideo from '../components/CourseVideo.jsx'
import { formatCountdown, webUrl } from '../data/portal.js'
import { courseTestAction, learningProgress, lessonAction, loadCourse, loadLesson, loadTestCourse, useLearningRequest } from '../lib/learning.js'
import { LearningNotice } from './Student.jsx'

export default function Course({ student, domains, accountId, onProgress, testing = false }) {
  const { domainId, lessonId, sessionId } = useParams()
  const domain = domains.find((item) => item.id === domainId)
  if (testing && domain) return <CourseWorkspace key={sessionId} domain={domain} lessonId={lessonId} sessionId={sessionId} />
  if (!domain || !student.enrollments[domainId]) return <Empty title="Course locked">
    <p>Enroll in this domain to access its lessons.</p><Link className="button primary" to="/domains">Browse domains</Link>
  </Empty>
  if (!domain.published_at) return <Empty title="Course unpublished"><p>Your enrollment and saved progress are retained.</p><Link className="button primary" to="/learning">My Learning</Link></Empty>
  return <CourseWorkspace key={domainId} domain={domain} lessonId={lessonId} accountId={accountId} onProgress={onProgress} />
}

function CourseWorkspace({ domain, lessonId, accountId, onProgress, sessionId }) {
  const navigate = useNavigate()
  const load = useCallback((signal) => sessionId
    ? loadTestCourse(domain.id, sessionId, signal) : loadCourse(domain.id, signal), [domain.id, sessionId])
  const request = useLearningRequest(load)
  const [action, setAction] = useState('')
  const [error, setError] = useState('')
  const editor = '/admin/domains/' + domain.id
  const waiting = request.data?.outline.some((row) => !row.is_unlocked && row.unlock_at)

  async function act(name) {
    if (action) return
    setAction(name)
    setError('')
    try {
      await courseTestAction(domain.id, sessionId, name)
      if (name === 'exit') navigate(editor, { replace: true })
      else request.refresh()
    } catch (failure) {
      setError(failure.message)
    } finally {
      setAction('')
    }
  }

  return <>{sessionId ? <section className="panel resource stack testing-banner">
    <div className="record"><div><h2>Testing Mode</h2><p>Only this test session records your activity.</p></div>
      <div className="actions">
        <button className="button secondary" disabled={!waiting || Boolean(action)} onClick={() => act('simulate')}>Simulate 12-hour wait</button>
        <button className="button primary" disabled={Boolean(action)} onClick={() => act('exit')}>{action === 'exit' ? 'Exiting…' : 'Exit Testing Mode'}</button>
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
    {(error || request.error) && <Link className="back-link" to={editor}>Return to course editor</Link>}
  </section> : <Link className="back-link" to="/learning">← My Learning</Link>}
    {request.data ? <CourseContent course={request.data} domain={domain} lessonId={lessonId} accountId={accountId}
      refresh={request.refresh} onProgress={onProgress} sessionId={sessionId} /> : <><PageTitle title={domain.title} /><LearningNotice request={request} /></>}
  </>
}

function CourseContent({ course, domain, lessonId, accountId, refresh, onProgress, sessionId }) {
  const { outline, serverTime, observedAt } = course
  const [tick, setTick] = useState(() => performance.now())
  const now = serverTime + Math.max(0, tick - observedAt)
  const nextUnlock = Math.min(...outline.filter((row) => !row.is_unlocked && row.unlock_at).map((row) => Date.parse(row.unlock_at)))
  useEffect(() => {
    if (!Number.isFinite(nextUnlock)) return
    const timer = window.setInterval(() => setTick(performance.now()), 1000)
    // A timer only requests an authoritative refresh. The client never opens a lesson.
    const recheckDelay = Math.max(1000, nextUnlock - (serverTime + performance.now() - observedAt) + 300)
    const timeout = window.setTimeout(refresh, Math.min(recheckDelay, 2147483647))
    return () => { window.clearInterval(timer); window.clearTimeout(timeout) }
  }, [nextUnlock, serverTime, observedAt, refresh])

  const selected = lessonId ? outline.find((row) => row.lesson_id === lessonId)
    : outline.find((row) => row.is_unlocked && !row.passed_at)
      ?? outline.findLast((row) => row.is_unlocked) ?? outline[0]
  const progress = learningProgress(outline.length, outline.filter((row) => row.passed_at).length)
  const lessonPath = sessionId ? '/admin/domains/' + domain.id + '/test/' + sessionId : '/learn/' + domain.id
  const status = (row) => row.passed_at ? 'Passed' : row.is_unlocked ? 'Available'
    : !row.unlock_at ? 'Locked' : Date.parse(row.unlock_at) > now
      ? 'Unlocks in ' + formatCountdown(Date.parse(row.unlock_at) - now) : 'Checking with server…'

  return <><PageTitle title={domain.title}>{progress.passed} of {progress.total} lessons completed · {progress.percent}%</PageTitle>
    <div className="course-grid"><div className="stack">
      {!selected ? <Empty icon={BookOpen} title={lessonId ? 'Lesson unavailable' : sessionId ? 'No test lessons available' : 'No lessons published'} />
        : !selected.is_unlocked ? <Empty icon={Clock} title="This lesson is locked">
          <p>{selected.unlock_at ? status(selected) : 'Pass the preceding assessments to unlock this lesson.'}</p>
        </Empty> : <Lesson key={selected.lesson_id} domainId={domain.id} lessonId={selected.lesson_id} accountId={accountId}
          sessionId={sessionId} onProgress={() => { refresh(); onProgress?.() }} />}
      {progress.complete && !sessionId && <Link className="button primary" to="/projects">Open final project <ArrowRight size={16} /></Link>}
    </div><aside className="panel resource stack"><h2>Course outline</h2><progress aria-label="Course progress" value={progress.passed} max={progress.total || 1} />
      {outline.map((row) => {
        const Icon = row.passed_at ? CircleCheck : row.is_unlocked ? Play : LockKeyhole
        return <Link className={'lesson-link ' + (row === selected ? 'selected' : '')} to={lessonPath + '/' + row.lesson_id} key={row.lesson_id}>
          <Icon size={17} /><span>{row.title}<small>{status(row)}</small></span>
        </Link>
      })}
    </aside></div>
  </>
}

function Lesson({ domainId, lessonId, accountId, onProgress, sessionId }) {
  const load = useCallback((signal) => sessionId
    ? courseTestAction(domainId, sessionId, 'lesson', { p_lesson_id: lessonId }, signal)
    : loadLesson(domainId, lessonId, accountId, signal), [domainId, lessonId, accountId, sessionId])
  const request = useLearningRequest(load)
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState(false)
  const [ended, setEnded] = useState(false)

  async function act(name, params) {
    if (busy) return
    setBusy(true)
    setNotice(null)
    try {
      const result = await (sessionId ? courseTestAction(domainId, sessionId, name, { p_lesson_id: lessonId, ...params })
        : lessonAction(name, lessonId, params))
      if (name === 'submit_quiz') {
        const grade = result?.[0]
        if (!grade) throw new Error('The assessment response was incomplete. Check your saved progress.')
        setNotice({ text: 'Score: ' + grade.score_percent + '%. ' + (grade.passed ? 'Assessment passed.' : 'Review the lesson and try again.') })
        if (grade.passed) onProgress()
      } else if (name === 'complete_video') {
        setNotice({ text: 'Video completion recorded.' })
      }
    } catch (error) {
      setNotice({ error: true, text: error.message })
      if (name === 'submit_quiz') onProgress()
    } finally {
      request.refresh()
      setBusy(false)
    }
  }

  if (!request.data) return <LearningNotice request={request} />
  const { lesson, progress, quiz, attempt } = request.data
  const hasVideo = Boolean(lesson.video_storage_path || webUrl(lesson.video_url))
  return <><section className="panel resource stack"><h2>{lesson.title}</h2>
    {lesson.description && <p>{lesson.description}</p>}
    <p>Duration: {formatCountdown(lesson.duration_seconds * 1000)}</p>
    {!hasVideo ? <p role="alert">A compatible video URL is unavailable.</p>
      : progress?.started_at ? <CourseVideo lesson={lesson} onEnded={() => {
        if (!progress.video_completed_at) {
          setEnded(true)
          void act('complete_video')
        }
      }} />
      : <button className="button primary" disabled={busy} onClick={() => act('start_lesson')}><Play size={16} />{busy ? 'Starting…' : 'Start lesson'}</button>}
    {progress?.video_completed_at && <p className="with-icon"><CircleCheck size={16} /> Video completed</p>}
    {ended && !progress?.video_completed_at && <button className="button secondary" disabled={busy}
      onClick={() => act('complete_video')}>{busy ? 'Recording completion…' : 'Retry video completion'}</button>}
  </section><section className="panel resource stack"><h2>Lesson assessment</h2>
    {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
    {attempt && !notice && <p>Latest score: {attempt.score_percent}%</p>}
    {progress?.passed_at ? <p className="with-icon"><CircleCheck size={18} /> Assessment passed. You can rewatch this lesson anytime.</p>
      : !progress?.video_completed_at ? <p className="with-icon"><LockKeyhole size={16} /> Finish the video to open the assessment.</p>
      : !quiz?.questions?.length ? <p>{sessionId ? 'No assessment is configured for this lesson.' : 'No assessment is published for this lesson.'}</p>
      : <form className="stack" key={quiz.revision} aria-busy={busy} onSubmit={(event) => {
        event.preventDefault()
        const answers = new FormData(event.currentTarget)
        void act('submit_quiz', {
          p_revision: quiz.revision,
          p_answers: quiz.questions.map((_, index) => Number(answers.get('question-' + index))),
        })
      }}>
        <p>Passing score: 70%. You can retry after 10 seconds.</p>
        {quiz.questions.map(({ prompt, options }, index) => <fieldset key={index} disabled={busy}><legend>{prompt}</legend>
          {options.map((option, choice) => <label className="radio" key={choice}><input type="radio" name={'question-' + index} value={choice} required />{option}</label>)}
        </fieldset>)}
        <button className="button primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit assessment'}</button>
      </form>}
  </section></>
}
