-- Gymealth : la table des données et ses règles d'accès.
-- À coller une seule fois dans Supabase > SQL Editor > New query, puis « Run ».

create table if not exists public.docs (
  path text not null,
  id text not null,
  data jsonb not null default '{}'::jsonb,
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  updated_at timestamptz not null default now(),
  primary key (path, id)
);
create index if not exists docs_path_idx on public.docs (path);

alter table public.docs enable row level security;
grant select, insert, update, delete on public.docs to authenticated;

-- Les données privées de chacun : data/users/<son id>/...
create or replace function public.gym_prive(p text) returns boolean
  language sql immutable as $$ select p like 'data/users/%' $$;
create or replace function public.gym_a_moi(p text) returns boolean
  language sql stable as $$ select p = 'data/users/' || auth.uid()::text or p like 'data/users/' || auth.uid()::text || '/%' $$;
-- Ce qu'on a le droit d'écrire : ses données, sa ligne du classement, les salles, les rendez-vous à deux, les listes partagées.
create or replace function public.gym_ecriture(p text, i text) returns boolean
  language sql stable as $$
    select case
      when public.gym_prive(p) then public.gym_a_moi(p)
      when p in ('classement', 'bravos') then i = auth.uid()::text
      else p = 'salles' or p like 'rdv/%' or p like 'foyer/%'
    end $$;

drop policy if exists "gym lire" on public.docs;
drop policy if exists "gym creer" on public.docs;
drop policy if exists "gym modifier" on public.docs;
drop policy if exists "gym supprimer" on public.docs;

create policy "gym lire" on public.docs for select to authenticated
  using (case when public.gym_prive(path) then public.gym_a_moi(path) else true end);
create policy "gym creer" on public.docs for insert to authenticated
  with check (public.gym_ecriture(path, id) and owner = auth.uid());
create policy "gym modifier" on public.docs for update to authenticated
  using (public.gym_ecriture(path, id)) with check (public.gym_ecriture(path, id));
create policy "gym supprimer" on public.docs for delete to authenticated
  using (case when public.gym_prive(path) then public.gym_a_moi(path)
              when path in ('classement', 'bravos') then id = auth.uid()::text
              else owner = auth.uid() end);
