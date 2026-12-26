-- Discovery packs: a pool of stones sealed into packs, one stone each, in an
-- order set by Chainlink VRF (PackDraw.sol).
--
-- A pool reserves its stones in promo_pool under a parent campaign of kind
-- 'pack_pool'. Each pack is a campaign of kind 'pack' that works like a
-- collector kit: one secret code, one claim, one stone. When the draw is
-- settled, every stone moves from the parent to the pack that won it, so
-- opening a pack reuses assign_promo_token and v1-gift-claim unchanged.
--
-- Which pack holds which stone, and the secret that would reveal it, are
-- service-only until the pool is finished or cancelled.

alter table public.promo_campaigns
  add column if not exists pack_pool_id uuid,
  add column if not exists pack_number integer;

alter table public.promo_campaigns drop constraint if exists promo_campaigns_kind_check;
alter table public.promo_campaigns
  add constraint promo_campaigns_kind_check check (
    (kind = 'promo' and code is not null and code_hash is null
      and pack_pool_id is null and pack_number is null)
    or (kind = 'kit' and code is null and code_hash ~ '^[0-9a-f]{64}$' and max_claims = 1
      and pack_pool_id is null and pack_number is null)
    or (kind = 'pack_pool' and code is null and code_hash is null and not active
      and pack_pool_id is null and pack_number is null)
    or (kind = 'pack' and code is null and code_hash ~ '^[0-9a-f]{64}$' and max_claims = 1
      and pack_pool_id is not null and pack_number > 0)
  );

create table if not exists public.pack_pools (
  id uuid primary key default gen_random_uuid(),
  deployment_id text not null references public.protocol_deployments(id),
  -- The parent campaign that reserves the stones until the draw.
  campaign_id uuid not null unique references public.promo_campaigns(id),
  title text not null check (char_length(title) between 1 and 120),
  message text check (message is null or char_length(message) <= 500),
  status text not null default 'drawing' check (status in ('drawing', 'open', 'cancelled')),
  -- In committed order: PackDraw's result refers to positions in this list.
  token_ids text[] not null check (cardinality(token_ids) between 2 and 50),
  gem_ids text[] not null check (cardinality(gem_ids) = cardinality(token_ids)),
  draw_contract text not null check (draw_contract ~ '^0x[0-9a-f]{40}$'),
  commitment text not null unique check (commitment ~ '^0x[0-9a-f]{64}$'),
  secret_hash text not null check (secret_hash ~ '^0x[0-9a-f]{64}$'),
  -- Published only once no pack can be opened any more.
  secret text not null check (secret ~ '^0x[0-9a-f]{64}$'),
  request_tx_hash text check (request_tx_hash is null or request_tx_hash ~ '^0x[0-9a-f]{64}$'),
  draw_id text check (draw_id is null or draw_id ~ '^[1-9][0-9]*$'),
  seed text check (seed is null or seed ~ '^[0-9]+$'),
  drawn_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) between 1 and 300),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'open' or (seed is not null and draw_id is not null and drawn_at is not null)),
  check ((status = 'cancelled') = (cancelled_at is not null and cancel_reason is not null))
);

alter table public.promo_campaigns drop constraint if exists promo_campaigns_pack_pool_fkey;
alter table public.promo_campaigns
  add constraint promo_campaigns_pack_pool_fkey
  foreign key (pack_pool_id) references public.pack_pools(id);

create unique index if not exists promo_campaigns_pack_number
  on public.promo_campaigns (pack_pool_id, pack_number)
  where pack_pool_id is not null;

alter table public.pack_pools enable row level security;
revoke all on public.pack_pools from anon, authenticated;
grant all on public.pack_pools to service_role;

drop trigger if exists pack_pools_set_updated_at on public.pack_pools;
create trigger pack_pools_set_updated_at
  before update on public.pack_pools
  for each row execute function public.set_updated_at();

/*
 * Reserves the stones and creates one inactive pack per stone. All or nothing:
 * a stone already in another pool, promotion or kit fails the whole call on
 * promo_pool's primary key.
 */
