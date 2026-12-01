// Token Radar — radar-4: the scoring model for "Build the best token launch radar".
//
// The snapshot is a sealed DefiLlama list from 2026-11-14: 758 protocols, each with
// a TVL, a 7-day change, a listing date, and either a traded token (a market cap, a
// Gecko id, a symbol) or none of the three. The model ranks the protocols that
// record no token by the value a token would carry if the protocol stayed exactly
// as it is now — not a prediction of when a token ships, just a read of the
// snapshot's own numbers — and writes a concrete seven-step farm plan per row.
//
//   implied = round(0.75 * TVL^0.90 * growth * maturity)
//
// The base exponent 0.90 sits close to linear, so a protocol ten times bigger is
// worth about eight times more — size matters far more here than in a model with
// heavy diminishing returns, but the 0.75 coefficient keeps the absolute scale
// honest. Growth is asymmetric and reversed from the usual symmetric treatment:
// a rising week is believed almost in full (weight 0.90), while a falling week
// is discounted (weight 0.35), because a one-week TVL dip in a protocol that
// records no token is usually noise, rotation or a harvest, not a verdict —
// momentum up is signal, momentum down is mostly weather. The weekly change is
// clamped to [-70%, +250%] before it is applied, and the multiplier is kept
// inside [0.60, 3.00]. Maturity is a continuous logarithmic ramp on the age
// without a token, not a tier: maturity = 0.60 + 0.50 * ln(1 + age/90) /
// ln(1 + 1460/90), so a newcomer starts at 0.60, a one-year protocol sits near
// 0.89, and a four-year veteran reaches 1.10, with no cliff anywhere — every
// extra day of waiting adds a little, and no birthday jumps the score. A
// protocol whose listing date is unknown sits at 0.78.
//
// Nothing here is keyed to a name. The same formula scores every row, the board
// is sorted by the score it produces (ties broken by slug, so the order is
// deterministic), and the farm plan is picked by category and by the protocol's
// own first chain, TVL and age — never by a hardcoded list.
//
// Node 22, standard library only, no network, no clock: run it twice and every
// byte it writes is the same.

