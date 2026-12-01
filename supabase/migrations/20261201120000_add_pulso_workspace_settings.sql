begin;

-- Workspace-wide preferences that are not tasks, such as the time share wanted for each client:
-- { "clientTargets": { "<client name in lower case>": <weight 0–100>, ... }, "changedAt": <epoch ms> }
alter table public.pulso_workspaces
    add column settings jsonb not null default '{}'::jsonb
    constraint pulso_workspaces_settings_is_object check (jsonb_typeof(settings) = 'object');

commit;
