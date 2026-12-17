create table public.registros (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  seccion text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false
);
alter table public.registros enable row level security;
create policy "solo mis datos" on public.registros for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create index on public.registros (user_id, updated_at);
grant select, insert, update, delete on public.registros to authenticated;

-- Resúmenes semanales con IA
create table public.resumenes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  desde date not null,
  hasta date not null,
  texto text not null,
  datos jsonb,
  creado timestamptz not null default now()
);
alter table public.resumenes enable row level security;
create policy "solo mis resumenes" on public.resumenes for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, delete on public.resumenes to authenticated;
create index on public.resumenes (user_id, creado desc);

-- ── Seguridad: solo los correos de esta lista pueden usar la app ──
create table if not exists public.permitidos (
  email text primary key check (email = lower(email)),
  nota text,
  creado timestamptz not null default now()
);
alter table public.permitidos enable row level security;  -- sin políticas: nadie la lee desde la app
revoke all on public.permitidos from anon, authenticated;

-- ¿El usuario de la sesión está en la lista?
create or replace function public.es_permitido()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.permitidos p
                 where p.email = lower(coalesce(auth.jwt()->>'email', '')));
$$;
revoke execute on function public.es_permitido() from public, anon;
grant execute on function public.es_permitido() to authenticated;

-- Las reglas de acceso ahora exigen ser dueño del dato Y estar en la lista
drop policy if exists "solo mis datos" on public.registros;
create policy "solo mis datos" on public.registros for all to authenticated
  using (auth.uid() = user_id and public.es_permitido())
  with check (auth.uid() = user_id and public.es_permitido());
drop policy if exists "solo mis resumenes" on public.resumenes;
create policy "solo mis resumenes" on public.resumenes for all to authenticated
  using (auth.uid() = user_id and public.es_permitido())
  with check (auth.uid() = user_id and public.es_permitido());

-- Hook "Before User Created": rechaza crear cualquier usuario que no esté en la lista
create or replace function public.hook_solo_permitidos(event jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.permitidos p
             where p.email = lower(coalesce(event->'user'->>'email', ''))) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403, 'message', 'Este correo no está autorizado para usar MisFinanzas.'));
end;
$$;
revoke execute on function public.hook_solo_permitidos(jsonb) from public, anon, authenticated;
grant execute on function public.hook_solo_permitidos(jsonb) to supabase_auth_admin;

-- Agregar correos autorizados (en minúsculas):
-- insert into public.permitidos (email, nota) values ('correo@ejemplo.com', 'nombre');
