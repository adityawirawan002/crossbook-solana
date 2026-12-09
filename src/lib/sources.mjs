// CROSSBOOK — data access. Demo mode reads frozen fixtures (byte-identical,
// zero sockets). Live mode calls CoinGecko Pro + Solana RPC with bounded
// concurrency and degrades any failed panel to `unavailable` with a reason.
import {
  constantProductImpact, clmmApproxImpact, totalBpsCost, capacityCurve, clmmCapacity,
  hardSizeCap, basisBps, BPS,
} from './amm.mjs';
import {
  normalizeOhlcv, alignDaily, basisSeries, basisZ, regimeFromCandles, perpSummary,
  rwaPremium, usEquitySession,
} from './basis.mjs';

export const PAIRS = {
  'SOL/USDC': { slug: 'sol-usdc', base: 'SOL', quote: 'USDC', baseMint: 'So11111111111111111111111111111111111111112', quoteMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', baseDecimals: 9, quoteDecimals: 6, cexId: 'solana' },
  'JUP/USDC': { slug: 'jup-usdc', base: 'JUP', quote: 'USDC', baseMint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', quoteMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', baseDecimals: 6, quoteDecimals: 6, cexId: 'jupiter-exchange-solana' },
  'SPYx/USDC': { slug: 'spyx-usdc', base: 'SPYx', quote: 'USDC', baseMint: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W', quoteMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', baseDecimals: 8, quoteDecimals: 6, cexId: null, rwaId: 'spdr-s-p-500-etf-trust' },
};

export const PAIR_IDS = Object.keys(PAIRS);

const CG_PRO = 'https://pro-api.coingecko.com/api/v3';
const DEFAULT_RPCS = [
  'https://api.mainnet-beta.solana.com',
  'https://solana.api.pocket.network',
  'https://solana-rpc.publicnode.com',
];
const FEE_BPS = { orca: 4, 'raydium-clmm': 4, meteora: 25, 'pancakeswap-v3-solana': 5, zerofi: 5, byreal: 5 };

// Concentration guess per venue for the CLMM approximation. Published assumption,
// printed next to the model name in the UI. Full-range AMMs get 1.
const CLMM_CONCENTRATION = { 'raydium-clmm': 6, orca: 6, meteora: 8, 'pancakeswap-v3-solana': 4, zerofi: 3, byreal: 3 };

export const DEX_PROGRAM_NAMES = {
  // Orca
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: 'Orca Whirlpool',
  // Raydium
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': 'Raydium AMM v4',
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: 'Raydium CLMM',
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: 'Raydium CPMM',
  // Meteora
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: 'Meteora DLMM',
  Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB: 'Meteora Pools',
  // Other Solana DEXs
  HpNfyc2Saw7RKkQd8nEL4khUcuPhQ7WwY1B2qjx8jxFq: 'PancakeSwap V3',
  ZERor4xhbUycZ6gb9ntrhqscUcZmAbQDjEAtCf4hbZY: 'ZeroFi',
  REALQqNEomY6cQGZJUGwywTBD2UmDT32rZcNnfxQ5N2: 'Byreal',
  PhoeNiXZ8ByJGLkxNfZRnkUfjvmuYqLR89jjFHGqdXY: 'Phoenix',
  opnb2LAfJYbRMAHHvqjCwQxanZn7ReEHp1k81EohpZb: 'OpenBook v2',
  '2wT8Yq49kHgDzXuPxZSaeLaH1qbmGXtEyPy64bL7aD3c': 'Lifinity',
  pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA: 'PumpSwap',
};

/** Metric envelope — every number that reaches the UI carries this. */
export function metric(value, unit, { source, endpoint, as_of, slot = null, note = null }) {
  return { value, unit, source, endpoint, as_of, slot, ...(note ? { note } : {}) };
}

export function unavailable(reason, extra = {}) {
  return { value: null, unit: null, unavailable: true, reason, ...extra };
}

/** Bounded-concurrency map: at most `width` promises in flight. */
export async function waveMap(items, width, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const i = cursor++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, worker));
  return out;
}

