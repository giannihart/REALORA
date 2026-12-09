-- Compliance Flags Agent: extend agent_proposals for compliance_flag kind
-- and structured dismiss categories for per-rule precision.

alter table public.agent_proposals
  drop constraint if exists agent_proposals_kind_check;

alter table public.agent_proposals
  add constraint agent_proposals_kind_check
  check (kind in ('task', 'comms_draft', 'risk_flag', 'compliance_flag'));

alter table public.agent_proposals
  add column if not exists dismiss_category text
  check (
    dismiss_category is null
    or dismiss_category in ('false_positive', 'not_applicable', 'accepted_risk')
  );

comment on column public.agent_proposals.dismiss_category is
  'Compliance dismiss signal: false_positive | not_applicable | accepted_risk.';

comment on table public.agent_proposals is
  'Agent proposals (coordinator + compliance). Generation never acts; AE review is the gate.';
