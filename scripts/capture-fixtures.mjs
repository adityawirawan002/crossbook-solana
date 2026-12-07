#!/usr/bin/env node
// CROSSBOOK fixture capture. Reads the CoinGecko Pro key from env or a local
// secrets file into memory only. It is NEVER printed, logged, or written.
// Output: fixtures/*.json containing only public market data + provenance.
import { writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'fixtures');
const SECRETS = process.env.COINGECKO_SECRETS_FILE || '/home/kkali/Pictures/moni/.secrets/coingecko_hackathon.json';
const RPC = process.env.SOLANA_RPC_URL || 'https://solana-rpc.publicnode.com';
const PRO = 'https://pro-api.coingecko.com/api/v3';

async function loadKey() {
  if (process.env.COINGECKO_API_KEY) return process.env.COINGECKO_API_KEY.trim();
  const { readFile } = await import('node:fs/promises');
  const raw = JSON.parse(await readFile(SECRETS, 'utf8'));
  const k = raw.api_key || raw.key || raw.token;
  if (!k) throw new Error('no api key in secrets file');
  return String(k).trim();
}
const KEY = await loadKey();

async function cg(pathname, params = {}) {
  const u = new URL(PRO + pathname);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, String(v));
  const r = await fetch(u, { headers: { 'x-cg-pro-api-key': KEY, accept: 'application/json' } });
  if (!r.ok) throw new Error(`CG ${r.status} ${pathname}`);
  return { body: await r.json(), endpoint: pathname + (u.search ? '?' + u.searchParams.toString() : '') };
}

async function rpc(method, params) {
  const r = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!r.ok) throw new Error(`RPC ${r.status} ${method}`);
  const j = await r.json();
  if (j.error) throw new Error(`RPC ${method}: ${j.error.message}`);
  return j.result;
}

