-- Plak dit hele bestand in Supabase > SQL Editor > Run. Nog een keer uitvoeren kan geen kwaad.
create table if not exists public.meldingen (
  id bigint generated always as identity primary key,
  tijd timestamptz not null default now(),
  stand text not null check (stand in ('droog','vochtig','nat')),
  apparaat uuid not null,
  voorspeld text,          -- wat het model zelf dacht
  weer jsonb               -- het weer van de 72 uur ervoor
);
create index if not exists meldingen_tijd on public.meldingen (tijd desc);
create table if not exists public.radar (tijd timestamptz primary key, mm real not null);
create table if not exists public.nowcast (id int primary key default 1 check (id = 1), gemaakt timestamptz not null, mm real[] not null);
-- Wat de radar tegelijk boven Schiphol zag. Mat het station daar wél regen, dan mist de radar motregen.
alter table public.radar add column if not exists schiphol real;
-- Weerstation Schiphol, elke tien minuten. tijd = einde van de tien minuten, mm = regen in die tien minuten.
create table if not exists public.station (
  tijd timestamptz primary key, mm real not null, duur real,
  t real, dauw real, rv real, wind real, straling real, wolk real
);
create table if not exists public.webcams (tijd timestamptz not null, cam text not null, kans_nat real not null, primary key (tijd, cam));
create table if not exists public.model (
  id bigint generated always as identity primary key, tijd timestamptz not null default now(),
  params jsonb not null, webcam jsonb not null, aantal int not null default 0, uitleg text
);

-- Niemand kan rechtstreeks bij de tabellen. Bezoekers gebruiken alleen de drie functies hieronder.
alter table public.meldingen enable row level security;
alter table public.radar enable row level security;
alter table public.nowcast enable row level security;
alter table public.station enable row level security;
alter table public.webcams enable row level security;
alter table public.model enable row level security;
revoke all on public.meldingen, public.radar, public.nowcast, public.station, public.webcams, public.model from anon, authenticated;
grant all on public.meldingen, public.radar, public.nowcast, public.station, public.webcams, public.model to service_role;

create or replace function public.meld(p_stand text, p_apparaat uuid) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v bigint;
begin
  if p_stand is null or p_stand not in ('droog','vochtig','nat') or p_apparaat is null then raise exception 'ongeldige melding'; end if;
  perform pg_advisory_xact_lock(hashtext(p_apparaat::text));
  -- Binnen een half uur opnieuw tikken vervangt je vorige melding.
  update public.meldingen set stand = p_stand, tijd = now()
   where id = (select id from public.meldingen where apparaat = p_apparaat and tijd > now() - interval '30 minutes' order by tijd desc limit 1)
   returning id into v;
  if v is not null then return v; end if;
  if (select count(*) from public.meldingen where apparaat = p_apparaat and tijd > now() - interval '1 day') >= 10
     or (select count(*) from public.meldingen where tijd > now() - interval '1 hour') >= 100 then
    raise exception 'te veel meldingen';
  end if;
  insert into public.meldingen (stand, apparaat) values (p_stand, p_apparaat) returning id into v;
  return v;
end $$;

create or replace function public.wis(p_id bigint, p_apparaat uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.meldingen where id = p_id and apparaat = p_apparaat and tijd > now() - interval '1 hour';
$$;

create or replace function public.stand_nu() returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'radar', (select coalesce(json_agg(x), '[]'::json) from (
        select extract(epoch from date_trunc('hour', tijd - interval '5 minutes') + interval '1 hour')::bigint as t,
               round(sum(mm)::numeric, 2) as mm, count(*) as n, round(sum(schiphol)::numeric, 2) as s, count(schiphol) as sn
          from public.radar where tijd > now() - interval '5 days' group by 1 order by 1) x),
    'station', (select coalesce(json_agg(x), '[]'::json) from (
        select extract(epoch from date_trunc('hour', tijd - interval '10 minutes') + interval '1 hour')::bigint as t, count(*) as n,
               round(sum(mm)::numeric, 3) as mm, round(avg(t)::numeric, 1) as "T", round(avg(dauw)::numeric, 1) as dauw, round(avg(rv)::numeric) as rv,
               round(avg(wind)::numeric, 1) as wind, round(avg(straling)::numeric) as straling, round(avg(wolk)::numeric) as wolk
          from public.station where tijd > now() - interval '5 days' group by 1 order by 1) x),
    'regent', (select coalesce(max(mm), 0) > 0 from public.radar where tijd > now() - interval '15 minutes'),
    'nowcast', (select json_build_object('t', extract(epoch from gemaakt)::bigint, 'mm', mm) from public.nowcast where id = 1),
    'webcam', (select json_build_object('t', extract(epoch from max(tijd))::bigint, 'kans', percentile_cont(0.5) within group (order by kans_nat), 'n', count(*))
                 from public.webcams where tijd > now() - interval '90 minutes' having count(*) > 0),
    'meldingen', (select coalesce(json_agg(json_build_object('t', floor(extract(epoch from tijd))::bigint, 'stand', stand, 'wie', left(md5(apparaat::text), 8)) order by tijd), '[]'::json)
                    from (select * from public.meldingen where tijd > now() - interval '12 hours' order by tijd desc limit 60) m),
    'model', (select json_build_object('params', params, 'webcam', webcam) from public.model order by id desc limit 1)
  );
$$;
revoke all on function public.meld(text, uuid), public.wis(bigint, uuid), public.stand_nu() from public;
grant execute on function public.meld(text, uuid), public.wis(bigint, uuid), public.stand_nu() to anon, authenticated, service_role;

-- Les nummer één: de meting van 23 december 2026 om 11:00.
insert into public.meldingen (tijd, stand, apparaat)
select '2026-12-23 11:00+01', 'nat', '00000000-0000-4000-8000-000000000001'
 where not exists (select 1 from public.meldingen where apparaat = '00000000-0000-4000-8000-000000000001');

-- Bij de eerste meldingen hoorde nog weer zonder echte metingen. Het leren zoekt het vannacht opnieuw op, nu met Schiphol en radar.
update public.meldingen set weer = null, voorspeld = null where tijd < '2026-12-25' and tijd > now() - interval '10 days';
