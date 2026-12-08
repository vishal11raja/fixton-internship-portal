-- Read-only account and profile verification. Compare before and after cleanup.
select u.id as auth_id, u.email_confirmed_at, p.id as profile_id, r.role,
  encode(sha256(convert_to(to_jsonb(p)::text, 'UTF8')), 'hex') as profile_fingerprint
from auth.users u left join public.profiles p on p.id = u.id
left join public.user_roles r on r.user_id = u.id
where u.id = '87e594bd-0d50-49ea-b3a3-9bec02a8f73e';
