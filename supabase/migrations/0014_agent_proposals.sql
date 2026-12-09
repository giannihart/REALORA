-- Deal Coordinator Agent proposals (shadow / draft mode).
-- Separate from approvals: different lifecycle (proposed|accepted|edited|dismissed),
-- edited payload storage for ladder evidence, and no auto-execute on generate.

create table if not exists public.agent_proposals (
  id uuid primary key default gen_random_uuid(),
  deal_id uuid not null references public.deals (id) on delete cascade,
  kind text not null check (kind in ('task', 'comms_draft', 'risk_flag')),
  status text not null default 'proposed' check (status in (
    'proposed',
    'accepted',
    'edited',
    'dismissed'
  )),
  payload jsonb not null default '{}'::jsonb,
  edited_payload jsonb,
  snapshot_hash text not null,
  model_id text,
  prompt_version text not null,
  input_hash text,
  dismiss_reason text,
  created_by uuid references public.profiles (id),
  decided_by uuid references public.profiles (id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists agent_proposals_deal_idx
  on public.agent_proposals (deal_id, created_at desc);
create index if not exists agent_proposals_status_idx
  on public.agent_proposals (deal_id, status, kind);
create index if not exists agent_proposals_snapshot_idx
  on public.agent_proposals (deal_id, snapshot_hash, status);

comment on table public.agent_proposals is
  'Deal Coordinator shadow proposals. Generation never acts; AE accept/edit/dismiss is the gate.';

alter table public.agent_proposals enable row level security;

drop policy if exists agent_proposals_staff_select on public.agent_proposals;
create policy agent_proposals_staff_select on public.agent_proposals
  for select using (public.is_staff());

drop policy if exists agent_proposals_staff_insert on public.agent_proposals;
create policy agent_proposals_staff_insert on public.agent_proposals
  for insert with check (public.is_staff());

drop policy if exists agent_proposals_staff_update on public.agent_proposals;
create policy agent_proposals_staff_update on public.agent_proposals
  for update using (public.is_staff()) with check (public.is_staff());
