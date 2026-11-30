begin;

create table public.pulso_workspaces (
    owner_id text primary key,
    revision bigint not null default 1 check (revision > 0),
    tasks jsonb not null default '{}'::jsonb check (jsonb_typeof(tasks) = 'object'),
    updated_at timestamptz not null default now()
);

alter table public.pulso_workspaces enable row level security;
revoke all on table public.pulso_workspaces from public, anon, authenticated;
grant select, insert, update on table public.pulso_workspaces to service_role;

commit;
