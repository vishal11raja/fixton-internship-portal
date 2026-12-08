-- Phase 7. Apply once after Phase 6. Existing records are retained.
begin;

alter table public.projects alter column pdf_url drop not null,
  add column pdf_storage_path text,
  add column google_form_id text,
  add column token_entry_id text,
  add column response_review_url text,
  add constraint project_pdf_location check (
    (pdf_url is not null and pdf_storage_path is null) or
    (pdf_url is null and pdf_storage_path is not null and btrim(pdf_storage_path) <> '')
  ),
  add constraint project_form_config check (
    (google_form_id is null and token_entry_id is null and response_review_url is null) or
    (google_form_id is not null and token_entry_id is not null and response_review_url is not null
      and google_form_id ~ '^[A-Za-z0-9_-]{5,200}$' and token_entry_id ~ '^[0-9]{1,20}$'
      and form_url is not null and form_url ~ '^https://docs[.]google[.]com/forms/d/(e/)?[A-Za-z0-9_-]+/viewform$'
      and response_review_url ~ ('^https://docs[.]google[.]com/forms/d/' || google_form_id || '/edit(#responses)?$'))
  );

create table fixton_private.project_tokens (
  token_hash bytea primary key,
  project_id uuid not null references public.projects(id),
  student_id uuid not null references public.profiles(id) on delete cascade,
  recipient_email text not null,
  google_form_id text not null,
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  correction_at timestamptz,
  consumed_at timestamptz
);
create index project_tokens_owner_idx on fixton_private.project_tokens (student_id, project_id, issued_at);

create table fixton_private.form_receipts (
  id uuid primary key default gen_random_uuid(),
  form_id text not null,
  response_id text not null,
  fingerprint bytea not null,
  unique (form_id, response_id)
);

alter table public.submissions add column verified_receipt_id uuid unique references fixton_private.form_receipts(id),
  add column feedback text check (char_length(feedback) <= 4000);
alter table public.certificates add column reference_id text check (char_length(reference_id) <= 200);

create table public.project_notifications (
  id uuid primary key references fixton_private.form_receipts(id),
  submission_id uuid not null references public.submissions(id) on delete cascade,
  form_response_id text not null,
  respondent_email text not null,
  review_url text not null,
  submitted_at timestamptz not null,
  completion_percent integer not null check (completion_percent = 100),
  read_at timestamptz,
  decision text check (decision in ('approved', 'rejected')),
  feedback text check (char_length(feedback) <= 4000)
);
create index project_notifications_submission_idx on public.project_notifications (submission_id);
create index project_notifications_unread_idx on public.project_notifications (submitted_at desc) where read_at is null;

alter table fixton_private.project_tokens enable row level security;
alter table fixton_private.form_receipts enable row level security;
alter table public.project_notifications enable row level security;
revoke all on fixton_private.project_tokens, fixton_private.form_receipts, public.project_notifications from public, anon, authenticated;
grant select on public.project_notifications to authenticated;
create policy project_notifications_admin on public.project_notifications for select to authenticated
using ((select fixton_private.is_admin()));

-- Remove the previous manual submission/review entry points from the browser API.
revoke execute on function public.record_submission(uuid, text), public.review_submission(uuid, boolean),
  public.issue_certificate(uuid) from public, anon, authenticated, service_role;
revoke select, insert, update, delete on public.projects from public, anon, authenticated;
revoke update (title, pdf_url, form_url) on public.projects from authenticated;
grant select (id, domain_id, title, pdf_url, pdf_storage_path) on public.projects to authenticated;

create function fixton_private.project_eligible(p_student_id uuid, p_domain_id text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.user_roles where user_id = p_student_id and role = 'student')
    and exists (select 1 from public.enrollments where student_id = p_student_id and domain_id = p_domain_id)
    and fixton_private.is_course_published(p_domain_id)
    and count(l.id) > 0 and count(l.id) = count(p.passed_at)
  from public.lessons l
  left join public.lesson_progress p on p.lesson_id = l.id and p.student_id = p_student_id
    and p.video_completed_at is not null
  where l.domain_id = p_domain_id;
