// CROSSBOOK test suite — node --test, zero dependencies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import {
  bps, constantProductImpact, clmmApproxImpact, totalBpsCost, capacityCurve, clmmCapacity,
  hardSizeCap, basisBps, zScore, mean, stdev, realizedVolBps, maxDrawdownBps, percentileRank,
} from '../src/lib/amm.mjs';
import {
  normalizeOhlcv, alignDaily, basisSeries, regimeFromCandles, perpSummary, rwaPremium, basisZ, usEquitySession,
} from '../src/lib/basis.mjs';
import { getBook, getBasis, PAIRS, waveMap, loadFixture } from '../src/lib/sources.mjs';
import { demoPlan, toRawAmount } from '../src/lib/plan.mjs';
import { handleRequest } from '../src/app.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const fx = async (slug) => JSON.parse(await readFile(path.join(ROOT, 'fixtures', `${slug}.json`), 'utf8'));

// ------------------------------------------------------------------ AMM math

test('bps converts fractions and percent correctly', () => {
  assert.equal(bps(0.01), 100);
  assert.equal(bps(-0.0005), -5);
});

test('constant-product impact is monotonic in size and matches closed form', () => {
  const baseReserve = 1_000_000;
  const quoteReserve = 60_000_000;
  const a = constantProductImpact({ sizeUsd: 10_000, baseReserve, quoteReserve, feeBps: 4 });
  const b = constantProductImpact({ sizeUsd: 100_000, baseReserve, quoteReserve, feeBps: 4 });
  const c = constantProductImpact({ sizeUsd: 1_000_000, baseReserve, quoteReserve, feeBps: 4 });
  assert.ok(a.impactBps > 0, 'small order has positive impact');
  assert.ok(b.impactBps > a.impactBps, 'impact grows with size');
  assert.ok(c.impactBps > b.impactBps, 'impact keeps growing');

  // Closed form: impact = f/(1-f) + size / Rq, in bps
  const f = 4 / 10000;
  const closed = (size) => ((f / (1 - f) + size / quoteReserve) * 10000);
  assert.ok(Math.abs(a.impactBps - closed(10_000)) < 1e-9, `${a.impactBps} vs ${closed(10_000)}`);
  assert.ok(Math.abs(c.impactBps - closed(1_000_000)) < 1e-9);
});

test('zero-size order has zero impact', () => {
  const r = constantProductImpact({ sizeUsd: 0, baseReserve: 1e6, quoteReserve: 6e7, feeBps: 4 });
  assert.equal(r.impactBps, 0);
});

test('CLMM approximation is monotonic and bounded by amplification', () => {
  const lo = clmmApproxImpact({ sizeUsd: 1_000, tvlUsd: 1_000_000, feeBps: 4, concentration: 6 });
  const hi = clmmApproxImpact({ sizeUsd: 500_000, tvlUsd: 1_000_000, feeBps: 4, concentration: 6 });
  assert.ok(lo.impactBps >= 0);
  assert.ok(hi.impactBps > lo.impactBps);
  assert.ok(hi.impactBps <= 10_000, 'impact cannot exceed 100%');

  const amp1 = clmmApproxImpact({ sizeUsd: 100_000, tvlUsd: 1_000_000, feeBps: 4, concentration: 1 });
  const amp8 = clmmApproxImpact({ sizeUsd: 100_000, tvlUsd: 1_000_000, feeBps: 4, concentration: 8 });
  assert.ok(amp8.impactBps < amp1.impactBps, 'more concentration => less impact');
});

test('CLMM amplification is capped', () => {
  const r = clmmApproxImpact({ sizeUsd: 1000, tvlUsd: 1e6, feeBps: 4, concentration: 10_000, maxAmplification: 40 });
  assert.equal(r.amplification, 40);
});

test('total cost sums impact, fee and priority drag in bps', () => {
  const r = totalBpsCost({ impactBps: 12, feeBps: 4, priorityFeeUsd: 1, sizeUsd: 10_000 });
  assert.equal(r.priorityBps, 1);
  assert.equal(r.totalBps, 17);
});

