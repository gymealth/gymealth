-- Gymealth : les retours « Un souci ? » envoyés depuis l'appli.
-- À coller une seule fois dans Supabase > SQL Editor > New query, puis « Run ».
-- Tout le monde peut ENVOYER un retour, personne ne peut les LIRE depuis l'appli :
-- tu les lis dans Supabase > Table Editor > gym_retours.
create table if not exists public.gym_retours (
  id bigint generated always as identity primary key,
  cree timestamptz not null default now(),
  texte text not null check (char_length(texte) between 1 and 2000),
  ecran text check (char_length(ecran) <= 80),
  appareil text check (char_length(appareil) <= 300),
  version text check (char_length(version) <= 40),
  image text check (char_length(image) <= 400000),
  auteur uuid default auth.uid()
);
alter table public.gym_retours enable row level security;
grant insert on public.gym_retours to anon, authenticated;
drop policy if exists "gym retours envoyer" on public.gym_retours;
create policy "gym retours envoyer" on public.gym_retours for insert to anon, authenticated with check (true);
