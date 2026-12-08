-- Includes uploaded replacements that are no longer referenced under the test prefix.
-- A path referenced by another domain must be preserved.
with media_refs as (
  select 'fixton-course-videos' as bucket_id, video_storage_path as name, domain_id from public.lessons where video_storage_path is not null
  union all select 'fixton-course-notes', storage_path, domain_id from public.notes where storage_path is not null
  union all select 'fixton-project-assignments', pdf_storage_path, domain_id from public.projects where pdf_storage_path is not null
)
select o.bucket_id, o.name,
  split_part(o.name, '/', 1) = 'b80af58e-f715-4fa1-ad3b-32b3b0389a70' as test_prefix,
  coalesce(array_agg(distinct r.domain_id) filter (where r.domain_id is not null), '{}'::text[]) as referencing_domains,
  coalesce(bool_or(r.domain_id <> 'b80af58e-f715-4fa1-ad3b-32b3b0389a70'), false) as preserve_shared_file
from storage.objects o
left join media_refs r on (r.bucket_id, r.name) = (o.bucket_id, o.name)
where o.bucket_id in ('fixton-course-videos', 'fixton-course-notes', 'fixton-project-assignments')
group by o.bucket_id, o.name
having split_part(o.name, '/', 1) = 'b80af58e-f715-4fa1-ad3b-32b3b0389a70'
   or bool_or(r.domain_id = 'b80af58e-f715-4fa1-ad3b-32b3b0389a70')
order by o.bucket_id, o.name;