// ------------------------------------------------------------- capacity curve

test('capacity curve crosses each threshold exactly', () => {
  const baseReserve = 1_000_000;
  const quoteReserve = 60_000_000;
  const feeBps = 4;
  const curve = capacityCurve({ baseReserve, quoteReserve, feeBps, thresholdsBps: [25, 50, 100] });
  for (const point of curve) {
    const got = constantProductImpact({ sizeUsd: point.sizeUsd, baseReserve, quoteReserve, feeBps }).impactBps;
    assert.ok(Math.abs(got - point.thresholdBps) < 1e-6, `threshold ${point.thresholdBps} => ${got}`);
  }
  assert.ok(curve[0].sizeUsd < curve[1].sizeUsd && curve[1].sizeUsd < curve[2].sizeUsd, 'thresholds ordered');
});

test('capacity curve is monotonic for CLMM approximation', () => {
  const c = clmmCapacity({ tvlUsd: 2_000_000, feeBps: 4, concentration: 6, thresholdsBps: [25, 50, 100] });
  assert.ok(c[0].sizeUsd < c[1].sizeUsd && c[1].sizeUsd < c[2].sizeUsd);
  const check = clmmApproxImpact({ sizeUsd: c[1].sizeUsd, tvlUsd: 2_000_000, feeBps: 4, concentration: 6 });
  assert.ok(Math.abs(check.impactBps - 50) < 0.05, `50bps crossing got ${check.impactBps}`);
});

test('hard size cap picks the binding constraint and prints its formula', () => {
  const capacity = [{ thresholdBps: 25, sizeUsd: 10_000 }, { thresholdBps: 50, sizeUsd: 20_000 }, { thresholdBps: 100, sizeUsd: 40_000 }];
  const byImpact = hardSizeCap({ capacity, tvlUsd: 5_000_000 });
  assert.equal(byImpact.binding, 'impact');
  assert.equal(byImpact.capUsd, 20_000);
  assert.match(byImpact.formula, /min\(notional@50bps_impact, 1% × pool_TVL\)/);

  const byTvl = hardSizeCap({ capacity, tvlUsd: 1_000_000 }); // 1% = 10k < 20k
  assert.equal(byTvl.binding, 'tvl');
  assert.equal(byTvl.capUsd, 10_000);
});

test('hard size cap never exceeds either constraint', () => {
  const capacity = [{ thresholdBps: 50, sizeUsd: 123_456 }];
  const r = hardSizeCap({ capacity, tvlUsd: 9_000_000 });
  assert.ok(r.capUsd <= 123_456);
  assert.ok(r.capUsd <= 90_000);
});

// --------------------------------------------------------------- basis/regime

test('basis in bps has the right sign and magnitude', () => {
  assert.equal(basisBps(101, 100), 100);
  assert.equal(basisBps(99, 100), -100);
  assert.equal(basisBps(100, 100), 0);
});

test('z-score uses the baseline excluding the latest point', () => {
  const series = [1, 2, 3, 4, 5, 100];
  const { z, mean: m, sd } = zScore(series);
  assert.equal(m, mean([1, 2, 3, 4, 5]));
  assert.ok(Math.abs(sd - stdev([1, 2, 3, 4, 5])) < 1e-12);
  assert.ok(z > 3, `latest outlier should have high z, got ${z}`);
});

test('z-score is zero for a flat series (no divide-by-zero)', () => {
  assert.equal(zScore([5, 5, 5, 5]).z, 0);
});

test('realized vol and drawdown are non-negative and ordered', () => {
  const closes = [10, 11, 10.5, 12, 11, 9, 10];
  const vol = realizedVolBps(closes);
  const dd = maxDrawdownBps(closes);
  assert.ok(vol > 0);
  assert.ok(dd > 0);
  // peak 12 -> trough 9 = 25%
  assert.ok(Math.abs(dd - 2500) < 1e-6);
});

test('percentile rank returns 0..1', () => {
  assert.equal(percentileRank([1, 2, 3, 4], 4), 1);
  assert.equal(percentileRank([1, 2, 3, 4], 1), 0.25);
});

