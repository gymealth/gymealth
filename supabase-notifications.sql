-- Gymealth : les notifications. À coller dans Supabase > SQL Editor > New query, puis « Run ».
-- (Après avoir créé la fonction gymealth-push.)

-- 1. Les abonnements des téléphones et leurs prochains rappels. Aucune règle d'accès : seule la fonction y touche.
create table if not exists public.gym_push (
  owner uuid primary key references auth.users (id) on delete cascade,
  sub jsonb not null,
  rappels jsonb not null default '[]'::jsonb,
  maj timestamptz not null default now()
);
alter table public.gym_push enable row level security;
create table if not exists public.gym_push_cles (id int primary key, pub text not null, priv text not null);
alter table public.gym_push_cles enable row level security;
-- La fonction (rôle service_role) doit pouvoir lire et écrire ces deux tables.
grant all on public.gym_push, public.gym_push_cles to service_role;

-- 2. Toutes les 5 minutes, Supabase demande à la fonction d'envoyer les rappels arrivés à l'heure.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule('gymealth-push') where exists (select 1 from cron.job where jobname = 'gymealth-push');
select cron.schedule('gymealth-push', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://ncdkqyobmmndpqghpctn.supabase.co/functions/v1/gymealth-push',
    headers := '{"Content-Type": "application/json", "apikey": "sb_publishable_IZmEz88_nFsg6C1KBuSLJw_G6wyGMkv"}'::jsonb,
    body := '{"action": "envoyer"}'::jsonb
  ) $$);

-- 3. Le classement : les bravos entre amis (chacun écrit seulement sa ligne).
create or replace function public.gym_ecriture(p text, i text) returns boolean
  language sql stable as $$
    select case
      when public.gym_prive(p) then public.gym_a_moi(p)
      when p in ('classement', 'bravos') then i = auth.uid()::text
      else p = 'salles' or p like 'rdv/%' or p like 'foyer/%'
    end $$;
drop policy if exists "gym supprimer" on public.docs;
create policy "gym supprimer" on public.docs for delete to authenticated
  using (case when public.gym_prive(path) then public.gym_a_moi(path)
              when path in ('classement', 'bravos') then id = auth.uid()::text
              else owner = auth.uid() end);
