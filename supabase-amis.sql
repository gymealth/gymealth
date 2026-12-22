-- Gymealth : la confidentialité entre amis et leurs notifications.
-- À coller dans Supabase > SQL Editor > New query, puis « Run ». On peut le relancer sans risque.

-- 1. Qui peut écrire quoi : on ajoute l'annuaire (seulement son code et son prénom, pour être retrouvé par son code).
create or replace function public.gym_ecriture(p text, i text) returns boolean
  language sql stable as $$
    select case
      when public.gym_prive(p) then public.gym_a_moi(p)
      when p in ('classement', 'bravos', 'annuaire') then i = auth.uid()::text
      else p = 'salles' or p like 'rdv/%' or p like 'foyer/%'
    end $$;

-- 2. Qui peut lire : la fiche (photo, chiffres, séances) et les réactions, seulement soi-même et les amis qu'on a acceptés.
create or replace function public.gym_peut_lire(p text, i text, d jsonb) returns boolean
  language sql stable as $$
    select case
      when public.gym_prive(p) then public.gym_a_moi(p)
      when p in ('classement', 'bravos') then i = auth.uid()::text or coalesce(d->'lecteurs', '[]'::jsonb) ? auth.uid()::text
      else true
    end $$;
drop policy if exists "gym lire" on public.docs;
create policy "gym lire" on public.docs for select to authenticated using (public.gym_peut_lire(path, id, data));

drop policy if exists "gym supprimer" on public.docs;
create policy "gym supprimer" on public.docs for delete to authenticated
  using (case when public.gym_prive(path) then public.gym_a_moi(path)
              when path in ('classement', 'bravos', 'annuaire') then id = auth.uid()::text
              else owner = auth.uid() end);

-- 3. Les notifications entre amis : on peut les couper dans Réglages, et un petit journal limite les envois.
alter table public.gym_push add column if not exists amis boolean not null default true;
create table if not exists public.gym_push_envois (
  de uuid not null references auth.users (id) on delete cascade,
  pour uuid not null,
  cle text not null,
  t timestamptz not null default now()
);
create index if not exists gym_push_envois_idx on public.gym_push_envois (de, t);
alter table public.gym_push_envois enable row level security;
grant all on public.gym_push_envois to service_role;