test('OHLCV normalization sorts newest-first input into ascending order', () => {
  const rows = [[300, 1, 2, 0.5, 1.5, 10], [100, 1, 2, 0.5, 1.2, 10], [200, 1, 2, 0.5, 1.4, 10]];
  const out = normalizeOhlcv(rows);
  assert.deepEqual(out.map((c) => c.ts), [100, 200, 300]);
});

test('alignDaily joins on UTC day across seconds and milliseconds', () => {
  const a = [[1796601600, 60]];              // seconds
  const b = [[1796601600000, 59.9]];         // milliseconds, same day
  const out = alignDaily(a, b);
  assert.equal(out.length, 1);
  assert.equal(out[0].a, 60);
});

test('basisZ refuses to compute on thin history', () => {
  const r = basisZ([{ ts: 1, basisBps: 1 }, { ts: 2, basisBps: 2 }], 10);
  assert.equal(r.value, null);
  assert.match(r.reason, /insufficient history/);
});

test('perp summary weights basis by open interest', () => {
  const rows = [
    { open_interest_usd: 900, basis_pct: 0.1, funding_rate_raw: 0.01 },
    { open_interest_usd: 100, basis_pct: -0.1, funding_rate_raw: -0.01 },
  ];
  const s = perpSummary(rows);
  assert.equal(s.venues, 2);
  assert.equal(s.open_interest_usd, 1000);
  assert.ok(Math.abs(s.oi_weighted_basis_pct - 0.08) < 1e-12);
});

test('RWA premium is positive when the pool trades above the reference', () => {
  assert.equal(rwaPremium(101, 100).premiumBps, 100);
  assert.equal(rwaPremium(99, 100).premiumBps, -100);
});

test('US equity session detects closed weekends', () => {
  const sat = new Date('2026-12-12T18:00:00Z'); // Saturday
  assert.equal(usEquitySession(sat).open, false);
  const midweek = new Date('2026-12-09T18:00:00Z'); // Wednesday 13:00 ET
  assert.equal(usEquitySession(midweek).open, true);
});

// ------------------------------------------------------------- fixtures + demo

test('all three fixtures exist with slot and as_of', async () => {
  for (const slug of ['sol-usdc', 'jup-usdc', 'spyx-usdc']) {
    const f = await fx(slug);
    assert.ok(f.as_of, `${slug} as_of`);
    assert.ok(Number.isInteger(f.slot) && f.slot > 0, `${slug} slot`);
    assert.ok(f.pools.length >= 3, `${slug} pools`);
  }
});

test('fixtures contain no api key material', async () => {
  const files = await readdir(path.join(ROOT, 'fixtures'));
  for (const f of files) {
    const text = await readFile(path.join(ROOT, 'fixtures', f), 'utf8');
    assert.ok(!/CG-[A-Za-z0-9]/.test(text), `${f} must not contain a key`);
    assert.ok(!/x-cg-pro-api-key/i.test(text), `${f} must not contain an auth header`);
  }
});

