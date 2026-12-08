-- Phase 6.2. Apply once after phase6_admin_content.sql.
-- Testing data lives only in fixton_private.course_test_sessions.
begin;

create table fixton_private.course_test_sessions (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references public.profiles(id) on delete cascade,
  domain_id text not null references public.domains(id) on delete cascade,
  expires_at timestamptz not null default (clock_timestamp() + interval '24 hours'),
  clock_offset interval not null default interval '0' check (clock_offset >= interval '0'),
  progress jsonb not null default '{}'::jsonb check (jsonb_typeof(progress) = 'object')
);

create index course_test_sessions_admin_expiry_idx on fixton_private.course_test_sessions(admin_id, expires_at);
create index course_test_sessions_domain_idx on fixton_private.course_test_sessions(domain_id);

alter table fixton_private.course_test_sessions enable row level security;
revoke all on fixton_private.course_test_sessions from public, anon, authenticated;

create function fixton_private.test_unlock_at(p_domain_id text, p_position integer, p_lesson_id uuid, p_progress jsonb)
returns timestamptz language sql stable set search_path = ''
as $$
  select case
    when p_progress -> p_lesson_id::text ->> 'started_at' is not null then '-infinity'::timestamptz
    when count(*) <> count(p_progress -> l.id::text ->> 'passed_at') then null
    else coalesce(max((p_progress -> l.id::text ->> 'passed_at')::timestamptz) + interval '12 hours', '-infinity'::timestamptz)
  end
  from public.lessons l where l.domain_id = p_domain_id and l.position < p_position;
$$;