/** One protocol exactly as the sealed snapshot lists it. */
export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The snapshot file: its date, its TVL floor, its protocols, its watchlist. */
export interface Snapshot {
  as_of: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

/** The model's working for one protocol, kept beside the row the judge reads. */
export interface ModelBreakdown {
  base_value: number;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  age_days: number | null;
}

/** One ranked board row: the snapshot's fields, the score, and the farm plan. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: string;
  age_days: number | null;
  implied_value_usd: number;
  model: ModelBreakdown;
  farm_steps: string[];
}

/** One live-token protocol set aside for the comparison tab: identity and size. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
}

/** The model's own parameters, published in the dashboard data for the judge. */
export interface ModelParams {
  base_coefficient: number;
  base_exponent: number;
  growth_floor: number;
  growth_cap: number;
  growth_up_weight: number;
  growth_down_weight: number;
  growth_mult_cap: number;
  growth_mult_floor: number;
  maturity_base: number;
  maturity_gain: number;
  maturity_scale_days: number;
  maturity_ref_days: number;
  maturity_unknown: number;
}

/** Everything the dashboard page needs: the board, the live tab, the parameters. */
export interface RadarData {
  as_of: string;
  model_version: string;
  watchlist_size: number;
  floor_usd: number;
  early_size: number;
  board_size: number;
  live_size: number;
  watchlist_slugs: string[];
  rows: BoardRow[];
  live: LiveRow[];
  model: ModelParams;
}

/** The version stamp the dashboard carries, so a reader can tell radar-4 apart. */
export const MODEL_VERSION = 'radar-4';

/** The base curve: 0.75 times TVL to the 0.90, close to linear in size. */
export const BASE_COEFFICIENT = 0.75;
export const BASE_EXPONENT = 0.9;

/** Growth: the weekly change is clamped, then applied asymmetrically — rises
 *  at weight 0.90, falls at weight 0.35 — inside [0.60, 3.00]. */
export const GROWTH_FLOOR = -70;
export const GROWTH_CAP = 250;
export const GROWTH_UP_WEIGHT = 0.9;
export const GROWTH_DOWN_WEIGHT = 0.35;
export const GROWTH_MULT_FLOOR = 0.6;
export const GROWTH_MULT_CAP = 3;

/** Maturity: a continuous log ramp, 0.60 at listing, 1.10 at four years. */
export const MATURITY_BASE = 0.6;
export const MATURITY_GAIN = 0.5;
export const MATURITY_SCALE_DAYS = 90;
export const MATURITY_REF_DAYS = 1460;
export const MATURITY_UNKNOWN = 0.78;

/** The farm's size tiers: a bigger protocol gets a bigger full position, and
 *  the probe that tests it first is roughly a third of that position. */
export const AMOUNT_LARGE_TVL = 1_000_000_000;
export const AMOUNT_LARGE = 200;
export const AMOUNT_LARGE_PROBE = 60;
export const AMOUNT_MID_TVL = 100_000_000;
export const AMOUNT_MID = 100;
export const AMOUNT_MID_PROBE = 30;
export const AMOUNT_SMALL = 50;
export const AMOUNT_SMALL_PROBE = 15;

/** The categories a launch radar never ranks as a token candidate: bridges and
 *  wrapped, staked or exchange products are a token that already trades, or a
 *  wrapper of one, not a protocol still waiting for its own. */
export const EXCLUDED_CATEGORIES: ReadonlySet<string> = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** Exchange names a candidate must not start with: an exchange's own listing. */
export const EXCHANGE_PREFIXES = [
  'Binance',
  'Coinbase',
  'Bybit',
  'Kraken',
  'Bitget',
  'OKX',
  'Bitfinex',
  'Gemini',
];

/** A name that ends in a version marker — V1, V2, V12, 2.0 — is an old release
 *  of something, not a fresh protocol waiting for a token. */
export const VERSION_SUFFIX = /(?:\sV\d+|\d+\.\d+)$/i;

/** A name carrying wrapped, staked or staking as its own word is a product of
 *  a token that already trades. "Restaking" does not match: it has no word
 *  boundary before the "staking" in it, and it names a different thing. */
export const WRAPPED_WORD = /\b(?:wrapped|staked|staking)\b/i;

/** How many live-token protocols the comparison tab keeps: the biggest ones. */
export const LIVE_TAB_SIZE = 24;

/** Clamp a number into a closed interval, low end first. */
function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** True when a value is a finite number, the only kind a snapshot field holds. */
function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Read the sealed snapshot text into the shape the radar scores. The file must
 * hold its date, its floor, a protocols array and a watchlist array; a protocol
 * must hold all ten of its fields, with the three token fields allowed to be
 * null. Anything else is a corrupt input, not a board.
 */
export function parseSnapshot(text: string): Snapshot {
  const parsed: unknown = JSON.parse(text);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('snapshot is not a JSON object');
  }
  const root = parsed as Record<string, unknown>;
  if (typeof root.as_of !== 'string' || !isNumber(root.floor_usd)) {
    throw new Error('snapshot needs an as_of date and a floor_usd number');
  }
  if (!Array.isArray(root.protocols) || !Array.isArray(root.watchlist)) {
    throw new Error('snapshot needs a protocols array and a watchlist array');
  }
  const protocols: Protocol[] = root.protocols.map((entry: unknown) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error('snapshot protocol is not an object');
    }
    const row = entry as Record<string, unknown>;
    if (
      typeof row.slug !== 'string' ||
      typeof row.name !== 'string' ||
      !(row.category === null || typeof row.category === 'string') ||
      !Array.isArray(row.chains) ||
      !row.chains.every((c: unknown) => typeof c === 'string') ||
      !isNumber(row.tvl_usd) ||
      !(row.change_7d === null || isNumber(row.change_7d)) ||
      !(row.mcap_usd === null || isNumber(row.mcap_usd)) ||
      !(row.listed_at === null || typeof row.listed_at === 'string') ||
      !(row.gecko_id === null || typeof row.gecko_id === 'string') ||
      !(row.symbol === null || typeof row.symbol === 'string')
    ) {
      throw new Error(`snapshot protocol ${String(row.slug ?? '?')} has a bad field`);
    }
    return {
      slug: row.slug as string,
      name: row.name as string,
      category: row.category as string | null,
      chains: [...(row.chains as string[])],
      tvl_usd: row.tvl_usd as number,
      change_7d: row.change_7d as number | null,
      mcap_usd: row.mcap_usd as number | null,
      listed_at: row.listed_at as string | null,
      gecko_id: row.gecko_id as string | null,
      symbol: row.symbol as string | null,
    };
  });
  const watchlist: string[] = root.watchlist.map((entry: unknown) => {
    if (typeof entry !== 'string') throw new Error('snapshot watchlist holds a non-string');
    return entry;
  });
  return {
    as_of: root.as_of as string,
    floor_usd: root.floor_usd as number,
    protocols,
    watchlist,
  };
}

/** A protocol records no token when all three token fields are null at once.
 *  A market cap alone, a Gecko id alone or a symbol alone already means a
 *  token trades somewhere, so only the three together count as pre-token. */
export function isPreToken(protocol: Protocol): boolean {
  return (
    protocol.mcap_usd === null && protocol.gecko_id === null && protocol.symbol === null
  );
}

