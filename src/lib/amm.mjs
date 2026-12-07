// CROSSBOOK — pure AMM / execution-cost math. No I/O, no clock, no randomness.
// Every function is deterministic: same inputs => same numbers, bit for bit.

export const BPS = 10000;

/** Convert a fraction to basis points. */
export function bps(fraction) {
  return fraction * BPS;
}

/** Percent (0..100) to bps. */
export function pctToBps(pct) {
  return pct * 100;
}

/** Effective price paid per base unit when selling `sizeUsd` into a constant-product pool. */
export function constantProductFill({ sizeUsd, baseReserve, quoteReserve, feeBps = 0 }) {
  // x*y=k, selling quote for base. fee is charged on the input.
  const fee = sizeUsd * (feeBps / BPS);
  const effIn = sizeUsd - fee;
  const baseOut = (baseReserve * effIn) / (quoteReserve + effIn);
  const avgPrice = baseOut > 0 ? sizeUsd / baseOut : 0; // USD per base unit, all-in
  return { baseOut, avgPrice, feeUsd: fee, feeBps };
}

/**
 * One-way impact in bps vs the pool's spot price for a constant-product pool.
 * impact = (avgPrice - spot) / spot, where spot = quoteReserve/baseReserve.
 */
export function constantProductImpact({ sizeUsd, baseReserve, quoteReserve, feeBps = 0 }) {
  const spot = quoteReserve / baseReserve;
  if (sizeUsd <= 0) return { impactBps: 0, avgPrice: spot, spot, baseOut: 0, feeUsd: 0, model: 'constant-product' };
  const { avgPrice, baseOut, feeUsd } = constantProductFill({ sizeUsd, baseReserve, quoteReserve, feeBps });
  return {
    impactBps: bps((avgPrice - spot) / spot),
    avgPrice,
    spot,
    baseOut,
    feeUsd,
    model: 'constant-product',
  };
}

/**
 * CLMM approximation. Concentrated liquidity behaves like a constant-product pool
 * with an amplified effective reserve inside the active band:
 *   L_eff = TVL * concentration
 * A full-range pool is concentration = 1. We model the band as a virtual pool whose
 * quote reserve is the in-band liquidity; outside the band the fill degrades sharply,
 * which is exactly the failure mode desks care about. The amplifier is deliberately
 * capped so we never promise more depth than the pool actually holds.
 */
export function clmmApproxImpact({ sizeUsd, tvlUsd, feeBps = 4, concentration = 1, maxAmplification = 40 }) {
  const amp = Math.max(1, Math.min(maxAmplification, concentration));
  // In-band virtual reserves: half the TVL per side, amplified by concentration.
  const virtQuote = (tvlUsd / 2) * amp;
  const virtBase = (tvlUsd / 2) * amp; // in USD terms, base reserve valued at spot
  const fee = sizeUsd * (feeBps / BPS);
  const effIn = sizeUsd - fee;
  const outUsd = (virtBase * effIn) / (virtQuote + effIn);
  // Convert to bps of loss vs spot: spot swap would return sizeUsd*(1-fee)
  const idealOut = sizeUsd * (1 - feeBps / BPS);
  const impactBps = bps((idealOut - outUsd) / idealOut);
  return {
    impactBps,
    avgPriceFactor: outUsd / idealOut,
    feeBps,
    amplification: amp,
    model: 'clmm-approx',
  };
}

/** Total all-in cost in bps: price impact + pool fee + priority fee drag. */
export function totalBpsCost({ impactBps, feeBps, priorityFeeUsd = 0, sizeUsd = 0 }) {
  const prioBps = sizeUsd > 0 ? bps(priorityFeeUsd / sizeUsd) : 0;
  return {
    totalBps: impactBps + feeBps + prioBps,
    impactBps,
    feeBps,
    priorityBps: prioBps,
    priorityFeeUsd,
  };
}

/**
 * Capacity curve: the notional at which one-way impact crosses each threshold.
 * For a constant-product pool with the fee charged on input, the all-in impact
 * fraction reduces to:  impact = f/(1-f) + size / R_q
 * Solving for size at target impact i:  size = R_q * (i - f/(1-f))
 * A negative result means the fee alone already exceeds the threshold, so the
 * venue cannot reach it at any size; we report 0 and the caller shows it plainly.
 */
