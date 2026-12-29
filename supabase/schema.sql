-- us: run once in the Supabase SQL Editor
create function public.app_day() returns date language sql stable
as $$ select (now() at time zone 'UTC')::date $$;  -- e.g. 'Asia/Riyadh'

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,20}$')
);
create table public.invite_codes (
  user_id uuid primary key references public.profiles on delete cascade,
  code text not null unique default substr(replace(gen_random_uuid()::text,'-',''),1,12)
);
create table public.connections (
  id uuid primary key default gen_random_uuid(),
  requester uuid not null references public.profiles on delete cascade,
  addressee uuid not null references public.profiles on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted')),
  check (requester <> addressee)
);
create unique index one_per_pair on public.connections
  (least(requester,addressee), greatest(requester,addressee));
create table public.moods (
  user_id uuid not null default auth.uid() references public.profiles on delete cascade,
  day date not null default public.app_day(),
  mood text not null check (char_length(mood) <= 8),
  primary key (user_id, day)
);
create table public.hearts (
  user_id uuid not null default auth.uid() references public.profiles on delete cascade,
  day date not null default public.app_day(),
  count int not null check (count between 1 and 5),
  primary key (user_id, day)
);
create table public.quick_statuses (
  id bigint generated always as identity primary key,
  connection_id uuid not null references public.connections on delete cascade,
  sender_id uuid not null default auth.uid() references public.profiles on delete cascade,
  kind text not null check (kind in ('upset','talk','made_up','miss_you')),
  created_at timestamptz not null default now()
);
create table public.messages (
  id bigint generated always as identity primary key,
  connection_id uuid not null references public.connections on delete cascade,
  sender_id uuid not null default auth.uid() references public.profiles on delete cascade,
  body text not null check (char_length(trim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);
create index on public.quick_statuses (connection_id, created_at desc);
create index on public.messages (connection_id, created_at desc);

-- Profile + invite code for every new account
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare name text := lower(coalesce(new.raw_user_meta_data->>'username',''));
begin
  if name !~ '^[a-z0-9_]{3,20}$'
     or exists (select 1 from public.profiles where username = name) then
    name := 'u_' || substr(replace(new.id::text,'-',''),1,12);
  end if;
  insert into public.profiles values (new.id, name);
  insert into public.invite_codes (user_id) values (new.id);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- Access helpers
create function public.can_see(other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select other = auth.uid() or exists (select 1 from public.connections
    where status = 'accepted' and auth.uid() in (requester,addressee)
      and other in (requester,addressee))
$$;
create function public.is_member(conn uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.connections
    where id = conn and status = 'accepted' and auth.uid() in (requester,addressee))
$$;

-- Add by invite code, username or email. Silent, so accounts can't be probed.
create function public.send_request(target text) returns void
language plpgsql security definer set search_path = '' as $$
declare t text := lower(trim(target)); other uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select coalesce(
    (select user_id from public.invite_codes where code = t),
    (select id from public.profiles where username = t),
    (select id from auth.users where lower(email) = t and email_confirmed_at is not null limit 1)
  ) into other;
  if other is not null and other <> auth.uid() then
    insert into public.connections (requester, addressee)
    values (auth.uid(), other) on conflict do nothing;
  end if;
end $$;
revoke execute on function public.send_request(text) from public, anon;
grant execute on function public.send_request(text), public.app_day() to authenticated;

-- Least-privilege grants
revoke all on public.profiles, public.invite_codes, public.connections, public.moods,
  public.hearts, public.quick_statuses, public.messages from anon, authenticated;
grant select on public.profiles, public.invite_codes, public.connections, public.moods,
  public.hearts, public.quick_statuses, public.messages to authenticated;
grant update (status), delete on public.connections to authenticated;
grant insert (mood), update (mood) on public.moods to authenticated;
grant insert (count) on public.hearts to authenticated;
grant insert (connection_id, kind) on public.quick_statuses to authenticated;
grant insert (connection_id, body) on public.messages to authenticated;

alter table public.profiles enable row level security;
alter table public.invite_codes enable row level security;
alter table public.connections enable row level security;
alter table public.moods enable row level security;
alter table public.hearts enable row level security;
alter table public.quick_statuses enable row level security;
alter table public.messages enable row level security;

create policy read on public.profiles for select to authenticated using (
  id = auth.uid() or exists (select 1 from public.connections c
    where auth.uid() in (c.requester,c.addressee) and profiles.id in (c.requester,c.addressee)));
create policy own on public.invite_codes for select to authenticated using (user_id = auth.uid());
create policy read on public.connections for select to authenticated
  using (auth.uid() in (requester,addressee));
create policy accept on public.connections for update to authenticated
  using (addressee = auth.uid()) with check (addressee = auth.uid() and status = 'accepted');
create policy remove on public.connections for delete to authenticated
  using (auth.uid() in (requester,addressee));
create policy read on public.moods for select to authenticated using (public.can_see(user_id));
create policy add on public.moods for insert to authenticated with check (user_id = auth.uid());
create policy edit on public.moods for update to authenticated
  using (user_id = auth.uid() and day = public.app_day()) with check (user_id = auth.uid());
create policy read on public.hearts for select to authenticated using (public.can_see(user_id));
create policy add on public.hearts for insert to authenticated with check (user_id = auth.uid());
create policy read on public.quick_statuses for select to authenticated using (public.is_member(connection_id));
create policy add on public.quick_statuses for insert to authenticated
  with check (sender_id = auth.uid() and public.is_member(connection_id));
create policy read on public.messages for select to authenticated using (public.is_member(connection_id));
create policy add on public.messages for insert to authenticated
  with check (sender_id = auth.uid() and public.is_member(connection_id));

alter publication supabase_realtime add table public.connections, public.moods,
  public.hearts, public.quick_statuses, public.messages;
