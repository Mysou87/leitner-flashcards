-- Tests QCM en classe (ajouté le 2026-11-26)
-- À coller une fois dans Supabase > SQL Editor > New query, puis « Run ».
-- Le script peut être relancé sans danger.

-- 1. Les trois mauvaises réponses de chaque carte (tableau JSON de textes).
--    Une carte sans distracteurs ne tombe jamais dans un test.
alter table cards add column if not exists distractors jsonb;

-- 2. Les tests. Chaque test vise une liste d'élèves (résolue à partir des
--    groupes au moment de la création) : plusieurs profs peuvent ouvrir des
--    tests différents pour des classes différentes en même temps.
create table if not exists tests (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  deck_ids     uuid[] not null,
  student_ids  uuid[] not null,
  groupes      text[] not null default '{}',
  nb_questions int not null default 10,
  seuil        int not null default 80,          -- % pour réussir
  is_open      boolean not null default false,
  created_by   text,
  created_at   timestamptz not null default now()
);

-- 3. Une tentative par élève et par test (contrainte unique).
--    questions = [{ card_id, deck_id, front, options[4], correct, chosen }]
create table if not exists test_attempts (
  id           uuid primary key default gen_random_uuid(),
  test_id      uuid not null references tests(id) on delete cascade,
  student_id   uuid not null references students(id) on delete cascade,
  questions    jsonb not null,
  score        int,
  total        int,
  passed       boolean,
  started_at   timestamptz not null default now(),
  submitted_at timestamptz,
  unique (test_id, student_id)
);

-- 4. Même régime que le reste de l'app : accès anon complet.
alter table tests enable row level security;
alter table test_attempts enable row level security;

drop policy if exists "anon tout" on tests;
create policy "anon tout" on tests for all to anon using (true) with check (true);

drop policy if exists "anon tout" on test_attempts;
create policy "anon tout" on test_attempts for all to anon using (true) with check (true);
