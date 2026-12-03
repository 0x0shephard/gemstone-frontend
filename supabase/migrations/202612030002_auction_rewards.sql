-- Auction Rewards: referral codes for auction winners (Louis's proposal, 30 Nov 2026).
--
-- A winner receives codes for each auction win (ladder in _shared/rewards.ts).
-- A buyer attaches one code to a gem they are bidding on; if they win it, the
-- buyer is owed the code's value as a rebate and the code's owner the same
-- value as credit. Digital Carat pays both by hand from the Safe and records
-- the transaction here. Nothing in this schema moves money.
--
-- Service role only: v1-rewards and v1-rewards-sweep are the sole readers and
-- writers.

create table if not exists public.referral_scan_state (
  deployment_id text primary key references public.protocol_deployments(id),
  scanned_through bigint not null,
  updated_at timestamptz not null default now()
);

-- One row per won auction (a gem settles to its winner once).
create table if not exists public.referral_wins (
  deployment_id text not null references public.protocol_deployments(id),
  gem_id numeric not null,
  winner_wallet text not null check (winner_wallet ~ '^0x[0-9a-f]{40}$'),
  win_number integer not null check (win_number > 0),
  codes_issued integer not null default 0,
  tx_hash text not null,
  block_number bigint not null,
  processed_at timestamptz not null default now(),
  primary key (deployment_id, gem_id)
);
create index if not exists referral_wins_winner on public.referral_wins (deployment_id, winner_wallet);

create table if not exists public.referral_codes (
  id uuid primary key default gen_random_uuid(),
  deployment_id text not null references public.protocol_deployments(id),
  code text not null check (code ~ '^DC-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{6}$'),
  owner_wallet text not null check (owner_wallet ~ '^0x[0-9a-f]{40}$'),
  value_usd integer not null check (value_usd in (10, 20)),
  issued_for_gem numeric not null,
  status text not null default 'available' check (status in ('available', 'reserved', 'redeemed')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (deployment_id, code)
);
create index if not exists referral_codes_owner on public.referral_codes (deployment_id, owner_wallet);

create table if not exists public.referral_redemptions (
  id uuid primary key default gen_random_uuid(),
  deployment_id text not null references public.protocol_deployments(id),
  code_id uuid not null references public.referral_codes(id),
  buyer_profile_id uuid not null references public.profiles(id),
  buyer_wallet text not null check (buyer_wallet ~ '^0x[0-9a-f]{40}$'),
  gem_id numeric not null,
  value_usd integer not null check (value_usd in (10, 20)),
  -- pending: attached to a bid; earned: the buyer won, payouts due; void: lost or removed.
  status text not null default 'pending' check (status in ('pending', 'earned', 'void')),
  settled_tx text,
  settled_at timestamptz,
  buyer_paid_tx text,
  buyer_paid_at timestamptz,
  owner_paid_tx text,
  owner_paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- A code backs at most one live purchase, and a buyer uses one code per gem.
create unique index if not exists referral_redemptions_live_code
  on public.referral_redemptions (code_id) where status in ('pending', 'earned');
create unique index if not exists referral_redemptions_live_buyer_gem
  on public.referral_redemptions (deployment_id, buyer_profile_id, gem_id)
  where status in ('pending', 'earned');
create index if not exists referral_redemptions_gem
  on public.referral_redemptions (deployment_id, gem_id) where status = 'pending';

alter table public.referral_scan_state enable row level security;
alter table public.referral_wins enable row level security;
alter table public.referral_codes enable row level security;
alter table public.referral_redemptions enable row level security;
revoke all on public.referral_scan_state from anon, authenticated;
revoke all on public.referral_wins from anon, authenticated;
revoke all on public.referral_codes from anon, authenticated;
revoke all on public.referral_redemptions from anon, authenticated;

drop trigger if exists referral_redemptions_set_updated_at on public.referral_redemptions;
create trigger referral_redemptions_set_updated_at
  before update on public.referral_redemptions
  for each row execute function public.set_updated_at();

-- The sweep's shared secret joins the scheduler's allowlist.
create or replace function private.set_scheduler_secret(p_name text, p_value text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_name not in (
    'scheduler_functions_url',
    'auction_refresh_secret',
    'demand_refresh_secret',
    'notify_sweep_secret',
    'health_check_secret',
    'rewards_sweep_secret'
  ) then
    raise exception 'unknown scheduler secret %', p_name;
  end if;
  if coalesce(length(p_value), 0) < 16 then
    raise exception 'scheduler secret % is too short', p_name;
  end if;
  select id into v_id from vault.secrets where name = p_name;
  if v_id is null then
    perform vault.create_secret(p_value, p_name);
  else
    perform vault.update_secret(v_id, p_value);
  end if;
end;
$$;

revoke all on function private.set_scheduler_secret(text, text) from public, anon, authenticated;

-- Hourly, after the auction refresh (:05) has settled the hour's auctions.
select cron.schedule(
  'dc-rewards-sweep', '50 * * * *',
  $$select private.invoke_scheduled_function('v1-rewards-sweep', 'x-rewards-sweep-secret', 'rewards_sweep_secret')$$
);
