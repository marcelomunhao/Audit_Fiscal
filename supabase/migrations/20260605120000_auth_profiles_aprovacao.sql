-- Perfis de usuários com fluxo de aprovação por administrador
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  nome text,
  role text not null default 'user' check (role in ('admin', 'user')),
  status text not null default 'pendente' check (status in ('pendente', 'aprovado', 'rejeitado')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- Trigger: cria perfil automaticamente no signup.
-- Admins fixos: ti@central-rnc.com.br e marcelo@central-rnc.com.br (entram aprovados).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _email text := lower(new.email);
  _is_admin boolean := _email in ('ti@central-rnc.com.br', 'marcelo@central-rnc.com.br');
begin
  insert into public.profiles (id, email, nome, role, status)
  values (
    new.id,
    _email,
    nullif(new.raw_user_meta_data->>'nome', ''),
    case when _is_admin then 'admin' else 'user' end,
    case when _is_admin then 'aprovado' else 'pendente' end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Mantém updated_at
create or replace function public.tg_profiles_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger tg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.tg_profiles_updated_at();

-- Checagem de admin (security definer para uso em policies sem recursão)
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin' and status = 'aprovado'
  );
$$;

revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- Policies
create policy "select_proprio_perfil" on public.profiles
  for select to authenticated using (id = auth.uid());

create policy "admin_select_todos" on public.profiles
  for select to authenticated using (public.is_admin());

create policy "admin_update_todos" on public.profiles
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "service_role_all" on public.profiles
  for all to service_role using (true) with check (true);

-- Backfill: usuários existentes ficam aprovados; admins fixos recebem role admin
insert into public.profiles (id, email, nome, role, status)
select
  u.id,
  lower(u.email),
  nullif(u.raw_user_meta_data->>'nome', ''),
  case when lower(u.email) in ('ti@central-rnc.com.br', 'marcelo@central-rnc.com.br') then 'admin' else 'user' end,
  'aprovado'
from auth.users u
on conflict (id) do nothing;
