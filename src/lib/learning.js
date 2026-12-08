import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase.js'

export function useLearningRequest(load) {
  const [result, setResult] = useState(null)
  const [version, setVersion] = useState(0)
  const refresh = useCallback(() => setVersion((current) => current + 1), [])

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
    load(signal).then((data) => {
      if (!controller.signal.aborted) setResult({ load, version, data })
    }).catch((error) => {
      if (!controller.signal.aborted) setResult({ load, version, error: signal.aborted ? 'The request timed out. Try again.' : error.message })
    })
    return () => controller.abort()
  }, [load, version])

  useEffect(() => {
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])

  const current = result?.load === load ? result : null
  return { data: current?.data, error: current?.version === version ? current.error : '', refresh }
}

async function read(query, signal, message) {
  const { data, error } = await query.abortSignal(signal)
  if (error) throw new Error(message)
  return data
}

async function rows(query, signal, message) {
  const result = []
  const size = 500
  for (let offset = 0; ; offset += size) {
    const page = await read(query().range(offset, offset + size - 1), signal, message)
    result.push(...page)
    if (page.length < size) return result
  }
}

export function loadLearningOverview(signal) {
  return rows(() => supabase.rpc('learning_overview', undefined, { get: true }).order('domain_id'),
    signal, 'Could not load your learning progress.')
}

export async function loadCourse(domainId, signal) {
  const [outline, timestamp] = await Promise.all([
    rows(() => supabase.rpc('course_outline', { p_domain_id: domainId }, { get: true }).order('lesson_position'),
      signal, 'Could not load the course outline.'),
    read(supabase.rpc('learning_server_time'), signal, 'Could not synchronize the lesson clock.'),
  ])
  const serverTime = Date.parse(timestamp)
  if (!Number.isFinite(serverTime)) throw new Error('The lesson clock returned an invalid timestamp.')
  return { outline, serverTime, observedAt: performance.now() }
}

export async function loadLesson(domainId, lessonId, accountId, signal) {
  const lesson = await read(supabase.from('lessons').select('id,title,description,video_url,video_storage_path,duration_seconds')
    .eq('domain_id', domainId).eq('id', lessonId).maybeSingle(), signal, 'Could not load the lesson.')
  if (!lesson) throw new Error('This lesson is unavailable for your account.')
  const progress = await read(supabase.from('lesson_progress').select('started_at,video_completed_at,passed_at')
    .eq('lesson_id', lessonId).eq('student_id', accountId).maybeSingle(), signal, 'Could not load lesson progress.')
  const [quiz, attempt] = progress?.video_completed_at ? await Promise.all([
    progress.passed_at ? null : read(supabase.rpc('get_lesson_quiz', { p_lesson_id: lessonId }).maybeSingle(), signal, 'Could not load the assessment.'),
    read(supabase.from('quiz_attempts').select('score_percent,passed')
      .eq('lesson_id', lessonId).eq('student_id', accountId).order('attempted_at', { ascending: false }).limit(1).maybeSingle(),
    signal, 'Could not load the latest assessment result.'),
  ]) : [null, null]
  return { lesson, progress, quiz, attempt }
}

const knownErrors = new Map([
  ['Lesson unavailable', 'This lesson is locked or unavailable for your account.'],
  ['Video completion is unavailable', 'The server has not confirmed the minimum lesson duration. Wait a moment, then retry.'],
  ['Finish the video before submitting the assessment', 'Finish the video before submitting the assessment.'],
  ['Assessment already passed', 'This assessment was already passed. Your saved progress is being refreshed.'],
  ['Reload the current assessment', 'The assessment changed. Review the refreshed questions before trying again.'],
  ['Wait 10 seconds before trying again', 'Wait 10 seconds between quiz attempts.'],
  ['Administrator required', 'Only an administrator can use Testing Mode.'],
  ['Testing session unavailable or expired', 'This testing session ended or expired. Start a new test from the course editor.'],
  ['Add at least one video before starting a test', 'Add at least one video before starting a test.'],
  ['There is no pending lesson countdown to simulate', 'Pass the preceding assessment to start a test countdown.'],
])

export async function lessonAction(name, lessonId, params = {}) {
  const { data, error } = await supabase.rpc(name, { p_lesson_id: lessonId, ...params })
    .abortSignal(AbortSignal.timeout(15000))
  if (error) throw new Error(knownErrors.get(error.message) ?? 'Could not confirm the action. Check your saved progress and retry.')
  return data
}

export async function beginCourseTest(domainId) {
  const { data, error } = await supabase.rpc('admin_begin_course_test', { p_domain_id: domainId })
    .abortSignal(AbortSignal.timeout(15000))
  if (error || !data) throw new Error(knownErrors.get(error?.message) ?? 'Could not start Testing Mode. Check that the testing migration is applied.')
  return data
}

export async function courseTestAction(domainId, sessionId, action, params = {}, signal = AbortSignal.timeout(15000)) {
  const { data, error } = await supabase.rpc('admin_course_test', {
    p_domain_id: domainId, p_session_id: sessionId, p_action: action, ...params,
  }).abortSignal(signal)
  if (error) throw new Error(knownErrors.get(error.message) ?? 'Could not complete the testing action. Try again or return to the editor.')
  return data
}

export async function loadTestCourse(domainId, sessionId, signal) {
  const { outline, server_time: timestamp } = await courseTestAction(domainId, sessionId, 'outline', {}, signal)
  const serverTime = Date.parse(timestamp)
  if (!Number.isFinite(serverTime)) throw new Error('The testing clock returned an invalid timestamp.')
  return { outline, serverTime, observedAt: performance.now() }
}

export function loadNotes(domainIds, signal) {
  if (!domainIds.length) return Promise.resolve([])
  return rows(() => supabase.from('notes').select('id,domain_id,title,pdf_url,storage_path')
    .in('domain_id', domainIds).order('domain_id').order('title').order('id'), signal, 'Could not load your PDF notes.')
}

export async function noteUrl(path, isDownload) {
  const { data, error } = await supabase.storage.from('fixton-course-notes')
    .createSignedUrl(path, 60, isDownload ? { download: true } : {})
  if (error || !data?.signedUrl) throw new Error('Could not open this private PDF. Try again.')
  return data.signedUrl
}

export function learningProgress(total = 0, passed = 0) {
  return { total, passed, percent: total ? Math.round(passed / total * 100) : 0, complete: total > 0 && passed === total }
}