test('demo book is byte-identical across runs and opens zero sockets', async () => {
  let socketAttempts = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => { socketAttempts++; throw new Error('network forbidden in demo'); };
  try {
    const a = await getBook({ pair: 'SOL/USDC', sizeUsd: 250_000, mode: 'demo', env: {} });
    const b = await getBook({ pair: 'SOL/USDC', sizeUsd: 250_000, mode: 'demo', env: {} });
    assert.equal(JSON.stringify(a), JSON.stringify(b));
    assert.equal(socketAttempts, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('demo basis is deterministic and opens zero sockets', async () => {
  let socketAttempts = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => { socketAttempts++; throw new Error('network forbidden'); };
  try {
    const a = await getBasis({ pair: 'SPYx/USDC', mode: 'demo', env: {} });
    const b = await getBasis({ pair: 'SPYx/USDC', mode: 'demo', env: {} });
    assert.equal(JSON.stringify(a), JSON.stringify(b));
    assert.equal(socketAttempts, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('demo book reproduces the frozen SOL/USDC numbers', async () => {
  const book = await getBook({ pair: 'SOL/USDC', sizeUsd: 10_000, mode: 'demo', env: {} });
  assert.equal(book.mode, 'demo');
  assert.equal(book.venues.length, 6);
  assert.ok(book.cex_mid.value > 0);
  assert.ok(book.dispersion_bps.value > 0);
  assert.ok(book.best_venue);
  // Every venue has an owner program verified on-chain at capture time.
  for (const v of book.venues) assert.ok(v.owner_program, `${v.venue} owner program`);
});

test('every venue metric carries complete provenance', async () => {
  for (const pair of Object.keys(PAIRS)) {
    const book = await getBook({ pair, sizeUsd: 50_000, mode: 'demo', env: {} });
    const metrics = [book.cex_mid, book.dispersion_bps, ...book.venues.map((v) => v.provenance)];
    for (const m of metrics) {
      if (m?.unavailable) continue;
      assert.ok(m.source, 'source');
      assert.ok(m.endpoint !== undefined, 'endpoint');
      assert.ok(m.as_of, 'as_of');
      assert.ok('slot' in m, 'slot key');
    }
  }
});

test('stale tickers are excluded and counted', async () => {
  // Inject a stale ticker into a fixture copy and prove it is counted.
  const f = await fx('sol-usdc');
  const copy = structuredClone(f);
  copy.cex.tickers.push({ exchange: 'Ghost', last_usd: 1, volume_usd: 1, is_stale: true });
  const env = { __FIXTURES: { 'sol-usdc': copy } };
  const book = await getBook({ pair: 'SOL/USDC', sizeUsd: 10_000, mode: 'demo', env });
  assert.equal(book.stale_excluded, 1);
  assert.equal(book.venues.length, f.pools.length);
});

test('SPYx book falls back to the CoinGecko RWA reference instead of inventing a CEX mid', async () => {
  const book = await getBook({ pair: 'SPYx/USDC', sizeUsd: 10_000, mode: 'demo', env: {} });
  assert.equal(book.cex_source, 'coingecko-rwa');
  assert.ok(book.cex_mid.value > 0);
});

test('SPYx basis includes a premium strip with all three assets', async () => {
  const basis = await getBasis({ pair: 'SPYx/USDC', mode: 'demo', env: {} });
  assert.ok(basis.rwa);
  const syms = basis.rwa.strip.map((s) => s.symbol);
  assert.deepEqual(syms.slice(0, 3), ['SPYx', 'NVDAx', 'TSLAx']);
  for (const s of basis.rwa.strip) {
    assert.ok(Number.isFinite(s.premium_bps), `${s.symbol} premium`);
  }
});

test('SOL basis includes perp rows with explicit raw funding units', async () => {
  const basis = await getBasis({ pair: 'SOL/USDC', mode: 'demo', env: {} });
  assert.ok(basis.perps.length >= 5);
  for (const p of basis.perps) {
    assert.match(p.funding_unit, /raw/);
    assert.match(p.basis_unit, /percent/);
  }
  assert.ok(basis.perp_summary.open_interest_usd > 0);
});

test('SPYx basis z-score degrades cleanly (no CEX history)', async () => {
  const basis = await getBasis({ pair: 'SPYx/USDC', mode: 'demo', env: {} });
  assert.ok(basis.basis_z.unavailable || Number.isFinite(basis.basis_z.value));
});

// ---------------------------------------------------------------------- plan

test('toRawAmount converts USD notional to raw base units', () => {
  assert.equal(toRawAmount(60, 60, 9), '1000000000');
  assert.equal(toRawAmount(10, 0.2, 6), '50000000');
  assert.throws(() => toRawAmount(10, 0, 6));
});

test('demo plan is deterministic and never carries a signed transaction', async () => {
  const f = await fx('sol-usdc');
  const a = demoPlan(f, { pair: 'SOL/USDC', sizeUsd: 250_000, userPubkey: '11111111111111111111111111111111' });
  const b = demoPlan(f, { pair: 'SOL/USDC', sizeUsd: 250_000, userPubkey: '11111111111111111111111111111111' });
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.equal(a.unsigned, true);
  assert.equal(a.swap_transaction_base64, undefined);
  assert.ok(a.instructions.length > 0);
  assert.ok(a.quote.route_labels.length > 0);
});

test('demo plan instruction counts match the frozen Jupiter route', async () => {
  const f = await fx('sol-usdc');
  const plan = demoPlan(f, { pair: 'SOL/USDC', sizeUsd: 10_000 });
  const total = Object.values(plan.instruction_counts).reduce((a, b) => a + b, 0);
  assert.equal(total, f.jupiter_plan.instructions.length);
});

// ----------------------------------------------------------------------- API

test('GET /api/health returns ok and the pair list', async () => {
  const r = await handleRequest(new Request('http://x/api/health'), {});
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.deepEqual(j.pairs, ['SOL/USDC', 'JUP/USDC', 'SPYx/USDC']);
});

test('GET /api/book returns a ladder with capacity and hard cap', async () => {
  const r = await handleRequest(new Request('http://x/api/book?pair=SOL%2FUSDC&size=250000'), {});
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.venues.length, 6);
  assert.ok(j.venues[0].capacity.length === 3);
  assert.ok(j.venues[0].hard_cap.formula);
});

test('GET /api/basis returns basis, perps and regime', async () => {
  const r = await handleRequest(new Request('http://x/api/basis?pair=SOL%2FUSDC'), {});
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.ok(j.regime.realized_vol_bps_30d > 0);
  assert.ok(j.perps.length > 0);
});

test('POST /api/plan returns an unsigned demo plan', async () => {
  const r = await handleRequest(new Request('http://x/api/plan', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pair: 'SOL/USDC', amount: 250_000, slippageBps: 50 }),
  }), {});
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.unsigned, true);
  assert.equal(j.mode, 'demo');
});

test('POST /api/plan rejects a non-positive amount', async () => {
  const r = await handleRequest(new Request('http://x/api/plan', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pair: 'SOL/USDC', amount: -5 }),
  }), {});
  assert.equal(r.status, 400);
});

