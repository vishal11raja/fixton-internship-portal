-- Optional Phase 5 test content for the ai domain. Run after phase5_learning.sql.
-- The MP4 and PDF below are public demo assets. Replace all four URLs with
-- corresponding course assets before publishing and set video duration accurately.
begin;

-- Lock the catalog row while allocating positions, matching the existing lesson trigger.
select id from public.domains where id = 'ai' for update;

do $$
declare
  v_id uuid;
  v_position integer;
begin
  for v_id in select unnest(array[
    '94394313-8aa3-4822-a0a1-0f4a8600c0a1'::uuid,
    '94394313-8aa3-4822-a0a1-0f4a8600c0a2'::uuid
  ]) loop
    if exists (select 1 from public.lessons where id = v_id) then continue; end if;
    select coalesce(max(position), 0) + 1 into v_position from public.lessons where domain_id = 'ai';
    insert into public.lessons (id, domain_id, position, title, description, video_url, duration_seconds)
    values (v_id, 'ai', v_position,
      case when v_id = '94394313-8aa3-4822-a0a1-0f4a8600c0a1' then 'Sample: Machine learning foundations' else 'Sample: Evaluating a model' end,
      'Test lesson. The public placeholder clip is for testing video playback only.',
      'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4', 5);
  end loop;
end;
$$;

insert into public.quizzes (lesson_id, questions) values
  ('94394313-8aa3-4822-a0a1-0f4a8600c0a1',
    '[{"prompt":"What does a supervised learning model train on?","options":["Labeled examples","Only random numbers","No data"],"answer":0}]'),
  ('94394313-8aa3-4822-a0a1-0f4a8600c0a2',
    '[{"prompt":"Which data should be used for a final evaluation?","options":["Only the training set","A held-out test set","Model parameters alone"],"answer":1}]')
on conflict (lesson_id) do nothing;

insert into public.notes (id, domain_id, title, pdf_url) values
  ('94394313-8aa3-4822-a0a1-0f4a8600c0b1', 'ai', 'Sample PDF: ML foundations', 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf'),
  ('94394313-8aa3-4822-a0a1-0f4a8600c0b2', 'ai', 'Sample PDF: Model evaluation', 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf')
on conflict (id) do nothing;

commit;
