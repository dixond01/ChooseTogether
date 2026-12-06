-- FAQ page: managers can publish a list of questions and answers at
-- /#/f/<slug>/faq, linked from the public form. Off by default.
--
-- The questions are a small ordered list that's always edited and saved as a
-- whole, so they live in one jsonb array on the project:
--   [{"question": "...", "answer": "..."}, ...]

alter table projects
  add column faq_enabled boolean not null default false,
  add column faq jsonb not null default '[]'::jsonb;

-- Every item has a non-blank question and answer (and nothing else), within
-- sensible lengths, and the list stays short enough for one page.
create function public.is_valid_faq(p_faq jsonb) returns boolean
language sql
immutable
set search_path = ''
as $$
  -- case, not and: jsonb_array_length and jsonb_object_keys fail on the wrong type.
  select case when jsonb_typeof(p_faq) <> 'array' then false
              when jsonb_array_length(p_faq) > 100 then false
              else not exists (
                select 1 from jsonb_array_elements(p_faq) item
                where case when jsonb_typeof(item) <> 'object' then true
                           else not coalesce(
                             (select array_agg(k order by k) from jsonb_object_keys(item) k) = array['answer', 'question']
                             and jsonb_typeof(item -> 'question') = 'string'
                             and jsonb_typeof(item -> 'answer') = 'string'
                             and length(trim(item ->> 'question')) between 1 and 300
                             and length(trim(item ->> 'answer')) between 1 and 5000,
                             false)
                      end
              )
         end;
$$;

alter table projects add constraint projects_faq_valid check (public.is_valid_faq(faq));

-- The public FAQ for a form link. Empty when the page is turned off, so a
-- switched-off FAQ isn't readable even by someone who knows the URL.
-- Holds no personal data.
create function public.get_public_faq(p_slug text)
returns table (name text, faq jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select pr.name, pr.faq
  from public.projects pr
  where pr.slug = p_slug and pr.faq_enabled and jsonb_array_length(pr.faq) > 0;
$$;

grant execute on function public.get_public_faq(text) to anon, authenticated;