const PAIRS = [
  {
    id: 'SOL/USDC', slug: 'sol-usdc', base: 'SOL', quote: 'USDC',
    baseMint: 'So11111111111111111111111111111111111111112',
    quoteMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    baseDecimals: 9, quoteDecimals: 6,
    cexId: 'solana', cexTickers: '/coins/solana/tickers',
    cexExchanges: 'binance,okx,bybit,kraken,coinbase',
    ohlcvPool: 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE',
    cexHistoryId: 'solana',
    pools: [
      { address: 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE', dex: 'orca', label: 'Orca Whirlpool' },
      { address: '3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv', dex: 'raydium-clmm', label: 'Raydium CLMM' },
      { address: '5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6', dex: 'meteora', label: 'Meteora DLMM' },
      { address: 'DJNtGuBGEQiUCWE8F981M2C3ZghZt2XLD8f2sQdZ6rsZ', dex: 'pancakeswap-v3-solana', label: 'PancakeSwap V3' },
      { address: 'BGm1tav58oGcsQJehL9WXBFXF7D27vZsKefj4xJKD5Y', dex: 'meteora', label: 'Meteora DLMM · 2' },
      { address: 'BwNJma5cJzn9jobrsc4d7UuWHekjai1B7oUdRzRnVqAM', dex: 'zerofi', label: 'ZeroFi' },
    ],
  },
  {
    id: 'JUP/USDC', slug: 'jup-usdc', base: 'JUP', quote: 'USDC',
    baseMint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    quoteMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    baseDecimals: 6, quoteDecimals: 6,
    cexId: 'jupiter-exchange-solana', cexTickers: '/coins/jupiter-exchange-solana/tickers',
    cexExchanges: null,
    ohlcvPool: 'HfgjZDmexhFVD28Vkb1NbQwWeXP3uDcVTLPjSGHmRHhL',
    cexHistoryId: 'jupiter-exchange-solana',
    pools: [
      { address: 'HfgjZDmexhFVD28Vkb1NbQwWeXP3uDcVTLPjSGHmRHhL', dex: 'meteora', label: 'Meteora DLMM' },
      { address: 'Et6HnPjetV8AzmxNAfzKJ6ax5VM82ZB7phY465Ns5iZW', dex: 'zerofi', label: 'ZeroFi' },
      { address: '4Ui9QdDNuUaAGqCPcDSp191QrixLzQiLxJ1Gnqvz3szP', dex: 'orca', label: 'Orca Whirlpool' },
      { address: 'C8Gr6AUuq9hEdSYJzoEpNcdjpojPZwqG5MtQbeouNNwg', dex: 'meteora', label: 'Meteora DLMM · JUP/SOL' },
      { address: 'C1MgLojNLWBKADvu9BHdtgzz1oZX4dZ5zGdGcgvvW8Wz', dex: 'orca', label: 'Orca Whirlpool · JUP/SOL' },
    ],
  },
  {
    id: 'SPYx/USDC', slug: 'spyx-usdc', base: 'SPYx', quote: 'USDC',
    baseMint: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W',
    quoteMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    baseDecimals: 8, quoteDecimals: 6,
    cexId: null, cexTickers: null, cexExchanges: null,
    rwaSymbol: 'spy', rwaId: 'spdr-s-p-500-etf-trust',
    rwaStripPools: {
      nvda: { address: '49iMatQtoyabsYAQc8GafVq6aeBFVDxSRH44oiatyyw6', label: 'Raydium CLMM' },
      tsla: { address: '8aDaBQkTrS6HVMjyc6EZebgdiaXhLYGriDWKWWp1NpFF', label: 'Raydium CLMM' },
    },
    ohlcvPool: '6truu3rZuiB9rKQg4VYC3Dt3QwV7DgwGqXrYUcrvnDDE',
    pools: [
      { address: '6truu3rZuiB9rKQg4VYC3Dt3QwV7DgwGqXrYUcrvnDDE', dex: 'raydium-clmm', label: 'Raydium CLMM' },
      { address: '4pCZCVEiYyT4efNdXUdL2tJF8VGMgiMXrZWq6FiNXhRw', dex: 'raydium-clmm', label: 'Raydium CLMM · 2' },
      { address: '27x6aSxcAm6SoazoxmmTtFg6fWMQuNmdKJmHagq1DUZy', dex: 'byreal', label: 'Byreal' },
      { address: 'Fae5dWVntUt6zbWu2voXxioDpMii7SqQwtsxBmoVCsHR', dex: 'orca', label: 'Orca Whirlpool' },
      { address: 'Ph2aw6fSKja9MT39L27gwJcZi3F8hZL4xMnuVh36h8a', dex: 'pancakeswap-v3-solana', label: 'PancakeSwap V3' },
    ],
  },
];

const FEE_BPS_ASSUMED = {
  'orca': 4, 'raydium-clmm': 4, 'meteora': 25,
  'pancakeswap-v3-solana': 5, 'zerofi': 5, 'byreal': 5,
};

function trimPool(a, rel) {
  return {
    address: a.address,
    name: a.name,
    dex: rel?.dex?.data?.id ?? null,
    tvl_usd: Number(a.reserve_in_usd),
    price_usd: Number(a.base_token_price_usd),
    quote_price_usd: Number(a.quote_token_price_usd),
    volume_h24_usd: Number(a.volume_usd?.h24 ?? 0),
    created_at: a.pool_created_at ?? null,
    price_change_h24: Number(a.price_change_percentage?.h24 ?? 0),
    fee_bps_assumed: FEE_BPS_ASSUMED[rel?.dex?.data?.id] ?? 30,
  };
}

function downsampleDaily(rows) {
  const byDay = new Map();
  for (const [ts, px] of rows) {
    const day = Math.floor(ts / 86400000) * 86400000;
    byDay.set(day, px);
  }
  return [...byDay.entries()].sort((a, b) => a[0] - b[0]);
}

const capturedAt = new Date().toISOString();
const slotResult = await rpc('getSlot', [{ commitment: 'confirmed' }]);
const slot = slotResult;
const fees = await rpc('getRecentPrioritizationFees', [[]]);
const feeVals = fees.map((f) => f.prioritizationFee).sort((a, b) => a - b);
const medianPriority = feeVals[Math.floor(feeVals.length / 2)] ?? 0;

const manifest = { captured_at: capturedAt, slot, rpc: RPC, priority_fee_lamports_median: medianPriority, files: [] };
const written = [];

// ---- RWA reference markets + premium strip universe
const rwa = {};
for (const sym of ['spy', 'nvda', 'tsla']) {
  const { body, endpoint } = await cg('/rwas/markets', { symbols: sym, include_non_tokenized: 'true' });
  rwa[sym] = { row: body[0], endpoint, as_of: capturedAt };
}
const spyChart = await cg(`/rwas/${PAIRS[2].rwaId}/market_chart`, { vs_currency: 'usd', days: '30' });
const spyDaily = downsampleDaily(spyChart.body.tokenized_prices);
const spyTickers = await cg(`/rwas/${PAIRS[2].rwaId}/tickers`, { depth: 'true' });
const spyTickerRows = spyTickers.body.tickers
  .filter((t) => t.converted_last?.usd)
  .map((t) => ({
    market: t.market?.name, base: t.base, target: t.target,
    last_usd: Number(t.converted_last.usd), volume_usd: Number(t.converted_volume?.usd ?? 0),
    cost_to_move_up_usd: t.cost_to_move_up_usd ?? null,
    spread_pct: t.bid_ask_spread_percentage ?? null,
    is_stale: !!t.is_stale, is_anomaly: !!t.is_anomaly,
    timestamp: t.timestamp ?? null,
  }))
  .sort((a, b) => b.volume_usd - a.volume_usd)
  .slice(0, 30);

// ---- derivatives (SOL perps)
const deriv = await cg('/derivatives', { include_tickers: 'all' });
const solPerps = deriv.body
  .filter((t) => t.index_id === 'SOL')
  .map((t) => ({
    market: t.market, symbol: t.symbol, exchange_id: t.exchange_id,
    contract_type: t.contract_type, price: Number(t.price), index: Number(t.index),
    basis_pct: Number(t.basis), funding_rate_raw: Number(t.funding_rate),
    open_interest_usd: Number(t.open_interest), volume_24h_usd: Number(t.volume_24h),
    spread_pct: Number(t.spread ?? 0), last_traded_at: t.last_traded_at,
  }))
  .sort((a, b) => b.open_interest_usd - a.open_interest_usd);

for (const p of PAIRS) {
  const pools = [];
  for (const spec of p.pools) {
    const { body } = await cg(`/onchain/networks/solana/pools/${spec.address}`);
    const a = body.data.attributes;
    pools.push({ ...trimPool(a, body.data.relationships), label: spec.label });
  }

  const ohlcvDay = await cg(`/onchain/networks/solana/pools/${p.ohlcvPool}/ohlcv/day`, { aggregate: '1', limit: '60' });
  const ohlcvHour = await cg(`/onchain/networks/solana/pools/${p.ohlcvPool}/ohlcv/hour`, { aggregate: '1', limit: '24' });

  let cex = null;
  if (p.cexId) {
    const simple = await cg('/simple/price', { ids: p.cexId, vs_currencies: 'usd', include_24hr_vol: 'true', include_last_updated_at: 'true' });
    const tickers = await cg(p.cexTickers, {
      depth: 'true', order: 'volume_desc',
      ...(p.cexExchanges ? { exchange_ids: p.cexExchanges } : {}),
    });
    const rows = (tickers.body.tickers ?? [])
      .filter((t) => (t.target === 'USD' || t.target === 'USDT' || t.target === 'USDC') && t.converted_last?.usd)
      .map((t) => ({
        exchange: t.market?.name, pair: `${t.base}/${t.target}`,
        last_usd: Number(t.converted_last.usd),
        volume_usd: Number(t.converted_volume?.usd ?? 0),
        cost_to_move_up_usd: t.cost_to_move_up_usd ?? null,
        cost_to_move_down_usd: t.cost_to_move_down_usd ?? null,
        spread_pct: t.bid_ask_spread_percentage ?? null,
        is_stale: !!t.is_stale, is_anomaly: !!t.is_anomaly,
        timestamp: t.timestamp ?? null,
      }))
      .sort((a, b) => b.volume_usd - a.volume_usd)
      .slice(0, 24);
    cex = {
      id: p.cexId,
      mid_usd: simple.body[p.cexId].usd,
      volume_24h_usd: simple.body[p.cexId].usd_24h_vol ?? null,
      last_updated_at: simple.body[p.cexId].last_updated_at ?? null,
      endpoint_price: simple.endpoint, endpoint_tickers: tickers.endpoint,
      tickers: rows,
      stale_excluded: rows.filter((r) => r.is_stale).length,
    };
  }

  // Solana owner-program verification, waves of 5
  const owners = [];
  for (let i = 0; i < pools.length; i += 5) {
    const wave = pools.slice(i, i + 5);
    const res = await Promise.all(wave.map((pool) => rpc('getAccountInfo', [pool.address, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }])));
    res.forEach((r, j) => {
      owners.push({
        address: wave[j].address,
        owner_program: r.value?.owner ?? null,
        verified: !!r.value,
        slot: r.context?.slot ?? null,
      });
    });
  }

  // Jupiter plan fixture ($10k SOL→USDC) — real decoded instruction plan, no tx kept
  let jupiterPlan = null;
  try {
    const q = await fetch(`https://lite-api.jup.ag/swap/v1/quote?inputMint=So11111111111111111111111111111111111111112&outputMint=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&amount=${Math.floor((10000 / 60.2) * 1e9)}&slippageBps=50`).then((r) => r.json());
    const si = await fetch('https://lite-api.jup.ag/swap/v1/swap-instructions', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ quoteResponse: q, userPublicKey: '5TeWSsjg2gbxCyWVniXeCmwM7UtHTCK7svzJr5xYJzHf', wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true, prioritizationFeeLamports: 1000 }),
    }).then((r) => r.json());
    const steps = [
      ...(si.computeBudgetInstructions ?? []).map((ix) => ({ kind: 'compute-budget', program: ix.programId, accounts: ix.accounts?.length ?? 0, data_len: ix.data?.length ?? 0 })),
      ...(si.setupInstructions ?? []).map((ix) => ({ kind: 'setup', program: ix.programId, accounts: ix.accounts?.length ?? 0, data_len: ix.data?.length ?? 0 })),
      ...(si.swapInstruction ? [{ kind: 'swap', program: si.swapInstruction.programId, accounts: si.swapInstruction.accounts?.length ?? 0, data_len: si.swapInstruction.data?.length ?? 0 }] : []),
      ...(si.cleanupInstruction ? [{ kind: 'cleanup', program: si.cleanupInstruction.programId, accounts: si.cleanupInstruction.accounts?.length ?? 0, data_len: si.cleanupInstruction.data?.length ?? 0 }] : []),
    ];
    jupiterPlan = {
      quote: {
        inputMint: q.inputMint, outputMint: q.outputMint, inAmount: q.inAmount, outAmount: q.outAmount,
        otherAmountThreshold: q.otherAmountThreshold, priceImpactPct: q.priceImpactPct,
        slippageBps: q.slippageBps, routeLabels: (q.routePlan ?? []).map((r) => r.swapInfo?.label),
        contextSlot: q.contextSlot, swapUsdValue: q.swapUsdValue ?? null,
      },
      instructions: steps,
      address_lookup_tables: si.addressLookupTableAddresses ?? [],
      compute_unit_limit: si.computeUnitLimit ?? null,
      prioritization_fee_lamports: si.prioritizationFeeLamports ?? null,
      captured_at: capturedAt,
      source: 'lite-api.jup.ag/swap/v1/{quote,swap-instructions}',
    };
  } catch (e) {
    jupiterPlan = { error: 'unavailable at capture', captured_at: capturedAt };
  }

  let cexHistory = null;
  if (p.cexHistoryId) {
    const mc = await cg(`/coins/${p.cexHistoryId}/market_chart`, { vs_currency: 'usd', days: '30', interval: 'daily' });
    cexHistory = { prices: downsampleDaily(mc.body.prices), endpoint: mc.endpoint, as_of: capturedAt };
  }

  let rwaStrip = null;
  if (p.rwaStripPools) {
    rwaStrip = {};
    for (const [sym, spec] of Object.entries(p.rwaStripPools)) {
      const { body } = await cg(`/onchain/networks/solana/pools/${spec.address}`);
      const a = body.data.attributes;
      rwaStrip[sym] = {
        pool: trimPool(a, body.data.relationships),
        label: spec.label,
        reference: rwa[sym],
      };
    }
  }

  const fixture = {
    pair: {
      id: p.id, base: p.base, quote: p.quote,
      base_mint: p.baseMint, quote_mint: p.quoteMint,
      base_decimals: p.baseDecimals, quote_decimals: p.quoteDecimals,
      base_token_id: p.cexId, rwa_symbol: p.rwaSymbol ?? null,
    },
    as_of: capturedAt,
    slot,
    priority_fee_lamports_median: medianPriority,
    cex,
    cex_history: cexHistory,
    pools,
    ohlcv: {
      pool: p.ohlcvPool,
      endpoint_day: ohlcvDay.endpoint, endpoint_hour: ohlcvHour.endpoint,
      day: ohlcvDay.body.data.attributes.ohlcv_list,
      hour: ohlcvHour.body.data.attributes.ohlcv_list,
      order: 'newest_first_as_returned_by_coingecko',
    },
    owners,
    perps: p.id === 'SOL/USDC' ? solPerps : [],
    rwa: p.rwaSymbol ? {
      symbol: p.rwaSymbol,
      reference: rwa[p.rwaSymbol],
      history: spyDaily,
      history_endpoint: spyChart.endpoint,
      tickers: spyTickerRows,
      tickers_endpoint: spyTickers.endpoint,
      premium_strip: Object.fromEntries(['spy', 'nvda', 'tsla'].map((s) => [s, rwa[s]])),
      strip_pools: rwaStrip,
    } : null,
    jupiter_plan: jupiterPlan,
  };

  const text = JSON.stringify(fixture, null, 1);
  await writeFile(path.join(OUT, `${p.slug}.json`), text + '\n');
  const sha = createHash('sha256').update(text).digest('hex');
  written.push({ file: `fixtures/${p.slug}.json`, bytes: Buffer.byteLength(text), sha256: sha });
}

manifest.files = written;
await mkdir(OUT, { recursive: true });
await writeFile(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');
console.log(JSON.stringify({ ok: true, slot, captured_at: capturedAt, files: written.map((w) => `${w.file} ${w.bytes}B`) }, null, 1));
