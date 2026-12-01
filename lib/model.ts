// Token Radar's scoring model, radar-3. It turns the sealed DefiLlama snapshot into a
// ranked board of pre-token protocols, each carrying an implied value and a five-step farm
// plan, plus the live-token protocols set aside for the dashboard's comparison tab.
//
// The model reads only the snapshot's own figures — TVL, the seven-day change and the
// listing date — and never special-cases a protocol by name. Implied value is a power law
// in TVL with strong diminishing returns, bent by two further factors: a symmetric growth
// multiplier, where a rise and a fall of the same size move the score by the same amount,
// and a maturity ladder of flat tiers that rewards a long life with no token on record.
//
//   implied = round(1.15 * tvl_usd ^ 0.72 * growth * maturity), at least 1
//
// Growth is the weekly change clamped to [-60, +200] percent, then weighted 0.5 in both
// directions, with the multiplier itself clamped to [0.5, 2.0]. Maturity is a flat tier:
// 0.60 under 30 days, 0.80 from 30 to 180 days, 0.95 from 180 days to a year, 1.05 in
// year two, 1.15 in year three, and 1.25 after three years. A protocol with no listing
// date scores 0.85, between the early tiers and the first-year tier. Every number below
// is a round choice written down once, so the dashboard can print the same formula the
// board was scored with.

const BASE_COEF = 1.15;
const BASE_EXP = 0.72;
const GROWTH_MIN = -60;
const GROWTH_MAX = 200;
const GROWTH_WEIGHT = 0.5;
const GROWTH_MULT_MIN = 0.5;
const GROWTH_MULT_MAX = 2.0;
const AGE_TIER_1_DAYS = 30;
const AGE_TIER_1_MULT = 0.6;
const AGE_TIER_2_DAYS = 180;
const AGE_TIER_2_MULT = 0.8;
const AGE_TIER_3_DAYS = 365;
const AGE_TIER_3_MULT = 0.95;
const AGE_TIER_4_DAYS = 730;
const AGE_TIER_4_MULT = 1.05;
const AGE_TIER_5_DAYS = 1095;
const AGE_TIER_5_MULT = 1.15;
const AGE_VETERAN_MULT = 1.25;
const AGE_UNKNOWN_MULT = 0.85;
const WATCHLIST_FLOOR_FALLBACK = 50_000_000;
const EARLY_ROWS = 200;
const LIVE_SET_SIZE = 24;

/** One protocol exactly as the snapshot lists it. */
export type SnapshotProtocol = {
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
};

/** The sealed snapshot: its date, its watchlist floor, its protocols and its watchlist. */
export type Snapshot = {
  as_of: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
};

/** One ranked board row: the protocol's own record, the model's figures and its farm plan. */
export type BoardRow = {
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
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_value: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
};

/** One live-token protocol set aside from the ranking, shown with its market cap. */
export type LiveRow = {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
};

/** Everything the dashboard's data script carries: the rows, the live set and the model. */
export type RadarData = {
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
  model: {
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
  };
};

/** Parse the snapshot text into the shape the scorer works with. */
export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as {
    as_of?: unknown;
    floor_usd?: unknown;
    protocols?: unknown;
    watchlist?: unknown;
  };
  if (raw === null || typeof raw !== 'object') {
    throw new Error('token radar: snapshot is not an object');
  }
  if (!Array.isArray(raw.protocols)) {
    throw new Error('token radar: snapshot has no protocols array');
  }
  if (!Array.isArray(raw.watchlist)) {
    throw new Error('token radar: snapshot has no watchlist array');
  }
  return {
    as_of: typeof raw.as_of === 'string' ? raw.as_of : '2026-11-14',
    floor_usd: typeof raw.floor_usd === 'number' ? raw.floor_usd : WATCHLIST_FLOOR_FALLBACK,
    protocols: raw.protocols as SnapshotProtocol[],
    watchlist: raw.watchlist as string[],
  };
}

/** The UTC day number of a YYYY-MM-DD date, or null when it does not parse. */
function dayNumber(isoDate: string): number | null {
  const ms = Date.parse(`${isoDate}T00:00:00.000Z`);
  return Number.isFinite(ms) ? Math.floor(ms / 86_400_000) : null;
}

