import { useEffect } from 'react'
import { supabase } from './supabase.js'

export async function projectRpc(name, params, signal = AbortSignal.timeout(15000)) {
  const { data, error } = await supabase.rpc(name, params).abortSignal(signal)
  if (error?.code === '42501') throw new Error('Your account is not authorized for this project action.')
  if (error?.code === 'P0001') throw new Error(error.message)
  if (error?.code === '23514') throw new Error('Check the PDF source and Google Form configuration.')
  if (error) throw new Error('Could not load or save project data. Refresh and try again.')
  return data
}

export function loadStudentProjects(signal) {
  return projectRpc('project_student_status', undefined, signal)
}

export async function loadProjectQueue(signal) {
  const pageSize = 500
  const records = []
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.rpc('admin_project_queue', undefined, { get: true })
      .order('submitted_at', { ascending: false }).order('notification_id').range(offset, offset + pageSize - 1).abortSignal(signal)
    if (error) throw new Error('Could not load the project review queue.')
    records.push(...data)
    if (data.length < pageSize) return records
  }
}

export async function loadUnreadProjects(signal) {
  const { count, error } = await supabase.from('project_notifications').select('id', { head: true, count: 'exact' })
    .is('read_at', null).abortSignal(signal)
  if (error) throw new Error('Could not load the project notification count.')
  return count
}

export function useProjectChanges(scope, refresh, accountId) {
  useEffect(() => {
    if (!scope) return
    const channel = supabase.channel('projects:' + scope + ':' + crypto.randomUUID())
    if (scope !== 'student') {
      channel.on('postgres_changes', { event: '*', schema: 'public', table: 'project_notifications' }, refresh)
    }
    if (scope !== 'notifications') {
      channel.on('postgres_changes', {
        event: '*', schema: 'public', table: 'submissions',
        ...(scope === 'student' ? { filter: 'student_id=eq.' + accountId } : {}),
      }, refresh).on('postgres_changes', { event: '*', schema: 'public', table: 'certificates' }, refresh)
    }
    channel.subscribe((status) => { if (status === 'SUBSCRIBED') refresh() })
    const interval = window.setInterval(refresh, 30000)
    return () => {
      window.clearInterval(interval)
      void supabase.removeChannel(channel)
    }
  }, [scope, refresh, accountId])
}

const bucket = 'fixton-project-assignments'

export async function assignmentUrl(path, download = false) {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 60, download ? { download: true } : {})
  if (error || !data?.signedUrl) throw new Error('Could not open the private assignment PDF.')
  return data.signedUrl
}

export async function uploadAssignment(domainId, file) {
  if (!file.name.toLowerCase().endsWith('.pdf') || (file.type && file.type !== 'application/pdf') ||
    !file.size || file.size > 10000000) throw new Error('Choose a PDF file up to 10 MB.')
  const path = domainId + '/' + crypto.randomUUID() + '.pdf'
  const { error } = await supabase.storage.from(bucket).upload(path, file, { contentType: 'application/pdf', upsert: false })
  if (error) throw new Error('Could not upload the PDF. Check Storage permissions and file limits.')
  return path
}

export const projectLabels = {
  locked: 'Locked', ready: 'Ready to Submit', pending: 'Pending Review',
  corrections: 'Corrections Required', rejected: 'Corrections Required',
  approved: 'Approved', certificate_issued: 'Certificate Issued',
}