create function public.admin_begin_course_test(p_domain_id text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  if not fixton_private.is_admin() then raise exception 'Administrator required' using errcode = '42501'; end if;

  perform 1 from public.domains d where d.id = p_domain_id for share;
  if not found then raise exception 'Course unavailable'; end if;
  if not exists (select 1 from public.lessons where domain_id = p_domain_id) then
    raise exception 'Add at least one video before starting a test';
  end if;

  delete from fixton_private.course_test_sessions where admin_id = auth.uid() and expires_at <= clock_timestamp();
  insert into fixton_private.course_test_sessions (admin_id, domain_id)
  values (auth.uid(), p_domain_id) returning id into v_id;
  return v_id;
end;
$$;

create function public.admin_course_test(
  p_session_id uuid,
  p_domain_id text,
  p_action text,
  p_lesson_id uuid default null,
  p_revision uuid default null,
  p_answers integer[] default null
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_session fixton_private.course_test_sessions%rowtype;
  v_lesson public.lessons%rowtype;
  v_quiz public.quizzes%rowtype;
  v_domain_title text;
  v_progress jsonb;
  v_attempt jsonb;
  v_safe_quiz jsonb;
  v_outline jsonb;
  v_now timestamptz;
  v_test_now timestamptz;
  v_unlock timestamptz;
  v_total integer;
  v_correct integer;
  v_passed boolean;
begin
  if not fixton_private.is_admin() then raise exception 'Administrator required' using errcode = '42501'; end if;

  -- The course and session locks serialize test actions and keep draft edits
  -- from changing the course midway through any individual test operation.
  select d.title into v_domain_title from public.domains d where d.id = p_domain_id for share;
  select * into v_session from fixton_private.course_test_sessions s
  where s.id = p_session_id and s.domain_id = p_domain_id and s.admin_id = auth.uid()
  for update;

  v_now := clock_timestamp();
  if not found or v_session.expires_at <= v_now then
    raise exception 'Testing session unavailable or expired' using errcode = '42501';
  end if;
  v_test_now := v_now + v_session.clock_offset;

  if p_action = 'exit' then
    delete from fixton_private.course_test_sessions where id = p_session_id;
    return '{}'::jsonb;
  elsif p_action = 'simulate' then
    -- Only the prerequisite clock advances. Video completion, retry delay,
    -- and session expiry continue to use the actual server clock.
    if not exists (
      select 1 from public.lessons l where l.domain_id = p_domain_id
        and fixton_private.test_unlock_at(l.domain_id, l.position, l.id, v_session.progress) > v_test_now
    ) then raise exception 'There is no pending lesson countdown to simulate'; end if;
    update fixton_private.course_test_sessions set clock_offset = clock_offset + interval '12 hours'
    where id = p_session_id;
    return '{}'::jsonb;
  elsif p_action = 'outline' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'lesson_id', l.id, 'title', l.title,
      'unlock_at', nullif(u.opens_at, '-infinity'::timestamptz),
      'is_unlocked', coalesce(u.opens_at <= v_test_now, false),
      'passed_at', v_session.progress -> l.id::text -> 'passed_at'
    ) order by l.position), '[]'::jsonb)
    into v_outline
    from public.lessons l
    cross join lateral (select fixton_private.test_unlock_at(l.domain_id, l.position, l.id, v_session.progress) as opens_at) u
    where l.domain_id = p_domain_id;
    return jsonb_build_object('title', v_domain_title, 'outline', v_outline, 'server_time', v_test_now);
  end if;

  select l.* into v_lesson from public.lessons l where l.id = p_lesson_id and l.domain_id = p_domain_id;
  if not found then raise exception 'Lesson unavailable' using errcode = '42501'; end if;
  v_unlock := fixton_private.test_unlock_at(p_domain_id, v_lesson.position, v_lesson.id, v_session.progress);
  if v_unlock is null or v_unlock > v_test_now then raise exception 'Lesson unavailable' using errcode = '42501'; end if;

  v_progress := v_session.progress -> p_lesson_id::text;
  if p_action = 'start_lesson' then
    if v_progress is null then
      v_progress := jsonb_build_object('started_at', v_now, 'watch_seconds', v_lesson.duration_seconds);
      update fixton_private.course_test_sessions
      set progress = jsonb_set(progress, array[p_lesson_id::text], v_progress)
      where id = p_session_id;
    end if;
    return to_jsonb((v_progress ->> 'started_at')::timestamptz
      + make_interval(secs => (v_progress ->> 'watch_seconds')::integer));
  elsif p_action = 'complete_video' then
    if v_progress is null or v_now < (v_progress ->> 'started_at')::timestamptz
      + make_interval(secs => (v_progress ->> 'watch_seconds')::integer) then
      raise exception 'Video completion is unavailable' using errcode = '42501';
    end if;
    if v_progress ->> 'video_completed_at' is null then
      v_progress := v_progress || jsonb_build_object('video_completed_at', v_now);
      update fixton_private.course_test_sessions
      set progress = jsonb_set(progress, array[p_lesson_id::text], v_progress)
      where id = p_session_id;
    end if;
    return v_progress -> 'video_completed_at';
  elsif p_action = 'lesson' then
    if v_progress ->> 'video_completed_at' is not null and v_progress ->> 'passed_at' is null then
      select jsonb_build_object('revision', q.revision, 'questions',
        jsonb_agg(jsonb_build_object('prompt', item.value -> 'prompt', 'options', item.value -> 'options') order by item.n))
      into v_safe_quiz
      from public.quizzes q
      cross join lateral jsonb_array_elements(q.questions) with ordinality as item(value, n)
      where q.lesson_id = p_lesson_id group by q.revision;
    end if;
    return jsonb_build_object(
      'lesson', jsonb_build_object('id', v_lesson.id, 'title', v_lesson.title, 'description', v_lesson.description,
        'video_url', v_lesson.video_url, 'video_storage_path', v_lesson.video_storage_path, 'duration_seconds', v_lesson.duration_seconds),
      'progress', v_progress, 'quiz', v_safe_quiz, 'attempt', v_progress -> 'last_attempt'
    );
  elsif p_action = 'submit_quiz' then
    if v_progress ->> 'video_completed_at' is null then
      raise exception 'Finish the video before submitting the assessment' using errcode = '42501';
    end if;
    if v_progress ->> 'passed_at' is not null then raise exception 'Assessment already passed'; end if;

    select * into v_quiz from public.quizzes where lesson_id = p_lesson_id;
    if not found or v_quiz.revision is distinct from p_revision then raise exception 'Reload the current assessment'; end if;
    v_total := jsonb_array_length(v_quiz.questions);
    if array_ndims(p_answers) is distinct from 1 or array_lower(p_answers, 1) is distinct from 1
      or cardinality(p_answers) is distinct from v_total then raise exception 'Provide one answer per question'; end if;
    if exists (
      select 1 from jsonb_array_elements(v_quiz.questions) with ordinality as q(value, n)
      where p_answers[q.n::integer] is null or p_answers[q.n::integer] < 0
        or p_answers[q.n::integer] >= jsonb_array_length(q.value -> 'options')
    ) then raise exception 'Invalid answer option'; end if;
    if (v_progress -> 'last_attempt' ->> 'attempted_at')::timestamptz > v_now - interval '10 seconds' then
      raise exception 'Wait 10 seconds before trying again';
    end if;

    select count(*)::integer into v_correct
    from jsonb_array_elements(v_quiz.questions) with ordinality as q(value, n)
    where p_answers[q.n::integer] = (q.value ->> 'answer')::integer;
    v_passed := 100 * v_correct >= 70 * v_total;
    v_attempt := jsonb_build_object('score_percent', round(100.0 * v_correct / v_total, 2),
      'passed', v_passed, 'attempted_at', v_now, 'passed_at', case when v_passed then v_test_now end);
    v_progress := v_progress || jsonb_build_object('last_attempt', v_attempt, 'passed_at', v_attempt -> 'passed_at');
    update fixton_private.course_test_sessions
    set progress = jsonb_set(progress, array[p_lesson_id::text], v_progress)
    where id = p_session_id;
    return jsonb_build_array(v_attempt);
  end if;

  raise exception 'Unknown testing action';
end;
$$;

revoke all on function fixton_private.test_unlock_at(text, integer, uuid, jsonb),
  public.admin_begin_course_test(text), public.admin_course_test(uuid, text, text, uuid, uuid, integer[])
from public, anon, authenticated;

grant execute on function public.admin_begin_course_test(text),
  public.admin_course_test(uuid, text, text, uuid, uuid, integer[]) to authenticated;

commit;
