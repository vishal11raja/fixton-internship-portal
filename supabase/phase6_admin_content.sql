-- Phase 6. Apply once after phase5_learning.sql. Existing content and progress are retained.
begin;

alter table public.domains add column published_at timestamptz;
alter table public.lessons alter column video_url drop not null,
  add column video_storage_path text,
  add constraint lesson_video_location check (
    (video_url is not null and video_storage_path is null)
    or (video_url is null and video_storage_path is not null and btrim(video_storage_path) <> '')
  );
alter table public.notes add column archived_at timestamptz;
create unique index lessons_video_storage_path_idx on public.lessons(video_storage_path) where video_storage_path is not null;

alter table public.lessons drop constraint lessons_domain_id_position_key;
alter table public.lessons add constraint lessons_domain_id_position_key unique (domain_id, position) deferrable initially immediate;

create function fixton_private.four_option_quiz(p_questions jsonb)
returns boolean language sql immutable strict set search_path = ''
as $$
  select case when fixton_private.valid_questions(p_questions) then not exists (
    select 1 from jsonb_array_elements(p_questions) q where jsonb_array_length(q.value->'options') <> 4
  ) else false end;
$$;

create function fixton_private.guard_course_publication()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_count integer;
begin
  if new.published_at is null then return new; end if;
  if tg_op = 'UPDATE' and new.published_at is not distinct from old.published_at then return new; end if;
  select count(*) into v_count from public.lessons where domain_id = new.id;
  if v_count not between 5 and 10 then raise exception 'A published course requires 5 to 10 videos.'; end if;
  if exists (
    select 1 from public.lessons l left join public.quizzes q on q.lesson_id = l.id
    where l.domain_id = new.id and fixton_private.four_option_quiz(q.questions) is distinct from true
  ) then raise exception 'Every lesson needs a quiz with four options per question.'; end if;
  if exists (
    select 1 from public.lessons l where l.domain_id = new.id and l.video_storage_path is not null
    and not exists (select 1 from storage.objects o where o.bucket_id = 'fixton-course-videos' and o.name = l.video_storage_path)
  ) then raise exception 'A private video is missing from Storage.'; end if;
  return new;
end;
$$;

create trigger fixton_course_publication
before insert or update of published_at on public.domains
for each row execute function fixton_private.guard_course_publication();

drop trigger fixton_lesson_append on public.lessons;
create function fixton_private.guard_lesson_content()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_domain text := case when tg_op = 'DELETE' then old.domain_id else new.domain_id end;
  v_published timestamptz;
  v_count integer;
  v_position integer;
begin
  select published_at into v_published from public.domains where id = v_domain for update;
  if v_published is not null then raise exception 'Unpublish the course before changing videos or their sequence.'; end if;

  if tg_op = 'INSERT' then
    select count(*), coalesce(max(position), 0) into v_count, v_position from public.lessons where domain_id = v_domain;
    if v_count >= 10 then raise exception 'A course can have at most 10 videos.'; end if;
    new.position := coalesce(new.position, v_position + 1);
    if new.position <= v_position then raise exception 'Add new lessons at the end of the course.'; end if;
  elsif tg_op = 'DELETE' then
    if exists (select 1 from public.lesson_progress where domain_id = v_domain) then
      raise exception 'Lessons cannot be deleted after a student has started this course.';
    end if;
    return old;
  elsif new.id <> old.id or new.domain_id <> old.domain_id then
    raise exception 'A lesson cannot be moved to another course or given a new ID.';
  else
    if new.position <> old.position and exists (select 1 from public.lesson_progress where domain_id = v_domain) then
      raise exception 'The lesson sequence is fixed once a student starts this course.';
    end if;
    if (new.video_url, new.video_storage_path, new.duration_seconds) is distinct from
      (old.video_url, old.video_storage_path, old.duration_seconds)
      and exists (select 1 from public.lesson_progress where lesson_id = old.id) then
      raise exception 'Video and duration are fixed once a student starts this lesson.';
    end if;
  end if;

  if new.video_storage_path is not null and not exists (
    select 1 from storage.objects where bucket_id = 'fixton-course-videos' and name = new.video_storage_path
  ) then raise exception 'Upload the private video before saving the lesson.'; end if;
  return new;
end;
$$;

create trigger fixton_lesson_content before insert or update or delete on public.lessons
for each row execute function fixton_private.guard_lesson_content();

create function fixton_private.guard_quiz_content()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_lesson uuid := case when tg_op = 'DELETE' then old.lesson_id else new.lesson_id end;
  v_published timestamptz;