$$;

create function public.project_student_status()
returns table (
  domain_id text, project_id uuid, title text, pdf_url text, pdf_storage_path text,
  eligible boolean, form_ready boolean, status text, feedback text, submitted_at timestamptz,
  issued_at timestamptz, certificate_reference text
)
language sql stable security definer set search_path = ''
as $$
  select e.domain_id, case when access.eligible then p.id end,
    case when access.eligible then p.title end, case when access.eligible then p.pdf_url end,
    case when access.eligible then p.pdf_storage_path end, access.eligible,
    access.eligible and p.google_form_id is not null,
    case when c.id is not null then 'certificate_issued'
      when s.status = 'approved' then 'approved'
      when s.verified_receipt_id is not null and s.status = 'pending' then 'pending'
      when not access.eligible then 'locked'
      when s.verified_receipt_id is not null and s.status = 'rejected' then 'corrections'
      else 'ready' end,
    s.feedback, s.submitted_at, c.issued_at, c.reference_id
  from public.enrollments e
  cross join lateral (select fixton_private.project_eligible(e.student_id, e.domain_id) as eligible) access
  left join public.projects p on p.domain_id = e.domain_id
  left join public.submissions s on s.project_id = p.id and s.student_id = e.student_id
  left join public.certificates c on c.submission_id = s.id
  where e.student_id = auth.uid();
$$;