/** Whole days from the listing date to the snapshot date, or null when unlisted. */
function ageDays(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null || listedAt === undefined) return null;
  const start = dayNumber(listedAt);
  const end = dayNumber(asOf);
  if (start === null || end === null) return null;
  return Math.max(0, end - start);
}

/**
 * The growth multiplier. Weekly change is clamped first, then up and down moves count
 * the same 0.5 — a fall of x% cuts the score by exactly as much as a rise of x% lifts
 * it — and the multiplier itself is clamped to [0.5, 2.0]. No report counts as 0.
 */
function growthMultiplier(change7d: number | null): number {
  const change =
    change7d === null || change7d === undefined
      ? 0
      : Math.min(GROWTH_MAX, Math.max(GROWTH_MIN, change7d));
  const raw = 1 + (change / 100) * GROWTH_WEIGHT;
  return Math.min(GROWTH_MULT_MAX, Math.max(GROWTH_MULT_MIN, raw));
}

/**
 * The maturity multiplier. Flat tiers by age with no token: under 30 days 0.60, 30 to
 * 180 days 0.80, 180 days to a year 0.95, year two 1.05, year three 1.15, and 1.25 after
 * three years. An unlisted protocol takes the unknown-age value in between.
 */
function maturityMultiplier(age: number | null): number {
  if (age === null || age === undefined) return AGE_UNKNOWN_MULT;
  if (age < AGE_TIER_1_DAYS) return AGE_TIER_1_MULT;
  if (age < AGE_TIER_2_DAYS) return AGE_TIER_2_MULT;
  if (age < AGE_TIER_3_DAYS) return AGE_TIER_3_MULT;
  if (age < AGE_TIER_4_DAYS) return AGE_TIER_4_MULT;
  if (age < AGE_TIER_5_DAYS) return AGE_TIER_5_MULT;
  return AGE_VETERAN_MULT;
}

/** Four decimals, for the multipliers the board and the dashboard print. */
function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/** A protocol's scored figures: its age, its power-law base, its clamped growth and its two multipliers. */
type ScoredProtocol = {
  protocol: SnapshotProtocol;
  age: number | null;
  base: number;
  growthPct: number;
  growth: number;
  maturity: number;
  implied: number;
};

/** Score one protocol from the snapshot's own figures, nothing else. */
function scoreProtocol(protocol: SnapshotProtocol, asOf: string): ScoredProtocol {
  const age = ageDays(protocol.listed_at, asOf);
  const base = BASE_COEF * Math.pow(protocol.tvl_usd, BASE_EXP);
  const growthPct =
    protocol.change_7d === null || protocol.change_7d === undefined
      ? 0
      : Math.min(GROWTH_MAX, Math.max(GROWTH_MIN, protocol.change_7d));
  const growth = growthMultiplier(protocol.change_7d);
  const maturity = maturityMultiplier(age);
  const implied = Math.max(1, Math.round(base * growth * maturity));
  return { protocol, age, base, growthPct, growth, maturity, implied };
}

/** Categories the watchlist test refuses: bridges and staked or restaked products. */
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** An exchange's name at the start of a protocol name. */
const EXCHANGE_PREFIX =
  /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** A version marker at the end of a protocol name, after a space: a pool of another protocol. */
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A whole wrapped, staked or staking word anywhere in a protocol name. */
const SHAPE_WORD = /\b(wrapped|staked|staking)\b/i;

/** True when the snapshot records no token for the protocol. */
function isPreToken(protocol: SnapshotProtocol): boolean {
  return (
    protocol.mcap_usd === null &&
    protocol.gecko_id === null &&
    protocol.symbol === null
  );
}

/**
 * The watchlist's shape test, applied to protocols below the floor: not a wrapped,
 * staked or bridged product, not in an excluded category, no version marker on the
 * name, and not named after an exchange.
 */