/** Cache wrapper that is a no-op when the Cache API is absent (local Node). */
export async function cached(cache, key, ttlSeconds, produce) {
  if (!cache) return produce();
  const req = new Request(`https://crossbook.cache/${encodeURIComponent(key)}`);
  const hit = await cache.match(req);
  if (hit) {
    const age = (Date.now() - Number(hit.headers.get('x-crossbook-stored') || 0)) / 1000;
    if (age < ttlSeconds) return { ...(await hit.json()), _cache: 'hit', _cache_age_s: Math.round(age) };
  }
  const fresh = await produce();
  const res = new Response(JSON.stringify(fresh), { headers: { 'content-type': 'application/json', 'x-crossbook-stored': String(Date.now()) } });
  try { await cache.put(req, res); } catch { /* cache is best-effort */ }
  return { ...fresh, _cache: 'miss' };
}

export class CG {
  constructor(env, fetchImpl) {
    this.key = env?.COINGECKO_API_KEY || '';
    const extra = env?.SOLANA_RPC_URLS ? String(env.SOLANA_RPC_URLS).split(',') : [];
    this.rpcUrls = [...new Set([env?.SOLANA_RPC_URL, ...extra, ...DEFAULT_RPCS].filter(Boolean).map((u) => String(u).trim()))];
    this.rpcUrl = this.rpcUrls[0];
    this.fetch = fetchImpl || env?.__FETCH || fetch;
  }
  get live() { return Boolean(this.key); }

  async pro(pathname, params = {}) {
    const u = new URL(CG_PRO + pathname);
    for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, String(v));
    const r = await this.fetch(u, { headers: { 'x-cg-pro-api-key': this.key, accept: 'application/json' } });
    if (!r.ok) throw new Error(`CoinGecko ${r.status} ${pathname}`);
    return { body: await r.json(), endpoint: pathname + (u.search ? '?' + u.searchParams.toString() : '') };
  }

  async rpc(method, params) {
    let lastErr = null;
    for (const url of this.rpcUrls) {
      try {
        const r = await this.fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        });
        if (!r.ok) throw new Error(`RPC ${r.status} ${method}`);
        const j = await r.json();
        if (j.error) throw new Error(`RPC ${method}: ${j.error.message}`);
        return j.result;
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error(`RPC ${method}: no endpoint available`);
  }

  /** Batch owner lookup — one getMultipleAccounts call per <=100 pools. */
  async getMultipleAccounts(addresses) {
    if (!addresses.length) return { value: [], slot: null };
    const result = await this.rpc('getMultipleAccounts', [
      addresses,
      { encoding: 'base64', dataSlice: { offset: 0, length: 0 }, commitment: 'confirmed' },
    ]);
    return { value: result.value ?? [], slot: result.context?.slot ?? null };
  }
}

/** Verify every pool owner in batches; the slot comes from the same RPC response. */
export async function verifyPoolOwners(cg, rows) {
  const out = [];
  for (let i = 0; i < rows.length; i += 100) {
    const chunk = rows.slice(i, i + 100);
    try {
      const { value, slot } = await cg.getMultipleAccounts(chunk.map((p) => p.address));
      chunk.forEach((p, j) => {
        const acct = value[j];
        out.push({
          address: p.address,
          owner_program: acct?.owner ?? null,
          verified: Boolean(acct?.owner),
          slot: acct?.owner ? slot : null,
        });
      });
    } catch {
      for (const p of chunk) out.push({ address: p.address, owner_program: null, verified: false, slot: null });
    }
  }
  return out;
}

// ---------------------------------------------------------------- fixtures

