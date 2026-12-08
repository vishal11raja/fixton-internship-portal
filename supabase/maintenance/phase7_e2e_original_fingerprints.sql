-- Read-only verification for the ten original domains. Compare before and after cleanup.
select d.id, d.title, d.published_at,
  encode(sha256(convert_to(jsonb_build_array(to_jsonb(d),
    (select jsonb_agg(to_jsonb(l) order by l.id) from public.lessons l where l.domain_id = d.id),
    (select jsonb_agg(to_jsonb(q) order by q.lesson_id) from public.quizzes q join public.lessons l on l.id = q.lesson_id where l.domain_id = d.id),
    (select jsonb_agg(to_jsonb(n) order by n.id) from public.notes n where n.domain_id = d.id),
    (select jsonb_agg(to_jsonb(p) order by p.id) from public.projects p where p.domain_id = d.id)
  )::text, 'UTF8')), 'hex') as content_fingerprint
from public.domains d
where d.id in ('ai','full-stack','data','cyber','cloud','design','mobile','iot','robotics','business')
order by d.id;
