-- Afina · esquema de la nube (Supabase)
-- Pegar completo en Supabase > SQL Editor > New query > Run.
-- Se puede volver a ejecutar sin romper nada.

-- 1) Perfiles: uno por usuario, con su plan
create table if not exists public.perfiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nombre text,
  plan text not null default 'gratis',          -- gratis | pro | negocio
  creado timestamptz not null default now()
);

-- Crear el perfil automáticamente al registrarse
create or replace function public.nuevo_perfil() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.perfiles (id) values (new.id) on conflict do nothing;
  return new;
end $$;
drop trigger if exists al_registrarse on auth.users;
create trigger al_registrarse after insert on auth.users
  for each row execute function public.nuevo_perfil();

-- 2) Negocios (cafeterías) y sus miembros.
--    Un barista puede pertenecer a varias cafeterías.
create table if not exists public.negocios (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  dueno uuid not null default auth.uid() references auth.users(id) on delete cascade,
  creado timestamptz not null default now()
);
create table if not exists public.miembros (
  negocio_id uuid references public.negocios(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  rol text not null default 'barista',           -- dueno | barista
  primary key (negocio_id, user_id)
);

-- 3) Registros de calibración (cada entrada del Registro de la app)
create table if not exists public.registros (
  id uuid primary key,                            -- lo genera la app
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  negocio_id uuid references public.negocios(id) on delete set null,
  data jsonb not null,                            -- la entrada completa
  creado timestamptz not null default now(),
  actualizado timestamptz not null default now(),
  borrado boolean not null default false
);
-- La hora de cada cambio la pone el servidor (evita errores por relojes desfasados)
create or replace function public.marcar_actualizado() returns trigger
language plpgsql as $$ begin new.actualizado := clock_timestamp(); return new; end $$;
drop trigger if exists registros_actualizado on public.registros;
create trigger registros_actualizado before insert or update on public.registros
  for each row execute function public.marcar_actualizado();
create index if not exists registros_user_idx on public.registros(user_id, actualizado);
create index if not exists registros_negocio_idx on public.registros(negocio_id);

-- 4) Seguridad: cada quien ve lo suyo; el dueño ve lo de su negocio
alter table public.perfiles  enable row level security;
alter table public.negocios  enable row level security;
alter table public.miembros  enable row level security;
alter table public.registros enable row level security;

create or replace function public.es_dueno(n uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from negocios where id = n and dueno = auth.uid())
$$;
create or replace function public.es_miembro(n uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from miembros where negocio_id = n and user_id = auth.uid())
$$;

drop policy if exists "perfil propio" on public.perfiles;
create policy "perfil propio" on public.perfiles
  for select using (id = auth.uid());
drop policy if exists "editar nombre propio" on public.perfiles;
create policy "editar nombre propio" on public.perfiles
  for update using (id = auth.uid())
  with check (id = auth.uid() and plan = (select plan from public.perfiles where id = auth.uid()));
  -- el plan solo lo cambia el sistema de pagos (service_role), nunca la app

drop policy if exists "ver negocios" on public.negocios;
create policy "ver negocios" on public.negocios
  for select using (dueno = auth.uid() or public.es_miembro(id));
drop policy if exists "crear negocio" on public.negocios;
create policy "crear negocio" on public.negocios
  for insert with check (dueno = auth.uid());
drop policy if exists "editar negocio" on public.negocios;
create policy "editar negocio" on public.negocios
  for update using (dueno = auth.uid());

drop policy if exists "ver miembros" on public.miembros;
create policy "ver miembros" on public.miembros
  for select using (user_id = auth.uid() or public.es_dueno(negocio_id));
drop policy if exists "dueno gestiona miembros" on public.miembros;
create policy "dueno gestiona miembros" on public.miembros
  for all using (public.es_dueno(negocio_id)) with check (public.es_dueno(negocio_id));

drop policy if exists "ver registros" on public.registros;
create policy "ver registros" on public.registros
  for select using (user_id = auth.uid() or (negocio_id is not null and public.es_dueno(negocio_id)));
drop policy if exists "crear registros" on public.registros;
create policy "crear registros" on public.registros
  for insert with check (user_id = auth.uid() and (negocio_id is null or public.es_miembro(negocio_id) or public.es_dueno(negocio_id)));
drop policy if exists "editar registros" on public.registros;
create policy "editar registros" on public.registros
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 5) Permisos para usuarios con sesión iniciada (la seguridad por fila sigue aplicando)
grant usage on schema public to authenticated;
grant select, insert, update on public.registros, public.negocios, public.perfiles to authenticated;
grant select, insert, update, delete on public.miembros to authenticated;
grant execute on function public.es_dueno(uuid), public.es_miembro(uuid) to authenticated;