export async function loadFixture(slug, env, fetchImpl = fetch) {
  if (env?.__FIXTURES && env.__FIXTURES[slug]) return env.__FIXTURES[slug];
  if (typeof globalThis !== 'undefined' && globalThis.__CROSSBOOK_FIXTURES?.[slug]) return globalThis.__CROSSBOOK_FIXTURES[slug];
  if (env?.ASSETS) {
    const r = await env.ASSETS.fetch(new Request(`https://assets.local/fixtures/${slug}.json`));
    if (r.ok) return r.json();
  }
  if (typeof process !== 'undefined' && process.versions?.node) {
    const { readFile } = await import('node:fs/promises');
    const path = await import('node:path');
    const here = path.dirname(new URL(import.meta.url).pathname);
    const raw = await readFile(path.join(here, '..', '..', 'fixtures', `${slug}.json`), 'utf8');
    return JSON.parse(raw);
  }
  throw new Error(`fixture ${slug} not bundled`);
}

// ---------------------------------------------------------------- shaping

const isClmm = (dex) => ['raydium-clmm', 'orca', 'meteora', 'pancakeswap-v3-solana', 'zerofi', 'byreal'].includes(dex);

/** One-way impact for a pool at a given notional, using the pool's declared model. */
export function impactForPool(p, sizeUsd) {
  const feeBps = p.fee_bps_assumed ?? FEE_BPS[p.dex] ?? 30;
  const tvl = p.tvl_usd;
  if (isClmm(p.dex)) {
    const r = clmmApproxImpact({ sizeUsd, tvlUsd: tvl, feeBps, concentration: CLMM_CONCENTRATION[p.dex] ?? 1 });
    return { impactBps: Math.max(0, r.impactBps), feeBps, model: `clmm-approx ×${CLMM_CONCENTRATION[p.dex] ?? 1}` };
  }
  const quoteReserve = tvl / 2;
  const baseReserve = quoteReserve / p.price_usd;
  const r = constantProductImpact({ sizeUsd, baseReserve, quoteReserve, feeBps });
  return { impactBps: r.impactBps, feeBps, model: 'constant-product' };
}

const CURVE_SIZES = [1000, 2000, 5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000, 2500000, 5000000];

function shapePool(p, sizeUsd) {
  const feeBps = p.fee_bps_assumed ?? FEE_BPS[p.dex] ?? 30;
  const tvl = p.tvl_usd;
  const spot = p.price_usd;
  const clmm = isClmm(p.dex);
  let impact;
  if (clmm) {
    impact = clmmApproxImpact({ sizeUsd, tvlUsd: tvl, feeBps, concentration: CLMM_CONCENTRATION[p.dex] ?? 1 });
    impact.impactBps = Math.max(0, impact.impactBps);
  } else {
    // constant product from TVL: each side = TVL/2 in USD terms
    const quoteReserve = tvl / 2;
    const baseReserve = quoteReserve / spot;
    impact = constantProductImpact({ sizeUsd, baseReserve, quoteReserve, feeBps });
  }
  const prioFeeUsd = 0; // priority fee is a fixed lamport cost, reported separately
  const cost = totalBpsCost({ impactBps: impact.impactBps, feeBps, priorityFeeUsd: prioFeeUsd, sizeUsd });
  const fillPrice = spot * (1 + cost.totalBps / BPS);
  const capacity = clmm
    ? clmmCapacity({ tvlUsd: tvl, feeBps, concentration: CLMM_CONCENTRATION[p.dex] ?? 1 })
    : capacityCurve({ baseReserve: tvl / 2 / spot, quoteReserve: tvl / 2, feeBps });
  const cap = hardSizeCap({ capacity, tvlUsd: tvl });
  return {
    venue: p.label ?? p.dex,
    dex: p.dex,
    pool: p.address,
    tvl_usd: tvl,
    spot_price: spot,
    fee_bps: feeBps,
    impact_bps: cost.impactBps,
    priority_bps: cost.priorityBps,
    total_bps: cost.totalBps,
    fill_price: fillPrice,
    model: clmm ? `clmm-approx ×${CLMM_CONCENTRATION[p.dex] ?? 1}` : 'constant-product',
    capacity: capacity.map((c) => ({ thresholdBps: c.thresholdBps, sizeUsd: c.sizeUsd })),
    curve: CURVE_SIZES.map((size) => {
      const r = impactForPool(p, size);
      return { size, impact_bps: r.impactBps, total_bps: r.impactBps + r.feeBps };
    }),
    hard_cap: cap,
    volume_h24_usd: p.volume_h24_usd,
  };
}

