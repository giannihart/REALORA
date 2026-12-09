-- Offer Analyst Agent: add offer_analysis proposal kind and a seller-surface
-- attach point for the approved cross-offer comparison narrative.

alter table public.agent_proposals
  drop constraint if exists agent_proposals_kind_check;

alter table public.agent_proposals
  add constraint agent_proposals_kind_check
  check (kind in ('task', 'comms_draft', 'risk_flag', 'compliance_flag', 'offer_analysis'));

alter table public.deals
  add column if not exists offer_comparison_ai_note text;

comment on column public.deals.offer_comparison_ai_note is
  'AE-approved cross-offer narrative shown on the seller Offers surface.';
