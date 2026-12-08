import { supabase } from './supabase.js'

import { getYouTubeVideoId, isYouTubeUrl, youtubeWatchUrl } from './youtube.js'

export const uploadLimit = { video: 50000000, note: 10000000 }
const buckets = { video: 'fixton-course-videos', note: 'fixton-course-notes' }
const lessonColumns = 'id,domain_id,position,title,description,video_url,video_storage_path,duration_seconds,quizzes(questions,revision)'
const noteColumns = 'id,domain_id,title,pdf_url,storage_path,archived_at'

function message(error, fallback) {
  if (error.code === '42501') return 'Administrator access is required for this change.'
  if (error.code === 'P0001') return error.message
  if (error.code === '23503') return 'This item is referenced by existing records.'
  if (error.code === '23505') return 'Another change conflicts with this one. Refresh the course and try again.'
  if (error.code === '40P01' || error.code === '40001') return 'Another administrator is editing this course. Refresh and try again.'
  return fallback
}

async function read(query, signal, fallback) {
  const { data, error } = await query.abortSignal(signal)
  if (error) throw new Error(message(error, fallback))
  return data
}

export function loadCourseInventory(signal) {
  return read(supabase.rpc('admin_course_inventory').order('domain_id'), signal, 'Could not load course inventory.')
}

export async function loadAdminCourse(domainId, signal) {
  const [domain, lessons, notes, inventory] = await Promise.all([
    read(supabase.from('domains').select('id,title,published_at').eq('id', domainId).single(), signal, 'Could not load this domain.'),
    read(supabase.from('lessons').select(lessonColumns).eq('domain_id', domainId).order('position'), signal, 'Could not load video lessons.'),
    read(supabase.from('notes').select(noteColumns).eq('domain_id', domainId).order('title'), signal, 'Could not load PDF notes.'),
    read(supabase.rpc('admin_course_inventory').eq('domain_id', domainId).maybeSingle(), signal, 'Could not load course inventory.'),
  ])
  if (!inventory) throw new Error('This course is unavailable for your account.')
  return { domain, lessons, notes, inventory }
}

export async function contentAction(query, fallback = 'Could not save the change. Refresh and try again.') {
  return read(query, AbortSignal.timeout(15000), fallback)
}

export async function saveLesson(domainId, lesson, form) {
  const file = form.get('file')
  const url = form.get('video_url')?.trim()
  const duration = Number(form.get('duration_seconds') ?? lesson?.duration_seconds)
  const title = form.get('title').trim()
  if (!title || !Number.isInteger(duration) || duration < 1 || duration > 86400) {
    throw new Error('Enter a title and a duration from 1 to 86400 seconds.')
  }
  const values = { title, description: form.get('description').trim() }
  if (!lesson || form.has('duration_seconds')) {
    const source = form.get('video_source')
    const id = getYouTubeVideoId(url)
    if ((source === 'youtube' || isYouTubeUrl(url)) && !id) {
      throw new Error('Enter a valid YouTube watch, short or embed URL for a single video.')
    }
    if (source === 'direct' && !id && !/^https:\/\/[^\s]+$/.test(url ?? '')) {
      throw new Error('Enter a direct HTTPS video URL.')
    }
    if (source === 'upload' && !file?.size && !lesson?.video_storage_path) {
      throw new Error('Select an MP4 video to upload.')
    }
    if (!['youtube', 'direct', 'upload'].includes(source)) throw new Error('Choose a video source.')
    values.duration_seconds = duration
    values.video_url = source === 'upload' ? null : id ? youtubeWatchUrl(id) : url
    values.video_storage_path = source === 'upload'
      ? file?.size ? await uploadContent('video', domainId, file) : lesson.video_storage_path
      : null
  }
  const table = supabase.from('lessons')
  return contentAction((lesson ? table.update(values).eq('id', lesson.id) : table.insert({ domain_id: domainId, ...values })).select('id').single())
}

export async function saveNote(domainId, note, form) {
  const title = form.get('title').trim()
  const file = form.get('file')
  if (!title || (!note && !file?.size)) throw new Error('Enter a title and select a PDF.')
  const values = { title }
  if (file?.size) {
    values.storage_path = await uploadContent('note', domainId, file)
    values.pdf_url = null
  }
  const table = supabase.from('notes')
  return contentAction((note ? table.update(values).eq('id', note.id) : table.insert({ domain_id: domainId, ...values })).select('id').single())
}

async function uploadContent(kind, domainId, file) {
  const isVideo = kind === 'video'
  const extension = isVideo ? '.mp4' : '.pdf'
  const mime = isVideo ? 'video/mp4' : 'application/pdf'
  if (!file.name.toLowerCase().endsWith(extension) || (file.type && file.type !== mime)) throw new Error('Choose a ' + extension + ' file.')
  if (file.size > uploadLimit[kind]) throw new Error('File exceeds the ' + uploadLimit[kind] / 1000000 + ' MB portal limit.')
  const path = domainId + '/' + crypto.randomUUID() + extension
  const { error } = await supabase.storage.from(buckets[kind]).upload(path, file, { contentType: mime, upsert: false })
  if (error) throw new Error('Upload failed. Check the file type, bucket limits, and available Storage quota.')
  return path
}