function attachOwners(venues, owners) {
  const byAddr = new Map((owners ?? []).map((o) => [o.address, o]));
  return venues.map((v) => {
    const o = byAddr.get(v.pool);
    return {
      ...v,
      owner_program: o?.owner_program ?? null,
      owner_program_name: o?.owner_program ? (DEX_PROGRAM_NAMES[o.owner_program] ?? 'unknown program') : null,
      owner_verified: Boolean(o?.owner_program),
      owner_slot: o?.slot ?? null,
    };
  });
}

function cexMidOf(fixture) {
  if (fixture.cex?.mid_usd) return { mid: fixture.cex.mid_usd, source: 'coingecko', endpoint: fixture.cex.endpoint_price };
  // RWA pairs have no CEX mid; use the CoinGecko RWA reference.
  const ref = fixture.rwa?.reference?.row?.tokenized_market_data?.current_price;
  if (ref) return { mid: ref, source: 'coingecko-rwa', endpoint: fixture.rwa.reference.endpoint };
  return { mid: null, source: null, endpoint: null };
}

/** Build the quote ladder + capacity + hard cap panel. */
export function buildBook(fixture, { pair, sizeUsd, mode, priorityFeeUsd = 0 }) {
  const as_of = fixture.as_of;
  const slot = fixture.slot;
  const prov = (endpoint) => ({ source: mode === 'demo' ? 'coingecko-fixture' : 'coingecko-pro', endpoint, as_of, slot });
  const midInfo = cexMidOf(fixture);
  const venues = attachOwners(fixture.pools.map((p) => shapePool(p, sizeUsd)), fixture.owners);

  for (const v of venues) {
    const cost = totalBpsCost({ impactBps: v.impact_bps, feeBps: v.fee_bps, priorityFeeUsd, sizeUsd });
    v.total_bps = cost.totalBps;
    v.priority_bps = cost.priorityBps;
    v.fill_price = v.spot_price * (1 + cost.totalBps / BPS);
  }

  const prices = venues.map((v) => v.spot_price).filter((x) => x > 0);
  const dispersionBps = prices.length > 1 ? basisBps(Math.max(...prices), Math.min(...prices)) : 0;
  const best = [...venues].sort((a, b) => a.total_bps - b.total_bps)[0] ?? null;

  const rawTickers = fixture.cex?.tickers ?? [];
  const staleExcluded = rawTickers.filter((t) => t.is_stale).length;
  const freshTickers = rawTickers.filter((t) => !t.is_stale && !t.is_anomaly);
  const depthOnly = freshTickers.filter((t) => (t.cost_to_move_up_usd ?? 0) > 0 || (t.cost_to_move_down_usd ?? 0) > 0);
  const depthTickers = (depthOnly.length ? depthOnly : freshTickers).slice(0, 5).map((t) => ({
    exchange: t.exchange,
    pair: t.pair,
    last_usd: t.last_usd,
    cost_to_move_up_usd: t.cost_to_move_up_usd ?? 0,
    cost_to_move_down_usd: t.cost_to_move_down_usd ?? 0,
    spread_pct: t.spread_pct ?? null,
    provenance: prov(fixture.cex?.endpoint_tickers ?? `/coins/${PAIRS[pair]?.cexId ?? pair}/tickers?depth=true`),
  }));

  return {
    mode,
    pair,
    size_usd: sizeUsd,
    as_of,
    slot,
    cex_mid: midInfo.mid == null ? unavailable('no CEX reference for this pair') : metric(midInfo.mid, 'USD', prov(midInfo.endpoint)),
    cex_source: midInfo.source,
    priority_fee: {
      value: fixture.priority_fee_lamports_median,
      unit: 'lamports',
      source: 'solana-rpc',
      endpoint: 'getRecentPrioritizationFees',
      as_of,
      slot,
    },
    venues: venues.map((v) => ({
      ...v,
      provenance: prov(`/onchain/networks/solana/pools/${v.pool}`),
    })),
    dispersion_bps: metric(dispersionBps, 'bps', prov('derived:max/min venue price')),
    best_venue: best?.venue ?? null,
    best_total_bps: best?.total_bps ?? null,
    cex_depth: depthTickers,
    stale_excluded: staleExcluded,
    stale_policy: 'tickers with is_stale=true are excluded from every derived metric and counted here',
  };
}

