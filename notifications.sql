-- Varun & Shreya wedding planner: phone notifications.
-- Paste all of this into the Supabase SQL Editor and run it once. Your guests and password are not touched.
create table if not exists public.push_keys (only_one boolean primary key default true check (only_one), keys jsonb not null);
create table if not exists public.push_subs (endpoint text primary key, p256dh text not null, auth text not null, who text not null, added timestamptz not null default now());

-- Only the "notify" function can read these two. The website and its visitors cannot.
alter table public.push_keys enable row level security;
alter table public.push_subs enable row level security;
revoke all on public.push_keys, public.push_subs from anon, authenticated;
grant select, insert on public.push_keys to service_role;
grant select, insert, update, delete on public.push_subs to service_role;
grant select on public.planner_code to service_role;
grant select, insert, update on public.planner_docs to service_role;

-- Let the planner keep the messages themselves.
alter table public.planner_docs drop constraint if exists planner_docs_collection_check;
alter table public.planner_docs add constraint planner_docs_collection_check check (collection in ('guests', 'entries', 'tasks', 'people', 'notices'));
select 'Notifications are ready for the next step' as done;
