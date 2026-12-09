-- Broker Console Copilot: portfolio digest + per-approval decision briefs.
-- deal_id becomes nullable so a portfolio-level digest can live on the same rails
-- (NULL deal_id = portfolio scope). Decision briefs keep deal_id set.

alter table public.agent_proposals
  alter column deal_id drop not null;

alter table public.agent_proposals
  drop constraint if exists agent_proposals_kind_check;

alter table public.agent_proposals
  add constraint agent_proposals_kind_check
  check (
    kind in (
      'task',
      'comms_draft',
      'risk_flag',
      'compliance_flag',
      'offer_analysis',
      'intake_summary',
      'broker_digest',
      'broker_decision_brief'
    )
  );

-- Digest rows must be portfolio-scoped; briefs must be deal-scoped.
alter table public.agent_proposals
  drop constraint if exists agent_proposals_broker_scope_check;

alter table public.agent_proposals
  add constraint agent_proposals_broker_scope_check
  check (
    (kind = 'broker_digest' and deal_id is null)
    or (kind = 'broker_decision_brief' and deal_id is not null)
    or (kind not in ('broker_digest', 'broker_decision_brief') and deal_id is not null)
  );

create index if not exists agent_proposals_portfolio_idx
  on public.agent_proposals (kind, status, snapshot_hash)
  where deal_id is null;

comment on table public.agent_proposals is
  'Agent proposals (coordinator, compliance, offer, intake, broker copilot). Generation never acts; staff review is the gate. deal_id NULL only for broker_digest.';