/** Build the basis tape + perp table + RWA premium strip. */
export function buildBasis(fixture, { pair, mode }) {
  const as_of = fixture.as_of;
  const slot = fixture.slot;
  const prov = (endpoint) => ({ source: mode === 'demo' ? 'coingecko-fixture' : 'coingecko-pro', endpoint, as_of, slot });

  const candles = normalizeOhlcv(fixture.ohlcv.day);
  const regime = regimeFromCandles(candles);
  const midInfo = cexMidOf(fixture);
  const dexPx = fixture.pools[0]?.price_usd ?? null;
  const dexVsCex = midInfo.mid && dexPx ? basisBps(dexPx, midInfo.mid) : null;

  // z-score: pool daily closes vs CEX (or RWA reference) daily closes, 30 days.
  const refSeries = fixture.cex_history?.prices ?? fixture.rwa?.history ?? [];
  const aligned = alignDaily(candles.map((c) => [c.ts, c.close]), refSeries);
  const series = basisSeries(aligned);
  const z = basisZ(series, 10);

  const perps = (fixture.perps ?? []).map((p) => ({
    ...p,
    funding_unit: 'raw_field_from_coingecko (not normalized; do not multiply)',
    basis_unit: 'percent (field is already %)',
    provenance: prov('/derivatives?include_tickers=all'),
  }));
  const perp = perps.length ? perpSummary(perps) : null;

  let rwa = null;
  if (fixture.rwa) {
    const session = usEquitySession(new Date(as_of));
    const strip = [];
    const refs = fixture.rwa.premium_strip ?? {};
    for (const [sym, entry] of Object.entries(fixture.rwa.strip_pools ?? {})) {
      const ref = refs[sym]?.row?.tokenized_market_data?.current_price ?? null;
      const px = entry.pool.price_usd;
      strip.push({
        symbol: sym.toUpperCase() + 'x',
        pool_price_usd: px,
        reference_price_usd: ref,
        premium_bps: ref ? rwaPremium(px, ref).premiumBps : null,
        reference_as_of: refs[sym]?.row?.tokenized_market_data?.last_updated ?? null,
        pool: entry.pool.address,
        venue: entry.label,
        provenance: prov(`/onchain/networks/solana/pools/${entry.pool.address}`),
      });
    }
    const spyRef = fixture.rwa.reference.row.tokenized_market_data.current_price;
    strip.unshift({
      symbol: 'SPYx',
      pool_price_usd: dexPx,
      reference_price_usd: spyRef,
      premium_bps: dexPx && spyRef ? rwaPremium(dexPx, spyRef).premiumBps : null,
      reference_as_of: fixture.rwa.reference.row.tokenized_market_data.last_updated,
      pool: fixture.pools[0]?.address ?? null,
      venue: fixture.pools[0]?.label ?? null,
      provenance: prov(fixture.rwa.reference.endpoint),
    });
    rwa = {
      reference_symbol: fixture.rwa.symbol,
      reference_endpoint: fixture.rwa.reference.endpoint,
      market: session,
      strip,
      history: fixture.rwa.history,
      tickers: fixture.rwa.tickers.slice(0, 8),
      stale_tickers_excluded: fixture.rwa.tickers.filter((t) => t.is_stale).length,
    };
  }

  return {
    mode,
    pair,
    as_of,
    slot,
    dex_vs_cex_bps: dexVsCex == null ? unavailable('no reference price') : metric(dexVsCex, 'bps', prov('derived:pool price vs CoinGecko reference')),
    basis_series: series,
    basis_z: z.value == null ? unavailable(z.reason, { n: z.n }) : metric(z.value, 'z', { ...prov(fixture.cex_history?.endpoint ?? fixture.rwa?.history_endpoint ?? 'derived'), note: `n=${z.n} mean=${z.mean_bps?.toFixed(1)}bps sd=${z.sd_bps?.toFixed(1)}bps` }),
    regime: {
      ...regime,
      provenance: prov(fixture.ohlcv.endpoint_day),
    },
    perps,
    perp_summary: perp ? { ...perp, provenance: prov('/derivatives?include_tickers=all') } : unavailable('no derivative rows for this asset'),
    rwa,
    stale_excluded: (fixture.cex?.tickers ?? []).filter((t) => t.is_stale).length,
  };
}

