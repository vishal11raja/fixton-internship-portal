import { useCallback, useId, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowRight } from 'lucide-react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Empty } from '../components/Shell.jsx'
import CourseVideo from '../components/CourseVideo.jsx'
import { contentAction, loadAdminCourse, loadCourseInventory, saveLesson, saveNote } from '../lib/adminContent.js'
import { beginCourseTest, noteUrl, useLearningRequest } from '../lib/learning.js'
import { supabase } from '../lib/supabase.js'
import { isYouTubeUrl } from '../lib/youtube.js'

export function CourseInventory({ domains }) {
  const request = useLearningRequest(loadCourseInventory)
  if (!request.data) return <AdminNotice request={request} />
  return domains.map((domain) => {
    const entry = request.data.find((item) => item.domain_id === domain.id)
    const url = '/admin/domains/' + domain.id
    return <div className="panel resource record" key={domain.id}><div><h3>{domain.title}</h3>
      <p>{domain.published_at ? 'Published' : 'Draft'} · {entry ? entry.videos + '/10 videos · ' + entry.quizzes + ' quizzes · ' + entry.notes + ' PDF notes' : 'Course counts unavailable'}</p>
    </div><div className="actions">
      <Link className="button secondary" to={url + '#course-preview'}>Preview course</Link>
      <Link className="button secondary" to={url}>Manage domain <ArrowRight size={16} /></Link>
    </div></div>
  })
}

function AdminNotice({ request }) {
  return request.error ? <Empty title="Course data unavailable"><p role="alert">{request.error}</p>
    <button className="button secondary" onClick={request.refresh}>Try again</button></Empty>
    : <Empty title="Loading course data"><p role="status">Contacting Supabase…</p></Empty>
}