test('POST /api/plan in live mode without a wallet degrades cleanly', async () => {
  const r = await handleRequest(new Request('http://x/api/plan?mode=live', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pair: 'SOL/USDC', amount: 10_000, mode: 'live' }),
  }), { COINGECKO_API_KEY: 'not-a-real-key', __FETCH: async () => { throw new Error('offline'); } });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.unavailable, true);
});

test('unknown route returns 404 JSON', async () => {
  const r = await handleRequest(new Request('http://x/nope'), {});
  assert.equal(r.status, 404);
});

// ---------------------------------------------------------------------- HTML

test('HTML renders the terminal with all panels and attribution', async () => {
  const r = await handleRequest(new Request('http://x/'), {});
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /CROSSBOOK/);
  assert.match(html, /QUOTE LADDER/);
  assert.match(html, /BASIS TAPE/);
  assert.match(html, /REGIME &amp; CAP/);
  assert.match(html, /Data provided by CoinGecko/);
  assert.match(html, /On-chain data provided by GeckoTerminal/);
  assert.match(html, /data-prov=/);
  assert.match(html, /<svg/);
});

test('HTML exposes pair, size and mode controls', async () => {
  const html = await (await handleRequest(new Request('http://x/'), {})).text();
  for (const p of ['SOL/USDC', 'JUP/USDC', 'SPYx/USDC']) assert.ok(html.includes(p), p);
  for (const s of ['$1k', '$10k', '$50k', '$100k', '$250k', '$1M']) assert.ok(html.includes(s), s);
  assert.match(html, /btn-phantom/);
  assert.match(html, /btn-solflare/);
});

test('HTML escapes injected pair content', async () => {
  const r = await handleRequest(new Request('http://x/?pair=%3Cscript%3Ealert(1)%3C%2Fscript%3E'), {});
  const html = await r.text();
  assert.ok(!html.includes('<script>alert(1)</script>'));
});

