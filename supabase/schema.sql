-- =====================================================================
-- Cifras do Louvor — esquema do banco de dados (Supabase / Postgres)
-- Cole tudo no SQL Editor do Supabase e clique em "Run".
-- Pode rodar de novo sem problema: ele não apaga dados existentes.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- tabelas

-- perfil de cada pessoa (criado automaticamente no cadastro)
create table if not exists public.profiles (
  id          uuid primary key references auth.users on delete cascade,
  name        text not null default '',
  created_at  timestamptz not null default now()
);

-- ministério de louvor (a "igreja/equipe")
create table if not exists public.ministries (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  join_code   text not null unique default upper(substr(md5(gen_random_uuid()::text), 1, 6)),
  created_by  uuid references auth.users default auth.uid(),
  created_at  timestamptz not null default now()
);

-- quem faz parte do ministério e com qual papel/funções
create table if not exists public.members (
  ministry_id uuid not null references public.ministries on delete cascade,
  user_id     uuid not null references auth.users on delete cascade,
  role        text not null default 'member' check (role in ('leader', 'member')),
  functions   text[] not null default '{}',          -- ex.: {Violão, Vocal}
  active      boolean not null default true,
  joined_at   timestamptz not null default now(),
  primary key (ministry_id, user_id)
);

-- biblioteca de músicas compartilhada pelo ministério
create table if not exists public.songs (
  id          uuid primary key default gen_random_uuid(),
  ministry_id uuid not null references public.ministries on delete cascade,
  title       text not null,
  artist      text not null default '',
  key         text not null default '',
  bpm         text not null default '',
  sig         int  not null default 4,
  tags        text not null default '',
  content     text not null default '',
  youtube     text not null default '',
  spotify     text not null default '',
  created_by  uuid references auth.users default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists songs_ministry_idx on public.songs (ministry_id);

-- cultos / ensaios
create table if not exists public.events (
  id                uuid primary key default gen_random_uuid(),
  ministry_id       uuid not null references public.ministries on delete cascade,
  title             text not null default 'Culto',
  starts_at         timestamptz not null,
  arrival_at        timestamptz,
  rehearsal_at      timestamptz,
  location          text not null default '',
  youtube_playlist  text not null default '',
  spotify_playlist  text not null default '',
  notes             text not null default '',
  published         boolean not null default false,   -- só aparece para a equipe depois de "Enviar"
  created_by        uuid references auth.users default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists events_ministry_idx on public.events (ministry_id, starts_at);

-- músicas de cada culto, na ordem
create table if not exists public.event_songs (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references public.events on delete cascade,
  song_id     uuid not null references public.songs on delete cascade,
  position    int  not null default 0,
  transpose   int  not null default 0,
  note        text not null default '',               -- ex.: "repetir refrão 2x"
  youtube     text not null default '',
  spotify     text not null default ''
);
create index if not exists event_songs_event_idx on public.event_songs (event_id, position);

-- escala: quem toca o quê em cada culto
create table if not exists public.event_team (
  event_id     uuid not null references public.events on delete cascade,
  user_id      uuid not null references auth.users on delete cascade,
  function     text not null,                          -- ex.: Violão
  status       text not null default 'pending' check (status in ('pending', 'confirmed', 'declined')),
  responded_at timestamptz,
  primary key (event_id, user_id, function)
);

-- mural (avisos e devocionais, mão única)
create table if not exists public.posts (
  id          uuid primary key default gen_random_uuid(),
  ministry_id uuid not null references public.ministries on delete cascade,
  kind        text not null default 'aviso' check (kind in ('aviso', 'devocional')),
  title       text not null,
  body        text not null default '',
  verse       text not null default '',
  audience    text not null default 'todos' check (audience in ('todos', 'vocais', 'banda')),
  pinned      boolean not null default false,
  created_by  uuid references auth.users default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists posts_ministry_idx on public.posts (ministry_id, created_at desc);

-- ---------------------------------------------------------------- funções auxiliares
-- (security definer = rodam com permissão do dono, evitando recursão nas regras)

create or replace function public.is_member(m uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where ministry_id = m and user_id = auth.uid() and active);
$$;

create or replace function public.is_leader(m uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where ministry_id = m and user_id = auth.uid() and active and role = 'leader');
$$;

create or replace function public.event_ministry(e uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select ministry_id from events where id = e;
$$;

-- o integrante vê o post? (todos / vocais / banda)
create or replace function public.sees_post(m uuid, aud text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when aud = 'todos' then is_member(m)
    when is_leader(m) then true
    when aud = 'vocais' then exists (select 1 from members where ministry_id = m and user_id = auth.uid() and active
                                      and ('Vocal' = any(functions) or 'Ministrante' = any(functions)))
    when aud = 'banda' then exists (select 1 from members where ministry_id = m and user_id = auth.uid() and active
                                      and exists (select 1 from unnest(functions) f where f not in ('Vocal', 'Ministrante')))
    else false end;
$$;

-- cria um ministério e torna quem criou o líder
create or replace function public.create_ministry(p_name text) returns public.ministries
language plpgsql security definer set search_path = public as $$
declare m ministries;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into ministries (name, created_by) values (trim(p_name), auth.uid()) returning * into m;
  insert into members (ministry_id, user_id, role, functions) values (m.id, auth.uid(), 'leader', '{Ministrante}');
  return m;
end $$;

-- entra num ministério pelo código de convite
create or replace function public.join_ministry(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare mid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select id into mid from ministries where join_code = upper(trim(p_code));
  if mid is null then raise exception 'invalid code'; end if;
  insert into members (ministry_id, user_id) values (mid, auth.uid())
    on conflict (ministry_id, user_id) do update set active = true;
  return mid;
end $$;

-- integrante confirma ou recusa a escala (só a própria)
create or replace function public.respond_event(p_event uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('confirmed', 'declined', 'pending') then raise exception 'invalid status'; end if;
  update event_team set status = p_status, responded_at = now()
   where event_id = p_event and user_id = auth.uid();
end $$;

-- novo perfil automático no cadastro
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, name) values (new.id, coalesce(new.raw_user_meta_data ->> 'name', ''))
    on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- updated_at automático
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists songs_touch on public.songs;
create trigger songs_touch before update on public.songs for each row execute function public.touch_updated_at();
drop trigger if exists events_touch on public.events;
create trigger events_touch before update on public.events for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- regras de acesso (RLS)

alter table public.profiles    enable row level security;
alter table public.ministries  enable row level security;
alter table public.members     enable row level security;
alter table public.songs       enable row level security;
alter table public.events      enable row level security;
alter table public.event_songs enable row level security;
alter table public.event_team  enable row level security;
alter table public.posts       enable row level security;

-- apaga as regras antigas para poder rodar o script de novo
do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public'
           and tablename in ('profiles','ministries','members','songs','events','event_songs','event_team','posts')
  loop execute format('drop policy %I on public.%I', r.policyname, r.tablename); end loop;
end $$;

-- perfis: eu e quem está no mesmo ministério
create policy profiles_select on public.profiles for select using (
  id = auth.uid() or exists (
    select 1 from members a join members b on a.ministry_id = b.ministry_id
    where a.user_id = auth.uid() and b.user_id = profiles.id));
create policy profiles_update on public.profiles for update using (id = auth.uid());

-- ministério: membros veem, líder edita
create policy ministries_select on public.ministries for select using (is_member(id));
create policy ministries_update on public.ministries for update using (is_leader(id));

-- membros: membros veem a equipe, líder gerencia
create policy members_select on public.members for select using (is_member(ministry_id));
create policy members_update on public.members for update using (is_leader(ministry_id));
create policy members_delete on public.members for delete using (is_leader(ministry_id) or user_id = auth.uid());

-- músicas: todos do ministério veem, líder cadastra/edita
create policy songs_select on public.songs for select using (is_member(ministry_id));
create policy songs_write  on public.songs for all using (is_leader(ministry_id)) with check (is_leader(ministry_id));

-- cultos: equipe vê os publicados, líder vê e edita todos
create policy events_select on public.events for select using (is_leader(ministry_id) or (published and is_member(ministry_id)));
create policy events_write  on public.events for all using (is_leader(ministry_id)) with check (is_leader(ministry_id));

create policy event_songs_select on public.event_songs for select using (is_member(event_ministry(event_id)));
create policy event_songs_write  on public.event_songs for all
  using (is_leader(event_ministry(event_id))) with check (is_leader(event_ministry(event_id)));

create policy event_team_select on public.event_team for select using (is_member(event_ministry(event_id)));
create policy event_team_write  on public.event_team for all
  using (is_leader(event_ministry(event_id))) with check (is_leader(event_ministry(event_id)));

-- mural: cada um vê o que é para ele, líder publica
create policy posts_select on public.posts for select using (sees_post(ministry_id, audience));
create policy posts_write  on public.posts for all using (is_leader(ministry_id)) with check (is_leader(ministry_id));

-- permissões das funções: só usuários logados (nunca anônimos)
alter function public.touch_updated_at() set search_path = public;

revoke execute on function public.is_member(uuid)            from public, anon;
revoke execute on function public.is_leader(uuid)            from public, anon;
revoke execute on function public.event_ministry(uuid)       from public, anon;
revoke execute on function public.sees_post(uuid, text)      from public, anon;
revoke execute on function public.create_ministry(text)      from public, anon;
revoke execute on function public.join_ministry(text)        from public, anon;
revoke execute on function public.respond_event(uuid, text)  from public, anon;
revoke execute on function public.handle_new_user()          from public, anon, authenticated;

grant execute on function public.is_member(uuid)           to authenticated;
grant execute on function public.is_leader(uuid)           to authenticated;
grant execute on function public.event_ministry(uuid)      to authenticated;
grant execute on function public.sees_post(uuid, text)     to authenticated;
grant execute on function public.create_ministry(text)     to authenticated;
grant execute on function public.join_ministry(text)       to authenticated;
grant execute on function public.respond_event(uuid, text) to authenticated;

-- ---------------------------------------------------------------- lista pré-cadastrada da equipe
create table if not exists public.roster (
  id          uuid primary key default gen_random_uuid(),
  ministry_id uuid not null references public.ministries on delete cascade,
  name        text not null,
  functions   text[] not null default '{}',
  leader      boolean not null default false,
  user_id     uuid references auth.users on delete set null,
  unique (ministry_id, name)
);
alter table public.roster enable row level security;
drop policy if exists roster_select on public.roster;
drop policy if exists roster_write on public.roster;
create policy roster_select on public.roster for select using (is_member(ministry_id));
create policy roster_write  on public.roster for all using (is_leader(ministry_id)) with check (is_leader(ministry_id));

-- integrante escolhe o próprio nome na lista: recebe as funções (nunca o papel de líder)
create or replace function public.claim_roster(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r roster;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select * into r from roster where id = p_id;
  if r.id is null or not is_member(r.ministry_id) then raise exception 'not found'; end if;
  if r.user_id is not null and r.user_id <> auth.uid() then raise exception 'already claimed'; end if;
  update roster set user_id = null where ministry_id = r.ministry_id and user_id = auth.uid();
  update roster set user_id = auth.uid() where id = r.id;
  update members set functions = r.functions where ministry_id = r.ministry_id and user_id = auth.uid();
  update profiles set name = r.name where id = auth.uid() and coalesce(name, '') = '';
end $$;
revoke execute on function public.claim_roster(uuid) from public, anon;
grant execute on function public.claim_roster(uuid) to authenticated;

-- mural: vocais = ministrantes e backs; banda = instrumentistas
create or replace function public.sees_post(m uuid, aud text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when aud = 'todos' then is_member(m)
    when is_leader(m) then true
    when aud = 'vocais' then exists (select 1 from members where ministry_id = m and user_id = auth.uid() and active
                                      and functions && array['Ministrante', 'Backing vocal'])
    when aud = 'banda' then exists (select 1 from members where ministry_id = m and user_id = auth.uid() and active
                                      and functions && array['Violão', 'Teclado', 'Baixo', 'Bateria', 'Guitarra'])
    else false end;
$$;

-- =============================================================== escala por nome da lista
-- Permite escalar quem ainda não entrou no app (pelo roster). Ao tocar no próprio nome,
-- claim_roster passa as escalas para a pessoa.
alter table public.event_team drop constraint event_team_pkey;
alter table public.event_team add column id uuid not null default gen_random_uuid() primary key;
alter table public.event_team alter column user_id drop not null;
alter table public.event_team add column roster_id uuid references public.roster(id) on delete cascade;
alter table public.event_team add constraint event_team_who check (user_id is not null or roster_id is not null);
create index event_team_event_idx on public.event_team(event_id);
create index event_team_user_idx on public.event_team(user_id);
create index event_team_roster_idx on public.event_team(roster_id);

create or replace function public.respond_event(p_event uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if p_status not in ('confirmed', 'declined', 'pending') then raise exception 'invalid status'; end if;
  update event_team set status = p_status, responded_at = now()
   where event_id = p_event
     and (user_id = auth.uid() or roster_id in (select id from roster where user_id = auth.uid()));
end $$;

create or replace function public.claim_roster(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r roster;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select * into r from roster where id = p_id;
  if r.id is null or not is_member(r.ministry_id) then raise exception 'not found'; end if;
  if r.user_id is not null and r.user_id <> auth.uid() then raise exception 'already claimed'; end if;
  update event_team set user_id = null
   where roster_id in (select id from roster where ministry_id = r.ministry_id and user_id = auth.uid() and id <> r.id);
  update roster set user_id = null where ministry_id = r.ministry_id and user_id = auth.uid() and id <> r.id;
  update roster set user_id = auth.uid() where id = r.id;
  update event_team set user_id = auth.uid() where roster_id = r.id;
  update members set functions = r.functions where ministry_id = r.ministry_id and user_id = auth.uid();
  update profiles set name = r.name where id = auth.uid() and coalesce(name, '') = '';
end $$;

revoke execute on function public.respond_event(uuid, text) from public, anon;
revoke execute on function public.claim_roster(uuid) from public, anon;
grant execute on function public.respond_event(uuid, text) to authenticated;
grant execute on function public.claim_roster(uuid) to authenticated;
-- =============================================================== dados reservados (nascimento)
create table public.member_private (
  user_id uuid primary key references auth.users(id) on delete cascade,
  birth_date date not null,
  updated_at timestamptz not null default now()
);
alter table public.member_private enable row level security;
revoke all on public.member_private from anon, authenticated;
grant select on public.member_private to authenticated;
grant all on public.member_private to service_role;
-- só a própria pessoa e os líderes do ministério dela; quem grava é a função team-access
create policy member_private_select on public.member_private for select to authenticated
  using (user_id = auth.uid() or exists (
    select 1 from public.members m where m.user_id = member_private.user_id and public.is_leader(m.ministry_id)));

-- quem criou a própria conta informa a data uma vez (só a própria, sem alterar depois)
grant insert (user_id, birth_date) on public.member_private to authenticated;
create policy member_private_insert on public.member_private for insert to authenticated
  with check (user_id = auth.uid() and birth_date between date '1900-01-01' and current_date);

-- =============================================================== quem ministra monta o repertório do próprio culto
-- a pessoa escalada como Ministrante num culto pode mexer nas músicas desse culto (ordem, tom)
-- e no roteiro (observações). O resto do culto (data, horário, escala) continua só com os líderes.
create or replace function public.is_event_minister(e uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (
    select 1 from event_team
     where event_id = e and function = 'Ministrante'
       and (user_id = auth.uid() or roster_id in (select id from roster where user_id = auth.uid())));
$$;

create policy event_songs_minister_write on public.event_songs for all to authenticated
  using (public.is_event_minister(event_id)) with check (public.is_event_minister(event_id));

create or replace function public.set_event_notes(p_event uuid, p_notes text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (is_event_minister(p_event) or is_leader(event_ministry(p_event))) then raise exception 'not allowed'; end if;
  update events set notes = left(coalesce(p_notes, ''), 4000) where id = p_event;
end $$;

revoke execute on function public.is_event_minister(uuid) from public, anon;
revoke execute on function public.set_event_notes(uuid, text) from public, anon;
grant execute on function public.is_event_minister(uuid) to authenticated;
grant execute on function public.set_event_notes(uuid, text) to authenticated;
-- =============================================================== avisos no celular (web push)
-- a chave privada das notificações e a senha do agendamento ficam no Vault (não estão neste arquivo)
create table public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant all on public.push_subscriptions to service_role;
create policy push_own on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- o que já foi avisado (para não repetir)
create table public.reminders_sent (
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  sent_at timestamptz not null default now(),
  primary key (event_id, user_id, kind)
);
alter table public.reminders_sent enable row level security;
revoke all on public.reminders_sent from anon, authenticated;
grant all on public.reminders_sent to service_role;

-- só a função de avisos (service_role) lê as chaves
create or replace function public.push_config()
returns json language sql stable security definer set search_path = public as $$
  select json_object_agg(name, decrypted_secret) from vault.decrypted_secrets
   where name in ('vapid_private', 'vapid_public', 'cron_secret');
$$;
revoke execute on function public.push_config() from public, anon, authenticated;
grant execute on function public.push_config() to service_role;

-- quem ministra marca o ensaio e a chegada do próprio culto (o líder também)
create or replace function public.set_event_times(p_event uuid, p_rehearsal timestamptz, p_arrival timestamptz)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (is_event_minister(p_event) or is_leader(event_ministry(p_event))) then raise exception 'not allowed'; end if;
  update events set rehearsal_at = p_rehearsal, arrival_at = p_arrival where id = p_event;
end $$;
revoke execute on function public.set_event_times(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.set_event_times(uuid, timestamptz, timestamptz) to authenticated;

-- todo dia às 9h e às 15h (Brasília) a função "reminders" avisa quem ministra daqui a 7 dias ou menos
-- e a equipe na véspera do ensaio e do culto
create extension if not exists pg_cron;
create extension if not exists pg_net schema extensions;
select cron.schedule('avisos-ministrante', '0 12,18 * * *', $$
  select net.http_post(
    url := 'https://wgdgshomihroojvphycv.supabase.co/functions/v1/reminders',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := '{}'::jsonb);
$$);

-- =============================================================== aviso "repertório pronto"
alter table public.events add column if not exists songs_ready_at timestamptz;

-- chave da API do YouTube (cofre); só a função "youtube" lê e grava
create or replace function public.youtube_key() returns text
language sql stable security definer set search_path = public as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'youtube_key' limit 1;
$$;
revoke execute on function public.youtube_key() from public, anon, authenticated;
grant execute on function public.youtube_key() to service_role;

create or replace function public.youtube_set_key(k text) returns void
language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  select id into sid from vault.secrets where name = 'youtube_key';
  if sid is null then perform vault.create_secret(k, 'youtube_key');
  else perform vault.update_secret(sid, k); end if;
end $$;
revoke execute on function public.youtube_set_key(text) from public, anon, authenticated;
grant execute on function public.youtube_set_key(text) to service_role;

-- dias em que a pessoa não pode servir (ela mesma marca; o líder também pode marcar por quem não tem app)
create table public.absences (
  id uuid primary key default gen_random_uuid(),
  ministry_id uuid not null references public.ministries on delete cascade,
  roster_id uuid not null references public.roster on delete cascade,
  day date not null,
  note text not null default '',
  created_by uuid default auth.uid() references auth.users on delete set null,
  created_at timestamptz not null default now(),
  unique (roster_id, day)
);
alter table public.absences enable row level security;
revoke all on public.absences from anon;
grant select, insert, delete on public.absences to authenticated;
create policy absences_select on public.absences for select to authenticated using (public.is_member(ministry_id));
create policy absences_insert on public.absences for insert to authenticated with check (
  exists (select 1 from public.roster r where r.id = roster_id and r.ministry_id = absences.ministry_id
          and (r.user_id = auth.uid() or public.is_leader(r.ministry_id))));
create policy absences_delete on public.absences for delete to authenticated using (
  exists (select 1 from public.roster r where r.id = roster_id
          and (r.user_id = auth.uid() or public.is_leader(r.ministry_id))));
create index absences_ministry_day on public.absences (ministry_id, day);

-- aniversários dos próximos dias (só nome e dia, sem o ano) para quem é do ministério
create or replace function public.team_birthdays(m uuid, days int default 7)
returns table (name text, day date)
language sql stable security definer set search_path = public as $$
  with b as (
    select coalesce(r.name, p.name) as name, mp.birth_date,
      make_date(extract(year from (now() at time zone 'America/Sao_Paulo'))::int, extract(month from mp.birth_date)::int,
        least(extract(day from mp.birth_date)::int, case when extract(month from mp.birth_date) = 2 then 28 else 31 end)) as d
    from members mm
    join member_private mp on mp.user_id = mm.user_id
    left join roster r on r.user_id = mm.user_id and r.ministry_id = mm.ministry_id
    left join profiles p on p.id = mm.user_id
    where mm.ministry_id = m and mm.active and mp.birth_date is not null and public.is_member(m)
  ), n as (
    select name, case when d < (now() at time zone 'America/Sao_Paulo')::date then (d + interval '1 year')::date else d end as day from b
  )
  select name, day from n where day <= (now() at time zone 'America/Sao_Paulo')::date + days order by day, name;
$$;
revoke execute on function public.team_birthdays(uuid, int) from public, anon;
grant execute on function public.team_birthdays(uuid, int) to authenticated;

-- aviso de aniversário enviado (um por aniversariante por dia)
create table public.birthday_sent (
  user_id uuid not null references auth.users on delete cascade,
  day date not null,
  primary key (user_id, day)
);
alter table public.birthday_sent enable row level security;
revoke all on public.birthday_sent from anon, authenticated;
grant all on public.birthday_sent to service_role;

-- =============================================================== observação do culto (vai no fim da mensagem do WhatsApp)
alter table public.events add column if not exists message text not null default '';

create or replace function public.set_event_message(p_event uuid, p_message text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (is_event_minister(p_event) or is_leader(event_ministry(p_event))) then raise exception 'not allowed'; end if;
  update events set message = left(coalesce(p_message, ''), 2000) where id = p_event;
end $$;

revoke execute on function public.set_event_message(uuid, text) from public, anon;
grant execute on function public.set_event_message(uuid, text) to authenticated;
-- =============================================================== tom de cada ministro em cada música
create table if not exists public.minister_keys (
  song_id     uuid not null references public.songs on delete cascade,
  roster_id   uuid not null references public.roster on delete cascade,
  ministry_id uuid not null references public.ministries on delete cascade,
  key         text not null,
  updated_at  timestamptz not null default now(),
  primary key (song_id, roster_id)
);
alter table public.minister_keys enable row level security;
drop policy if exists minister_keys_select on public.minister_keys;
create policy minister_keys_select on public.minister_keys for select using (is_member(ministry_id));

-- grava (ou apaga, com tom vazio) o tom de um ministro: o líder grava de qualquer um; o ministro, o próprio
create or replace function public.set_minister_key(p_song uuid, p_roster uuid, p_key text)
returns void language plpgsql security definer set search_path = public as $$
declare m uuid;
begin
  select ministry_id into m from songs where id = p_song;
  if m is null or not exists (select 1 from roster where id = p_roster and ministry_id = m) then raise exception 'not found'; end if;
  if not (is_leader(m) or exists (select 1 from roster where id = p_roster and user_id = auth.uid())) then raise exception 'not allowed'; end if;
  if coalesce(btrim(p_key), '') = '' then
    delete from minister_keys where song_id = p_song and roster_id = p_roster;
  else
    insert into minister_keys (song_id, roster_id, ministry_id, key) values (p_song, p_roster, m, left(btrim(p_key), 8))
    on conflict (song_id, roster_id) do update set key = excluded.key, updated_at = now();
  end if;
end $$;
revoke execute on function public.set_minister_key(uuid, uuid, text) from public, anon;
grant execute on function public.set_minister_key(uuid, uuid, text) to authenticated;
