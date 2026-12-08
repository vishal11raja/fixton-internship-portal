-- Read-only test inventory. Run this file by itself in Supabase SQL Editor.
with target(domain_id, student_id) as (
  values ('b80af58e-f715-4fa1-ad3b-32b3b0389a70'::text, '87e594bd-0d50-49ea-b3a3-9bec02a8f73e'::uuid)
),
lessons as (select l.* from public.lessons l join target t on l.domain_id = t.domain_id),
projects as (select p.* from public.projects p join target t on p.domain_id = t.domain_id),
submissions as (select s.* from public.submissions s join target t on s.domain_id = t.domain_id),
notifications as (select n.* from public.project_notifications n join submissions s on n.submission_id = s.id),
receipt_ids as (
  select verified_receipt_id as id from submissions where verified_receipt_id is not null
  union select id from notifications
),
inventory as (
  select 'domains' as record_type, to_jsonb(d) as record from public.domains d join target t on d.id = t.domain_id
  union all select 'lessons', jsonb_build_object('id', id, 'position', position, 'title', title, 'storage_path', video_storage_path) from lessons
  union all select 'quizzes', jsonb_build_object('lesson_id', q.lesson_id, 'question_count', jsonb_array_length(q.questions))
    from public.quizzes q join lessons l on q.lesson_id = l.id
  union all select 'invite_codes', jsonb_build_object('id', i.id, 'redeemed_by', i.redeemed_by, 'expires_at', i.expires_at,
    'recipient_matches_test_student', coalesce(i.recipient_email = lower(btrim(u.email)), false))
    from public.invite_codes i join target t on i.domain_id = t.domain_id left join auth.users u on u.id = t.student_id
  union all select 'enrollments', to_jsonb(e) from public.enrollments e join target t on e.domain_id = t.domain_id
  union all select 'lesson_progress', to_jsonb(p) from public.lesson_progress p join target t on p.domain_id = t.domain_id
  union all select 'quiz_attempts', jsonb_build_object('id', a.id, 'lesson_id', a.lesson_id, 'student_id', a.student_id, 'passed', a.passed)
    from public.quiz_attempts a join lessons l on l.id = a.lesson_id
  union all select 'notes', jsonb_build_object('id', n.id, 'title', n.title, 'storage_path', n.storage_path)
    from public.notes n join target t on n.domain_id = t.domain_id
  union all select 'projects', jsonb_build_object('id', id, 'title', title, 'pdf_storage_path', pdf_storage_path) from projects
  union all select 'project_tokens', jsonb_build_object('project_id', k.project_id, 'student_id', k.student_id,
    'issued_at', k.issued_at, 'expires_at', k.expires_at, 'consumed_at', k.consumed_at)
    from fixton_private.project_tokens k join projects p on p.id = k.project_id
  union all select 'submissions', jsonb_build_object('id', id, 'student_id', student_id, 'status', status,
    'verified_receipt_id', verified_receipt_id, 'response_id', response_reference) from submissions
  union all select 'project_notifications', jsonb_build_object('id', id, 'submission_id', submission_id,
    'response_id', form_response_id, 'read_at', read_at) from notifications
  union all select 'certificates', jsonb_build_object('id', c.id, 'submission_id', c.submission_id, 'issued_at', c.issued_at)
    from public.certificates c join submissions s on s.id = c.submission_id
  union all select 'form_receipts', jsonb_build_object('id', r.id, 'form_id', r.form_id, 'response_id', r.response_id)
    from fixton_private.form_receipts r join receipt_ids x on r.id = x.id
  union all select 'course_test_sessions', jsonb_build_object('id', s.id, 'admin_id', s.admin_id, 'expires_at', s.expires_at)
    from fixton_private.course_test_sessions s join target t on s.domain_id = t.domain_id
)
select record_type, count(*) as rows_found, jsonb_agg(record order by record::text) as records
from inventory group by record_type order by record_type;