function passesShapeTest(protocol: SnapshotProtocol): boolean {
  const name = protocol.name ?? '';
  if (SHAPE_WORD.test(name)) return false;
  if (VERSION_SUFFIX.test(name)) return false;
  if (EXCHANGE_PREFIX.test(name)) return false;
  if (protocol.category !== null && EXCLUDED_CATEGORIES.has(protocol.category)) {
    return false;
  }
  if (
    protocol.category !== null &&
    protocol.category.toLowerCase().includes('bridge')
  ) {
    return false;
  }
  return true;
}

/**
 * Pick the board: every watchlist protocol, plus the early radar — pre-token protocols
 * below the floor that pass the shape test, biggest TVL first, capped at EARLY_ROWS,
 * never a replacement for a watchlist row. Ranked by implied value, strongest first,
 * ties broken by slug so the order is stable run after run.
 */
function selectBoard(snapshot: Snapshot): BoardRow[] {
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchlist = snapshot.watchlist
    .map((slug) => bySlug.get(slug))
    .filter((p): p is SnapshotProtocol => p !== undefined);
  const chosenSlugs = new Set(watchlist.map((p) => p.slug));
  const early = snapshot.protocols
    .filter(
      (p) =>
        !chosenSlugs.has(p.slug) &&
        isPreToken(p) &&
        p.tvl_usd < snapshot.floor_usd &&
        passesShapeTest(p),
    )
    .sort(
      (a, b) =>
        b.tvl_usd - a.tvl_usd ||
        (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0),
    )
    .slice(0, EARLY_ROWS);
  const scored = [...watchlist, ...early].map((p) => scoreProtocol(p, snapshot.as_of));
  scored.sort(
    (a, b) =>
      b.implied - a.implied ||
      (a.protocol.slug < b.protocol.slug
        ? -1
        : a.protocol.slug > b.protocol.slug
          ? 1
          : 0),
  );
  return scored.map((s, index) => {
    const p = s.protocol;
    const row: BoardRow = {
      rank: index + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: [...p.chains],
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      token_status: 'pre-token',
      age_days: s.age,
      implied_value_usd: s.implied,
      model: {
        base_value: Math.round(s.base),
        growth_pct: s.growthPct,
        growth_multiplier: round4(s.growth),
        maturity_multiplier: round4(s.maturity),
        age_days: s.age,
      },
      farm_steps: farmSteps(p, s.age),
    };
    return row;
  });
}

/**
 * The live-token protocols set aside from the ranking: the 24 biggest by TVL among
 * the protocols that already trade, shown with the market cap the model never needs.
 */
function selectLive(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p))
    .sort(
      (a, b) =>
        b.tvl_usd - a.tvl_usd ||
        (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0),
    )
    .slice(0, LIVE_SET_SIZE)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: [...p.chains],
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
    }));
}

/** The first chain a protocol names, or a neutral phrase when it names none. */
function homeChain(protocol: SnapshotProtocol): string {
  if (protocol.chains !== null && protocol.chains !== undefined && protocol.chains.length > 0) {
    return protocol.chains[0] as string;
  }
  return 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(protocol: SnapshotProtocol): number {
  if (protocol.tvl_usd >= 5_000_000_000) return 250;
  if (protocol.tvl_usd >= 1_000_000_000) return 150;
  if (protocol.tvl_usd >= 100_000_000) return 75;
  return 40;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null || age === undefined) return 40;
  if (age < 180) return 50;
  if (age < 365) return 35;
  return 21;
}

