-- Pre-offer financing uploads (PoF / pre-approval) are deal-less vault rows.
-- Snapshot already merges documents where uploader_id = me AND deal_id IS NULL.
-- Making deal_id nullable removes the need for a fake "Buyer prep workspace"
-- property/listing/deal, which collided on properties_address_line_zip_key.

alter table public.documents
  alter column deal_id drop not null;

comment on column public.documents.deal_id is
  'Nullable for pre-offer buyer financing docs (proof of funds / pre-approval) that live in the buyer prep vault before an offer attaches to a deal.';