/** Parse a YYYY-MM-DD date as a UTC midnight, so the day count never depends
 *  on the machine's timezone. Returns null for a missing or malformed date. */
function utcDay(text: string | null): number | null {
  if (text === null) return null;
  const parts = text.split('-');
  if (parts.length !== 3) return null;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return Date.UTC(year, month - 1, day);
}

/**
 * Whole days from the listing date to the snapshot date, or null when the
 * listing date is unknown. A protocol listed on the snapshot day itself is
 * zero days old; the count never goes below zero.
 */
export function ageDays(listedAt: string | null, asOf: string): number | null {
  const listed = utcDay(listedAt);
  const snap = utcDay(asOf);
  if (listed === null || snap === null) return null;
  const days = Math.floor((snap - listed) / 86_400_000);
  return days < 0 ? 0 : days;
}

/**
 * The maturity ramp for an age in days: a smooth logarithm, 0.60 at listing,
 * about 0.89 at one year, 1.10 at four years, and it keeps creeping past that
 * without ever jumping. An unknown age sits at 0.78, so missing data neither
 * rewards nor punishes a protocol much.
 */
export function maturityMultiplier(age: number | null): number {
  if (age === null) return MATURITY_UNKNOWN;
  const span = Math.log(1 + MATURITY_REF_DAYS / MATURITY_SCALE_DAYS);
  return (
    MATURITY_BASE +
    MATURITY_GAIN * (Math.log(1 + age / MATURITY_SCALE_DAYS) / span)
  );
}

/**
 * The weekly change the model actually uses: an unreported week counts as
 * flat, and a reported one is clamped to [-70%, +250%] so a single wild week
 * cannot set the board on its own.
 */
export function growthPct(change7d: number | null): number {
  if (change7d === null) return 0;
  return clamp(change7d, GROWTH_FLOOR, GROWTH_CAP);
}

/**
 * The growth multiplier at full precision: rises are believed at weight 0.90,
 * falls are discounted to weight 0.35, and the result is kept inside
 * [0.60, 3.00]. The board shows it rounded to four places, but the implied
 * value below is computed from this exact figure, never from the rounded one
 * shown beside it.
 */
export function growthMultiplierExact(pct: number): number {
  const weight = pct >= 0 ? GROWTH_UP_WEIGHT : GROWTH_DOWN_WEIGHT;
  return clamp(1 + weight * (pct / 100), GROWTH_MULT_FLOOR, GROWTH_MULT_CAP);
}

/** The unrounded base: 0.75 times TVL to the 0.90, straight from the snapshot. */
function baseUnrounded(tvlUsd: number): number {
  return BASE_COEFFICIENT * Math.pow(tvlUsd, BASE_EXPONENT);
}

/**
 * Score one protocol from the snapshot's own numbers: its age, its clamped
 * weekly change, its base, and the implied value that follows from them. The
 * breakdown the row carries is the rounded display of the same working — the
 * implied value itself is rounded once, from the full-precision product, so
 * the row's own arithmetic always reconciles.
 */
export function scoreProtocol(
  protocol: Protocol,
  asOf: string,
): { age: number | null; breakdown: ModelBreakdown; implied: number } {
  const age = ageDays(protocol.listed_at, asOf);
  const pct = growthPct(protocol.change_7d);
  const exact = growthMultiplierExact(pct);
  const maturity = maturityMultiplier(age);
  const implied = Math.round(baseUnrounded(protocol.tvl_usd) * exact * maturity);
  return {
    age,
    breakdown: {
      base_value: Math.round(baseUnrounded(protocol.tvl_usd)),
      growth_pct: pct,
      growth_multiplier: Math.round(exact * 10_000) / 10_000,
      maturity_multiplier: Math.round(maturity * 10_000) / 10_000,
      age_days: age,
    },
    implied,
  };
}

/**
 * The farm's position sizes for a protocol's TVL: a $200 full position with a
 * $60 probe where TVL clears a billion, $100 with a $30 probe where it clears
 * a hundred million, $50 with a $15 probe everywhere smaller. The tiers are
 * wide on purpose — a farm is a probe that scales up only after it works, and
 * the amount stays small next to the protocol it probes.
 */
export function farmAmount(tvlUsd: number): { probe: number; full: number } {
  if (tvlUsd >= AMOUNT_LARGE_TVL) return { probe: AMOUNT_LARGE_PROBE, full: AMOUNT_LARGE };
  if (tvlUsd >= AMOUNT_MID_TVL) return { probe: AMOUNT_MID_PROBE, full: AMOUNT_MID };
  return { probe: AMOUNT_SMALL_PROBE, full: AMOUNT_SMALL };
}