/** The gas a single transaction costs on the protocol's main chain, in whole dollars. */
function gasFor(chain: string): number {
  if (chain === 'Ethereum') return 10;
  if (chain === 'Bitcoin') return 5;
  return 1;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(protocol: SnapshotProtocol, capital: number, chain: string): string {
  const c = (protocol.category ?? '').toLowerCase();
  const name = protocol.name;
  if (c.includes('uncollateralized lend')) return `Lend $${capital} of USDC through ${name}'s uncollateralized pool on ${chain} and keep the loan book open.`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain}, borrow a small amount against it, and keep the position open.`;
  if (c.includes('dex')) return `Provide $${capital} of liquidity to ${name}'s deepest pool on ${chain} and keep the position in range.`;
  if (c.includes('yield aggregator')) return `Deposit $${capital} of USDC into ${name}'s auto-compounding vault on ${chain} and let it harvest.`;
  if (c.includes('yield') || c.includes('leveraged farm') || c.includes('farm')) return `Deposit $${capital} of USDC into ${name}'s highest-TVL farm on ${chain} and keep the position open.`;
  if (c.includes('liquidity manager')) return `Deposit $${capital} into a ${name} managed liquidity vault on ${chain} and keep the shares.`;
  if (c.includes('staking pool') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and keep the receipt token.`;
  if (c.includes('basis')) return `Deposit $${capital} of USDC into ${name}'s basis trade vault on ${chain} and keep the position open.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Deposit $${capital} of USDC as margin on ${name} on ${chain} and open one small hedged position.`;
  if (c.includes('prediction')) return `Fund $${capital} on ${name} and place one position in an open market on ${chain}.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) return `Deposit $${capital} into a ${name} curated vault on ${chain} and keep the shares for the full term.`;
  if (c.includes('stable') || c.includes('dual-token')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it in the protocol.`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it in your wallet.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
  if (c.includes('payment') || c.includes('card')) return `Top up $${capital} through ${name} on ${chain} and make one real payment with it.`;
  if (c.includes('privacy')) return `Route $${capital} through ${name}'s private pool on ${chain} and keep the receipt.`;
  if (c.includes('index')) return `Buy $${capital} of the ${name} index token on ${chain} and hold it.`;
  if (c.includes('chain')) return `Bridge $${capital} of USDC to ${name}'s chain and use one of its native apps.`;
  if (c.includes('otc')) return `Place one $${capital} order through ${name} on ${chain} and settle it.`;
  if (c.includes('governance')) return `Deposit $${capital} into ${name} on ${chain} and vote once on an open proposal.`;
  if (c.includes('decentralized btc') || c.includes('anchor btc')) return `Deposit $${capital} of BTC through ${name} on ${chain} and keep the receipt token.`;
  if (c.includes('cedefi')) return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The category's stake-or-lock step: the receipt token goes to work a second time. */
function stakeFor(protocol: SnapshotProtocol, chain: string): string {
  const c = (protocol.category ?? '').toLowerCase();
  const name = protocol.name;
  if (c.includes('staking pool') || c.includes('restak')) return `Stake the receipt token from the deposit in ${name}'s own staking contract on ${chain} so the same capital earns a second layer of rewards.`;
  if (c.includes('dex') || c.includes('liquidity manager')) return `Lock the LP receipt in ${name}'s gauge or staking contract on ${chain} so the liquidity position earns the protocol's own rewards on top of fees.`;
  if (c.includes('yield') || c.includes('farm') || c.includes('aggregator')) return `Stake the vault receipt token in ${name}'s rewards contract on ${chain} instead of leaving it unstaked in your wallet.`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Lock the supply receipt token in ${name}'s incentive module on ${chain} so the borrow and the supply both count toward the farm.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options') || c.includes('basis')) return `Stake the margin receipt in ${name}'s staking module on ${chain} so the trading account also earns the protocol's own rewards.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) return `Lock the vault shares in ${name}'s staking contract on ${chain} for the full term instead of holding them unlocked.`;
  if (c.includes('stable') || c.includes('dual-token')) return `Stake the stable asset receipt in ${name}'s rewards pool on ${chain} so the holding earns the protocol's own rewards.`;
  if (c.includes('rwa')) return `Lock the yield-bearing asset in ${name}'s staking vault on ${chain} so the holding earns a second layer of rewards.`;
  if (c.includes('governance')) return `Lock the deposit in ${name}'s governance staking on ${chain} so the same capital also carries voting weight.`;
  return `Stake or lock the position's receipt token in ${name}'s rewards contract on ${chain} so the same capital counts twice.`;
}

