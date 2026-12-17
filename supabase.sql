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