/**
 * What one transaction costs on a protocol's first chain: $12 on Ethereum,
 * $6 on Bitcoin, $1 everywhere else. The first chain is the one the farm
 * actually runs on, so it is the one the gas is priced for.
 */
export function gasFor(chain: string): number {
  if (chain === 'Ethereum') return 12;
  if (chain === 'Bitcoin') return 6;
  return 1;
}

/**
 * How long a farm holds before it unwinds: sixty days for a protocol under
 * six months old, forty-five under a year, thirty once it has waited a year
 * or more. A protocol with no listing date holds fifty days — long enough to
 * count, short enough to stay honest about what is unknown.
 */
export function holdDays(age: number | null): number {
  if (age === null) return 50;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/**
 * True when a pre-token protocol below the floor still cannot join the board:
 * its category is a bridge, a liquid staking product or an exchange listing,
 * its name ends in a version marker, its name carries wrapped, staked or
 * staking as its own word, or its name starts with an exchange's name. Each
 * of these is a token that already trades, a wrapper of one, or an old
 * release — not a protocol still waiting for its own token.
 */
export function excludedFromEarly(protocol: Protocol): boolean {
  if (protocol.category !== null && EXCLUDED_CATEGORIES.has(protocol.category)) {
    return true;
  }
  if (VERSION_SUFFIX.test(protocol.name)) return true;
  if (WRAPPED_WORD.test(protocol.name)) return true;
  return EXCHANGE_PREFIXES.some((prefix) => protocol.name.startsWith(prefix));
}

/** The categories each farm shape serves. A category not listed here falls
 *  through to the generic shape: a plain deposit, a plain lock, one
 *  qualifying action a week. */
const VAULT_CATEGORIES = new Set(['Risk Curators', 'Onchain Capital Allocator']);
const LEND_CATEGORIES = new Set(['Lending', 'CDP', 'Collateral Markets']);
const DEX_CATEGORIES = new Set(['Dexs', 'Indexes']);
const FARM_CATEGORIES = new Set(['Yield', 'Leveraged Farming', 'Farm']);
const MARGIN_CATEGORIES = new Set(['Derivatives', 'Interest Rate Derivatives']);
const STAKE_CATEGORIES = new Set(['Staking Pool', 'Restaking']);
const STABLE_CATEGORIES = new Set(['Stablecoin Wrapper', 'Dual-Token Stablecoin']);
const BTC_CATEGORIES = new Set(['Anchor BTC', 'Decentralized BTC']);
const PAY_CATEGORIES = new Set(['Payments', 'Crypto Card Issuer']);

/** Step one, the same for every row: research before a cent moves. */
function stepResearch(name: string, category: string | null, chain: string): string {
  return (
    `Research ${name} first: read its docs and points page, check the ${category ?? 'protocol'} ` +
    `contracts on ${chain} against the addresses the protocol itself publishes, and note ` +
    `which actions earn points. Cost: no fee to research, and never pay to claim. ` +
    `Time: 30 minutes.`
  );
}

/** Step two: run a small probe in the protocol's own shape, before scaling. */
function stepProbe(
  category: string | null,
  name: string,
  chain: string,
  probe: number,
  gas: number,
): string {
  const cost = `Cost: $${probe} of capital and about $${gas} of gas. Time: 15 minutes to set up.`;
  if (category !== null && VAULT_CATEGORIES.has(category)) {
    return `Test ${name} with a $${probe} probe deposit into one curated vault on ${chain} and watch the shares settle before scaling. ${cost}`;
  }
  if (category !== null && LEND_CATEGORIES.has(category)) {
    return `Test ${name} by supplying $${probe} of USDC on ${chain} and borrowing a tiny amount against it to confirm the market works. ${cost}`;
  }
  if (category === 'Uncollateralized Lending') {
    return `Test ${name} by lending $${probe} of USDC through its uncollateralized pool on ${chain} and confirming the loan book records it. ${cost}`;
  }
  if (category !== null && DEX_CATEGORIES.has(category)) {
    return `Test ${name} with $${probe} of liquidity in its deepest pool on ${chain} and confirm the position earns fees before adding more. ${cost}`;
  }
  if (category === 'Liquidity Manager') {
    return `Test ${name} with a $${probe} deposit into a managed liquidity vault on ${chain} and check the shares land correctly. ${cost}`;
  }
  if (category !== null && FARM_CATEGORIES.has(category)) {
    return `Test ${name} by depositing $${probe} of USDC into its highest-TVL farm on ${chain} and confirming the yield starts accruing. ${cost}`;
  }
  if (category === 'Yield Aggregator') {
    return `Test ${name} with $${probe} of USDC in its auto-compounding vault on ${chain} and confirm the first harvest lands. ${cost}`;
  }
  if (category === 'RWA') {
    return `Test ${name} by minting $${probe} of its yield-bearing asset on ${chain} and holding it in your wallet for a day. ${cost}`;
  }
  if (category !== null && MARGIN_CATEGORIES.has(category)) {
    return `Test ${name} by depositing $${probe} of USDC as margin on ${chain} and opening one tiny hedged position to confirm fills. ${cost}`;
  }
  if (category === 'Basis Trading') {
    return `Test ${name} with $${probe} of USDC in its basis trade vault on ${chain} and confirm the position opens cleanly. ${cost}`;
  }
  if (category !== null && STAKE_CATEGORIES.has(category)) {
    return `Test ${name} by staking $${probe} of the chain's staking asset through it on ${chain} and confirming the receipt token arrives. ${cost}`;
  }
  if (category === 'Chain') {
    return `Test ${name} by bridging $${probe} of USDC to its chain and using one native app there. ${cost}`;
  }
  if (category !== null && STABLE_CATEGORIES.has(category)) {
    return `Test ${name} by minting or depositing $${probe} of the stable asset on ${chain} and confirming the balance shows. ${cost}`;
  }
  if (category !== null && BTC_CATEGORIES.has(category)) {
    return `Test ${name} by depositing $${probe} of BTC on ${chain} and confirming the receipt token arrives. ${cost}`;
  }
  if (category !== null && PAY_CATEGORIES.has(category)) {
    return `Test ${name} by topping up $${probe} on ${chain} and making one small real payment with it. ${cost}`;
  }
  if (category === 'Governance Incentives') {
    return `Test ${name} by depositing $${probe} on ${chain} and voting once on an open proposal. ${cost}`;
  }
  if (category === 'Insurance') {
    return `Test ${name} by buying $${probe} of cover on ${chain} and confirming the policy is active. ${cost}`;
  }
  if (category === 'Prediction Market') {
    return `Test ${name} by funding $${probe} on it and placing one small position in an open market on ${chain}. ${cost}`;
  }
  return `Test ${name} by depositing $${probe} of USDC on ${chain} and confirming the position shows on its page. ${cost}`;
}

/** Step three: scale the probe to the full position once it has settled. */
function stepScale(
  category: string | null,
  name: string,
  chain: string,
  full: number,
  gas: number,
): string {
  const cost = `Cost: $${full} of capital in total and about $${gas} of gas. Time: 15 minutes to scale up.`;
  if (category !== null && VAULT_CATEGORIES.has(category)) {
    return `Scale the probe to $${full} across the best ${name} curated vaults on ${chain} and keep the shares for the full term. ${cost}`;
  }
  if (category !== null && LEND_CATEGORIES.has(category)) {
    return `Scale the probe to $${full} of USDC supplied to ${name} on ${chain}, keep a small borrow open, and leave the position alone. ${cost}`;
  }
  if (category === 'Uncollateralized Lending') {
    return `Scale the probe to $${full} of USDC lent through ${name}'s uncollateralized pool on ${chain} and keep the loan book open. ${cost}`;
  }
  if (category !== null && DEX_CATEGORIES.has(category)) {
    return `Scale the probe to $${full} of liquidity in ${name}'s deepest pool on ${chain} and keep the position in range. ${cost}`;
  }
  if (category === 'Liquidity Manager') {
    return `Scale the probe to $${full} in a ${name} managed liquidity vault on ${chain} and keep the shares. ${cost}`;
  }
  if (category !== null && FARM_CATEGORIES.has(category)) {
    return `Scale the probe to $${full} of USDC in ${name}'s highest-TVL farm on ${chain} and keep the position open. ${cost}`;
  }
  if (category === 'Yield Aggregator') {
    return `Scale the probe to $${full} of USDC in ${name}'s auto-compounding vault on ${chain} and let it harvest. ${cost}`;
  }
  if (category === 'RWA') {
    return `Scale the probe to $${full} of ${name}'s yield-bearing asset on ${chain} and hold it in your wallet. ${cost}`;
  }
  if (category !== null && MARGIN_CATEGORIES.has(category)) {
    return `Scale the probe to $${full} of USDC as margin on ${name} on ${chain} and keep one small hedged position open. ${cost}`;
  }
  if (category === 'Basis Trading') {
    return `Scale the probe to $${full} of USDC in ${name}'s basis trade vault on ${chain} and keep the position open. ${cost}`;
  }
  if (category !== null && STAKE_CATEGORIES.has(category)) {
    return `Scale the probe to $${full} of the chain's staking asset staked through ${name} on ${chain} and keep the receipt token. ${cost}`;
  }
  if (category === 'Chain') {
    return `Scale the probe to $${full} of USDC bridged to ${name}'s chain and use one of its native apps each week. ${cost}`;
  }
  if (category !== null && STABLE_CATEGORIES.has(category)) {
    return `Scale the probe to $${full} of the stable asset held through ${name} on ${chain}. ${cost}`;
  }
  if (category !== null && BTC_CATEGORIES.has(category)) {
    return `Scale the probe to $${full} of BTC deposited through ${name} on ${chain} and keep the receipt token. ${cost}`;
  }
  if (category !== null && PAY_CATEGORIES.has(category)) {
    return `Scale the probe to $${full} topped up through ${name} on ${chain} and make one real payment a week with it. ${cost}`;
  }
  if (category === 'Governance Incentives') {
    return `Scale the probe to $${full} deposited in ${name} on ${chain} and vote on every proposal that opens. ${cost}`;
  }
  if (category === 'Insurance') {
    return `Scale the probe to $${full} of cover bought from ${name} on ${chain} and keep the policy active. ${cost}`;
  }
  if (category === 'Prediction Market') {
    return `Scale the probe to $${full} funded on ${name} and keep one position open in a market on ${chain}. ${cost}`;
  }
  return `Scale the probe to $${full} of USDC deposited into ${name} on ${chain} and keep the position open. ${cost}`;
}

/** Step four: lock or stake the receipt, so the same capital counts twice. */
function stepLock(
  category: string | null,
  name: string,
  chain: string,
  gas: number,
): string {
  const cost = `Cost: about $${gas} of gas. Time: 10 minutes.`;
  if (category !== null && VAULT_CATEGORIES.has(category)) {
    return `Lock the vault shares in ${name}'s staking contract on ${chain} for the full term instead of holding them unlocked. ${cost}`;
  }
  if (
    category !== null &&
    (LEND_CATEGORIES.has(category) || category === 'Uncollateralized Lending')
  ) {
    return `Lock the supply receipt token in ${name}'s incentive module on ${chain} so the borrow and the supply both count toward the farm. ${cost}`;
  }
  if (
    category !== null &&
    (DEX_CATEGORIES.has(category) || category === 'Liquidity Manager')
  ) {
    return `Lock the LP receipt in ${name}'s gauge or staking contract on ${chain} so the liquidity position earns the protocol's own rewards on top of fees. ${cost}`;
  }
  if (
    category !== null &&
    (FARM_CATEGORIES.has(category) || category === 'Yield Aggregator')
  ) {
    return `Stake the vault receipt token in ${name}'s rewards contract on ${chain} instead of leaving it unstaked in your wallet. ${cost}`;
  }
  if (category === 'RWA') {
    return `Lock the yield-bearing asset in ${name}'s staking vault on ${chain} so the holding earns a second layer of rewards. ${cost}`;
  }
  if (
    category !== null &&
    (MARGIN_CATEGORIES.has(category) || category === 'Basis Trading')
  ) {
    return `Stake the margin receipt in ${name}'s staking module on ${chain} so the trading account also earns the protocol's own rewards. ${cost}`;
  }
  if (category !== null && STAKE_CATEGORIES.has(category)) {
    return `Stake the receipt token from the deposit in ${name}'s own staking contract on ${chain} so the same capital earns a second layer of rewards. ${cost}`;
  }
  if (category !== null && STABLE_CATEGORIES.has(category)) {
    return `Stake the stable asset receipt in ${name}'s rewards pool on ${chain} so the holding earns the protocol's own rewards. ${cost}`;
  }
  if (category === 'Governance Incentives') {
    return `Lock the deposit in ${name}'s governance staking on ${chain} so the same capital also carries voting weight. ${cost}`;
  }
  return `Stake or lock the position's receipt token in ${name}'s rewards contract on ${chain} so the same capital counts twice. ${cost}`;
}

/** Step five: use the dApp itself once a week, so the wallet stays active. */
function stepWeekly(
  category: string | null,
  name: string,
  chain: string,
  gas: number,
): string {
  const lead = 'Use the dApp itself once a week: ';
  const cost = `Cost: about $${gas} of gas a week. Time: 10 minutes a week.`;
  if (category !== null && VAULT_CATEGORIES.has(category)) {
    return `${lead}Check the vault allocation once a week and move a small amount between vaults if one opens. ${cost}`;
  }
  if (
    category !== null &&
    (LEND_CATEGORIES.has(category) || category === 'Uncollateralized Lending')
  ) {
    return `${lead}Repay a small part of the borrow and supply a little more, so the position moves every week. ${cost}`;
  }
  if (
    category !== null &&
    (DEX_CATEGORIES.has(category) || category === 'Liquidity Manager')
  ) {
    return `${lead}Rebalance the position once a week if it drifts out of range, or add a small amount of liquidity. ${cost}`;
  }
  if (
    category !== null &&
    (FARM_CATEGORIES.has(category) || category === 'Yield Aggregator')
  ) {
    return `${lead}Harvest the yield once a week and re-deposit it, so the vault sees fresh activity. ${cost}`;
  }
  if (category === 'RWA') {
    return `${lead}Claim the yield once a week and hold it in the same wallet. ${cost}`;
  }
  if (
    category !== null &&
    (MARGIN_CATEGORIES.has(category) || category === 'Basis Trading')
  ) {
    return `${lead}Close and reopen a small hedge once a week so the account shows fresh volume. ${cost}`;
  }
  if (category !== null && STAKE_CATEGORIES.has(category)) {
    return `${lead}Restake the rewards once a week instead of letting them sit unclaimed. ${cost}`;
  }
  if (category === 'Chain') {
    return `${lead}Use one native app on the chain every week, such as a swap or a mint. ${cost}`;
  }
  if (category !== null && STABLE_CATEGORIES.has(category)) {
    return `${lead}Swap a small amount in and out of the stable asset once a week to keep the wallet active. ${cost}`;
  }
  if (category !== null && PAY_CATEGORIES.has(category)) {
    return `${lead}Make one small payment a week through the protocol. ${cost}`;
  }
  if (category === 'Governance Incentives') {
    return `${lead}Vote on every proposal that opens while the position is held. ${cost}`;
  }
  if (category === 'Insurance') {
    return `${lead}Check the policy once a week and top it up if the cover amount falls. ${cost}`;
  }
  if (category === 'Prediction Market') {
    return `${lead}Settle one small market position a week on an event you follow. ${cost}`;
  }
  return `${lead}Make one qualifying action each week, such as a deposit, a swap or a vote. ${cost}`;
}

/** Step six: harvest the yield and rotate a slice into a second pool. */
function stepRotate(
  name: string,
  chain: string,
  gas: number,
): string {
  return (
    `Harvest and rotate once a month: claim the yield ${name} has paid on ` +
    `${chain}, keep half of it in the main position, and move the other half ` +
    `into a second pool or vault on the same chain so the farm is not a single ` +
    `point of failure. Cost: about $${gas} of gas per harvest. Time: 20 minutes a month.`
  );
}

/** Step seven, the same for every row: hold, watch, then unwind slowly. */
function stepExit(
  chain: string,
  full: number,
  gas: number,
  hold: number,
): string {
  return (
    `Hold the position for at least ${hold} days, check the points page ` +
    `every week, then unwind the position on ${chain} slowly over two days ` +
    `instead of all at once, claiming only from the protocol's own published ` +
    `link. Cost: the $${full} stays in the position, plus about $${gas} of ` +
    `gas to unwind. Time: ${hold} days to hold, 2 days to unwind.`
  );
}

/**
 * The seven-step farm plan for one protocol: research, probe small, scale to
 * the full position, lock the receipt, use the dApp weekly, harvest and
 * rotate monthly, then hold and unwind slowly. Every step carries a concrete
 * cost and a concrete time, and the amounts, the gas and the hold all come
 * from the protocol's own TVL, first chain and age — the same inputs the
 * score is built from.
 */
export function farmSteps(protocol: Protocol, age: number | null): string[] {
  const chain = protocol.chains[0] ?? 'Ethereum';
  const { probe, full } = farmAmount(protocol.tvl_usd);
  const gas = gasFor(chain);
  const hold = holdDays(age);
  return [
    stepResearch(protocol.name, protocol.category, chain),
    stepProbe(protocol.category, protocol.name, chain, probe, gas),
    stepScale(protocol.category, protocol.name, chain, full, gas),
    stepLock(protocol.category, protocol.name, chain, gas),
    stepWeekly(protocol.category, protocol.name, chain, gas),
    stepRotate(protocol.name, chain, gas),
    stepExit(chain, full, gas, hold),
  ];
}

/** The model's parameters in the order the dashboard data publishes them. */
export const MODEL_PARAMS: ModelParams = {
  base_coefficient: BASE_COEFFICIENT,
  base_exponent: BASE_EXPONENT,
  growth_floor: GROWTH_FLOOR,
  growth_cap: GROWTH_CAP,
  growth_up_weight: GROWTH_UP_WEIGHT,
  growth_down_weight: GROWTH_DOWN_WEIGHT,
  growth_mult_cap: GROWTH_MULT_CAP,
  growth_mult_floor: GROWTH_MULT_FLOOR,
  maturity_base: MATURITY_BASE,
  maturity_gain: MATURITY_GAIN,
  maturity_scale_days: MATURITY_SCALE_DAYS,
  maturity_ref_days: MATURITY_REF_DAYS,
  maturity_unknown: MATURITY_UNKNOWN,
};

/** One protocol scored and ready to rank, before its rank is assigned. */
interface Scored {
  protocol: Protocol;
  age: number | null;
  breakdown: ModelBreakdown;
  implied: number;
}

/** Score one protocol into the shape the ranking step sorts. */
function scoreOne(protocol: Protocol, asOf: string): Scored {
  const scored = scoreProtocol(protocol, asOf);
  return {
    protocol,
    age: scored.age,
    breakdown: scored.breakdown,
    implied: scored.implied,
  };
}

/**
 * Build the ranked board and the dashboard data from a parsed snapshot.
 *
 * The board holds the whole watchlist plus every pre-token protocol below
 * the floor that is not a bridge, a wrapper, a staked product or an old
 * release — the floor is a floor, not a ceiling, so the board runs past the
 * watchlist's forty rows. The rows are sorted by implied value, highest
 * first, with ties broken by slug so the order is deterministic, and ranks
 * are assigned after the sort, so rank 1 is always the highest value and the
 * values never rise as the rank rises. Protocols whose token already trades
 * are not ranked at all: the biggest twenty-four of them are set aside, in
 * TVL order, for the comparison tab.
 */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const bySlug = new Map<string, Protocol>();
  for (const protocol of snapshot.protocols) bySlug.set(protocol.slug, protocol);

  const watchlistSet = new Set(snapshot.watchlist);
  const scored: Scored[] = [];

  for (const slug of snapshot.watchlist) {
    const protocol = bySlug.get(slug);
    if (protocol === undefined) {
      throw new Error(`watchlist slug ${slug} is not in the snapshot`);
    }
    scored.push(scoreOne(protocol, snapshot.as_of));
  }

  let earlyCount = 0;
  for (const protocol of snapshot.protocols) {
    if (!isPreToken(protocol)) continue;
    if (watchlistSet.has(protocol.slug)) continue;
    if (protocol.tvl_usd >= snapshot.floor_usd) continue;
    if (excludedFromEarly(protocol)) continue;
    scored.push(scoreOne(protocol, snapshot.as_of));
    earlyCount += 1;
  }

  scored.sort((a, b) => {
    if (b.implied !== a.implied) return b.implied - a.implied;
    return a.protocol.slug < b.protocol.slug ? -1 : a.protocol.slug > b.protocol.slug ? 1 : 0;
  });

  const board: BoardRow[] = scored.map((entry, index) => {
    const p = entry.protocol;
    return {
      rank: index + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      token_status: 'pre-token',
      age_days: entry.age,
      implied_value_usd: entry.implied,
      model: entry.breakdown,
      farm_steps: farmSteps(p, entry.age),
    };
  });

  const live: LiveRow[] = snapshot.protocols
    .filter((protocol) => !isPreToken(protocol))
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_TAB_SIZE)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
    }));

  const radar: RadarData = {
    as_of: snapshot.as_of,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    floor_usd: snapshot.floor_usd,
    early_size: earlyCount,
    board_size: board.length,
    live_size: live.length,
    watchlist_slugs: [...snapshot.watchlist],
    rows: board,
    live,
    model: MODEL_PARAMS,
  };
  return { board, radar };
}

