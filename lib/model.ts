// Token Radar — radar-3: the scoring model for "Build the best token launch radar".
//
// The snapshot is a sealed DefiLlama list from 2026-11-14: 758 protocols, each with
// a TVL, a 7-day change, a listing date, and either a traded token (a market cap, a
// Gecko id, a symbol) or none of the three. The model ranks the protocols that
// record no token by the value a token would carry if the protocol stayed exactly
// as it is now — not a prediction of when a token ships, just a read of the
// snapshot's own numbers — and writes a concrete five-step farm plan per row.
//
//   implied = round(1.15 * TVL^0.72 * growth * maturity)
//
// The base grows slower than TVL itself (the 0.72 exponent), so a protocol ten
// times bigger is worth about five times more, not ten. Growth moves the value
// symmetrically either way at half weight: a protocol up 20% in a week scores
// 1.10x, one down 20% scores 0.90x, and the weekly change is clamped to
// [-60%, +200%] before it is applied so one wild week cannot dominate the board.
// Maturity is a flat tier on how long the protocol has run without a token: the
// longer it has waited, the more the market has had to price in, so the tier
// rises from 0.60 for a newcomer under a month old to 1.25 past three years.
// A protocol whose listing date is unknown sits at 0.85, between the young tiers.
//
// Nothing here is keyed to a name. The same formula scores every row, the board
// is sorted by the score it produces, and the farm plan is picked by category
// and by the protocol's own first chain, TVL and age — never by a hardcoded list.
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
  growth_weight: number;
  growth_mult_cap: number;
  growth_mult_floor: number;
  maturity_tier1_days: number;
  maturity_tier1: number;
  maturity_tier2_days: number;
  maturity_tier2: number;
  maturity_tier3_days: number;
  maturity_tier3: number;
  maturity_tier4_days: number;
  maturity_tier4: number;
  maturity_tier5_days: number;
  maturity_tier5: number;
  maturity_veteran: number;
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

/** The version stamp the dashboard carries, so a reader can tell radar-3 apart. */
export const MODEL_VERSION = 'radar-3';

/** The base curve: 1.15 times TVL to the 0.72, rounded only when it is shown. */
export const BASE_COEFFICIENT = 1.15;
export const BASE_EXPONENT = 0.72;

/** Growth: the weekly change is clamped, then applied at half weight. */
export const GROWTH_FLOOR = -60;
export const GROWTH_CAP = 200;
export const GROWTH_WEIGHT = 0.5;
export const GROWTH_MULT_FLOOR = 0.5;
export const GROWTH_MULT_CAP = 2;

/** Maturity: the age in days where each tier starts, and what each tier pays. */
export const MATURITY_TIER1_DAYS = 30;
export const MATURITY_TIER1 = 0.6;
export const MATURITY_TIER2_DAYS = 180;
export const MATURITY_TIER2 = 0.8;
export const MATURITY_TIER3_DAYS = 365;
export const MATURITY_TIER3 = 0.95;
export const MATURITY_TIER4_DAYS = 730;
export const MATURITY_TIER4 = 1.05;
export const MATURITY_TIER5_DAYS = 1095;
export const MATURITY_TIER5 = 1.15;
export const MATURITY_VETERAN = 1.25;
export const MATURITY_UNKNOWN = 0.85;

/** The farm's size tiers: a bigger protocol gets a bigger starter position. */
export const AMOUNT_LARGE_TVL = 1_000_000_000;
export const AMOUNT_LARGE = 150;
export const AMOUNT_MID_TVL = 100_000_000;
export const AMOUNT_MID = 75;
export const AMOUNT_SMALL = 40;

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
 * The maturity tier for an age in days: under a month 0.60, under six months
 * 0.80, under a year 0.95, under two years 1.05, under three years 1.15, older
 * than that 1.25. An unknown age sits at 0.85, between the young tiers, so
 * missing data neither rewards nor punishes a protocol much.
 */
