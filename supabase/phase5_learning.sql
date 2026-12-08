-- Phase 5. Apply once after schema.sql. This migration does not replace existing RLS policies.
begin;

alter table public.lessons
  add column description text not null default '';

alter table public.notes
  alter column pdf_url drop not null,
  add column storage_path text,
  add constraint notes_location_check check (
    (pdf_url is not null and storage_path is null)
    or (pdf_url is null and storage_path is not null and btrim(storage_path) <> '')
  );

create index notes_storage_path_idx on public.notes(storage_path) where storage_path is not null;

insert into storage.buckets (id, name, public)
values ('fixton-course-notes', 'fixton-course-notes', false)
on conflict (id) do nothing;

do $$
begin
  if exists (select 1 from storage.buckets where id = 'fixton-course-notes' and public is distinct from false) then
    raise exception 'fixton-course-notes must be a private bucket';
  end if;
end;
$$;

-- Filter storage access against live note metadata and enrollment. The restrictive
-- policy also protects this bucket if another permissive policy exists.
create function fixton_private.can_read_note_object(p_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.notes n where n.storage_path = p_name
      and (fixton_private.is_admin() or fixton_private.is_enrolled(n.domain_id))
  );
$$;

revoke all on function fixton_private.can_read_note_object(text) from public, anon, authenticated;
grant execute on function fixton_private.can_read_note_object(text) to anon, authenticated;

create policy fixton_notes_storage_boundary on storage.objects
as restrictive for select to public
using (
  bucket_id <> 'fixton-course-notes'
  or fixton_private.can_read_note_object(name)
);

create policy fixton_notes_storage_read on storage.objects
for select to authenticated
using (
  bucket_id = 'fixton-course-notes'
  and fixton_private.can_read_note_object(name)
);

create policy fixton_notes_storage_no_client_insert on storage.objects
as restrictive for insert to anon, authenticated with check (bucket_id <> 'fixton-course-notes');
create policy fixton_notes_storage_no_client_update on storage.objects
as restrictive for update to anon, authenticated
using (bucket_id <> 'fixton-course-notes') with check (bucket_id <> 'fixton-course-notes');
create policy fixton_notes_storage_no_client_delete on storage.objects
as restrictive for delete to anon, authenticated using (bucket_id <> 'fixton-course-notes');

create function public.learning_overview()
returns table (domain_id text, total bigint, passed bigint)
language sql stable security definer set search_path = ''
as $$
  select e.domain_id, count(l.id), count(p.passed_at)
  from public.enrollments e
  left join public.lessons l on l.domain_id = e.domain_id
  left join public.lesson_progress p on p.lesson_id = l.id and p.student_id = e.student_id
  where e.student_id = auth.uid()
  group by e.domain_id;
$$;

create function public.learning_server_time()
returns timestamptz language sql volatile set search_path = ''
as $$ select clock_timestamp(); $$;

revoke all on function public.learning_overview(), public.learning_server_time() from public, anon, authenticated;
grant execute on function public.learning_overview(), public.learning_server_time() to authenticated;

commit;