create function public.issue_project_token(p_project_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_project public.projects%rowtype;
  v_submission public.submissions%rowtype;
  v_email text;
  v_token text;
  v_now timestamptz;
begin
  select * into v_project from public.projects where id = p_project_id for update;
  if not found or v_project.google_form_id is null then
    raise exception 'Project submission unavailable' using errcode = '42501';
  end if;
  perform 1 from public.domains where id = v_project.domain_id for share;
  if not fixton_private.project_eligible(auth.uid(), v_project.domain_id) then
    raise exception 'Project submission unavailable' using errcode = '42501';
  end if;
  select lower(btrim(email)) into v_email from auth.users where id = auth.uid() and email_confirmed_at is not null;
  if nullif(v_email, '') is null then raise exception 'A verified email is required' using errcode = '42501'; end if;

  select * into v_submission from public.submissions where student_id = auth.uid() and project_id = p_project_id for update;
  if v_submission.status = 'approved' or (v_submission.status = 'pending' and v_submission.verified_receipt_id is not null)
    then raise exception 'Project already submitted'; end if;
  v_now := clock_timestamp();
  if (select count(*) from fixton_private.project_tokens where student_id = auth.uid() and project_id = p_project_id
      and issued_at > v_now - interval '1 hour') >= 10 then raise exception 'Too many submission links requested'; end if;
  v_token := 'FXP-' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into fixton_private.project_tokens(token_hash, project_id, student_id, recipient_email, google_form_id,
    issued_at, expires_at, correction_at)
  values (sha256(convert_to(v_token, 'UTF8')), p_project_id, auth.uid(), v_email, v_project.google_form_id,
    v_now, v_now + interval '48 hours', case when v_submission.status = 'rejected' then v_submission.reviewed_at end);
  return jsonb_build_object('form_url', v_project.form_url, 'entry_id', v_project.token_entry_id, 'token', v_token);
end;
$$;

create function public.verify_form_submission(
  p_token text, p_email text, p_form_id text, p_response_id text, p_submitted_at timestamptz
)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  v_token fixton_private.project_tokens%rowtype;
  v_project public.projects%rowtype;
  v_submission public.submissions%rowtype;
  v_receipt fixton_private.form_receipts%rowtype;
  v_fingerprint bytea;
  v_email text := lower(btrim(p_email));
  v_current_email text;
  v_receipt_id uuid;
  v_submission_id uuid;
begin
  if p_token is null or p_token !~ '^FXP-[0-9a-f]{64}$'
    or v_email is null or char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+$'
    or p_form_id is null or p_form_id !~ '^[A-Za-z0-9_-]{5,200}$'
    or p_response_id is null or char_length(p_response_id) > 400 or p_response_id !~ '^[A-Za-z0-9_-]+$'
    or p_submitted_at is null or not isfinite(p_submitted_at)
    or p_submitted_at > clock_timestamp() + interval '5 minutes' then return 'rejected'; end if;

  v_fingerprint := sha256(convert_to(jsonb_build_array(p_token, v_email, extract(epoch from p_submitted_at))::text, 'UTF8'));
  select * into v_receipt from fixton_private.form_receipts where form_id = p_form_id and response_id = p_response_id;
  if found then return case when v_receipt.fingerprint = v_fingerprint then 'duplicate' else 'rejected' end; end if;

  select * into v_token from fixton_private.project_tokens where token_hash = sha256(convert_to(p_token, 'UTF8'));
  if not found then return 'rejected'; end if;
  select * into v_project from public.projects where id = v_token.project_id for update;
  if not found then return 'rejected'; end if;
  -- Repeat after locking to handle simultaneous webhook deliveries.
  select * into v_receipt from fixton_private.form_receipts where form_id = p_form_id and response_id = p_response_id;
  if found then return case when v_receipt.fingerprint = v_fingerprint then 'duplicate' else 'rejected' end; end if;
  select * into v_token from fixton_private.project_tokens where token_hash = v_token.token_hash for update;
  if v_token.consumed_at is not null or v_token.recipient_email <> v_email or v_token.google_form_id <> p_form_id
    or v_project.google_form_id is distinct from p_form_id
    or p_submitted_at < v_token.issued_at - interval '5 seconds' or p_submitted_at > v_token.expires_at
    or p_submitted_at < clock_timestamp() - interval '30 days' then return 'rejected'; end if;

  perform 1 from public.domains where id = v_project.domain_id for share;
  perform 1 from public.enrollments where student_id = v_token.student_id and domain_id = v_project.domain_id for share;
  if not found or not fixton_private.project_eligible(v_token.student_id, v_project.domain_id) then return 'rejected'; end if;
  select lower(btrim(email)) into v_current_email from auth.users
  where id = v_token.student_id and email_confirmed_at is not null;
  if v_current_email is distinct from v_email then return 'rejected'; end if;

  select * into v_submission from public.submissions where student_id = v_token.student_id and project_id = v_project.id for update;
  if v_submission.status = 'approved' or (v_submission.status = 'pending' and v_submission.verified_receipt_id is not null)
    or v_token.correction_at is distinct from (case when v_submission.status = 'rejected' then v_submission.reviewed_at end)
    then return 'rejected'; end if;
  if v_token.correction_at is not null and p_submitted_at < v_token.correction_at then return 'rejected'; end if;

  insert into fixton_private.form_receipts(form_id, response_id, fingerprint)
  values (p_form_id, p_response_id, v_fingerprint)
  on conflict (form_id, response_id) do nothing returning id into v_receipt_id;
  if not found then
    select * into v_receipt from fixton_private.form_receipts where form_id = p_form_id and response_id = p_response_id;
    return case when v_receipt.fingerprint = v_fingerprint then 'duplicate' else 'rejected' end;
  end if;

  insert into public.submissions (student_id, domain_id, project_id, response_reference, submitted_at, verified_receipt_id)
  values (v_token.student_id, v_project.domain_id, v_project.id, p_response_id, p_submitted_at, v_receipt_id)
  on conflict (student_id, project_id) do update
  set response_reference = excluded.response_reference, submitted_at = excluded.submitted_at,
    verified_receipt_id = excluded.verified_receipt_id, status = 'pending', reviewed_at = null, reviewed_by = null
  returning id into v_submission_id;

  update fixton_private.project_tokens set consumed_at = clock_timestamp() where token_hash = v_token.token_hash;
  insert into public.project_notifications (id, submission_id, form_response_id, respondent_email, review_url, submitted_at, completion_percent)
  values (v_receipt_id, v_submission_id, p_response_id, v_email, v_project.response_review_url, p_submitted_at, 100);
  return 'accepted';
end;
$$;

create function public.admin_project_config(p_domain_id text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_config jsonb;
begin
  if not fixton_private.is_admin() then raise exception 'Administrator required' using errcode = '42501'; end if;
  select to_jsonb(p) into v_config from public.projects p where p.domain_id = p_domain_id;
  return coalesce(v_config, '{}'::jsonb);
end;
$$;

create function public.admin_save_project(
  p_domain_id text, p_title text, p_pdf_url text, p_storage_path text,
  p_form_url text, p_form_id text, p_entry_id text, p_review_url text
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  if not fixton_private.is_admin() then raise exception 'Administrator required' using errcode = '42501'; end if;
  if nullif(btrim(p_title), '') is null then raise exception 'Enter a project title'; end if;
  if p_storage_path is not null and not exists (
    select 1 from storage.objects where bucket_id = 'fixton-project-assignments' and name = p_storage_path
      and split_part(name, '/', 1) = p_domain_id
  ) then raise exception 'Upload the assignment PDF before saving the project'; end if;
  if p_form_url is null or p_form_id is null or p_entry_id is null or p_review_url is null then
    raise exception 'Complete the Google Form configuration';
  end if;
  insert into public.projects(domain_id, title, pdf_url, pdf_storage_path, form_url, google_form_id, token_entry_id, response_review_url)
  values (p_domain_id, btrim(p_title), p_pdf_url, p_storage_path, p_form_url, p_form_id, p_entry_id, p_review_url)
  on conflict (domain_id) do update
  set title = excluded.title, pdf_url = excluded.pdf_url, pdf_storage_path = excluded.pdf_storage_path,
    form_url = excluded.form_url, google_form_id = excluded.google_form_id, token_entry_id = excluded.token_entry_id,
    response_review_url = excluded.response_review_url returning id into v_id;
  return v_id;
end;
$$;

create function public.admin_project_queue()
returns table (
  submission_id uuid, notification_id uuid, student_name text, email text, college text, department text,
  domain_title text, completion_percent integer, submitted_at timestamptz, read_at timestamptz, status text,
  feedback text, review_url text, form_response_id text, issued_at timestamptz, certificate_reference text,
  is_current boolean
)
language sql stable security definer set search_path = ''
as $$
  select s.id, n.id, p.name, n.respondent_email, p.college, p.department, d.title, n.completion_percent, n.submitted_at,
    n.read_at, case when s.verified_receipt_id = n.id and c.id is not null then 'certificate_issued'
      else coalesce(n.decision, 'pending') end,
    n.feedback, n.review_url, n.form_response_id, case when s.verified_receipt_id = n.id then c.issued_at end,
    case when s.verified_receipt_id = n.id then c.reference_id end, s.verified_receipt_id = n.id
  from public.project_notifications n
  join public.submissions s on s.id = n.submission_id
  join public.profiles p on p.id = s.student_id
  join public.domains d on d.id = s.domain_id
  left join public.certificates c on c.submission_id = s.id
  where fixton_private.is_admin();
$$;

create function public.admin_mark_project_read(p_notification_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if not fixton_private.is_admin() then raise exception 'Administrator required' using errcode = '42501'; end if;
  update public.project_notifications set read_at = coalesce(read_at, clock_timestamp()) where id = p_notification_id;
  return found;
end;
$$;

create function public.admin_review_verified_project(p_notification_id uuid, p_approve boolean, p_feedback text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if not fixton_private.is_admin() then raise exception 'Administrator required' using errcode = '42501'; end if;
  if p_approve is null then raise exception 'Choose a review decision'; end if;
  if not p_approve and nullif(btrim(p_feedback), '') is null then raise exception 'Enter feedback for the requested correction'; end if;
  update public.submissions set status = case when p_approve then 'approved' else 'rejected' end,
    feedback = nullif(btrim(p_feedback), ''), reviewed_by = auth.uid(), reviewed_at = clock_timestamp()
  where verified_receipt_id = p_notification_id and status = 'pending';
  if not found then return false; end if;
  update public.project_notifications set read_at = coalesce(read_at, clock_timestamp()),
    decision = case when p_approve then 'approved' else 'rejected' end, feedback = nullif(btrim(p_feedback), '')
  where id = p_notification_id;
  return true;
end;
$$;

create function public.admin_mark_certificate_issued(p_submission_id uuid, p_reference text default null)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  if not fixton_private.is_admin() then raise exception 'Administrator required' using errcode = '42501'; end if;
  perform 1 from public.submissions where id = p_submission_id and status = 'approved' and verified_receipt_id is not null for update;
  if not found then raise exception 'A verified, approved submission is required'; end if;
  insert into public.certificates (submission_id, issued_by, reference_id)
  values (p_submission_id, auth.uid(), nullif(btrim(p_reference), ''))
  on conflict (submission_id) do nothing returning id into v_id;
  if v_id is null then select id into v_id from public.certificates where submission_id = p_submission_id; end if;
  return v_id;
end;
$$;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('fixton-project-assignments', 'fixton-project-assignments', false, 10000000, array['application/pdf'])
on conflict (id) do nothing;

do $$ begin
  if exists (select 1 from storage.buckets where id = 'fixton-project-assignments' and public is distinct from false)
  then raise exception 'Project assignment Storage must be private'; end if;
end; $$;

create function fixton_private.can_read_project_pdf(p_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select fixton_private.is_admin() or exists (
    select 1 from public.projects p where p.pdf_storage_path = p_name
      and fixton_private.project_eligible(auth.uid(), p.domain_id)
  );
$$;

create policy project_pdf_read_boundary on storage.objects as restrictive for select to public
using (bucket_id <> 'fixton-project-assignments' or fixton_private.can_read_project_pdf(name));
create policy project_pdf_read on storage.objects for select to authenticated
using (bucket_id = 'fixton-project-assignments' and fixton_private.can_read_project_pdf(name));
create policy project_pdf_insert_boundary on storage.objects as restrictive for insert to authenticated
with check (bucket_id <> 'fixton-project-assignments' or (fixton_private.is_admin() and name ~ '^[a-z0-9-]+/[0-9a-f-]{36}[.]pdf$'));
create policy project_pdf_insert on storage.objects for insert to authenticated
with check (bucket_id = 'fixton-project-assignments' and fixton_private.is_admin());
create policy project_pdf_no_anon_insert on storage.objects as restrictive for insert to anon
with check (bucket_id <> 'fixton-project-assignments');
create policy project_pdf_no_client_update on storage.objects as restrictive for update to anon, authenticated
using (bucket_id <> 'fixton-project-assignments') with check (bucket_id <> 'fixton-project-assignments');
create policy project_pdf_no_client_delete on storage.objects as restrictive for delete to anon, authenticated
using (bucket_id <> 'fixton-project-assignments');

revoke all on function fixton_private.project_eligible(uuid, text), fixton_private.can_read_project_pdf(text),
  public.verify_form_submission(text, text, text, text, timestamptz),
  public.project_student_status(), public.issue_project_token(uuid), public.admin_project_config(text),
  public.admin_save_project(text, text, text, text, text, text, text, text), public.admin_project_queue(),
  public.admin_mark_project_read(uuid), public.admin_review_verified_project(uuid, boolean, text),
  public.admin_mark_certificate_issued(uuid, text) from public, anon, authenticated, service_role;

grant execute on function public.verify_form_submission(text, text, text, text, timestamptz) to service_role;
grant execute on function fixton_private.can_read_project_pdf(text) to anon, authenticated;
grant execute on function public.project_student_status(), public.issue_project_token(uuid), public.admin_project_config(text),
  public.admin_save_project(text, text, text, text, text, text, text, text), public.admin_project_queue(),
  public.admin_mark_project_read(uuid), public.admin_review_verified_project(uuid, boolean, text),
  public.admin_mark_certificate_issued(uuid, text) to authenticated;

do $$
declare v_table text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables) then
    foreach v_table in array array['project_notifications', 'submissions', 'certificates'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table)
      then execute format('alter publication supabase_realtime add table public.%I', v_table); end if;
    end loop;
  end if;
end;
$$;

commit;