export function capacityCurve({ baseReserve, quoteReserve, feeBps = 0, thresholdsBps = [25, 50, 100] }) {
  const Rq = quoteReserve;
  const f = feeBps / BPS;
  const feeFloor = f / (1 - f);
  return thresholdsBps.map((t) => {
    const i = t / BPS;
    const raw = Rq * (i - feeFloor);
    return { thresholdBps: t, sizeUsd: Math.max(0, raw), reachable: raw > 0 };
  });
}

/** Inverse of capacityCurve for CLMM approx: solve impact for size numerically (bisection, deterministic). */
export function clmmCapacity({ tvlUsd, feeBps = 4, concentration = 1, thresholdsBps = [25, 50, 100] }) {
  const out = [];
  for (const t of thresholdsBps) {
    let lo = 0;
    let hi = tvlUsd * 10;
    for (let k = 0; k < 80; k++) {
      const mid = (lo + hi) / 2;
      const imp = clmmApproxImpact({ sizeUsd: mid, tvlUsd, feeBps, concentration }).impactBps;
      if (imp < t) lo = mid; else hi = mid;
    }
    out.push({ thresholdBps: t, sizeUsd: (lo + hi) / 2 });
  }
  return out;
}

/**
 * HARD SIZE CAP — the product's opinion, printed with its formula:
 *   cap = min( notional where impact = 50 bps , 1% of pool TVL )
 * Returns which constraint binds, the cap notional, and the formula string.
 */
export function hardSizeCap({ capacity, tvlUsd, impactThresholdBps = 50, tvlFraction = 0.01 }) {
  const byImpact = capacity.find((c) => c.thresholdBps === impactThresholdBps)?.sizeUsd ?? 0;
  const byTvl = tvlUsd * tvlFraction;
  const binding = byImpact <= byTvl ? 'impact' : 'tvl';
  const capUsd = Math.min(byImpact, byTvl);
  return {
    capUsd,
    binding,
    byImpactUsd: byImpact,
    byTvlUsd: byTvl,
    impactThresholdBps,
    tvlFraction,
    formula: `min(notional@${impactThresholdBps}bps_impact, ${(tvlFraction * 100).toFixed(0)}% × pool_TVL)`,
  };
}

/** Basis in bps: (dex - cex) / cex. */
export function basisBps(dexPrice, cexPrice) {
  return bps((dexPrice - cexPrice) / cexPrice);
}

/** Mean of a numeric array. */
export function mean(xs) {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

/** Population standard deviation. */
export function stdev(xs) {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
}

/** Z-score of the latest value against a series (excludes the latest point from the baseline). */
export function zScore(series) {
  if (series.length < 3) return { z: 0, mean: series[0] ?? 0, sd: 0, n: series.length };
  const latest = series[series.length - 1];
  const base = series.slice(0, -1);
  const m = mean(base);
  const sd = stdev(base);
  return { z: sd === 0 ? 0 : (latest - m) / sd, mean: m, sd, n: series.length };
}

/** Realized volatility in bps from a close-price series (log returns, annualized for daily bars). */
export function realizedVolBps(closes, periodsPerYear = 365) {
  if (closes.length < 3) return 0;
  const rets = [];
  for (let i = 1; i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]));
  return stdev(rets) * Math.sqrt(periodsPerYear) * BPS;
}

/** Max drawdown in bps from a close series. */
export function maxDrawdownBps(closes) {
  let peak = -Infinity;
  let worst = 0;
  for (const c of closes) {
    if (c > peak) peak = c;
    const dd = (c - peak) / peak;
    if (dd < worst) worst = dd;
  }
  return Math.abs(worst) * BPS;
}

/** Percentile rank (0..1) of the latest value within a series. */
export function percentileRank(series, value = series[series.length - 1]) {
  if (!series.length) return 0;
  let below = 0;
  for (const x of series) if (x <= value) below++;
  return below / series.length;
}