// ------------------------------------------------------- graceful degradation

test('live mode with a failing upstream degrades to unavailable, never a guess', async () => {
  const env = {
    COINGECKO_API_KEY: 'not-a-real-key',
    __FETCH: async () => new Response('boom', { status: 500 }),
  };
  const book = await getBook({ pair: 'SOL/USDC', sizeUsd: 10_000, mode: 'live', env });
  assert.equal(book.unavailable, true);
  assert.ok(book.reason);
  assert.equal(book.venues.length, 0);
});

test('live basis failure degrades cleanly', async () => {
  const env = { COINGECKO_API_KEY: 'x', __FETCH: async () => { throw new Error('dns'); } };
  const basis = await getBasis({ pair: 'SOL/USDC', mode: 'live', env });
  assert.equal(basis.unavailable, true);
});

test('waveMap never exceeds the concurrency width', async () => {
  let live = 0;
  let peak = 0;
  const items = Array.from({ length: 17 }, (_, i) => i);
  await waveMap(items, 5, async () => {
    live++; peak = Math.max(peak, live);
    await new Promise((r) => setTimeout(r, 1));
    live--;
  });
  assert.ok(peak <= 5, `peak concurrency ${peak}`);
});

test('subrequest budget: a demo page issues zero upstream fetches', async () => {
  let calls = 0;
  const env = { __FETCH: async () => { calls++; return new Response('{}'); } };
  const r = await handleRequest(new Request('http://x/'), env);
  assert.equal(r.status, 200);
  assert.equal(calls, 0);
});

// ------------------------------------------------ live owner verification (P2)

import { CG, DEX_PROGRAM_NAMES, verifyPoolOwners } from '../src/lib/sources.mjs';

const POOL_OWNERS = {
  raydium: '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8',
  'raydium-clmm': 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK',
  'raydium-cpmm': 'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C',
  orca: 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc',
  meteora: 'LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo',
  'meteora-pools': 'Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB',
  phoenix: 'PhoeNiXZ8ByJGLkxNfZRnkUfjvmuYqLR89jjFHGqdXY',
  openbook: 'opnb2LAfJYbRMAHHvqjCwQxanZn7ReEHp1k81EohpZb',
  lifinity: '2wT8Yq49kHgDzXuPxZSaeLaH1qbmGXtEyPy64bL7aD3c',
  pumpswap: 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA',
};

test('every required Solana DEX program ID is named', () => {
  for (const id of Object.values(POOL_OWNERS)) assert.ok(DEX_PROGRAM_NAMES[id], id);
  assert.equal(DEX_PROGRAM_NAMES['675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8'], 'Raydium AMM v4');
  assert.equal(DEX_PROGRAM_NAMES['Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB'], 'Meteora Pools');
});

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function livePoolMock(baseMint, quoteMint) {
  const dexes = ['orca', 'raydium-clmm', 'meteora', 'raydium', 'raydium-cpmm', 'phoenix'];
  const addresses = dexes.map((_, i) => `Pool${String(i).padStart(40, '1')}`);
  const rows = dexes.map((dex, i) => ({
    id: `solana_${addresses[i]}`,
    attributes: {
      name: `POOL / USDC ${i}`,
      address: addresses[i],
      reserve_in_usd: String(1_000_000 + i * 100_000),
      volume_usd: { h24: '250000' },
      base_token_price_usd: '60',
      quote_token_price_usd: '1',
    },
    relationships: {
      dex: { data: { id: dex } },
      base_token: { data: { id: `solana_${baseMint}` } },
      quote_token: { data: { id: `solana_${quoteMint}` } },
    },
  }));
  return { addresses, rows };
}

