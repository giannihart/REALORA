-- Intake Agent: add intake_summary proposal kind.
-- Task and comms_draft kinds are reused for chase items and first-response drafts.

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
      'intake_summary'
    )
  );

comment on table public.agent_proposals is
  'Agent proposals (coordinator, compliance, offer analyst, intake). Generation never acts; AE review is the gate.';