begin
  select d.published_at into v_published
  from public.domains d join public.lessons l on l.domain_id = d.id
  where l.id = v_lesson for update of d;
  if v_published is not null then raise exception 'Unpublish the course before editing its quizzes.'; end if;
  if tg_op = 'DELETE' then return old; end if;
  if tg_op = 'UPDATE' and new.lesson_id <> old.lesson_id then raise exception 'A quiz cannot be moved to another lesson.'; end if;
  if fixton_private.four_option_quiz(new.questions) is distinct from true then
    raise exception 'Each question needs a prompt, four options, and a valid correct answer.';
  end if;
  return new;
end;
$$;

create trigger fixton_quiz_content before insert or update or delete on public.quizzes
for each row execute function fixton_private.guard_quiz_content();

-- Limit ordinary migrations/updates to valid private note paths when writing note metadata.
create function fixton_private.check_note_object()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.storage_path is not null and not exists (
    select 1 from storage.objects where bucket_id = 'fixton-course-notes' and name = new.storage_path
  ) then raise exception 'Upload the private PDF before saving the note.'; end if;
  return new;
end;
$$;

create trigger fixton_note_object before insert or update of storage_path on public.notes
for each row execute function fixton_private.check_note_object();

revoke insert on public.domains, public.lessons, public.quizzes from authenticated;
grant insert (id, title, description, icon, color) on public.domains to authenticated;
grant insert (domain_id, title, description, video_url, video_storage_path, duration_seconds) on public.lessons to authenticated;
grant insert (lesson_id, questions) on public.quizzes to authenticated;
grant update (description, video_storage_path) on public.lessons to authenticated;
grant update (storage_path) on public.notes to authenticated;
revoke delete on public.notes from authenticated;

create function public.admin_set_course_published(p_domain_id text, p_publish boolean)
returns timestamptz language plpgsql security definer set search_path = ''
as $$
declare v_published timestamptz;
begin
  if not fixton_private.is_admin() then raise exception 'Administrator required' using errcode = '42501'; end if;
  if p_publish is null then raise exception 'Choose a publication state.'; end if;
  update public.domains set published_at = case when p_publish then coalesce(published_at, clock_timestamp()) else null end
  where id = p_domain_id returning published_at into v_published;
  if not found then raise exception 'Course unavailable.'; end if;
  return v_published;
end;
$$;

create function public.admin_reorder_lessons(p_domain_id text, p_lesson_ids uuid[])
returns void language plpgsql security definer set search_path = ''
as $$
declare v_published timestamptz;
begin
  if not fixton_private.is_admin() then raise exception 'Administrator required' using errcode = '42501'; end if;
  select published_at into v_published from public.domains where id = p_domain_id for update;
  if not found then raise exception 'Course unavailable.'; end if;
  if v_published is not null then raise exception 'Unpublish the course before reordering lessons.'; end if;
  if exists (select 1 from public.lesson_progress where domain_id = p_domain_id) then
    raise exception 'The lesson sequence is fixed once a student starts this course.';
  end if;
  if cardinality(p_lesson_ids) is distinct from (select count(*)::integer from public.lessons where domain_id = p_domain_id)
    or cardinality(p_lesson_ids) is distinct from (
      select count(*)::integer from public.lessons where domain_id = p_domain_id and id = any(p_lesson_ids)
    ) then raise exception 'Refresh the course before reordering its lessons.'; end if;

  set constraints public.lessons_domain_id_position_key deferred;
  update public.lessons l set position = entry.n::integer
  from unnest(p_lesson_ids) with ordinality as entry(id, n)
  where l.domain_id = p_domain_id and l.id = entry.id;
  set constraints public.lessons_domain_id_position_key immediate;
end;
$$;

create function public.admin_course_inventory()
returns table (domain_id text, videos integer, quizzes integer, notes integer, started_lessons uuid[])
language sql stable security definer set search_path = ''
as $$
  select d.id,
    (select count(*)::integer from public.lessons l where l.domain_id = d.id),
    (select count(*)::integer from public.lessons l join public.quizzes q on q.lesson_id = l.id
      where l.domain_id = d.id and fixton_private.four_option_quiz(q.questions)),
    (select count(*)::integer from public.notes n where n.domain_id = d.id and n.archived_at is null),
    array(select distinct p.lesson_id from public.lesson_progress p where p.domain_id = d.id)
  from public.domains d where fixton_private.is_admin();
$$;

create function public.admin_set_note_archived(p_note_id uuid, p_archive boolean)
returns timestamptz language plpgsql security definer set search_path = ''
as $$
declare v_archived timestamptz;
begin
  if not fixton_private.is_admin() then raise exception 'Administrator required' using errcode = '42501'; end if;
  if p_archive is null then raise exception 'Choose an archive state.'; end if;
  update public.notes set archived_at = case when p_archive then coalesce(archived_at, clock_timestamp()) else null end
  where id = p_note_id returning archived_at into v_archived;
  if not found then raise exception 'PDF note unavailable.'; end if;
  return v_archived;
