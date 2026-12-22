-- Shreya & Varun wedding planner: storage without logins.
-- Paste all of this into the Supabase SQL Editor and run it. The result at the bottom is your family link.
-- Anyone with that link can see and edit everything, so keep it in the family and never put it on GitHub.

create table if not exists public.planner_code (
  only_one boolean primary key default true check (only_one),
  code text not null default replace(gen_random_uuid()::text, '-', '')
);
create table if not exists public.planner_docs (
  collection text not null check (collection in ('guests', 'entries', 'tasks', 'people')),
  id text not null check (length(id) between 1 and 200),
  data jsonb not null check (jsonb_typeof(data) = 'object' and length(data::text) < 20000),
  primary key (collection, id)
);

alter table public.planner_docs drop constraint if exists planner_docs_collection_check;
alter table public.planner_docs add constraint planner_docs_collection_check check (collection in ('guests', 'entries', 'tasks', 'people'));

alter table public.planner_code enable row level security;
alter table public.planner_docs enable row level security;

-- Did this visitor arrive with the family link's code?
create or replace function public.planner_ok() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.planner_code where code = (nullif(current_setting('request.headers', true), '')::json ->> 'x-planner-code')) $$;

-- Change only the fields that were edited, so two people can work at once.
create or replace function public.planner_merge(a jsonb, b jsonb) returns jsonb
language plpgsql immutable set search_path = ''
as $$
declare k text; v jsonb; r jsonb := a;
begin
  for k, v in select * from jsonb_each(b) loop
    if jsonb_typeof(v) = 'object' and jsonb_typeof(r -> k) = 'object' then
      r := jsonb_set(r, array[k], public.planner_merge(r -> k, v));
    else
      r := jsonb_set(r, array[k], v, true);
    end if;
  end loop;
  return r;
end $$;

create or replace function public.planner_patch(c text, i text, patch jsonb) returns void
language plpgsql security invoker set search_path = ''
as $$
begin
  update public.planner_docs d set data = public.planner_merge(d.data, patch) where d.collection = c and d.id = i;
  if not found then raise exception 'not found'; end if;
end $$;

drop policy if exists "planner people only" on public.planner_docs;
drop policy if exists "family link only" on public.planner_docs;
create policy "family link only" on public.planner_docs
  for all to anon
  using ((select public.planner_ok())) with check ((select public.planner_ok()));

revoke all on public.planner_code, public.planner_docs from anon, authenticated;
grant select, insert, update, delete on public.planner_docs to anon;
revoke execute on function public.planner_ok(), public.planner_merge(jsonb, jsonb), public.planner_patch(text, text, jsonb) from public, authenticated;
grant execute on function public.planner_ok(), public.planner_merge(jsonb, jsonb), public.planner_patch(text, text, jsonb) to anon;

insert into public.planner_code default values on conflict do nothing;

-- If the link ever gets out, run just this line, then the last one, to get a new link and stop the old one:
-- update public.planner_code set code = replace(gen_random_uuid()::text, '-', '');

select 'https://shreyakarnik.github.io/shreya-varun-planner/#k=' || code as family_link from public.planner_code;