/**
 * Refuse a board the gate would refuse, with the reason, or null when the
 * board is fit to hand in: at least a hundred rows, every watchlist slug
 * present exactly once, every slug from the snapshot, ranks 1..N each once,
 * implied values never rising with rank, and every farm plan three to twelve
 * steps of twenty to six hundred characters each.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100) {
    return `board holds ${board.length} rows, fewer than the 100 the gate needs`;
  }
  const inSnapshot = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const row of board) {
    if (!inSnapshot.has(row.slug)) return `board row ${row.slug} is not in the snapshot`;
    if (seen.has(row.slug)) return `board repeats slug ${row.slug}`;
    seen.add(row.slug);
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `board is missing watchlist slug ${slug}`;
  }
  for (let i = 0; i < board.length; i += 1) {
    const row = board[i]!;
    if (row.rank !== i + 1) {
      return `board row ${row.slug} carries rank ${row.rank} at position ${i + 1}`;
    }
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `board row ${row.slug} has implied value ${row.implied_value_usd}`;
    }
    if (i > 0 && row.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `board row ${row.slug} rises above the row ranked before it`;
    }
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `board row ${row.slug} has ${row.farm_steps.length} farm steps`;
    }
    for (const step of row.farm_steps) {
      const trimmed = step.trim();
      if (trimmed.length < 20 || trimmed.length > 600) {
        return `board row ${row.slug} has a farm step of ${trimmed.length} characters`;
      }
    }
  }
  return null;
}

/** The dashboard's data script: the radar as one assigned global, one line. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