end;
$$;

create function fixton_private.is_course_published(p_domain_id text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.domains where id = p_domain_id and published_at is not null);
$$;

alter policy lesson_read on public.lessons using (
  fixton_private.is_course_published(domain_id)
  and fixton_private.lesson_unlock_at(domain_id, position, id) <= statement_timestamp()
);
alter policy note_read on public.notes using (
  archived_at is null and fixton_private.is_course_published(domain_id) and fixton_private.is_enrolled(domain_id)
);

create or replace function public.course_outline(p_domain_id text)
returns table (lesson_id uuid, lesson_position integer, title text, unlock_at timestamptz, is_unlocked boolean, passed_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select l.id, l.position, l.title,
    nullif(u.opens_at, '-infinity'::timestamptz),
    coalesce(u.opens_at <= statement_timestamp(), false), p.passed_at
  from public.lessons l
  left join public.lesson_progress p on p.lesson_id = l.id and p.student_id = auth.uid()
  cross join lateral (select fixton_private.lesson_unlock_at(l.domain_id, l.position, l.id) as opens_at) u
  where l.domain_id = p_domain_id and fixton_private.is_enrolled(p_domain_id)
    and fixton_private.is_course_published(p_domain_id)
  order by l.position;
$$;

create or replace function public.learning_overview()
returns table (domain_id text, total bigint, passed bigint)
language sql stable security definer set search_path = ''
as $$
  select e.domain_id, count(l.id), count(p.passed_at)
  from public.enrollments e
  join public.domains d on d.id = e.domain_id and d.published_at is not null
  left join public.lessons l on l.domain_id = e.domain_id
  left join public.lesson_progress p on p.lesson_id = l.id and p.student_id = e.student_id
  where e.student_id = auth.uid()
  group by e.domain_id;
$$;

create or replace function fixton_private.course_complete(p_domain_id text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select fixton_private.is_course_published(p_domain_id) and fixton_private.is_enrolled(p_domain_id)
    and count(l.id) > 0 and count(l.id) = count(p.passed_at)
  from public.lessons l
  left join public.lesson_progress p on p.lesson_id = l.id and p.student_id = auth.uid()
  where l.domain_id = p_domain_id;
$$;

-- Preserve the original elapsed-time and grading implementations. The wrappers
-- hold a shared course lock so unpublishing cannot race with a student action.
alter function public.start_lesson(uuid) set schema fixton_private;
alter function public.complete_video(uuid) set schema fixton_private;
alter function public.get_lesson_quiz(uuid) set schema fixton_private;
alter function public.submit_quiz(uuid, uuid, integer[]) set schema fixton_private;
revoke all on function fixton_private.start_lesson(uuid), fixton_private.complete_video(uuid),
  fixton_private.get_lesson_quiz(uuid), fixton_private.submit_quiz(uuid, uuid, integer[]) from public, anon, authenticated;

create function fixton_private.require_published_lesson(p_lesson_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.domains d join public.lessons l on l.domain_id = d.id
  where l.id = p_lesson_id and d.published_at is not null and fixton_private.is_enrolled(d.id)
  for share of d;
  if not found then raise exception 'Lesson unavailable' using errcode = '42501'; end if;
end;
$$;

create function public.start_lesson(p_lesson_id uuid)
returns timestamptz language plpgsql security definer set search_path = ''
as $$ begin
  perform fixton_private.require_published_lesson(p_lesson_id);
  return fixton_private.start_lesson(p_lesson_id);
end; $$;

create function public.complete_video(p_lesson_id uuid)
returns timestamptz language plpgsql security definer set search_path = ''
as $$ begin
  perform fixton_private.require_published_lesson(p_lesson_id);
  return fixton_private.complete_video(p_lesson_id);
end; $$;

create function public.get_lesson_quiz(p_lesson_id uuid)
returns table (revision uuid, questions jsonb)
language plpgsql security definer set search_path = ''
as $$ begin
  perform fixton_private.require_published_lesson(p_lesson_id);
  return query select * from fixton_private.get_lesson_quiz(p_lesson_id);
end; $$;

create function public.submit_quiz(p_lesson_id uuid, p_revision uuid, p_answers integer[])
returns table (score_percent numeric, passed boolean, passed_at timestamptz)
language plpgsql security definer set search_path = ''
as $$ begin
  perform fixton_private.require_published_lesson(p_lesson_id);
  return query select * from fixton_private.submit_quiz(p_lesson_id, p_revision, p_answers);
end; $$;

revoke all on function public.admin_set_course_published(text, boolean), public.admin_reorder_lessons(text, uuid[]), public.admin_set_note_archived(uuid, boolean),
  public.admin_course_inventory(), public.start_lesson(uuid), public.complete_video(uuid), public.get_lesson_quiz(uuid),
  public.submit_quiz(uuid, uuid, integer[]) from public, anon, authenticated;
grant execute on function public.admin_set_course_published(text, boolean), public.admin_reorder_lessons(text, uuid[]), public.admin_set_note_archived(uuid, boolean),
  public.admin_course_inventory(), public.start_lesson(uuid), public.complete_video(uuid), public.get_lesson_quiz(uuid),
  public.submit_quiz(uuid, uuid, integer[]) to authenticated;

revoke all on function fixton_private.four_option_quiz(jsonb), fixton_private.guard_course_publication(),
  fixton_private.guard_lesson_content(), fixton_private.guard_quiz_content(), fixton_private.check_note_object(),
  fixton_private.is_course_published(text), fixton_private.require_published_lesson(uuid) from public, anon, authenticated;
grant execute on function fixton_private.is_course_published(text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fixton-course-videos', 'fixton-course-videos', false, 50000000, array['video/mp4'])
on conflict (id) do nothing;

do $$
begin
  if exists (
    select 1 from storage.buckets where id in ('fixton-course-videos', 'fixton-course-notes') and public is distinct from false
  ) then raise exception 'Both course media buckets must be private.'; end if;
end;
$$;

create or replace function fixton_private.can_read_note_object(p_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select fixton_private.is_admin() or exists (
    select 1 from public.notes n where n.storage_path = p_name and n.archived_at is null
      and fixton_private.is_course_published(n.domain_id) and fixton_private.is_enrolled(n.domain_id)
  );
$$;

create function fixton_private.can_read_video_object(p_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select fixton_private.is_admin() or exists (
    select 1 from public.lessons l where l.video_storage_path = p_name
      and fixton_private.is_course_published(l.domain_id)
      and fixton_private.lesson_unlock_at(l.domain_id, l.position, l.id) <= statement_timestamp()
  );
$$;

revoke all on function fixton_private.can_read_video_object(text) from public, anon, authenticated;
grant execute on function fixton_private.can_read_video_object(text) to anon, authenticated;

create policy fixton_video_storage_boundary on storage.objects
as restrictive for select to public
using (bucket_id <> 'fixton-course-videos' or fixton_private.can_read_video_object(name));

create policy fixton_video_storage_read on storage.objects
for select to authenticated
using (bucket_id = 'fixton-course-videos' and fixton_private.can_read_video_object(name));

-- Replacements use new paths. Existing files cannot be overwritten or deleted from the portal.
drop policy fixton_notes_storage_no_client_insert on storage.objects;
create policy fixton_content_storage_insert_boundary on storage.objects
as restrictive for insert to authenticated
with check (
  bucket_id not in ('fixton-course-notes', 'fixton-course-videos')
  or ((select fixton_private.is_admin()) and (
    (bucket_id = 'fixton-course-notes' and name ~ '^[a-z0-9-]+/[0-9a-f-]{36}[.]pdf$')
    or (bucket_id = 'fixton-course-videos' and name ~ '^[a-z0-9-]+/[0-9a-f-]{36}[.]mp4$')
  ))
);
create policy fixton_content_storage_no_anon_insert on storage.objects
as restrictive for insert to anon
with check (bucket_id not in ('fixton-course-notes', 'fixton-course-videos'));

create policy fixton_content_storage_admin_upload on storage.objects
for insert to authenticated
with check (bucket_id in ('fixton-course-notes', 'fixton-course-videos') and (select fixton_private.is_admin()));

create policy fixton_video_storage_no_client_update on storage.objects
as restrictive for update to anon, authenticated
using (bucket_id <> 'fixton-course-videos') with check (bucket_id <> 'fixton-course-videos');

create policy fixton_video_storage_no_client_delete on storage.objects
as restrictive for delete to anon, authenticated using (bucket_id <> 'fixton-course-videos');

-- Legacy courses already meeting the publication rules remain available.
update public.domains d set published_at = statement_timestamp()
where (select count(*) from public.lessons l where l.domain_id = d.id) between 5 and 10
  and not exists (
    select 1 from public.lessons l left join public.quizzes q on q.lesson_id = l.id
    where l.domain_id = d.id and fixton_private.four_option_quiz(q.questions) is distinct from true
  );

commit;