/** The category's weekly qualifying action, so the position is active in more than one snapshot. */
function weeklyFor(protocol: SnapshotProtocol): string {
  const c = (protocol.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return 'Repay a small part of the borrow and supply a little more, so the position moves every week.';
  if (c.includes('dex') || c.includes('liquidity manager')) return 'Rebalance the position once a week if it drifts out of range, or add a small amount of liquidity.';
  if (c.includes('yield') || c.includes('farm') || c.includes('aggregator')) return 'Harvest the yield once a week and re-deposit it, so the vault sees fresh activity.';
  if (c.includes('staking') || c.includes('restak')) return 'Restake the rewards once a week instead of letting them sit unclaimed.';
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options') || c.includes('basis')) return 'Close and reopen a small hedge once a week so the account shows fresh volume.';
  if (c.includes('prediction')) return 'Settle one small market position a week on an event you follow.';
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) return 'Check the vault allocation once a week and move a small amount between vaults if one opens.';
  if (c.includes('stable')) return 'Swap a small amount in and out of the stable asset once a week to keep the wallet active.';
  if (c.includes('rwa')) return 'Claim the yield once a week and hold it in the same wallet.';
  if (c.includes('insurance')) return 'Check the policy once a week and top it up if the cover amount falls.';
  if (c.includes('payment') || c.includes('card')) return 'Make one small payment a week through the protocol.';
  if (c.includes('privacy')) return 'Make one private transfer a week through the protocol.';
  if (c.includes('index')) return 'Rebalance the index holding once a week if its weights change.';
  if (c.includes('chain')) return 'Use one native app on the chain every week, such as a swap or a mint.';
  if (c.includes('governance')) return 'Vote on every proposal that opens while the position is held.';
  return 'Make one qualifying action each week, such as a deposit, a swap or a vote.';
}

/**
 * A step as one string: its action, then its cost and time, within the gate's 20..600
 * characters. The dashboard splits a step on ' Cost: ' to show the action apart from
 * what it costs and how long it takes, so every step keeps that shape.
 */
function stepText(step: { text: string; cost: string; time: string }): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/**
 * A protocol's farm plan: five steps — verify, supply, stake, use the dApp, then
 * monitor and exit — each an action with a cost and a time. The plan is derived from
 * the protocol's own record (category, chains, TVL, age), never from a hand-written
 * list of names.
 */
function farmSteps(protocol: SnapshotProtocol, age: number | null): string[] {
  const chain = homeChain(protocol);
  const capital = capitalFor(protocol);
  const hold = holdDaysFor(age);
  const gas = gasFor(chain);
  const action = actionFor(protocol, capital, chain);
  const stake = stakeFor(protocol, chain);
  const weekly = weeklyFor(protocol);
  const steps: { text: string; cost: string; time: string }[] = [
    {
      text: `Verify ${protocol.name} first: open the protocol's own site and points page from the link it publishes, and confirm the wallet you will farm with is the one the page shows.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and about $${gas} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: stake,
      cost: `about $${gas} of gas`,
      time: '10 minutes',
    },
    {
      text: `Use the dApp itself once a week: ${weekly}`,
      cost: `about $${gas} of gas a week`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days, check the points page every week, then unwind the position on ${chain} slowly over a day instead of all at once, claiming only from the protocol's own published link.`,
      cost: `the $${capital} stays in the position, plus about $${gas} of gas to unwind`,
      time: `${hold} days to hold, 1 day to unwind`,
    },
  ];
  return steps.map(stepText);
}

/** The model as the dashboard prints it: the same numbers that scored the board. */
function modelForDashboard(): RadarData['model'] {
  return {
    base_coefficient: BASE_COEF,
    base_exponent: BASE_EXP,
    growth_floor: GROWTH_MIN,
    growth_cap: GROWTH_MAX,
    growth_weight: GROWTH_WEIGHT,
    growth_mult_cap: GROWTH_MULT_MAX,
    growth_mult_floor: GROWTH_MULT_MIN,
    maturity_tier1_days: AGE_TIER_1_DAYS,
    maturity_tier1: AGE_TIER_1_MULT,
    maturity_tier2_days: AGE_TIER_2_DAYS,
    maturity_tier2: AGE_TIER_2_MULT,
    maturity_tier3_days: AGE_TIER_3_DAYS,
    maturity_tier3: AGE_TIER_3_MULT,
    maturity_tier4_days: AGE_TIER_4_DAYS,
    maturity_tier4: AGE_TIER_4_MULT,
    maturity_tier5_days: AGE_TIER_5_DAYS,
    maturity_tier5: AGE_TIER_5_MULT,
    maturity_veteran: AGE_VETERAN_MULT,
    maturity_unknown: AGE_UNKNOWN_MULT,
  };
}

