-- Public FAQ "Ask anything" cache + per-IP rate windows.
-- If this migration is not applied, faq-chat degrades to match-only / in-memory
-- guards and never errors the public box.

create table if not exists public.faq_chat_cache (
  id uuid primary key default gen_random_uuid(),
  question_hash text not null unique,
  question_normalized text not null,
  answer text not null,
  leg text not null check (leg in ('kb_match', 'llm', 'fallback')),
  created_at timestamptz not null default now()
);

create index if not exists faq_chat_cache_created_at_idx
  on public.faq_chat_cache (created_at desc);

create table if not exists public.faq_chat_rate (
  ip_hash text not null,
  window_kind text not null check (window_kind in ('minute', 'hour')),
  window_start timestamptz not null,
  hit_count int not null default 0,
  primary key (ip_hash, window_kind, window_start)
);

comment on table public.faq_chat_cache is
  'Normalized FAQ ask cache. Cache hits cost $0 and skip the model.';
comment on table public.faq_chat_rate is
  'Per-IP faq-chat rate windows (minute / hour).';
