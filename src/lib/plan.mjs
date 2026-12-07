// CROSSBOOK — unsigned Solana execution plan builder.
// Server never sees, requests, or stores a private key. In demo mode it returns a
// deterministic decoded instruction plan from the frozen Jupiter fixture. In live
// mode it asks Jupiter for a quote + swap instructions for the USER's public key
// and passes back the base64 transaction for the wallet to sign.
import { PAIRS, metric, unavailable } from './sources.mjs';

const JUP = 'https://lite-api.jup.ag/swap/v1';

export function toRawAmount(sizeUsd, priceUsd, decimals) {
  if (!(priceUsd > 0)) throw new Error('price must be positive');
  const units = sizeUsd / priceUsd;
  return String(Math.floor(units * 10 ** decimals));
}

/** Deterministic demo plan: derived from the frozen Jupiter quote, never invented. */
export function demoPlan(fixture, { pair, sizeUsd, userPubkey, slippageBps = 50 }) {
  const meta = PAIRS[pair];
  const plan = fixture.jupiter_plan;
  const as_of = fixture.as_of;
  const slot = fixture.slot;
  if (!plan || plan.error) {
    return { mode: 'demo', pair, size_usd: sizeUsd, unavailable: true, reason: 'no frozen Jupiter plan for this pair', as_of };
  }
  const q = plan.quote;
  // Scale the frozen quote's price to the requested size (linear price, impact caveat printed).
  const frozenSize = Number(q.swapUsdValue) || (Number(q.inAmount) / 1e9) * 60;
  const outPerUsd = Number(q.outAmount) / frozenSize;
  const estOutRaw = Math.floor(sizeUsd * outPerUsd);
  const threshold = Math.floor(estOutRaw * (1 - slippageBps / 10000));
  const steps = plan.instructions.map((ix, i) => ({
    index: i,
    kind: ix.kind,
    program_id: ix.program,
    account_count: ix.accounts,
    data_bytes: ix.data_len,
  }));
  return {
    mode: 'demo',
    pair,
    size_usd: sizeUsd,
    slippage_bps: slippageBps,
    as_of,
    slot,
    wallet: userPubkey || null,
    unsigned: true,
    note: 'Frozen decoded Jupiter route. No transaction is signed or sent by CROSSBOOK.',
    quote: {
      input_mint: q.inputMint,
      output_mint: q.outputMint,
      in_amount_raw: q.inAmount,
      out_amount_raw: q.outAmount,
      input_symbol: meta?.base ?? pair.split('/')[0],
      output_symbol: meta?.quote ?? 'USDC',
      estimated_out_raw_for_size: String(estOutRaw),
      estimated_out_usdc: +(estOutRaw / 10 ** (meta?.quoteDecimals ?? 6)).toFixed(2),
      min_out_raw: String(threshold),
      min_out_usdc: +(threshold / 10 ** (meta?.quoteDecimals ?? 6)).toFixed(2),
      route_labels: q.routeLabels,
      price_impact_pct: q.priceImpactPct,
      jupiter_context_slot: q.contextSlot,
    },
    instructions: steps,
    instruction_counts: steps.reduce((acc, s) => ({ ...acc, [s.kind]: (acc[s.kind] ?? 0) + 1 }), {}),
    address_lookup_tables: plan.address_lookup_tables,
    compute_unit_limit: plan.compute_unit_limit,
    prioritization_fee_lamports: plan.prioritization_fee_lamports,
    provenance: { source: 'jupiter-fixture', endpoint: plan.source, as_of, slot },
  };
}

/** Live plan: real Jupiter quote + swap instructions for the user's public key. */
export async function livePlan({ pair, sizeUsd, userPubkey, slippageBps = 50, cexMid, env, fetchImpl = (...a) => globalThis.fetch(...a) }) {
  const meta = PAIRS[pair];
  if (!userPubkey || typeof userPubkey !== 'string' || userPubkey.length < 32) {
    return { mode: 'live', unavailable: true, reason: 'wallet not connected — connect Phantom or Solflare first' };
  }
  if (!cexMid || !(cexMid > 0)) {
    return { mode: 'live', unavailable: true, reason: 'no reference price to size the order' };
  }
  const amount = toRawAmount(sizeUsd, cexMid, meta.baseDecimals);
  const qUrl = `${JUP}/quote?inputMint=${meta.baseMint}&outputMint=${meta.quoteMint}&amount=${amount}&slippageBps=${slippageBps}`;
  const qr = await fetchImpl(qUrl, { headers: { accept: 'application/json' } });
  if (!qr.ok) throw new Error(`Jupiter quote ${qr.status}`);
  const quote = await qr.json();
  const sr = await fetchImpl(`${JUP}/swap`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      quoteResponse: quote,
      userPublicKey: userPubkey,
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: 1000,
    }),
  });
  if (!sr.ok) throw new Error(`Jupiter swap ${sr.status}`);
  const swap = await sr.json();
  return {
    mode: 'live',
    pair,
    size_usd: sizeUsd,
    slippage_bps: slippageBps,
    as_of: new Date().toISOString(),
    slot: quote.contextSlot ?? null,
    wallet: userPubkey,
    unsigned: true,
    note: 'Unsigned transaction built for your wallet. CROSSBOOK never holds a private key.',
    quote: {
      input_mint: quote.inputMint,
      output_mint: quote.outputMint,
      in_amount_raw: quote.inAmount,
      input_symbol: meta?.base ?? pair.split('/')[0],
      output_symbol: meta?.quote ?? 'USDC',
      out_amount_raw: quote.outAmount,
      estimated_out_usdc: +(Number(quote.outAmount) / 10 ** (meta?.quoteDecimals ?? 6)).toFixed(2),
      min_out_raw: quote.otherAmountThreshold,
      min_out_usdc: +(Number(quote.otherAmountThreshold) / 10 ** (meta?.quoteDecimals ?? 6)).toFixed(2),
      route_labels: (quote.routePlan ?? []).map((r) => r.swapInfo?.label),
      price_impact_pct: quote.priceImpactPct,
      jupiter_context_slot: quote.contextSlot,
    },
    swap_transaction_base64: swap.swapTransaction,
    last_valid_block_height: swap.lastValidBlockHeight,
    compute_unit_limit: swap.computeUnitLimit ?? null,
    prioritization_fee_lamports: swap.prioritizationFeeLamports ?? null,
    provenance: { source: 'jupiter-live', endpoint: '/swap/v1/{quote,swap}', as_of: new Date().toISOString(), slot: quote.contextSlot ?? null },
  };
}