function mockLiveBookFetch(baseMint, quoteMint) {
  const { addresses, rows } = livePoolMock(baseMint, quoteMint);
  return async (url, init = {}) => {
    const u = String(url);
    const body = init.body ? JSON.parse(init.body) : null;
    if (u.includes('/onchain/networks/solana/tokens/') && u.includes('/pools')) return jsonRes({ data: rows });
    if (u.includes('/simple/price')) return jsonRes({ solana: { usd: 60 } });
    if (u.includes('/coins/') && u.includes('/tickers')) return jsonRes({ tickers: [] });
    if (u.includes('/rwas/markets')) return jsonRes([]);
    if (body?.method === 'getSlot') return jsonRes({ jsonrpc: '2.0', id: 1, result: 480_000_000 });
    if (body?.method === 'getMultipleAccounts') {
      const asked = body.params?.[0] || [];
      return jsonRes({
        jsonrpc: '2.0', id: 1,
        result: {
          context: { slot: 480_000_123 },
          value: asked.map((addr) => ({ owner: POOL_OWNERS[dexesFor(addr, addresses, rows)] || 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc', executable: false, space: 1000 })),
        },
      });
    }
    throw new Error(`unexpected fetch ${u}`);
  };
}

function dexesFor(addr, addresses, rows) {
  const i = addresses.indexOf(addr);
  return rows[i]?.relationships?.dex?.data?.id;
}

test('getMultipleAccounts batch marks every SOL/USDC pool owner-verified with a live slot', async () => {
  const env = { COINGECKO_API_KEY: 'x', __FETCH: mockLiveBookFetch(PAIRS['SOL/USDC'].baseMint, PAIRS['SOL/USDC'].quoteMint) };
  const book = await getBook({ pair: 'SOL/USDC', sizeUsd: 10_000, mode: 'live', env });
  assert.equal(book.unavailable, undefined);
  assert.equal(book.venues.length, 6);
  for (const v of book.venues) {
    assert.equal(v.owner_verified, true, `${v.venue} owner`);
    assert.equal(v.owner_slot, 480_000_123, `${v.venue} slot`);
    assert.ok(v.owner_program_name, `${v.venue} name`);
  }
});

test('SPYx pools also verify cleanly through the batch path', async () => {
  const env = { COINGECKO_API_KEY: 'x', __FETCH: mockLiveBookFetch(PAIRS['SPYx/USDC'].baseMint, PAIRS['SPYx/USDC'].quoteMint) };
  const book = await getBook({ pair: 'SPYx/USDC', sizeUsd: 10_000, mode: 'live', env });
  assert.equal(book.unavailable, undefined);
  assert.equal(book.venues.length, 6);
  for (const v of book.venues) {
    assert.equal(v.owner_verified, true, `${v.venue} owner`);
    assert.equal(v.owner_slot, 480_000_123, `${v.venue} slot`);
  }
});

test('CG.rpc fails over to the next Solana RPC', async () => {
  const calls = [];
  const cg = new CG({ SOLANA_RPC_URL: 'https://bad.example', SOLANA_RPC_URLS: 'https://good.example' }, async (url) => {
    calls.push(String(url));
    if (String(url).includes('bad.example')) throw new Error('connect timeout');
    return jsonRes({ jsonrpc: '2.0', id: 1, result: 480_000_777 });
  });
  const slot = await cg.rpc('getSlot', []);
  assert.equal(slot, 480_000_777);
  assert.ok(calls.some((u) => u.includes('bad.example')));
  assert.ok(calls.some((u) => u.includes('good.example')));
});

test('GET /favicon.ico serves an inline SVG with HTTP 200', async () => {
  const r = await handleRequest(new Request('http://x/favicon.ico'), {});
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /image\/svg\+xml/);
  const body = await r.text();
  assert.match(body, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(body, /#2ee6a8/);
});

test('worker bundle serves favicon and health after build', async () => {
  const worker = (await import('../dist/worker.mjs')).default;
  const fav = await worker.fetch(new Request('http://x/favicon.ico'), {}, {});
  assert.equal(fav.status, 200);
  assert.match(fav.headers.get('content-type'), /image\/svg\+xml/);
  const health = await worker.fetch(new Request('http://x/api/health'), {}, {});
  assert.equal(health.status, 200);
  assert.equal((await health.json()).service, 'crossbook');
});