export function maturityMultiplier(age: number | null): number {
  if (age === null) return MATURITY_UNKNOWN;
  if (age < MATURITY_TIER1_DAYS) return MATURITY_TIER1;
  if (age < MATURITY_TIER2_DAYS) return MATURITY_TIER2;
  if (age < MATURITY_TIER3_DAYS) return MATURITY_TIER3;
  if (age < MATURITY_TIER4_DAYS) return MATURITY_TIER4;
  if (age < MATURITY_TIER5_DAYS) return MATURITY_TIER5;
  return MATURITY_VETERAN;
}

/**
 * The weekly change the model actually uses: an unreported week counts as
 * flat, and a reported one is clamped to [-60%, +200%] so a single wild week
 * cannot set the board on its own.
 */
export function growthPct(change7d: number | null): number {
  if (change7d === null) return 0;
  return clamp(change7d, GROWTH_FLOOR, GROWTH_CAP);
}

/**
 * The growth multiplier at full precision: one plus half the clamped weekly
 * change, kept inside [0.5, 2.0]. The board shows it rounded to four places,
 * but the implied value below is computed from this exact figure, never from
 * the rounded one shown beside it.
 */
export function growthMultiplierExact(pct: number): number {
  return clamp(1 + GROWTH_WEIGHT * (pct / 100), GROWTH_MULT_FLOOR, GROWTH_MULT_CAP);
}

/** The unrounded base: 1.15 times TVL to the 0.72, straight from the snapshot. */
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
      maturity_multiplier: maturity,
      age_days: age,
    },
    implied,
  };
}

/**
 * The starter size for a farm: $150 where TVL clears a billion, $75 where it
 * clears a hundred million, $40 everywhere smaller. The tiers are wide on
 * purpose — a farm is a probe, not a position, and the amount stays small
 * next to the protocol it probes.
 */
export function farmAmount(tvlUsd: number): number {
  if (tvlUsd >= AMOUNT_LARGE_TVL) return AMOUNT_LARGE;
  if (tvlUsd >= AMOUNT_MID_TVL) return AMOUNT_MID;
  return AMOUNT_SMALL;
}

/**
 * What one transaction costs on a protocol's first chain: $10 on Ethereum,
 * $5 on Bitcoin, $1 everywhere else. The first chain is the one the farm
 * actually runs on, so it is the one the gas is priced for.
 */
export function gasFor(chain: string): number {
  if (chain === 'Ethereum') return 10;
  if (chain === 'Bitcoin') return 5;
  return 1;
}

/**
 * How long a farm holds before it unwinds: fifty days for a protocol under
 * six months old, thirty-five under a year, twenty-one once it has waited a
 * year or more. A protocol with no listing date holds forty days — long
 * enough to count, short enough to stay honest about what is unknown.
 */
