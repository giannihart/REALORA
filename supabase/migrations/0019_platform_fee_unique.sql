-- One platform_fee ledger row per deal (closing fee mint is idempotent at the DB).
-- buyer_agent_fee remains optional and parallel; not constrained here.

create unique index if not exists money_events_one_platform_fee_per_deal
  on public.money_events (deal_id)
  where kind = 'platform_fee';

comment on index public.money_events_one_platform_fee_per_deal is
  'Prevents duplicate Realora 1% platform_fee rows if close is retried or state is forced back.';