export function AdminCourse({ domainId, refreshCatalog }) {
  const load = useCallback((signal) => loadAdminCourse(domainId, signal), [domainId])
  const request = useLearningRequest(load)
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()

  async function run(action, text = 'Saved.') {
    if (busy) return false
    setBusy(true)
    setNotice(null)
    try {
      await action()
      setNotice({ text })
      return true
    } catch (error) {
      setNotice({ error: true, text: error.message || 'Could not confirm the change.' })
      return false
    } finally {
      request.refresh()
      setBusy(false)
    }
  }

  if (!request.data) return <AdminNotice request={request} />
  const { domain, inventory, lessons, notes } = request.data
  const published = Boolean(domain.published_at)
  const started = new Set(inventory.started_lessons)
  const sequenceLocked = started.size > 0

  function publish() {
    return run(async () => {
      await contentAction(supabase.rpc('admin_set_course_published', { p_domain_id: domainId, p_publish: !published }))
      refreshCatalog()
    }, published ? 'Course unpublished.' : 'Course published.')
  }

  function move(index, offset) {
    const order = lessons.map((lesson) => lesson.id)
    const next = index + offset
    const lessonId = order[index]
    order[index] = order[next]
    order[next] = lessonId
    return run(() => contentAction(supabase.rpc('admin_reorder_lessons', { p_domain_id: domainId, p_lesson_ids: order })), 'Lesson order saved.')
  }

  return <>
    <section className="panel resource stack">
      <div className="record"><div><h2>Course publication</h2><p>{published ? 'Published' : 'Draft'} · {inventory.videos}/10 videos · {inventory.quizzes} configured quizzes · {inventory.notes} PDF notes</p></div>
        <div className="actions">
          <button className="button primary" disabled={busy} onClick={publish}>{published ? 'Unpublish course' : 'Publish course'}</button>
          <button className="button secondary" disabled={busy || !inventory.videos} onClick={() => run(async () => {
            const sessionId = await beginCourseTest(domainId)
            navigate('/admin/domains/' + domainId + '/test/' + sessionId)
          })}>Test as Student</button>
        </div>
      </div>
      <p>Publishing requires 5–10 videos and a quiz with four options per question on every lesson.</p>
      {published && <p>Unpublish the course to edit videos, quizzes or their order. Students regain access when it is republished.</p>}
      {sequenceLocked && <p>Students have started this course. Existing lesson order and started videos are protected.</p>}
      {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
    </section>

    <section className="panel resource stack" id="course-preview">
      <details open={location.hash === '#course-preview' || undefined}><summary>Preview course</summary><div className="stack details-body">
        <p>Preview shows the saved course order, videos and quiz questions without recording progress.</p>
        {!lessons.length && <p>No lessons added.</p>}
        {lessons.map((lesson) => <details key={lesson.id}><summary>{lesson.position}. {lesson.title}</summary>
          <div className="stack details-body"><p>{lesson.description || 'No lesson description.'} · {lesson.duration_seconds} seconds</p>
            <VideoPreview lesson={lesson} />
            <QuizPreview quiz={lesson.quizzes} />
          </div>
        </details>)}
      </div></details>
    </section>

    <section className="panel resource stack"><h2>Video lessons and assessments</h2>
      {lessons.map((lesson, index) => <details key={lesson.id}><summary>{lesson.position}. {lesson.title}</summary><div className="stack details-body">
        <div className="actions">
          <button className="button secondary" aria-label={'Move ' + lesson.title + ' up'} disabled={busy || published || sequenceLocked || index === 0} onClick={() => move(index, -1)}><ArrowUp size={16} /> Move up</button>
          <button className="button secondary" aria-label={'Move ' + lesson.title + ' down'} disabled={busy || published || sequenceLocked || index === lessons.length - 1} onClick={() => move(index, 1)}><ArrowDown size={16} /> Move down</button>
        </div>
        <LessonForm key={lesson.video_storage_path ?? lesson.video_url} lesson={lesson} started={started.has(lesson.id)}
          disabled={busy || published} save={(form) => run(() => saveLesson(domainId, lesson, form), 'Lesson saved.')} />
        <QuizEditor lesson={lesson} disabled={busy || published} run={run} />
        <button className="button secondary" disabled={busy || published || sequenceLocked} onClick={() => {
          if (window.confirm('Delete this draft lesson and its quiz?')) {
            void run(() => contentAction(supabase.from('lessons').delete().eq('id', lesson.id).select('id').single()), 'Lesson deleted.')
          }
        }}>Delete lesson</button>
      </div></details>)}
      <details><summary>Add video lesson</summary><div className="details-body">
        <LessonForm disabled={busy || published || inventory.videos >= 10} save={(form) => run(() => saveLesson(domainId, null, form), 'Lesson added.')} />
      </div></details>
    </section>

    <section className="panel resource stack"><h2>PDF notes</h2>
      {notes.map((note) => <details key={note.id}><summary>{note.title}{note.archived_at && ' (archived)'}</summary><div className="stack details-body">
        <NoteForm key={note.storage_path ?? note.pdf_url} note={note} disabled={busy} save={(form) => run(() => saveNote(domainId, note, form), 'PDF note saved.')} />
        <div className="actions"><NotePreview note={note} />
          <button className="button secondary" disabled={busy} onClick={() => run(
            () => contentAction(supabase.rpc('admin_set_note_archived', { p_note_id: note.id, p_archive: !note.archived_at })),
            note.archived_at ? 'PDF note restored.' : 'PDF note archived.'
          )}>{note.archived_at ? 'Restore note' : 'Archive note'}</button>
        </div>
      </div></details>)}
      <details><summary>Add PDF note</summary><div className="details-body">
        <NoteForm disabled={busy} save={(form) => run(() => saveNote(domainId, null, form), 'PDF note added.')} />
      </div></details>
    </section>
  </>
}

function LessonForm({ lesson, started, disabled, save }) {
  const initialSource = lesson?.video_storage_path ? 'upload' : !lesson || isYouTubeUrl(lesson.video_url) ? 'youtube' : 'direct'
  const [source, setSource] = useState(initialSource)
  const youtube = source === 'youtube'
  return <form className="form-grid" onSubmit={async (event) => {
    event.preventDefault()
    const form = event.currentTarget
    if (await save(new FormData(form))) {
      if (!lesson) {
        form.reset()
        setSource(initialSource)
      }
      else if (form.elements.file) form.elements.file.value = ''
    }
  }}>
    <label>Lesson title<input name="title" defaultValue={lesson?.title} required disabled={disabled} /></label>
    <label>Description<textarea name="description" defaultValue={lesson?.description} rows={3} disabled={disabled} /></label>
    <label>Duration in seconds<input name="duration_seconds" type="number" min="1" max="86400" defaultValue={lesson?.duration_seconds} required disabled={disabled || started} /></label>
    <label>Video source<select name="video_source" value={source} disabled={disabled || started} onChange={(event) => setSource(event.target.value)}>
      <option value="youtube">YouTube</option><option value="direct">Direct video URL</option><option value="upload">Private MP4 upload</option>
    </select></label>
    {source === 'upload' ? <label>{lesson?.video_storage_path ? 'Replace private MP4' : 'Upload private MP4'} (up to 50 MB)
      <input name="file" type="file" accept=".mp4,video/mp4" required={!lesson?.video_storage_path} disabled={disabled || started} />
    </label> : <label key={source}>{youtube ? 'YouTube video URL' : 'Direct HTTPS video URL'}
      <input name="video_url" type="url" defaultValue={source === initialSource ? lesson?.video_url : ''} required disabled={disabled || started} />
    </label>}
    {started && <p>Students have started this lesson. Its media and duration are locked.</p>}
    <div className="actions"><button className="button primary" disabled={disabled}>{lesson ? 'Save lesson' : 'Add lesson'}</button></div>
  </form>
}

function VideoPreview({ lesson }) {
  const [show, setShow] = useState(false)
  return show ? <CourseVideo lesson={lesson} /> : <button type="button" className="button secondary" onClick={() => setShow(true)}>Preview video</button>
}

function QuizPreview({ quiz }) {
  const group = useId()
  if (!quiz?.questions.length) return <p>No quiz configured.</p>
  return <div className="stack"><h3>Assessment preview</h3>
    {quiz.questions.map((question, index) => <fieldset key={index}><legend>{question.prompt}</legend>
      {question.options.map((option, choice) => <label className="radio" key={choice}><input type="radio" name={group + '-' + index} />{option}</label>)}
    </fieldset>)}
  </div>
}

function QuizEditor({ lesson, disabled, run }) {
  const quiz = lesson.quizzes
  const questions = quiz?.questions ?? []
  const legacy = questions.some((question) => question.options.length !== 4)

  function persist(next) {
    // A legacy quiz can be normalized one question at a time locally before saving the whole quiz.
    const query = supabase.from('quizzes')
    if (!next.length) return query.delete().eq('lesson_id', lesson.id).eq('revision', quiz.revision)
    if (quiz) return query.update({ questions: next }).eq('lesson_id', lesson.id).eq('revision', quiz.revision)
    return query.insert({ lesson_id: lesson.id, questions: next })
  }

  return <div className="stack"><h3>Assessment questions</h3>
    {legacy && <p>This legacy quiz needs four options per question before publication.</p>}
    <QuizDraft key={quiz?.revision ?? lesson.id} initial={questions} disabled={disabled}
      save={(next) => run(() => contentAction(persist(next).select('lesson_id').single()), 'Quiz saved.')} />
  </div>
}

function QuizDraft({ initial, disabled, save }) {
  const [questions, setQuestions] = useState(() => initial.map((item) => ({
    ...item, options: Array.from({ length: 4 }, (_, index) => item.options[index] ?? ''),
  })))
  const [dirty, setDirty] = useState(false)

  function change(index, update) {
    setDirty(true)
    setQuestions((current) => current.map((item, position) => position === index ? update(item) : item))
  }

  return <form className="stack" onSubmit={async (event) => {
    event.preventDefault()
    if (await save(questions.map((item) => ({ ...item, prompt: item.prompt.trim(), options: item.options.map((value) => value.trim()) })))) setDirty(false)
  }}>
    {questions.map((question, index) => <fieldset className="stack" key={index} disabled={disabled}><legend>Question {index + 1}</legend>
      <label>Question<input value={question.prompt} required onChange={(event) => change(index, (item) => ({ ...item, prompt: event.target.value }))} /></label>
      <div className="form-grid">{question.options.map((option, choice) => <label key={choice}>Option {choice + 1}
        <input value={option} required onChange={(event) => change(index, (item) => ({
          ...item, options: item.options.map((value, position) => position === choice ? event.target.value : value),
        }))} />
      </label>)}</div>
      <label>Correct answer<select value={question.answer} required onChange={(event) => change(index, (item) => ({ ...item, answer: Number(event.target.value) }))}>
        {question.answer > 3 && <option value={question.answer} disabled>Select a new correct answer</option>}
        {[0, 1, 2, 3].map((choice) => <option key={choice} value={choice}>Option {choice + 1}</option>)}
      </select></label>
      <button type="button" className="button secondary" onClick={() => {
        setDirty(true)
        setQuestions((current) => current.filter((_, position) => position !== index))
      }}>Delete question</button>
    </fieldset>)}
    <div className="actions">
      <button type="button" className="button secondary" disabled={disabled || questions.length >= 100} onClick={() => {
        setDirty(true)
        setQuestions((current) => [...current, { prompt: '', options: ['', '', '', ''], answer: 0 }])
      }}>Add question</button>
      <button className="button primary" disabled={disabled || !dirty}>Save quiz</button>
    </div>
  </form>
}

function NoteForm({ note, disabled, save }) {
  return <form className="form-grid" onSubmit={async (event) => {
    event.preventDefault()
    const form = event.currentTarget
    if (await save(new FormData(form))) {
      if (!note) form.reset()
      else form.elements.file.value = ''
    }
  }}>
    <label>Note title<input name="title" defaultValue={note?.title} required disabled={disabled} /></label>
    <label>{note ? 'Replace with private PDF' : 'Upload private PDF'} (up to 10 MB)
      <input name="file" type="file" accept=".pdf,application/pdf" required={!note} disabled={disabled} />
    </label>
    <div className="actions"><button className="button primary" disabled={disabled}>{note ? 'Save note' : 'Add PDF note'}</button></div>
  </form>
}

function NotePreview({ note }) {
  const [error, setError] = useState('')
  if (!note.storage_path) return <a className="button secondary" href={note.pdf_url} target="_blank" rel="noreferrer">Preview PDF</a>
  return <><button type="button" className="button secondary" onClick={async () => {
    const tab = window.open('about:blank', '_blank')
    if (!tab) return setError('Allow pop-ups to preview a PDF.')
    tab.opener = null
    setError('')
    try { tab.location.replace(await noteUrl(note.storage_path, false)) } catch {
      tab.close()
      setError('Could not open the private PDF.')
    }
  }}>Preview PDF</button>{error && <p role="alert">{error}</p>}</>
}

