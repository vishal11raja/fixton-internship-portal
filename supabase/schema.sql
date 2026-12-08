-- Phase 2. Run once as the trusted database owner in Supabase SQL Editor.
begin;

create schema fixton_private;
revoke all on schema fixton_private from public, anon, authenticated;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null default '' check (char_length(name) <= 200),
  email text,
  college text check (char_length(college) <= 200),
  department text check (char_length(department) <= 200),
  registration_date timestamptz not null default now()
);

create table public.user_roles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  role text not null default 'student' check (role in ('student', 'admin'))
);

create table public.domains (
  id text primary key check (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title text not null check (btrim(title) <> ''),
  description text not null default '',
  icon text not null default 'Layers',
  color text not null default '#a78bfa' check (color ~ '^#[0-9a-fA-F]{6}$')
);

create table public.invite_codes (
  id uuid primary key default gen_random_uuid(),
  domain_id text not null references public.domains(id),
  code_hash bytea not null unique check (octet_length(code_hash) = 32),
  recipient_email text not null check (recipient_email = lower(btrim(recipient_email)) and recipient_email <> ''),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null check (expires_at > created_at),
  redeemed_at timestamptz,
  redeemed_by uuid references public.profiles(id) on delete set null,
  revoked_at timestamptz,
  check (redeemed_by is null or redeemed_at is not null),
  unique (id, domain_id)
);

create table public.enrollments (
  student_id uuid not null references public.profiles(id) on delete cascade,
  domain_id text not null references public.domains(id),
  invite_id uuid not null unique,
  enrolled_at timestamptz not null default now(),
  primary key (student_id, domain_id),
  foreign key (invite_id, domain_id) references public.invite_codes(id, domain_id)
);

create table public.lessons (
  id uuid primary key default gen_random_uuid(),
  domain_id text not null references public.domains(id),
  position integer not null check (position > 0),
  title text not null check (btrim(title) <> ''),
  video_url text not null check (video_url ~ '^https://[^[:space:]]+$'),
  duration_seconds integer not null check (duration_seconds between 1 and 86400),
  unique (domain_id, position),
  unique (id, domain_id)
);

-- Each quiz item is {"prompt":"...","options":["...","..."],"answer":0}.
-- The answer index is zero-based. Students receive a server-generated projection.
create function fixton_private.valid_questions(p_questions jsonb)
returns boolean language plpgsql immutable strict set search_path = ''
as $$
declare q jsonb;
begin
  if jsonb_typeof(p_questions) <> 'array' then return false; end if;
  if jsonb_array_length(p_questions) not between 1 and 100 then return false; end if;
  for q in select value from jsonb_array_elements(p_questions) loop
    if jsonb_typeof(q) <> 'object'
      or jsonb_typeof(q->'prompt') is distinct from 'string'
      or btrim(q->>'prompt') = ''
      or jsonb_typeof(q->'options') is distinct from 'array'
      or jsonb_typeof(q->'answer') is distinct from 'number'
      or (q->>'answer') !~ '^[0-9]{1,2}$'
    then return false; end if;
    if jsonb_array_length(q->'options') not between 2 and 10
      or (q->>'answer')::integer >= jsonb_array_length(q->'options')
      or exists (select 1 from jsonb_array_elements(q->'options') o where jsonb_typeof(o.value) <> 'string' or btrim(o.value #>> '{}') = '')
    then return false; end if;
  end loop;
  return true;
end;
$$;

create table public.quizzes (
  lesson_id uuid primary key references public.lessons(id) on delete cascade,
  questions jsonb not null check (fixton_private.valid_questions(questions))
);

create table public.lesson_progress (
  student_id uuid not null,
  domain_id text not null,
  lesson_id uuid not null,
  started_at timestamptz not null,
  watch_seconds integer not null check (watch_seconds between 1 and 86400),
  video_completed_at timestamptz check (video_completed_at >= started_at + make_interval(secs => watch_seconds)),
  passed_at timestamptz check (passed_at is null or (video_completed_at is not null and passed_at >= video_completed_at)),
  primary key (student_id, lesson_id),
  foreign key (student_id, domain_id) references public.enrollments(student_id, domain_id) on delete cascade,
  foreign key (lesson_id, domain_id) references public.lessons(id, domain_id)
);

create table public.quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null,
  lesson_id uuid not null references public.quizzes(lesson_id),
  attempted_at timestamptz not null default clock_timestamp(),
  correct_count integer not null,
  question_count integer not null check (question_count between 1 and 100),
  score_percent numeric(5,2) generated always as (round(100.0 * correct_count / question_count, 2)) stored,
  passed boolean generated always as (100 * correct_count >= 70 * question_count) stored,
  check (correct_count between 0 and question_count),
  foreign key (student_id, lesson_id) references public.lesson_progress(student_id, lesson_id) on delete cascade
);

create table public.notes (
  id uuid primary key default gen_random_uuid(),
  domain_id text not null references public.domains(id),
  title text not null check (btrim(title) <> ''),
  pdf_url text not null check (pdf_url ~ '^https://[^[:space:]]+$')
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  domain_id text not null unique references public.domains(id),
  title text not null check (btrim(title) <> ''),
  pdf_url text not null check (pdf_url ~ '^https://[^[:space:]]+$'),
  form_url text check (form_url ~ '^https://(forms[.]gle/|docs[.]google[.]com/forms/)[^[:space:]]+$'),
  unique (id, domain_id)
);

create table public.submissions (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null,
  domain_id text not null,
  project_id uuid not null,
  submitted_at timestamptz not null default clock_timestamp(),
  response_reference text check (char_length(response_reference) <= 1000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  check ((status = 'pending') = (reviewed_at is null)),
  unique (student_id, project_id),
  foreign key (student_id, domain_id) references public.enrollments(student_id, domain_id) on delete cascade,
  foreign key (project_id, domain_id) references public.projects(id, domain_id)
);

create table public.certificates (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null unique references public.submissions(id) on delete cascade,
  issued_by uuid references public.profiles(id) on delete set null,
  issued_at timestamptz not null default clock_timestamp()
);

create index invite_codes_domain_idx on public.invite_codes(domain_id);
create index invite_codes_created_by_idx on public.invite_codes(created_by);
create index invite_codes_redeemed_by_idx on public.invite_codes(redeemed_by);
create index enrollments_domain_idx on public.enrollments(domain_id);
create index notes_domain_idx on public.notes(domain_id);
create index lesson_progress_enrollment_idx on public.lesson_progress(student_id, domain_id);
create index lesson_progress_lesson_idx on public.lesson_progress(lesson_id);
create index quiz_attempts_progress_idx on public.quiz_attempts(student_id, lesson_id, attempted_at desc);
create index quiz_attempts_quiz_idx on public.quiz_attempts(lesson_id);
create index submissions_enrollment_idx on public.submissions(student_id, domain_id);
create index submissions_project_idx on public.submissions(project_id);
create index submissions_queue_idx on public.submissions(status, submitted_at);
create index submissions_reviewed_by_idx on public.submissions(reviewed_by);
create index certificates_issued_by_idx on public.certificates(issued_by);

create function fixton_private.sync_auth_profile()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.profiles (id, name, email, college, department, registration_date)
    values (new.id, left(btrim(coalesce(new.raw_user_meta_data->>'name', new.raw_user_meta_data->>'full_name', '')), 200),
      new.email, left(btrim(new.raw_user_meta_data->>'college'), 200),
      left(btrim(new.raw_user_meta_data->>'department'), 200), coalesce(new.created_at, now()));
    insert into public.user_roles (user_id, role) values (new.id, 'student');
  else
    update public.profiles set email = new.email where id = new.id;
  end if;
  return new;
end;
$$;

create trigger fixton_auth_user_insert after insert on auth.users
for each row execute function fixton_private.sync_auth_profile();
create trigger fixton_auth_user_email after update of email on auth.users
for each row when (old.email is distinct from new.email) execute function fixton_private.sync_auth_profile();

insert into public.profiles (id, name, email, college, department, registration_date)
select id, left(btrim(coalesce(raw_user_meta_data->>'name', raw_user_meta_data->>'full_name', '')), 200),
  email, left(btrim(raw_user_meta_data->>'college'), 200), left(btrim(raw_user_meta_data->>'department'), 200), coalesce(created_at, now())
from auth.users
on conflict (id) do nothing;

insert into public.user_roles (user_id, role)
select id, 'student' from public.profiles on conflict (user_id) do nothing;

create function fixton_private.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.user_roles where user_id = auth.uid() and role = 'admin');
$$;

create function fixton_private.is_enrolled(p_domain_id text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.enrollments where student_id = auth.uid() and domain_id = p_domain_id);
$$;

-- Persisted starts keep lessons playable. A fresh lesson requires every preceding
-- lesson to be passed, and its unlock timestamp comes from the latest pass.
create function fixton_private.lesson_unlock_at(p_domain_id text, p_position integer, p_lesson_id uuid)
returns timestamptz language sql stable security definer set search_path = ''
as $$
  select case
    when not fixton_private.is_enrolled(p_domain_id) then null
    when exists (select 1 from public.lesson_progress
      where student_id = auth.uid() and lesson_id = p_lesson_id and domain_id = p_domain_id)
      then (select started_at from public.lesson_progress where student_id = auth.uid() and lesson_id = p_lesson_id)
    when count(l.id) <> count(p.passed_at) then null
    else coalesce(max(p.passed_at) + interval '12 hours', '-infinity'::timestamptz)
  end
  from public.lessons l
  left join public.lesson_progress p on p.lesson_id = l.id and p.student_id = auth.uid()
  where l.domain_id = p_domain_id and l.position < p_position;
$$;

create function fixton_private.course_complete(p_domain_id text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select fixton_private.is_enrolled(p_domain_id) and count(l.id) > 0 and count(l.id) = count(p.passed_at)
  from public.lessons l
  left join public.lesson_progress p on p.lesson_id = l.id and p.student_id = auth.uid()
  where l.domain_id = p_domain_id;
$$;

-- Serialize append-only position allocation with other inserts for the domain.
create function fixton_private.append_lesson()
returns trigger language plpgsql set search_path = ''
as $$
begin
  perform 1 from public.domains where id = new.domain_id for update;
  if new.position <= coalesce((select max(position) from public.lessons where domain_id = new.domain_id), 0) then
    raise exception 'Add new lessons after the existing course sequence';
  end if;
  return new;
end;
$$;

create trigger fixton_lesson_append before insert on public.lessons
for each row execute function fixton_private.append_lesson();

create function public.create_invite(p_domain_id text, p_recipient_email text)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  v_code text := 'FX-' || upper(replace(gen_random_uuid()::text, '-', ''));
  v_email text := lower(btrim(p_recipient_email));
begin
  if not fixton_private.is_admin() then raise exception 'Administrator required' using errcode = '42501'; end if;
  if v_email is null or char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+$' then
    raise exception 'A valid recipient email is required';
  end if;
  insert into public.invite_codes (domain_id, code_hash, recipient_email, created_by, expires_at)
  values (p_domain_id, sha256(convert_to(v_code, 'UTF8')), v_email, auth.uid(), clock_timestamp() + interval '7 days');
  return v_code;
end;
$$;

create function public.revoke_invite(p_invite_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if not fixton_private.is_admin() then raise exception 'Administrator required' using errcode = '42501'; end if;
  update public.invite_codes set revoked_at = clock_timestamp()
  where id = p_invite_id and revoked_at is null and redeemed_at is null;
  return found;
end;
$$;

create function public.redeem_invite(p_code text)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  v_email text;
  v_code text := upper(btrim(p_code));
  v_invite public.invite_codes%rowtype;
begin
  select lower(btrim(email)) into v_email from auth.users
  where id = auth.uid() and email_confirmed_at is not null;
  if v_email is null then raise exception 'A verified email is required' using errcode = '42501'; end if;
  if v_code is null or v_code !~ '^FX-[A-F0-9]{32}$' then raise exception 'Invite unavailable'; end if;

  select * into v_invite from public.invite_codes
  where code_hash = sha256(convert_to(v_code, 'UTF8'))
    and recipient_email = v_email
  for update;
  if not found or v_invite.redeemed_at is not null or v_invite.revoked_at is not null
    or v_invite.expires_at <= clock_timestamp() then raise exception 'Invite unavailable'; end if;

  insert into public.enrollments (student_id, domain_id, invite_id)
  values (auth.uid(), v_invite.domain_id, v_invite.id)
  on conflict (student_id, domain_id) do nothing;
  if not found then raise exception 'Already enrolled in this domain'; end if;

  update public.invite_codes set redeemed_at = clock_timestamp(), redeemed_by = auth.uid()
  where id = v_invite.id;
  return v_invite.domain_id;
end;
$$;

create function public.course_outline(p_domain_id text)
returns table (lesson_id uuid, lesson_position integer, title text, unlock_at timestamptz, is_unlocked boolean, passed_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select l.id, l.position, l.title,
    nullif(u.opens_at, '-infinity'::timestamptz),
    coalesce(u.opens_at <= statement_timestamp(), false), p.passed_at
  from public.lessons l
  left join public.lesson_progress p on p.lesson_id = l.id and p.student_id = auth.uid()
  cross join lateral (select fixton_private.lesson_unlock_at(l.domain_id, l.position, l.id) as opens_at) u
  where l.domain_id = p_domain_id and fixton_private.is_enrolled(l.domain_id)
  order by l.position;
$$;

create function public.start_lesson(p_lesson_id uuid)
returns timestamptz language plpgsql security definer set search_path = ''
as $$
declare
  v_lesson public.lessons%rowtype;
  v_unlocked timestamptz;
  v_earliest timestamptz;
begin
  select * into v_lesson from public.lessons where id = p_lesson_id;
  v_unlocked := fixton_private.lesson_unlock_at(v_lesson.domain_id, v_lesson.position, v_lesson.id);
  if v_unlocked is null or v_unlocked > clock_timestamp() then
    raise exception 'Lesson unavailable' using errcode = '42501';
  end if;

  insert into public.lesson_progress (student_id, domain_id, lesson_id, started_at, watch_seconds)
  values (auth.uid(), v_lesson.domain_id, v_lesson.id, clock_timestamp(), v_lesson.duration_seconds)
  on conflict (student_id, lesson_id) do nothing;
  select started_at + make_interval(secs => watch_seconds) into v_earliest
  from public.lesson_progress where student_id = auth.uid() and lesson_id = p_lesson_id;
  return v_earliest;
end;
$$;

-- The client reports playback ending. A server clock enforces the minimum
-- elapsed duration, but this cannot attest that a browser played the media.
create function public.complete_video(p_lesson_id uuid)
returns timestamptz language plpgsql security definer set search_path = ''
as $$
declare v_completed timestamptz;
begin
  update public.lesson_progress
  set video_completed_at = coalesce(video_completed_at, clock_timestamp())
  where student_id = auth.uid() and lesson_id = p_lesson_id
    and clock_timestamp() >= started_at + make_interval(secs => watch_seconds)
  returning video_completed_at into v_completed;
  if not found then raise exception 'Video completion is unavailable' using errcode = '42501'; end if;
  return v_completed;
end;
$$;

alter table public.quizzes add column revision uuid not null default gen_random_uuid();

create function fixton_private.rotate_quiz_revision()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.revision := gen_random_uuid();
  return new;
end;
$$;

create trigger fixton_quiz_revision before update of questions on public.quizzes
for each row execute function fixton_private.rotate_quiz_revision();

create function public.get_lesson_quiz(p_lesson_id uuid)
returns table (revision uuid, questions jsonb)
language sql stable security definer set search_path = ''
as $$
  select q.revision, jsonb_agg(jsonb_build_object('prompt', item.value->'prompt', 'options', item.value->'options') order by item.ordinality)
  from public.quizzes q
  join public.lesson_progress p on p.lesson_id = q.lesson_id and p.student_id = auth.uid()
  cross join lateral jsonb_array_elements(q.questions) with ordinality as item(value, ordinality)
  where q.lesson_id = p_lesson_id and p.video_completed_at is not null
  group by q.revision;
$$;

create function public.submit_quiz(p_lesson_id uuid, p_revision uuid, p_answers integer[])
returns table (score_percent numeric, passed boolean, passed_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
declare
  v_progress public.lesson_progress%rowtype;
  v_quiz public.quizzes%rowtype;
  v_attempt public.quiz_attempts%rowtype;
  v_total integer;
  v_correct integer;
begin
  select * into v_progress from public.lesson_progress
  where student_id = auth.uid() and lesson_id = p_lesson_id for update;
  if not found or v_progress.video_completed_at is null then
    raise exception 'Finish the video before submitting the assessment' using errcode = '42501';
  end if;
  if v_progress.passed_at is not null then raise exception 'Assessment already passed'; end if;

  select * into v_quiz from public.quizzes where lesson_id = p_lesson_id for share;
  if not found or v_quiz.revision is distinct from p_revision then raise exception 'Reload the current assessment'; end if;

  v_total := jsonb_array_length(v_quiz.questions);
  if array_ndims(p_answers) is distinct from 1 or array_lower(p_answers, 1) is distinct from 1
    or cardinality(p_answers) is distinct from v_total then raise exception 'Provide one answer per question'; end if;
  if exists (
    select 1 from jsonb_array_elements(v_quiz.questions) with ordinality as q(value, n)
    where p_answers[q.n::integer] is null or p_answers[q.n::integer] < 0
      or p_answers[q.n::integer] >= jsonb_array_length(q.value->'options')
  ) then raise exception 'Invalid answer option'; end if;
  if exists (select 1 from public.quiz_attempts a where a.student_id = auth.uid()
    and a.lesson_id = p_lesson_id and a.attempted_at > clock_timestamp() - interval '10 seconds')
  then raise exception 'Wait 10 seconds before trying again'; end if;

  select count(*)::integer into v_correct
  from jsonb_array_elements(v_quiz.questions) with ordinality as q(value, n)
  where p_answers[q.n::integer] = (q.value->>'answer')::integer;

  insert into public.quiz_attempts (student_id, lesson_id, correct_count, question_count)
  values (auth.uid(), p_lesson_id, v_correct, v_total) returning * into v_attempt;
  if v_attempt.passed then
    update public.lesson_progress set passed_at = v_attempt.attempted_at
    where student_id = auth.uid() and lesson_id = p_lesson_id;
  end if;
  return query select v_attempt.score_percent, v_attempt.passed,
    case when v_attempt.passed then v_attempt.attempted_at end;
end;
$$;

-- This records the student's report. The administrator checks the Google Form response separately.
create function public.record_submission(p_project_id uuid, p_response_reference text default null)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_project public.projects%rowtype;
  v_id uuid;
begin
  select * into v_project from public.projects where id = p_project_id;
  if v_project.form_url is null or not fixton_private.course_complete(v_project.domain_id) then
    raise exception 'Project submission unavailable' using errcode = '42501';
  end if;

  insert into public.submissions (student_id, domain_id, project_id, response_reference)
  values (auth.uid(), v_project.domain_id, v_project.id, nullif(btrim(p_response_reference), ''))
  on conflict (student_id, project_id) do update
  set response_reference = excluded.response_reference, submitted_at = clock_timestamp(),
    status = 'pending', reviewed_by = null, reviewed_at = null
  where submissions.status = 'rejected'
  returning id into v_id;
  if not found then raise exception 'Project already submitted'; end if;
  return v_id;
end;
$$;

create function public.review_submission(p_submission_id uuid, p_approve boolean)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if not fixton_private.is_admin() then raise exception 'Administrator required' using errcode = '42501'; end if;
  if p_approve is null then raise exception 'Provide a review decision'; end if;
  update public.submissions
  set status = case when p_approve then 'approved' else 'rejected' end,
    reviewed_by = auth.uid(), reviewed_at = clock_timestamp()
  where id = p_submission_id and status = 'pending';
  return found;
end;
$$;

create function public.issue_certificate(p_submission_id uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  if not fixton_private.is_admin() then raise exception 'Administrator required' using errcode = '42501'; end if;
  perform 1 from public.submissions where id = p_submission_id and status = 'approved' for update;
  if not found then raise exception 'An approved submission is required'; end if;

  insert into public.certificates (submission_id, issued_by)
  values (p_submission_id, auth.uid())
  on conflict (submission_id) do nothing
  returning id into v_id;
  if v_id is null then select id into v_id from public.certificates where submission_id = p_submission_id; end if;
  return v_id;
end;
$$;

alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.domains enable row level security;
alter table public.invite_codes enable row level security;
alter table public.enrollments enable row level security;
alter table public.lessons enable row level security;
alter table public.quizzes enable row level security;
alter table public.quiz_attempts enable row level security;
alter table public.lesson_progress enable row level security;
alter table public.notes enable row level security;
alter table public.projects enable row level security;
alter table public.submissions enable row level security;
alter table public.certificates enable row level security;

revoke all on public.profiles, public.user_roles, public.domains, public.invite_codes,
  public.enrollments, public.lessons, public.quizzes, public.quiz_attempts, public.lesson_progress,
  public.notes, public.projects, public.submissions, public.certificates from public, anon, authenticated;

grant select on public.profiles, public.user_roles, public.domains, public.enrollments,
  public.lessons, public.quizzes, public.quiz_attempts, public.lesson_progress,
  public.notes, public.projects, public.submissions, public.certificates to authenticated;
grant select (id, domain_id, recipient_email, created_by, created_at, expires_at, redeemed_at, redeemed_by, revoked_at)
  on public.invite_codes to authenticated;
grant update (name, college, department) on public.profiles to authenticated;
grant insert, delete on public.domains, public.lessons, public.quizzes, public.notes, public.projects to authenticated;
grant update (title, description, icon, color) on public.domains to authenticated;
grant update (title, video_url, duration_seconds) on public.lessons to authenticated;
grant update (questions) on public.quizzes to authenticated;
grant update (title, pdf_url) on public.notes to authenticated;
grant update (title, pdf_url, form_url) on public.projects to authenticated;

revoke all on all functions in schema fixton_private from public, anon, authenticated;
grant usage on schema fixton_private to authenticated;
grant execute on function fixton_private.is_admin(), fixton_private.is_enrolled(text),
  fixton_private.lesson_unlock_at(text, integer, uuid), fixton_private.course_complete(text),
  fixton_private.valid_questions(jsonb) to authenticated;

revoke all on function public.create_invite(text, text), public.revoke_invite(uuid), public.redeem_invite(text),
  public.course_outline(text), public.start_lesson(uuid), public.complete_video(uuid),
  public.get_lesson_quiz(uuid), public.submit_quiz(uuid, uuid, integer[]),
  public.record_submission(uuid, text), public.review_submission(uuid, boolean),
  public.issue_certificate(uuid) from public, anon, authenticated;
grant execute on function public.create_invite(text, text), public.revoke_invite(uuid), public.redeem_invite(text),
  public.course_outline(text), public.start_lesson(uuid), public.complete_video(uuid),
  public.get_lesson_quiz(uuid), public.submit_quiz(uuid, uuid, integer[]),
  public.record_submission(uuid, text), public.review_submission(uuid, boolean),
  public.issue_certificate(uuid) to authenticated;

create policy profile_read on public.profiles for select to authenticated
using (id = (select auth.uid()) or (select fixton_private.is_admin()));
create policy profile_edit on public.profiles for update to authenticated
using (id = (select auth.uid()) or (select fixton_private.is_admin()))
with check (id = (select auth.uid()) or (select fixton_private.is_admin()));
create policy role_read on public.user_roles for select to authenticated
using (user_id = (select auth.uid()) or (select fixton_private.is_admin()));

-- The catalog exposes descriptions. Course assets require enrollment or an admin role.
create policy catalog_read on public.domains for select to authenticated using (true);
create policy catalog_manage on public.domains for all to authenticated
using ((select fixton_private.is_admin())) with check ((select fixton_private.is_admin()));
create policy invite_admin_read on public.invite_codes for select to authenticated
using ((select fixton_private.is_admin()));
create policy enrollment_read on public.enrollments for select to authenticated
using (student_id = (select auth.uid()) or (select fixton_private.is_admin()));

create policy lesson_read on public.lessons for select to authenticated
using (fixton_private.lesson_unlock_at(domain_id, position, id) <= statement_timestamp());
create policy lesson_manage on public.lessons for all to authenticated
using ((select fixton_private.is_admin())) with check ((select fixton_private.is_admin()));
create policy quiz_manage on public.quizzes for all to authenticated
using ((select fixton_private.is_admin())) with check ((select fixton_private.is_admin()));
create policy attempt_read on public.quiz_attempts for select to authenticated
using (student_id = (select auth.uid()) or (select fixton_private.is_admin()));
create policy progress_read on public.lesson_progress for select to authenticated
using (student_id = (select auth.uid()) or (select fixton_private.is_admin()));

create policy note_read on public.notes for select to authenticated
using (fixton_private.is_enrolled(domain_id));
create policy note_manage on public.notes for all to authenticated
using ((select fixton_private.is_admin())) with check ((select fixton_private.is_admin()));
create policy project_read on public.projects for select to authenticated
using (fixton_private.course_complete(domain_id));
create policy project_manage on public.projects for all to authenticated
using ((select fixton_private.is_admin())) with check ((select fixton_private.is_admin()));

create policy submission_read on public.submissions for select to authenticated
using (student_id = (select auth.uid()) or (select fixton_private.is_admin()));
create policy certificate_read on public.certificates for select to authenticated
using ((select fixton_private.is_admin()) or exists (
  select 1 from public.submissions s where s.id = submission_id and s.student_id = (select auth.uid())
));

insert into public.domains (id, title, description, icon, color) values
  ('ai', 'Artificial Intelligence & Machine Learning', 'Build intelligent systems with machine learning models and real-world data.', 'Brain', '#a78bfa'),
  ('full-stack', 'Full Stack Development', 'Build end-to-end web applications with modern frontend and backend tools.', 'CodeXml', '#60a5fa'),
  ('data', 'Data Analytics', 'Turn raw data into clear insights through exploration and visualization.', 'ChartNoAxesCombined', '#34d399'),
  ('cyber', 'Cybersecurity', 'Learn defensive security, risk assessment and secure system design.', 'ShieldCheck', '#f472b6'),
  ('cloud', 'Cloud Computing & DevOps', 'Deploy reliable applications and automate delivery workflows.', 'Cloud', '#38bdf8'),
  ('design', 'UI/UX Design', 'Design accessible experiences through research, prototyping and testing.', 'PenTool', '#fbbf24'),
  ('mobile', 'Mobile App Development', 'Create responsive mobile experiences with native app patterns.', 'Smartphone', '#a78bfa'),
  ('iot', 'Embedded Systems & IoT', 'Explore microcontrollers, sensors and connected devices.', 'Cpu', '#2dd4bf'),
  ('robotics', 'Industrial Automation & Robotics', 'Learn control systems, automation workflows and robotics fundamentals.', 'Bot', '#fb923c'),
  ('business', 'Business Analytics', 'Use metrics and evidence to guide better business decisions.', 'BriefcaseBusiness', '#f472b6');

commit;