// ---------------------------------------------------------------- live

async function livePoolsForPair(cg, meta) {
  const resp = await cg.pro(`/onchain/networks/solana/tokens/${meta.baseMint}/pools`, { include: 'base_token,quote_token,dex', page: '1' });
  const usdc = meta.quoteMint;
  return (resp.body.data ?? [])
    .filter((p) => {
      const qId = p.relationships?.quote_token?.data?.id ?? '';
      const bId = p.relationships?.base_token?.data?.id ?? '';
      return (qId.endsWith('_' + usdc) || bId.endsWith('_' + usdc)) && Number(p.attributes?.reserve_in_usd ?? 0) > 10_000;
    })
    .sort((a, b) => Number(b.attributes?.reserve_in_usd ?? 0) - Number(a.attributes?.reserve_in_usd ?? 0))
    .slice(0, 6)
    .map((p) => {
      const bId = p.relationships?.base_token?.data?.id ?? '';
      const isBase = bId.endsWith('_' + meta.baseMint);
      const px = Number(isBase ? p.attributes.base_token_price_usd : p.attributes.quote_token_price_usd);
      const dex = p.relationships?.dex?.data?.id ?? 'unknown';
      return {
        address: p.attributes.address,
        label: ({
          orca: 'Orca Whirlpool',
          raydium: 'Raydium AMM v4',
          'raydium-clmm': 'Raydium CLMM',
          'raydium-cpmm': 'Raydium CPMM',
          meteora: 'Meteora DLMM',
          'meteora-dlmm': 'Meteora DLMM',
          'meteora-pools': 'Meteora Pools',
          phoenix: 'Phoenix',
          openbook: 'OpenBook v2',
          lifinity: 'Lifinity',
          pumpswap: 'PumpSwap',
          'pancakeswap-v3-solana': 'PancakeSwap V3',
          zerofi: 'ZeroFi',
          byreal: 'Byreal'
        }[dex] ?? `${dex} · ${p.attributes.address.slice(0, 4)}`),
        dex,
        tvl_usd: Number(p.attributes.reserve_in_usd),
        price_usd: px,
        volume_h24_usd: Number(p.attributes.volume_usd?.h24 ?? 0),
        fee_bps_assumed: FEE_BPS[dex] ?? 30,
      };
    })
    .filter((p) => p.price_usd > 0);
}

