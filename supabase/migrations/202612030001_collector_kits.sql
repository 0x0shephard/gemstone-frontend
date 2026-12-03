-- Collector kits: a gift box for one specific stone, claimed with a secret code.
--
-- A kit is a promo campaign of kind 'kit' with a claim limit of one and one
-- pooled token. Unlike a public promo code (FIRST100), a kit's code is printed
-- under a scratch panel and works as a bearer secret, so only its SHA-256 hash
-- is stored. Claiming reuses assign_promo_token and v1-gift-claim unchanged.

alter table public.promo_campaigns
  add column if not exists kind text not null default 'promo',
  add column if not exists code_hash text;

alter table public.promo_campaigns alter column code drop not null;

alter table public.promo_campaigns drop constraint if exists promo_campaigns_kind_check;
alter table public.promo_campaigns
  add constraint promo_campaigns_kind_check check (
    (kind = 'promo' and code is not null and code_hash is null)
    or (kind = 'kit' and code is null and code_hash ~ '^[0-9a-f]{64}$' and max_claims = 1)
  );

create unique index if not exists promo_campaigns_code_hash
  on public.promo_campaigns (deployment_id, code_hash)
  where code_hash is not null;
