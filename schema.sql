-- =============================================================
-- Cyclus check-in – database (Supabase / Postgres)
-- Plak dit volledige bestand in Supabase > SQL Editor > New query > Run
-- Veilig om opnieuw te draaien.
-- =============================================================

-- 1. Profiel: basisgegevens per gebruiker -----------------------
create table if not exists public.profiles (
  user_id            uuid primary key references auth.users(id) on delete cascade,
  display_name       text,
  last_period_start  date,              -- eerste dag van de laatste menstruatie (bij start)
  avg_cycle_length   int default 28 check (avg_cycle_length between 15 and 60),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- 2. Toestemming: wanneer en voor welke versie ---------------------
create table if not exists public.consents (
  id               bigint generated always as identity primary key,
  user_id          uuid not null references auth.users(id) on delete cascade,
  consent_version  text not null,
  given_at         timestamptz not null default now(),
  withdrawn_at     timestamptz
);

-- 3. Dagelijkse check-in --------------------------------------------
create table if not exists public.checkins (
  id                   bigint generated always as identity primary key,
  user_id              uuid not null references auth.users(id) on delete cascade,
  date                 date not null,                         -- de dag waar de check-in over gaat
  energy               int  check (energy between 0 and 100), -- schuifbalk 0-100
  mood                 int  check (mood between 1 and 5),     -- 1 = heel slecht, 5 = heel goed
  sleep_quality        int  check (sleep_quality between 1 and 5),
  period               boolean default false,                 -- menstruatie vandaag? (leeg = overgeslagen)
  flow                 text check (flow in ('licht','normaal','zwaar')),
  symptoms             text[] not null default '{}',
  work_today           text check (work_today in ('niet_gewerkt','ging_goed','moest_pauzeren','moest_stoppen')),
  journal              text,
  yesterday_check      text check (yesterday_check in ('klopt','klopt_niet')), -- 'voel je je net als gisteren?'
  cycle_day            int,                                   -- berekend door de app op het moment van invullen
  duration_seconds     int,                                   -- hoe lang het invullen duurde (onderzoek)
  notes                jsonb not null default '{}'::jsonb,    -- vrije tekst per vraag, bijv. {"energy":"..."}
  skipped              text[] not null default '{}',          -- overgeslagen vragen
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (user_id, date)
);

-- 4. Wearable-data (voor later: Apple Watch via HealthKit) ----------
create table if not exists public.wearable_data (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references auth.users(id) on delete cascade,
  metric       text not null,          -- bijv. 'heart_rate', 'wrist_temperature', 'hrv', 'sleep'
  value        double precision,        -- leeg laten bij ontbrekende meting, NOOIT 0 invullen
  unit         text,                    -- bijv. 'bpm', 'degC_delta', 'ms'
  measured_at  timestamptz not null,    -- wanneer gemeten
  received_at  timestamptz not null default now(), -- wanneer in de app binnengekomen
  source       text                     -- bijv. 'apple_watch_series_12', later 'eigen_sieraad'
);
create index if not exists wearable_user_time on public.wearable_data (user_id, measured_at);
create index if not exists consents_user on public.consents (user_id);

-- updated_at automatisch bijwerken ---------------------------------
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$ begin new.updated_at = now(); return new; end $$;

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

drop trigger if exists checkins_touch on public.checkins;
create trigger checkins_touch before update on public.checkins
  for each row execute function public.touch_updated_at();

-- =============================================================
-- ROW LEVEL SECURITY: iedereen ziet en wijzigt ALLEEN haar eigen data
-- =============================================================
alter table public.profiles      enable row level security;
alter table public.consents      enable row level security;
alter table public.checkins      enable row level security;
alter table public.wearable_data enable row level security;

do $$
declare t text;
begin
  foreach t in array array['profiles','consents','checkins','wearable_data'] loop
    execute format('drop policy if exists "eigen data lezen" on public.%I', t);
    execute format('drop policy if exists "eigen data toevoegen" on public.%I', t);
    execute format('drop policy if exists "eigen data wijzigen" on public.%I', t);
    execute format('drop policy if exists "eigen data verwijderen" on public.%I', t);

    execute format('create policy "eigen data lezen" on public.%I for select to authenticated using ((select auth.uid()) = user_id)', t);
    execute format('create policy "eigen data toevoegen" on public.%I for insert to authenticated with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "eigen data wijzigen" on public.%I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "eigen data verwijderen" on public.%I for delete to authenticated using ((select auth.uid()) = user_id)', t);
  end loop;
end $$;

-- Niet-ingelogde bezoekers krijgen nergens toegang
revoke all on public.profiles, public.consents, public.checkins, public.wearable_data from anon;
grant select, insert, update, delete on public.profiles, public.consents, public.checkins, public.wearable_data to authenticated;

-- 5. Berichtentest (feedback Robin): zelfde voorspelling in 4 tonen ----------
create table if not exists public.message_ratings (
  id               bigint generated always as identity primary key,
  user_id          uuid not null references auth.users(id) on delete cascade,
  checkin_date     date not null,
  scenario         text not null,
  shown_order      text[] not null,          -- volgorde waarin de 4 tonen getoond werden
  favorite_tone    text,                     -- eerlijk_direct | eerlijk_zacht | luchtig | positief_gedraaid
  least_tone       text,                     -- idem, of 'geen'
  reason           text,
  duration_seconds int,
  created_at       timestamptz not null default now(),
  unique (user_id, checkin_date)
);
alter table public.message_ratings enable row level security;
drop policy if exists "eigen data lezen" on public.message_ratings;
drop policy if exists "eigen data toevoegen" on public.message_ratings;
drop policy if exists "eigen data wijzigen" on public.message_ratings;
drop policy if exists "eigen data verwijderen" on public.message_ratings;
create policy "eigen data lezen" on public.message_ratings for select to authenticated using ((select auth.uid()) = user_id);
create policy "eigen data toevoegen" on public.message_ratings for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "eigen data wijzigen" on public.message_ratings for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "eigen data verwijderen" on public.message_ratings for delete to authenticated using ((select auth.uid()) = user_id);
revoke all on public.message_ratings from anon;
grant select, insert, update, delete on public.message_ratings to authenticated;

-- 7. Chat met Luna + klachten die via de chat zijn toegevoegd (dec 2026) --------
create table if not exists public.chat_messages (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references auth.users(id) on delete cascade,
  role         text not null check (role in ('user','luna')),
  content      text not null,
  source       text check (source in ('ai','ingebouwd')),   -- antwoord van AI of van de ingebouwde regels
  symptoms     text[] not null default '{}',                  -- klachten die Luna in het bericht herkende
  created_at   timestamptz not null default now()
);
create index if not exists chat_user_time on public.chat_messages (user_id, created_at);

create table if not exists public.symptom_logs (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references auth.users(id) on delete cascade,
  date         date not null,
  symptom      text not null,
  source       text not null default 'chat',
  created_at   timestamptz not null default now(),
  unique (user_id, date, symptom)
);

do $$
declare t text;
begin
  foreach t in array array['chat_messages','symptom_logs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "eigen data lezen" on public.%I', t);
    execute format('drop policy if exists "eigen data toevoegen" on public.%I', t);
    execute format('drop policy if exists "eigen data wijzigen" on public.%I', t);
    execute format('drop policy if exists "eigen data verwijderen" on public.%I', t);
    execute format('create policy "eigen data lezen" on public.%I for select to authenticated using ((select auth.uid()) = user_id)', t);
    execute format('create policy "eigen data toevoegen" on public.%I for insert to authenticated with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "eigen data wijzigen" on public.%I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "eigen data verwijderen" on public.%I for delete to authenticated using ((select auth.uid()) = user_id)', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- 8. Herinneringen (web push) + planning-logboek (dec 2026) -----------------------
-- Agenda-titels worden NIET opgeslagen: die blijven op de telefoon (localStorage).
alter table public.profiles
  add column if not exists reminder_on boolean not null default false,
  add column if not exists reminder_time text not null default '21:00' check (reminder_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  add column if not exists low_energy_mode text not null default 'auto' check (low_energy_mode in ('auto','aan','uit'));
create table if not exists public.push_subscriptions (id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade, endpoint text not null unique, p256dh text not null, auth text not null,
  user_agent text, created_at timestamptz not null default now(), last_ok_at timestamptz);
create table if not exists public.notification_log (id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade, sent_at timestamptz not null default now(),
  kind text not null check (kind in ('dagelijks','terugkom','laatste','test')), low_energy boolean not null default false, status int, opened_at timestamptz);
create table if not exists public.planning_events (id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade, created_at timestamptz not null default now(),
  item_date date, category text, forecast int, phase text,
  action text not null check (action in ('agenda_gekoppeld','voorstel_getoond','verplaatst','genegeerd','categorie_aangepast','taak_toegevoegd','export','voorstel_geaccepteerd','rustblok_toegevoegd','taak_afgerond')));
-- (zelfde RLS-lus als hierboven voor push_subscriptions, notification_log, planning_events)

-- Geheimen (VAPID-sleutel, cron-geheim) staan in Supabase Vault, alleen leesbaar voor de server:
create or replace function public.luna_geheim(naam text) returns text language sql security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = naam limit 1 $$;
revoke all on function public.luna_geheim(text) from public, anon, authenticated;
grant execute on function public.luna_geheim(text) to service_role;
-- Elk uur (minuut 1) roept pg_cron de functie luna-herinneringen aan:
-- select cron.schedule('luna-herinneringen-elk-uur', '1 * * * *', $$ select net.http_post(url := '.../functions/v1/luna-herinneringen',
--   headers := jsonb_build_object('Content-Type','application/json','x-cron-secret', public.luna_geheim('luna_cron_secret')), body := '{}'::jsonb) $$);

-- 9. Rustmomenten ("ik ga rusten" → taak vastleggen → agent → debrief), dec 2026 ----------
-- De taaktekst zelf blijft op de telefoon; hier alleen duur, energie ervoor/erna en uitkomst.
create table if not exists public.rest_sessions (id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade, started_at timestamptz not null default now(),
  planned_minutes int not null check (planned_minutes between 1 and 120), ends_at timestamptz not null, ended_at timestamptz,
  energy_before int check (energy_before between 0 and 100), energy_after int check (energy_after between 0 and 100),
  task_captured boolean not null default false, task_category text, beginnetje_bron text check (beginnetje_bron in ('ai','ingebouwd')),
  outcome text check (outcome in ('verder','later','gestopt')), notified_at timestamptz);
-- RLS zoals hierboven. pg_cron 'luna-rust-elke-minuut' stuurt een melding als een rustmoment voorbij is.

-- 10. Luna op je laptop (Chrome-extensie), dec 2026 -------------------------------
alter table public.rest_sessions add column if not exists bron text not null default 'telefoon' check (bron in ('telefoon','laptop'));
alter table public.rest_sessions add column if not exists tekst_gedeeld text check (tekst_gedeeld in ('geen','geplakt','bestand','selectie'));
alter table public.rest_sessions add column if not exists tabs_vastgehouden int;
-- live-signaal: alleen minuten en wat iemand met een seintje deed (geen sites, titels of tekst)
create table if not exists public.laptop_events (id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade, created_at timestamptz not null default now(),
  kind text not null check (kind in ('seintje','seintje_rust','seintje_later','seintje_weg','pauze')), active_minutes int);

-- 11. Ochtendvraag over je energie (16 dec 2026) -----------------------------------
-- 's Ochtends: "Klopt mijn gok voor vandaag?" met Klopt / Anders. Klopt kan vanuit de melding zelf
-- (eenmalige code per melding), Anders opent een klein scherm met 4 keuzes.
alter table public.profiles
  add column if not exists morning_on boolean not null default false,
  add column if not exists morning_time text not null default '08:00' check (morning_time ~ '^[0-2][0-9]:[0-5][0-9]$');
alter table public.notification_log drop constraint if exists notification_log_kind_check;
alter table public.notification_log add constraint notification_log_kind_check
  check (kind in ('dagelijks','terugkom','laatste','test','rust','ochtend','aanvullen'));
alter table public.notification_log
  add column if not exists predicted_energy int check (predicted_energy between 0 and 100),   -- de gok van Luna
  add column if not exists answer text check (answer in ('klopt','anders')),                  -- leeg = genegeerd
  add column if not exists answered_energy int check (answered_energy between 0 and 100),
  add column if not exists answered_at timestamptz,
  add column if not exists answer_token text;                                                 -- eenmalig, wordt gewist na antwoord
-- waar komt de energie vandaan? (volledige check-in of de ochtendvraag)
alter table public.checkins
  add column if not exists energy_source text check (energy_source in ('checkin','ochtend_klopt','ochtend_anders'));

-- 12. AI-gebruik per testpersoon en suggesties na de pauze (16 dec 2026) --------------
-- Iedereen heeft een eigen agent (eigen context en data), maar alle testpersonen delen 1 API-sleutel.
-- Daglimiet per persoon (luna-chat: 30 chatberichten, 10 beginnetjes) en tokens bijhouden voor de kosten.
create table if not exists public.ai_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('chat','beginnetje')),
  calls int not null default 0,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  primary key (user_id, day, kind)
);
alter table public.ai_usage enable row level security;
create policy "eigen ai-gebruik lezen" on public.ai_usage for select to authenticated using ((select auth.uid()) = user_id);
-- luna_ai_tel(user, soort, max, ...): telt op en geeft false boven de daglimiet. Alleen de server mag hem aanroepen.
alter table public.rest_sessions
  add column if not exists suggesties_ok smallint,
  add column if not exists suggesties_weg smallint,
  add column if not exists suggesties_genegeerd smallint;

-- 13. Apple Watch: slaap en gezondheid per nacht (24 dec 2026) ------------------------
-- Komt binnen via een Opdracht (Shortcuts) op de iPhone en de serverfunctie luna-wearable,
-- met een persoonlijke koppelcode. Alleen de hash van de code staat in de database.
create table if not exists public.sleep_nights (
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,                       -- de dag waarop je wakker werd
  bedtime timestamptz, waketime timestamptz,
  total_min int, deep_min int, rem_min int, core_min int, awake_min int, interruptions int,
  luna_score int check (luna_score between 0 and 100),       -- door Luna berekend
  luna_parts jsonb not null default '{}'::jsonb,              -- duur / bedtijd / onderbrekingen
  apple_score int check (apple_score between 0 and 100),     -- zelf overgetypt van het horloge
  wrist_temp double precision, hrv_ms double precision, rhr_bpm double precision,
  source text not null default 'apple_watch',
  received_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, date)
);
alter table public.sleep_nights enable row level security;
create policy "eigen nachten lezen" on public.sleep_nights for select to authenticated using ((select auth.uid()) = user_id);
create policy "eigen nachten aanpassen" on public.sleep_nights for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "eigen nachten toevoegen" on public.sleep_nights for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "eigen nachten verwijderen" on public.sleep_nights for delete to authenticated using ((select auth.uid()) = user_id);
create table if not exists public.wearable_keys (
  user_id uuid primary key references auth.users(id) on delete cascade,
  key_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
alter table public.wearable_keys enable row level security;
create policy "eigen koppeling zien" on public.wearable_keys for select to authenticated using ((select auth.uid()) = user_id);
create policy "eigen koppeling verwijderen" on public.wearable_keys for delete to authenticated using ((select auth.uid()) = user_id);