async function liveBook(cg, pair, sizeUsd) {
  const meta = PAIRS[pair];
  const [rows, simple, tickers, rwaRef, slot] = await Promise.all([
    livePoolsForPair(cg, meta),
    meta.cexId ? cg.pro('/simple/price', { ids: meta.cexId, vs_currencies: 'usd', include_24hr_vol: 'true', include_last_updated_at: 'true' }) : Promise.resolve(null),
    meta.cexId ? cg.pro(`/coins/${meta.cexId}/tickers`, { depth: 'true', order: 'volume_desc' }) : Promise.resolve(null),
    meta.rwaId ? cg.pro('/rwas/markets', { symbols: 'spy', include_non_tokenized: 'true' }) : Promise.resolve(null),
    cg.rpc('getSlot', [{ commitment: 'confirmed' }]).catch(() => null),
  ]);

  const owners = await verifyPoolOwners(cg, rows);

  const tickerRows = (tickers?.body?.tickers ?? [])
    .filter((t) => ['USD', 'USDT', 'USDC'].includes(t.target) && t.converted_last?.usd)
    .map((t) => ({
      exchange: t.market?.name,
      pair: `${t.base}/${t.target}`,
      last_usd: Number(t.converted_last.usd),
      volume_usd: Number(t.converted_volume?.usd ?? 0),
      cost_to_move_up_usd: Number(t.cost_to_move_up_usd ?? 0),
      cost_to_move_down_usd: Number(t.cost_to_move_down_usd ?? 0),
      spread_pct: t.bid_ask_spread_percentage != null ? Number(t.bid_ask_spread_percentage) : null,
      is_stale: !!t.is_stale,
      is_anomaly: !!t.is_anomaly,
      timestamp: t.timestamp,
    }))
    .sort((a, b) => b.volume_usd - a.volume_usd).slice(0, 24);

  const livePools = rows.map((p) => ({ ...p, name: pair }));
  const fixture = {
    as_of: new Date().toISOString(), slot,
    priority_fee_lamports_median: 0,
    cex: simple ? {
      mid_usd: simple.body[meta.cexId]?.usd ?? null,
      endpoint_price: simple.endpoint,
      endpoint_tickers: tickers?.endpoint ?? `/coins/${meta.cexId}/tickers?depth=true`,
      tickers: tickerRows,
    } : null,
    rwa: rwaRef?.body?.[0] ? {
      symbol: 'spy',
      reference: { row: rwaRef.body[0], endpoint: rwaRef.endpoint },
    } : null,
    pools: livePools, owners,
  };
  const book = buildBook(fixture, { pair, sizeUsd, mode: 'live' });
  const refEp = simple?.endpoint ?? rwaRef?.endpoint ?? '';
  book.cex_mid = book.cex_mid?.value == null ? book.cex_mid : metric(book.cex_mid.value, 'USD', { source: meta.rwaId ? 'coingecko-rwa' : 'coingecko-pro', endpoint: refEp, as_of: fixture.as_of, slot });
  return book;
}