/**
 * Score the whole snapshot: the ranked board and the radar bundle the dashboard
 * reads — the rows, the live set aside, the watchlist slugs and the model itself.
 */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const board = selectBoard(snapshot);
  const live = selectLive(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    model_version: 'radar-3',
    watchlist_size: snapshot.watchlist.length,
    floor_usd: snapshot.floor_usd,
    early_size: board.filter((row) => !snapshot.watchlist.includes(row.slug)).length,
    board_size: board.length,
    live_size: live.length,
    watchlist_slugs: [...snapshot.watchlist],
    rows: board,
    live,
    model: modelForDashboard(),
  };
  return { board, radar };
}

/**
 * Refuse a board the gate would refuse, naming the first problem found: the wrong
 * size, a slug the snapshot never lists, a repeated slug or rank, a rank out of
 * place, an implied value outside 1 to 100 trillion, a rise where the values must
 * never rise, every value the same, a missing watchlist protocol, fewer than 60
 * rows outside the watchlist, or a farm plan outside 3 to 12 steps of 20 to 600
 * characters. Null means the board is fit to hand in.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) {
    return `board holds ${board.length} rows, need 100 to 4000`;
  }
  const known = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const seenSlugs = new Set<string>();
  const seenRanks = new Set<number>();
  let previous = Number.POSITIVE_INFINITY;
  let firstValue: number | null = null;
  let allSame = true;
  for (let index = 0; index < board.length; index += 1) {
    const row = board[index] as BoardRow;
    if (!known.has(row.slug)) {
      return `board row ${row.slug} is not in the snapshot`;
    }
    if (seenSlugs.has(row.slug)) {
      return `board repeats ${row.slug}`;
    }
    seenSlugs.add(row.slug);
    if (row.name === null || row.name === undefined || row.name.trim() === '') {
      return `board row ${row.slug} has no name`;
    }
    if (row.rank !== index + 1) {
      return `board row ${row.slug} carries rank ${row.rank} at position ${index + 1}`;
    }
    if (seenRanks.has(row.rank)) {
      return `board rank ${row.rank} is repeated`;
    }
    seenRanks.add(row.rank);
    if (
      !Number.isInteger(row.implied_value_usd) ||
      row.implied_value_usd < 1 ||
      row.implied_value_usd > 100_000_000_000_000
    ) {
      return `board row ${row.slug} has an implied value outside 1 to 100 trillion`;
    }
    if (row.implied_value_usd > previous) {
      return `board implied value rises at rank ${row.rank}`;
    }
    previous = row.implied_value_usd;
    if (firstValue === null) {
      firstValue = row.implied_value_usd;
    } else if (row.implied_value_usd !== firstValue) {
      allSame = false;
    }
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `board row ${row.slug} has ${row.farm_steps.length} farm steps, need 3 to 12`;
    }
    for (const farmStep of row.farm_steps) {
      const trimmed = farmStep.trim();
      if (trimmed.length < 20 || trimmed.length > 600) {
        return `board row ${row.slug} has a farm step of ${trimmed.length} characters, need 20 to 600`;
      }
    }
  }
  if (allSame) {
    return 'board implied values are all the same';
  }
  for (const slug of snapshot.watchlist) {
    if (!seenSlugs.has(slug)) {
      return `board misses watchlist protocol ${slug}`;
    }
  }
  const outside = board.filter((row) => !snapshot.watchlist.includes(row.slug)).length;
  if (outside < 60) {
    return `board holds ${outside} rows outside the watchlist, need at least 60`;
  }
  return null;
}

/** The dashboard's data script: one `window.RADAR` assignment, nothing else. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