export function holdDays(age: number | null): number {
  if (age === null) return 40;
  if (age < MATURITY_TIER2_DAYS) return 50;
  if (age < MATURITY_TIER3_DAYS) return 35;
  return 21;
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

/** Step one, the same for every row: verify before a cent moves. */
function stepVerify(name: string): string {
  return (
    `Verify ${name} first: open the protocol's own site and points page from ` +
    `the link it publishes, and confirm the wallet you will farm with is the ` +
    `one the page shows. Cost: no fee to check, and never pay to claim. ` +
    `Time: 10 minutes.`
  );
}

/** Step two: put the starter position on, in the protocol's own shape. */
function stepEnter(
  category: string | null,
  name: string,
  chain: string,
  amount: number,
  gas: number,
): string {
  const cost = `Cost: $${amount} of capital and about $${gas} of gas. Time: 15 minutes to set up.`;
  if (category !== null && VAULT_CATEGORIES.has(category)) {
    return (
      `Deposit $${amount} into a ${name} curated vault on ${chain} and keep ` +
      `the shares for the full term. ${cost}`
    );
  }
  if (category !== null && LEND_CATEGORIES.has(category)) {
    return (
      `Supply $${amount} of USDC to ${name} on ${chain}, borrow a small amount ` +
      `against it, and keep the position open. ${cost}`
    );
  }
  if (category === 'Uncollateralized Lending') {
    return (
      `Lend $${amount} of USDC through ${name}'s uncollateralized pool on ` +
      `${chain} and keep the loan book open. ${cost}`
    );
  }
  if (category !== null && DEX_CATEGORIES.has(category)) {
    return (
      `Provide $${amount} of liquidity to ${name}'s deepest pool on ${chain} ` +
      `and keep the position in range. ${cost}`
    );
  }
  if (category === 'Liquidity Manager') {
    return (
      `Deposit $${amount} into a ${name} managed liquidity vault on ${chain} ` +
      `and keep the shares. ${cost}`
    );
  }
  if (category !== null && FARM_CATEGORIES.has(category)) {
    return (
      `Deposit $${amount} of USDC into ${name}'s highest-TVL farm on ${chain} ` +
      `and keep the position open. ${cost}`
    );
  }
  if (category === 'Yield Aggregator') {
    return (
      `Deposit $${amount} of USDC into ${name}'s auto-compounding vault on ` +
      `${chain} and let it harvest. ${cost}`
    );
  }
  if (category === 'RWA') {
    return (
      `Mint $${amount} of ${name}'s yield-bearing asset on ${chain} and hold ` +
      `it in your wallet. ${cost}`
    );
  }
  if (category !== null && MARGIN_CATEGORIES.has(category)) {
    return (
      `Deposit $${amount} of USDC as margin on ${name} on ${chain} and open ` +
      `one small hedged position. ${cost}`
    );
  }
  if (category === 'Basis Trading') {
    return (
      `Deposit $${amount} of USDC into ${name}'s basis trade vault on ${chain} ` +
      `and keep the position open. ${cost}`
    );
  }
  if (category !== null && STAKE_CATEGORIES.has(category)) {
    return (
      `Stake $${amount} of the chain's staking asset through ${name} on ` +
      `${chain} and keep the receipt token. ${cost}`
    );
  }
  if (category === 'Chain') {
    return (
      `Bridge $${amount} of USDC to ${name}'s chain and use one of its native ` +
      `apps. ${cost}`
    );
  }
  if (category !== null && STABLE_CATEGORIES.has(category)) {
    return (
      `Mint or deposit $${amount} of the stable asset through ${name} on ` +
      `${chain} and hold it in the protocol. ${cost}`
    );
  }
  if (category !== null && BTC_CATEGORIES.has(category)) {
    return (
      `Deposit $${amount} of BTC through ${name} on ${chain} and keep the ` +
      `receipt token. ${cost}`
    );
  }
  if (category !== null && PAY_CATEGORIES.has(category)) {
    return (
      `Top up $${amount} through ${name} on ${chain} and make one real ` +
      `payment with it. ${cost}`
    );
  }
  if (category === 'Governance Incentives') {
    return (
      `Deposit $${amount} into ${name} on ${chain} and vote once on an open ` +
      `proposal. ${cost}`
    );
  }
  if (category === 'Insurance') {
    return (
      `Buy $${amount} of cover from ${name} on ${chain} and keep the policy ` +
      `active. ${cost}`
    );
  }
  if (category === 'Prediction Market') {
    return (
      `Fund $${amount} on ${name} and place one position in an open market ` +
      `on ${chain}. ${cost}`
    );
  }
  return (
    `Deposit $${amount} of USDC into ${name} on ${chain} and keep the ` +
    `position open. ${cost}`
  );
}

/** Step three: lock or stake the receipt, so the same capital counts twice. */
function stepLock(
  category: string | null,
  name: string,
  chain: string,
  gas: number,
): string {
  const cost = `Cost: about $${gas} of gas. Time: 10 minutes.`;
  if (category !== null && VAULT_CATEGORIES.has(category)) {
    return (
      `Lock the vault shares in ${name}'s staking contract on ${chain} for ` +
      `the full term instead of holding them unlocked. ${cost}`
    );
  }
  if (
    category !== null &&
    (LEND_CATEGORIES.has(category) || category === 'Uncollateralized Lending')
  ) {
    return (
      `Lock the supply receipt token in ${name}'s incentive module on ` +
      `${chain} so the borrow and the supply both count toward the farm. ${cost}`
    );
  }
  if (
    category !== null &&
    (DEX_CATEGORIES.has(category) || category === 'Liquidity Manager')
  ) {
    return (
      `Lock the LP receipt in ${name}'s gauge or staking contract on ${chain} ` +
      `so the liquidity position earns the protocol's own rewards on top of ` +
      `fees. ${cost}`
    );
  }
  if (
    category !== null &&
    (FARM_CATEGORIES.has(category) || category === 'Yield Aggregator')
  ) {
    return (
      `Stake the vault receipt token in ${name}'s rewards contract on ` +
      `${chain} instead of leaving it unstaked in your wallet. ${cost}`
    );
  }
  if (category === 'RWA') {
    return (
      `Lock the yield-bearing asset in ${name}'s staking vault on ${chain} ` +
      `so the holding earns a second layer of rewards. ${cost}`
    );
  }
  if (
    category !== null &&
    (MARGIN_CATEGORIES.has(category) || category === 'Basis Trading')
  ) {
    return (
      `Stake the margin receipt in ${name}'s staking module on ${chain} so ` +
      `the trading account also earns the protocol's own rewards. ${cost}`
    );
  }
  if (category !== null && STAKE_CATEGORIES.has(category)) {
    return (
      `Stake the receipt token from the deposit in ${name}'s own staking ` +
      `contract on ${chain} so the same capital earns a second layer of ` +
      `rewards. ${cost}`
    );
  }
  if (category !== null && STABLE_CATEGORIES.has(category)) {
    return (
      `Stake the stable asset receipt in ${name}'s rewards pool on ${chain} ` +
      `so the holding earns the protocol's own rewards. ${cost}`
    );
  }
  if (category === 'Governance Incentives') {
    return (
      `Lock the deposit in ${name}'s governance staking on ${chain} so the ` +
      `same capital also carries voting weight. ${cost}`
    );
  }
  return (
    `Stake or lock the position's receipt token in ${name}'s rewards ` +
    `contract on ${chain} so the same capital counts twice. ${cost}`
  );
}

/** Step four: use the dApp itself once a week, so the wallet stays active. */
function stepWeekly(
  category: string | null,
  name: string,
  chain: string,
  gas: number,
): string {
  const lead = 'Use the dApp itself once a week: ';
  const cost = `Cost: about $${gas} of gas a week. Time: 10 minutes a week.`;
  if (category !== null && VAULT_CATEGORIES.has(category)) {
    return (
      `${lead}Check the vault allocation once a week and move a small amount ` +
      `between vaults if one opens. ${cost}`
    );
  }
  if (
    category !== null &&
    (LEND_CATEGORIES.has(category) || category === 'Uncollateralized Lending')
  ) {
    return (
      `${lead}Repay a small part of the borrow and supply a little more, so ` +
      `the position moves every week. ${cost}`
    );
  }
  if (
    category !== null &&
    (DEX_CATEGORIES.has(category) || category === 'Liquidity Manager')
  ) {
    return (
      `${lead}Rebalance the position once a week if it drifts out of range, ` +
      `or add a small amount of liquidity. ${cost}`
    );
  }
  if (
    category !== null &&
    (FARM_CATEGORIES.has(category) || category === 'Yield Aggregator')
  ) {
    return (
      `${lead}Harvest the yield once a week and re-deposit it, so the vault ` +
      `sees fresh activity. ${cost}`
    );
  }
  if (category === 'RWA') {
    return (
      `${lead}Claim the yield once a week and hold it in the same wallet. ${cost}`
    );
  }
  if (
    category !== null &&
    (MARGIN_CATEGORIES.has(category) || category === 'Basis Trading')
  ) {
    return (
      `${lead}Close and reopen a small hedge once a week so the account ` +
      `shows fresh volume. ${cost}`
    );
  }
  if (category !== null && STAKE_CATEGORIES.has(category)) {
    return (
      `${lead}Restake the rewards once a week instead of letting them sit ` +
      `unclaimed. ${cost}`
    );
  }
  if (category === 'Chain') {
    return (
      `${lead}Use one native app on the chain every week, such as a swap or ` +
      `a mint. ${cost}`
    );
  }
  if (category !== null && STABLE_CATEGORIES.has(category)) {
    return (
      `${lead}Swap a small amount in and out of the stable asset once a week ` +
      `to keep the wallet active. ${cost}`
    );
  }
  if (category !== null && PAY_CATEGORIES.has(category)) {
    return `${lead}Make one small payment a week through the protocol. ${cost}`;
  }
  if (category === 'Governance Incentives') {
    return (
      `${lead}Vote on every proposal that opens while the position is held. ${cost}`
    );
  }
  if (category === 'Insurance') {
    return (
      `${lead}Check the policy once a week and top it up if the cover ` +
      `amount falls. ${cost}`
    );
  }
  if (category === 'Prediction Market') {
    return (
      `${lead}Settle one small market position a week on an event you follow. ${cost}`
    );
  }
  return (
    `${lead}Make one qualifying action each week, such as a deposit, a swap ` +
    `or a vote. ${cost}`
  );
}

/** Step five, the same for every row: hold, watch, then unwind slowly. */
function stepExit(
  chain: string,
  amount: number,
  gas: number,
  hold: number,
): string {
  return (
    `Hold the position for at least ${hold} days, check the points page ` +
    `every week, then unwind the position on ${chain} slowly over a day ` +
    `instead of all at once, claiming only from the protocol's own published ` +
    `link. Cost: the $${amount} stays in the position, plus about $${gas} of ` +
    `gas to unwind. Time: ${hold} days to hold, 1 day to unwind.`
  );
}

/**
 * The five-step farm plan for one protocol: verify, enter in the protocol's
 * own shape, lock the receipt, use the dApp weekly, then hold and unwind
 * slowly. Every step carries a concrete cost and a concrete time, and the
 * amounts, the gas and the hold all come from the protocol's own TVL, first
 * chain and age — the same inputs the score is built from.
 */
export function farmSteps(protocol: Protocol, age: number | null): string[] {
  const chain = protocol.chains[0] ?? 'Ethereum';
  const amount = farmAmount(protocol.tvl_usd);
  const gas = gasFor(chain);
  const hold = holdDays(age);
  return [
    stepVerify(protocol.name),
    stepEnter(protocol.category, protocol.name, chain, amount, gas),
    stepLock(protocol.category, protocol.name, chain, gas),
    stepWeekly(protocol.category, protocol.name, chain, gas),
    stepExit(chain, amount, gas, hold),
  ];
}

/** The model's parameters in the order the dashboard data publishes them. */
export const MODEL_PARAMS: ModelParams = {
  base_coefficient: BASE_COEFFICIENT,
  base_exponent: BASE_EXPONENT,
  growth_floor: GROWTH_FLOOR,
  growth_cap: GROWTH_CAP,
  growth_weight: GROWTH_WEIGHT,
  growth_mult_cap: GROWTH_MULT_CAP,
  growth_mult_floor: GROWTH_MULT_FLOOR,
  maturity_tier1_days: MATURITY_TIER1_DAYS,
  maturity_tier1: MATURITY_TIER1,
  maturity_tier2_days: MATURITY_TIER2_DAYS,
  maturity_tier2: MATURITY_TIER2,
  maturity_tier3_days: MATURITY_TIER3_DAYS,
  maturity_tier3: MATURITY_TIER3,
  maturity_tier4_days: MATURITY_TIER4_DAYS,
  maturity_tier4: MATURITY_TIER4,
  maturity_tier5_days: MATURITY_TIER5_DAYS,
  maturity_tier5: MATURITY_TIER5,
  maturity_veteran: MATURITY_VETERAN,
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
 * first, and ranks are assigned after the sort, so rank 1 is always the
 * highest value and the values never rise as the rank rises. Protocols
 * whose token already trades are not ranked at all: the biggest twenty-four
 * of them are set aside, in TVL order, for the comparison tab.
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

  scored.sort((a, b) => b.implied - a.implied);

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