async function liveBasis(cg, pair) {
  const meta = PAIRS[pair];
  const [rows, deriv, simple, rwa, rwaTickers] = await Promise.all([
    livePoolsForPair(cg, meta),
    pair === 'SOL/USDC' ? cg.pro('/derivatives', { include_tickers: 'all' }) : Promise.resolve(null),
    meta.cexId ? cg.pro('/simple/price', { ids: meta.cexId, vs_currencies: 'usd' }) : Promise.resolve(null),
    meta.rwaId ? cg.pro('/rwas/markets', { symbols: 'spy,nvda,tsla', include_non_tokenized: 'true' }) : Promise.resolve(null),
    meta.rwaId ? cg.pro(`/rwas/${meta.rwaId}/tickers`, { depth: 'true' }).catch(() => null) : Promise.resolve(null),
  ]);
  const top = rows[0];
  if (!top) throw new Error(`no pool for ${pair}`);
  const pool = top.address;
  const [day, history] = await Promise.all([
    cg.pro(`/onchain/networks/solana/pools/${pool}/ohlcv/day`, { aggregate: '1', limit: '60' }),
    meta.cexId ? cg.pro(`/coins/${meta.cexId}/market_chart`, { vs_currency: 'usd', days: '30', interval: 'daily' }) : cg.pro(`/rwas/${meta.rwaId}/market_chart`, { vs_currency: 'usd', days: '30' }),
  ]);
  const cexHist = meta.cexId ? history.body.prices : null;
  const rwaRows = Array.isArray(rwa?.body) ? rwa.body : [];
  const bySym = Object.fromEntries(rwaRows.map((x) => [String(x.symbol || '').toLowerCase(), { row: x }]));
  const spyRow = bySym.spy?.row ?? rwaRows[0] ?? null;
  const rwaTks = (rwaTickers?.body?.tickers ?? [])
    .filter((t) => t.converted_last?.usd)
    .slice(0, 8)
    .map((t) => ({
      market: t.market?.name ?? 'venue',
      last_usd: Number(t.converted_last.usd),
      spread_pct: t.bid_ask_spread_percentage != null ? Number(t.bid_ask_spread_percentage) : null,
      is_stale: !!t.is_stale,
    }));

  const fixture = {
    as_of: new Date().toISOString(), slot: null,
    cex: meta.cexId ? { mid_usd: simple?.body?.[meta.cexId]?.usd ?? null, tickers: [] } : null,
    cex_history: cexHist ? { prices: cexHist, endpoint: history.endpoint } : null,
    pools: [top],
    owners: [],
    ohlcv: { day: day.body.data.attributes.ohlcv_list, endpoint_day: day.endpoint },
    perps: deriv ? deriv.body.filter((t) => t.index_id === 'SOL').map((t) => ({
      market: t.market, symbol: t.symbol, exchange_id: t.exchange_id, contract_type: t.contract_type,
      price: Number(t.price), index: Number(t.index), basis_pct: Number(t.basis), funding_rate_raw: Number(t.funding_rate),
      open_interest_usd: Number(t.open_interest), volume_24h_usd: Number(t.volume_24h), spread_pct: Number(t.spread ?? 0), last_traded_at: t.last_traded_at,
    })).sort((a, b) => b.open_interest_usd - a.open_interest_usd) : [],
    rwa: spyRow ? {
      symbol: 'spy',
      reference: { row: spyRow, endpoint: rwa.endpoint },
      history: history.body.tokenized_prices ?? [],
      history_endpoint: history.endpoint,
      premium_strip: bySym,
      strip_pools: {},
      tickers: rwaTks,
    } : null,
  };
  return buildBasis(fixture, { pair, mode: 'live' });
}

// ---------------------------------------------------------------- public

export async function getBook({ pair, sizeUsd, mode, env, fetchImpl, cache }) {
  const cg = new CG(env, fetchImpl);
  const meta = PAIRS[pair];
  if (!meta) throw new Error(`unknown pair ${pair}`);
  if (mode === 'demo') {
    const fixture = await loadFixture(meta.slug, env, fetchImpl);
    return buildBook(fixture, { pair, sizeUsd, mode: 'demo' });
  }
  return cached(cache, `book:${pair}:${sizeUsd}`, 30, async () => {
    try {
      return await liveBook(cg, pair, sizeUsd);
    } catch (e) {
      return {
        mode: 'live', pair, size_usd: sizeUsd, as_of: new Date().toISOString(), slot: null,
        unavailable: true, reason: String(e.message || e),
        cex_mid: unavailable('upstream failed'), venues: [], dispersion_bps: unavailable('upstream failed'),
      };
    }
  });
}

export async function getBasis({ pair, mode, env, fetchImpl, cache }) {
  const cg = new CG(env, fetchImpl);
  const meta = PAIRS[pair];
  if (!meta) throw new Error(`unknown pair ${pair}`);
  if (mode === 'demo') {
    const fixture = await loadFixture(meta.slug, env, fetchImpl);
    return buildBasis(fixture, { pair, mode: 'demo' });
  }
  return cached(cache, `basis:${pair}`, 60, async () => {
    try {
      return await liveBasis(cg, pair);
    } catch (e) {
      return {
        mode: 'live', pair, as_of: new Date().toISOString(), slot: null,
        unavailable: true, reason: String(e.message || e),
        dex_vs_cex_bps: unavailable('upstream failed'), perps: [], rwa: null,
      };
    }
  });
}
