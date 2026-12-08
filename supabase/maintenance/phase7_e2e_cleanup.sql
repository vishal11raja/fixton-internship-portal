-- MANUAL ONLY. Run the read-only audit and obtain approval first.
-- The false switch aborts before acquiring locks or changing data.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

do $$
declare
  v_approved constant boolean := false;
  v_domain constant text := 'b80af58e-f715-4fa1-ad3b-32b3b0389a70';
  v_student constant uuid := '87e594bd-0d50-49ea-b3a3-9bec02a8f73e';
  v_originals constant text[] := array['ai','full-stack','data','cyber','cloud','design','mobile','iot','robotics','business'];
  v_email text;
  v_project uuid;
  v_lessons uuid[];
  v_invites uuid[];
  v_submissions uuid[];
  v_receipts uuid[];
  v_deleted integer;
begin
  if not v_approved then
    raise exception 'Approval required. Review the audit before enabling this cleanup.';
  end if;
  if v_domain = any(v_originals) or
     (select count(*) from public.domains where id = any(v_originals)) <> 10 then
    raise exception 'Original domain safety check failed';
  end if;

  -- Verify the deployed relationship, rather than relying on equal-looking UUIDs.
  if not exists (
    select 1
    from pg_constraint c
    join pg_attribute n on n.attrelid = c.conrelid and n.attname = 'id' and not n.attisdropped
    join pg_attribute r on r.attrelid = c.confrelid and r.attname = 'id' and not r.attisdropped
    where c.contype = 'f' and c.convalidated
      and c.conrelid = 'public.project_notifications'::regclass
      and c.confrelid = 'fixton_private.form_receipts'::regclass
      and c.conkey = array[n.attnum] and c.confkey = array[r.attnum]
  ) then raise exception 'Missing validated notification ID to form receipt ID foreign key'; end if;

  -- Fail closed if the hosted schema would cascade or rewrite rows outside
  -- the exact relationships audited in the repository.
  if exists (
    with expected(child, parent, child_keys, parent_keys, delete_action) as (
      values
        ('public.lesson_progress'::regclass, 'public.enrollments'::regclass, array['student_id','domain_id'], array['student_id','domain_id'], 'c'),
        ('public.quiz_attempts'::regclass, 'public.lesson_progress'::regclass, array['student_id','lesson_id'], array['student_id','lesson_id'], 'c'),
        ('public.submissions'::regclass, 'public.enrollments'::regclass, array['student_id','domain_id'], array['student_id','domain_id'], 'c'),
        ('public.project_notifications'::regclass, 'public.submissions'::regclass, array['submission_id'], array['id'], 'c'),
        ('public.certificates'::regclass, 'public.submissions'::regclass, array['submission_id'], array['id'], 'c'),
        ('public.quizzes'::regclass, 'public.lessons'::regclass, array['lesson_id'], array['id'], 'c'),
        ('fixton_private.course_test_sessions'::regclass, 'public.domains'::regclass, array['domain_id'], array['id'], 'c')
    ), actual as (
      select c.conrelid::regclass, c.confrelid::regclass,
        array(select a.attname::text from unnest(c.conkey) with ordinality k(n, ord)
          join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n order by k.ord),
        array(select a.attname::text from unnest(c.confkey) with ordinality k(n, ord)
          join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.n order by k.ord),
        c.confdeltype::text
      from pg_constraint c
      where c.contype = 'f' and c.confdeltype in ('c', 'n', 'd')
        and c.confrelid in (
          'public.domains'::regclass, 'public.enrollments'::regclass, 'public.lessons'::regclass,
          'public.quizzes'::regclass, 'public.lesson_progress'::regclass, 'public.quiz_attempts'::regclass,
          'public.notes'::regclass, 'public.invite_codes'::regclass, 'public.projects'::regclass,
          'public.submissions'::regclass, 'public.certificates'::regclass, 'public.project_notifications'::regclass,
          'fixton_private.project_tokens'::regclass, 'fixton_private.form_receipts'::regclass,
          'fixton_private.course_test_sessions'::regclass
        )
    )
    (select * from actual except select * from expected)
    union all
    (select * from expected except select * from actual)
  ) then raise exception 'Hosted cascade rules differ from the audited schema'; end if;

  -- Match the webhook lock order (project before domain).
  select p.id into strict v_project from public.projects p where p.domain_id = v_domain for update;
  perform 1 from public.domains d where d.id = v_domain and d.title = '[E2E TEST] Phase 7' for update;
  if not found then raise exception 'Expected the exact test domain UUID and title'; end if;

  select lower(btrim(u.email)) into strict v_email
  from auth.users u join public.profiles p on p.id = u.id
  join public.user_roles r on r.user_id = u.id
  where u.id = v_student and u.email_confirmed_at is not null and r.role = 'student';
  if nullif(v_email, '') is null then raise exception 'Expected the verified test student'; end if;

  perform 1 from public.enrollments
  where student_id = v_student and domain_id = v_domain for update;
  if not found or exists (
    select 1 from public.enrollments where domain_id = v_domain and student_id <> v_student
  ) then raise exception 'Missing test enrollment or another student is enrolled'; end if;

  v_lessons := array(select id from public.lessons where domain_id = v_domain);
  if cardinality(v_lessons) <> 5 or
     (select count(*) from public.quizzes where lesson_id = any(v_lessons)) <> 5 then
    raise exception 'Expected exactly five test lessons and five quizzes';
  end if;

  if exists (select 1 from public.lesson_progress where domain_id = v_domain and student_id <> v_student)
    or exists (select 1 from public.quiz_attempts where lesson_id = any(v_lessons) and student_id <> v_student)
    or exists (select 1 from public.submissions where domain_id = v_domain and student_id <> v_student)
    or exists (select 1 from fixton_private.project_tokens where project_id = v_project and student_id <> v_student)
    or exists (select 1 from public.invite_codes where domain_id = v_domain and
      (recipient_email <> v_email or (redeemed_by is not null and redeemed_by <> v_student)))
  then raise exception 'Test domain contains data belonging to another student or invite recipient'; end if;

  v_invites := array(select id from public.invite_codes where domain_id = v_domain);
  v_submissions := array(select id from public.submissions where domain_id = v_domain and student_id = v_student);
  v_receipts := array(
    select verified_receipt_id from public.submissions where id = any(v_submissions) and verified_receipt_id is not null
    union select id from public.project_notifications where submission_id = any(v_submissions)
  );
  if exists (
    select 1 from public.project_notifications n
    join fixton_private.form_receipts r on r.id = n.id
    where n.submission_id = any(v_submissions) and n.form_response_id is distinct from r.response_id
  ) or exists (
    select 1 from public.submissions s
    join fixton_private.form_receipts r on r.id = s.verified_receipt_id
    where s.id = any(v_submissions) and s.response_reference is distinct from r.response_id
  ) then raise exception 'Test notification or submission does not match its receipt response ID'; end if;
  if exists (select 1 from public.submissions where verified_receipt_id = any(v_receipts) and not (id = any(v_submissions)))
    or exists (select 1 from public.project_notifications where id = any(v_receipts) and not (submission_id = any(v_submissions)))
  then raise exception 'A test receipt is referenced by another submission'; end if;

  raise notice 'Audit targets: domain %, student %, project %, lessons %, invite IDs %, submission IDs %, receipt IDs %',
    v_domain, v_student, v_project, v_lessons, v_invites, v_submissions, v_receipts;

  -- Keep the existing lesson and quiz guards enabled. They require an
  -- unpublished course with no progress before videos can be deleted.
  update public.domains set published_at = null where id = v_domain;
  delete from public.enrollments where student_id = v_student and domain_id = v_domain;
  get diagnostics v_deleted = row_count;
  if v_deleted <> 1 then raise exception 'Expected to remove exactly one test enrollment'; end if;
  -- Enrollment cascades to progress/attempts and submissions/notifications/certificates.
  delete from fixton_private.project_tokens where project_id = v_project and student_id = v_student;
  delete from fixton_private.form_receipts where id = any(v_receipts);
  delete from public.invite_codes where domain_id = v_domain and id = any(v_invites);
  delete from public.projects where id = v_project and domain_id = v_domain;
  delete from public.notes where domain_id = v_domain;
  delete from public.lessons where domain_id = v_domain and id = any(v_lessons);
  get diagnostics v_deleted = row_count;
  if v_deleted <> 5 then raise exception 'Expected to remove exactly five test lessons'; end if;
  -- Lesson deletion cascades to quizzes. Domain deletion cascades to its admin test sessions.
  delete from public.domains where id = v_domain and title = '[E2E TEST] Phase 7';
  get diagnostics v_deleted = row_count;
  if v_deleted <> 1 then raise exception 'Expected to remove exactly one test domain'; end if;

  if exists (select 1 from public.enrollments where domain_id = v_domain)
    or exists (select 1 from public.lesson_progress where domain_id = v_domain)
    or exists (select 1 from public.quiz_attempts where lesson_id = any(v_lessons))
    or exists (select 1 from public.quizzes where lesson_id = any(v_lessons))
    or exists (select 1 from public.submissions where domain_id = v_domain)
    or exists (select 1 from public.project_notifications where submission_id = any(v_submissions))
    or exists (select 1 from public.certificates where submission_id = any(v_submissions))
    or exists (select 1 from fixton_private.form_receipts where id = any(v_receipts))
    or exists (select 1 from fixton_private.project_tokens where project_id = v_project)
    or exists (select 1 from fixton_private.course_test_sessions where domain_id = v_domain)
    or not exists (
      select 1 from auth.users u join public.profiles p on p.id = u.id
      join public.user_roles r on r.user_id = u.id
      where u.id = v_student and r.role = 'student'
    )
    or (select count(*) from public.domains where id = any(v_originals)) <> 10
  then raise exception 'Post-cleanup safety checks failed'; end if;
end;
$$;

commit;