create or replace function public.create_pack_pool(
  p_deployment_id text,
  p_title text,
  p_message text,
  p_token_ids text[],
  p_gem_ids text[],
  p_deposited_from text,
  p_pack_hashes text[],
  p_draw_contract text,
  p_commitment text,
  p_secret_hash text,
  p_secret text,
  p_created_by uuid
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_parent uuid;
  v_pool uuid;
begin
  if cardinality(p_token_ids) <> cardinality(p_pack_hashes)
    or cardinality(p_token_ids) <> cardinality(p_gem_ids) then
    raise exception 'pack_pool_mismatch';
  end if;

  insert into public.promo_campaigns (deployment_id, kind, title, message, max_claims, active, created_by)
    values (p_deployment_id, 'pack_pool', p_title, p_message, cardinality(p_token_ids), false, p_created_by)
    returning id into v_parent;

  insert into public.promo_pool (deployment_id, token_id, campaign_id, gem_id, deposited_from, added_by)
    select p_deployment_id, t.token_id::numeric, v_parent, p_gem_ids[t.position]::numeric,
      lower(p_deposited_from), p_created_by
    from unnest(p_token_ids) with ordinality as t(token_id, position);

  insert into public.pack_pools (
    deployment_id, campaign_id, title, message, token_ids, gem_ids, draw_contract, commitment,
    secret_hash, secret, created_by
  ) values (
    p_deployment_id, v_parent, p_title, p_message, p_token_ids, p_gem_ids, lower(p_draw_contract),
    lower(p_commitment), lower(p_secret_hash), lower(p_secret), p_created_by
  ) returning id into v_pool;

  insert into public.promo_campaigns (
    deployment_id, kind, code_hash, title, message, max_claims, active, created_by, pack_pool_id, pack_number
  )
    select p_deployment_id, 'pack', h.code_hash, p_title, p_message, 1, false, p_created_by, v_pool,
      h.position::integer
    from unnest(p_pack_hashes) with ordinality as h(code_hash, position);

  return v_pool;
end;
$$;

/*
 * Puts each stone in the pack the draw gave it and opens the packs. `p_order`
 * is PackDraw.packOrder: pack i+1 holds token_ids[p_order[i] + 1]. Settling an
 * open pool again changes nothing.
 */
create or replace function public.settle_pack_pool(
  p_pool_id uuid,
  p_draw_id text,
  p_seed text,
  p_order integer[]
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pool public.pack_pools%rowtype;
  v_count integer;
  v_moved integer;
begin
  select * into v_pool from public.pack_pools where id = p_pool_id for update;
  if not found then
    raise exception 'pack_pool_not_found';
  end if;
  if v_pool.status <> 'drawing' then
    return false;
  end if;

  v_count := cardinality(v_pool.token_ids);
  if cardinality(p_order) <> v_count
    or (select count(distinct o.stone) from unnest(p_order) as o(stone)
        where o.stone between 0 and v_count - 1) <> v_count then
    raise exception 'pack_order_invalid';
  end if;

  update public.promo_pool p
    set campaign_id = c.id
    from unnest(p_order) with ordinality as o(stone, pack)
    join public.promo_campaigns c on c.pack_pool_id = p_pool_id and c.pack_number = o.pack
    where p.deployment_id = v_pool.deployment_id
      and p.campaign_id = v_pool.campaign_id
      and p.token_id = v_pool.token_ids[o.stone + 1]::numeric;
  get diagnostics v_moved = row_count;
  if v_moved <> v_count then
    raise exception 'pack_order_incomplete';
  end if;

  update public.promo_campaigns set active = true where pack_pool_id = p_pool_id;
  update public.pack_pools
    set status = 'open', draw_id = p_draw_id, seed = p_seed, drawn_at = now()
    where id = p_pool_id;
  return true;
end;
$$;

/*
 * Voids every unopened pack and frees its stone. Opened packs keep theirs.
 * Locks the packs first, so an opening in progress finishes before the count.
 * Returns how many stones were freed.
 */
create or replace function public.cancel_pack_pool(p_pool_id uuid, p_reason text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pool public.pack_pools%rowtype;
  v_freed integer;
begin
  select * into v_pool from public.pack_pools where id = p_pool_id for update;
  if not found then
    raise exception 'pack_pool_not_found';
  end if;
  if v_pool.status = 'cancelled' then
    raise exception 'pack_pool_cancelled';
  end if;

  perform 1 from public.promo_campaigns where pack_pool_id = p_pool_id order by pack_number for update;
  update public.promo_campaigns set active = false where pack_pool_id = p_pool_id;

  delete from public.promo_pool p
    where p.deployment_id = v_pool.deployment_id
      and (
        p.campaign_id = v_pool.campaign_id
        or p.campaign_id in (select c.id from public.promo_campaigns c where c.pack_pool_id = p_pool_id)
      )
      and not exists (
        select 1 from public.promo_claims x
        where x.deployment_id = p.deployment_id and x.token_id = p.token_id
      );
  get diagnostics v_freed = row_count;
  if v_freed = 0 then
    raise exception 'pack_pool_finished';
  end if;

  update public.pack_pools
    set status = 'cancelled', cancelled_at = now(), cancel_reason = p_reason
    where id = p_pool_id;
  return v_freed;
end;
$$;

revoke all on function public.create_pack_pool(text, text, text, text[], text[], text, text[], text, text, text, text, uuid)
  from public, anon, authenticated;
revoke all on function public.settle_pack_pool(uuid, text, text, integer[]) from public, anon, authenticated;
revoke all on function public.cancel_pack_pool(uuid, text) from public, anon, authenticated;
grant execute on function public.create_pack_pool(text, text, text, text[], text[], text, text[], text, text, text, text, uuid)
  to service_role;
grant execute on function public.settle_pack_pool(uuid, text, text, integer[]) to service_role;
grant execute on function public.cancel_pack_pool(uuid, text) to service_role;
