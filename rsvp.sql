-- Varun & Shreya wedding planner: RSVP page for guests.
-- Paste all of this into the Supabase SQL Editor and run it once. Your guests and password are not touched.
-- Guests never get the password. Each family's link holds a long random code that opens only their own invitation.

-- What one family's link can see: their names, what they are invited to, their last answers, and the dates and venues.
create or replace function public.rsvp_open(t text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  with fam as (
    select d.id, d.data,
      case when jsonb_typeof(d.data -> 'ord') = 'number' then (d.data ->> 'ord')::numeric else 0 end as ord,
      case d.data ->> 'tier' when '-1' then null when '1' then 1 when '2' then 2 else 0 end as tier,
      coalesce(d.data ->> 'norec', '') = 'true' as norec
    from public.planner_docs d
    where d.collection = 'guests' and length(t) between 16 and 80 and d.data ->> 'rsvp' = t
  ), known as (
    select f.*, coalesce(f.tier, l.tier) as invited,
      coalesce(f.tier, l.tier) in (0, 1) and case when f.tier is null then l.norec else f.norec end as no_reception
    from fam f left join lateral (select x.tier, x.norec from fam x where x.tier is not null order by x.ord, x.id limit 1) l on true
  )
  select case when count(*) = 0 then null else jsonb_build_object(
    'people', jsonb_agg(jsonb_build_object('id', k.id, 'name', k.data ->> 'name', 'tier', k.invited, 'norec', coalesce(k.no_reception, false), 'replies', k.data -> 'replies') order by k.ord, k.id),
    'answer', (select x.data -> 'answer' from fam x where x.data ? 'answer' order by x.ord, x.id limit 1),
    'details', (select e.data - 'kind' from public.planner_docs e where e.collection = 'entries' and e.id = 'rsvp-details')
  ) end from known k
$$;

-- Save one family's answers. It can only change the people that the link belongs to, and only their reply, stay and travel.
create or replace function public.rsvp_reply(t text, reply jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p jsonb; mine jsonb; ans jsonb; patch jsonb; stays jsonb; city text; need boolean; can boolean; home text; elsewhere text; n int := 0;
  kept jsonb := jsonb_build_object('stay', '{}'::jsonb);
begin
  if jsonb_typeof(reply) is distinct from 'object' or length(reply::text) > 20000 then raise exception 'reply'; end if;
  home := reply ->> 'origin'; elsewhere := left(btrim(coalesce(reply ->> 'other', '')), 100);
  if home is null or home not in ('Mumbai', 'Pune', 'USA', 'Canada', 'Other') or (home = 'Other' and elsewhere = '') then home := null; end if;
  foreach city in array array['Pune', 'Mumbai'] loop
    if jsonb_typeof(reply -> 'stay' -> city) = 'boolean' then kept := jsonb_set(kept, array['stay', city], reply -> 'stay' -> city); end if;
  end loop;
  if home is not null then kept := kept || jsonb_build_object('origin', home, 'other', case when home = 'Other' then elsewhere else '' end); end if;

  for p in select * from jsonb_array_elements(coalesce(public.rsvp_open(t) -> 'people', '[]'::jsonb)) loop
    if jsonb_typeof(p -> 'tier') is distinct from 'number' then continue; end if;
    mine := reply -> 'people' -> (p ->> 'id'); ans := '{}'::jsonb;
    if (p ->> 'tier')::int = 0 and jsonb_typeof(mine -> 'haldi') = 'boolean' then ans := ans || jsonb_build_object('haldi', mine -> 'haldi'); end if;
    if (p ->> 'tier')::int <= 1 and jsonb_typeof(mine -> 'wedding') = 'boolean' then ans := ans || jsonb_build_object('wedding', mine -> 'wedding'); end if;
    if p -> 'norec' <> 'true'::jsonb and jsonb_typeof(mine -> 'reception') = 'boolean' then ans := ans || jsonb_build_object('reception', mine -> 'reception'); end if;
    if ans = '{}'::jsonb then continue; end if;
    can := ans @> '{"haldi": true}' or ans @> '{"wedding": true}' or ans @> '{"reception": true}';
    patch := jsonb_build_object('replies', ans, 'status', case when can then 2 else 3 end, 'replied', now(), 'answer', kept);
    if can and kept -> 'stay' <> '{}'::jsonb then
      stays := '{}'::jsonb; need := false;
      foreach city in array array['Pune', 'Mumbai'] loop
        if (kept -> 'stay') ? city then
          stays := stays || jsonb_build_object(city, jsonb_build_object('on', (kept -> 'stay' ->> city)::boolean
            and case city when 'Pune' then ans @> '{"haldi": true}' or ans @> '{"wedding": true}' else ans @> '{"reception": true}' end));
        else stays := stays || jsonb_build_object(city, jsonb_build_object('on', false)); end if;
        need := need or (stays -> city ->> 'on')::boolean;
      end loop;
      patch := patch || jsonb_build_object('stay', case when need then 'yes' else 'no' end, 'stays', stays);
    end if;
    if home is not null then patch := patch || jsonb_build_object('origin', home, 'other', kept ->> 'other'); end if;
    update public.planner_docs d set data = public.planner_merge(d.data, patch) where d.collection = 'guests' and d.id = p ->> 'id' and d.data ->> 'rsvp' = t;
    n := n + 1;
  end loop;
  if n = 0 then return null; end if;
  return public.rsvp_open(t);
end $$;

revoke execute on function public.rsvp_open(text), public.rsvp_reply(text, jsonb) from public, authenticated;
grant execute on function public.rsvp_open(text), public.rsvp_reply(text, jsonb) to anon;
notify pgrst, 'reload schema';
select 'The RSVP page is ready' as done;
