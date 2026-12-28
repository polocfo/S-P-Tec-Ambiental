-- =====================================================================
--  Sistema de Parecer Técnico Ambiental — configuração do Supabase
--  Cole este arquivo inteiro em: Supabase > SQL Editor > New query > Run
--  É seguro executar mais de uma vez (idempotente).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Tabelas
-- ---------------------------------------------------------------------

-- Um registro por parecer (Modelo I ou Modelo II).
-- Colunas de busca ficam em campos próprios; o formulário completo fica em "dados".
create table if not exists public.pareceres (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  modelo            smallint not null check (modelo in (1, 2)),
  numero_processo   text not null check (length(btrim(numero_processo)) > 0),
  requerente_nome   text,
  municipio         text,
  objeto_parecer    text,
  dados             jsonb not null default '{}'::jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists pareceres_user_modelo_idx
  on public.pareceres (user_id, modelo, updated_at desc);
create index if not exists pareceres_numero_idx
  on public.pareceres (user_id, numero_processo);

-- Relatório fotográfico (Modelo I): até 12 fotos por parecer.
-- O arquivo da imagem fica no Storage; aqui ficam o caminho e a legenda.
create table if not exists public.parecer_fotos (
  id          uuid primary key default gen_random_uuid(),
  parecer_id  uuid not null references public.pareceres (id) on delete cascade,
  slot        smallint not null check (slot between 1 and 12),
  path        text,
  legenda     text not null default '',
  largura     integer,
  altura      integer,
  updated_at  timestamptz not null default now(),
  unique (parecer_id, slot)
);

-- Mantém updated_at sempre correto, mesmo se o cliente não enviar.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_pareceres_updated on public.pareceres;
create trigger trg_pareceres_updated
  before update on public.pareceres
  for each row execute function public.set_updated_at();

drop trigger if exists trg_parecer_fotos_updated on public.parecer_fotos;
create trigger trg_parecer_fotos_updated
  before update on public.parecer_fotos
  for each row execute function public.set_updated_at();

-- Impede que um UPDATE troque o dono do registro.
create or replace function public.protect_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id is distinct from old.user_id then
    raise exception 'user_id não pode ser alterado';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_pareceres_owner on public.pareceres;
create trigger trg_pareceres_owner
  before update on public.pareceres
  for each row execute function public.protect_owner();

-- ---------------------------------------------------------------------
-- 2) Segurança em nível de linha (RLS)
--    Cada usuário enxerga e altera SOMENTE os próprios pareceres.
--    Visitantes sem login (anon) não têm acesso a nada.
-- ---------------------------------------------------------------------
alter table public.pareceres     enable row level security;
alter table public.parecer_fotos enable row level security;

revoke all on public.pareceres     from anon;
revoke all on public.parecer_fotos from anon;
grant select, insert, update, delete on public.pareceres     to authenticated;
grant select, insert, update, delete on public.parecer_fotos to authenticated;

drop policy if exists "pareceres_select_own" on public.pareceres;
drop policy if exists "pareceres_insert_own" on public.pareceres;
drop policy if exists "pareceres_update_own" on public.pareceres;
drop policy if exists "pareceres_delete_own" on public.pareceres;

create policy "pareceres_select_own" on public.pareceres
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy "pareceres_insert_own" on public.pareceres
  for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "pareceres_update_own" on public.pareceres
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "pareceres_delete_own" on public.pareceres
  for delete to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "fotos_select_own" on public.parecer_fotos;
drop policy if exists "fotos_insert_own" on public.parecer_fotos;
drop policy if exists "fotos_update_own" on public.parecer_fotos;
drop policy if exists "fotos_delete_own" on public.parecer_fotos;

create policy "fotos_select_own" on public.parecer_fotos
  for select to authenticated
  using (exists (select 1 from public.pareceres p
                 where p.id = parecer_id and p.user_id = (select auth.uid())));

create policy "fotos_insert_own" on public.parecer_fotos
  for insert to authenticated
  with check (exists (select 1 from public.pareceres p
                      where p.id = parecer_id and p.user_id = (select auth.uid())));

create policy "fotos_update_own" on public.parecer_fotos
  for update to authenticated
  using (exists (select 1 from public.pareceres p
                 where p.id = parecer_id and p.user_id = (select auth.uid())))
  with check (exists (select 1 from public.pareceres p
                      where p.id = parecer_id and p.user_id = (select auth.uid())));

create policy "fotos_delete_own" on public.parecer_fotos
  for delete to authenticated
  using (exists (select 1 from public.pareceres p
                 where p.id = parecer_id and p.user_id = (select auth.uid())));

-- ---------------------------------------------------------------------
-- 3) Storage: bucket PRIVADO para as fotos
--    Caminho dos arquivos: <id-do-usuario>/<id-do-parecer>/foto_<n>.jpg
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('parecer-fotos', 'parecer-fotos', false, 5242880, array['image/jpeg'])
on conflict (id) do update
  set public = false,
      file_size_limit = 5242880,
      allowed_mime_types = array['image/jpeg'];

drop policy if exists "fotos_storage_select_own" on storage.objects;
drop policy if exists "fotos_storage_insert_own" on storage.objects;
drop policy if exists "fotos_storage_update_own" on storage.objects;
drop policy if exists "fotos_storage_delete_own" on storage.objects;

create policy "fotos_storage_select_own" on storage.objects
  for select to authenticated
  using (bucket_id = 'parecer-fotos'
         and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "fotos_storage_insert_own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'parecer-fotos'
              and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "fotos_storage_update_own" on storage.objects
  for update to authenticated
  using (bucket_id = 'parecer-fotos'
         and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'parecer-fotos'
              and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "fotos_storage_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'parecer-fotos'
         and (storage.foldername(name))[1] = (select auth.uid())::text);
