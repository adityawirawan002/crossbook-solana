// CROSSBOOK — basis, regime and RWA premium math. Pure functions only.
import {
  bps, basisBps, mean, stdev, zScore, realizedVolBps, maxDrawdownBps, percentileRank,
} from './amm.mjs';

/** OHLCV rows are [ts, o, h, l, c, v]; CoinGecko returns newest-first. Normalize to ascending. */
export function normalizeOhlcv(rows) {
  return [...rows].sort((a, b) => a[0] - b[0]).map(([ts, o, h, l, c, v]) => ({ ts, open: o, high: h, low: l, close: c, volume: v }));
}

/** Align two [ts, price] series on UTC day. Returns ascending pairs. */
export function alignDaily(a, b) {
  // Accept seconds or milliseconds; normalize both sides to UTC-day keys.
  const ms = (ts) => (ts < 1e12 ? ts * 1000 : ts);
  const dayOf = (ts) => Math.floor(ms(ts) / 86400000);
  const mapB = new Map(b.map(([ts, px]) => [dayOf(ts), px]));
  const out = [];
  for (const [ts, px] of a) {
    const other = mapB.get(dayOf(ts));
    if (other != null && other > 0) out.push({ ts: dayOf(ts) * 86400000, a: px, b: other });
  }
  return out.sort((x, y) => x.ts - y.ts);
}

/** Basis series in bps from two aligned price series. */
export function basisSeries(aligned) {
  return aligned.map(({ ts, a, b }) => ({ ts, basisBps: basisBps(a, b) }));
}

/** Full regime block from pool daily candles. */
export function regimeFromCandles(candles, { volWindow = 30, ddWindow = 60 } = {}) {
  const closes = candles.map((c) => c.close);
  const vols = candles.map((c) => c.volume);
  const volSlice = closes.slice(-volWindow);
  const ddSlice = closes.slice(-ddWindow);
  const realized = realizedVolBps(volSlice, 365);
  const drawdown = maxDrawdownBps(ddSlice);
  const volPct = percentileRank(vols.slice(-ddWindow), vols[vols.length - 1]);
  return {
    realized_vol_bps_30d: realized,
    drawdown_bps_60d: drawdown,
    volume_percentile_60d: volPct * 100,
    last_close: closes[closes.length - 1],
    candles: candles.length,
  };
}

/** Perp table aggregate: OI-weighted basis and median funding, units preserved. */
export function perpSummary(rows) {
  const totalOi = rows.reduce((a, r) => a + (r.open_interest_usd || 0), 0);
  const weightedBasis = totalOi > 0
    ? rows.reduce((a, r) => a + (r.basis_pct || 0) * (r.open_interest_usd || 0), 0) / totalOi
    : 0;
  const fundings = rows.map((r) => r.funding_rate_raw).filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  const medianFunding = fundings.length ? fundings[Math.floor(fundings.length / 2)] : 0;
  return {
    venues: rows.length,
    open_interest_usd: totalOi,
    oi_weighted_basis_pct: weightedBasis,
    median_funding_rate_raw: medianFunding,
    max_oi_usd: rows.reduce((a, r) => Math.max(a, r.open_interest_usd || 0), 0),
  };
}

/** US equity regular session check in America/New_York. Holidays are NOT modeled. */
export function usEquitySession(now = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  const weekday = parts.weekday;
  const isWeekday = !['Sat', 'Sun'].includes(weekday);
  const open = isWeekday && minutes >= 570 && minutes < 960;
  const closeInMin = open ? 960 - minutes : null;
  return {
    open,
    weekday,
    et_time: `${parts.hour}:${parts.minute}`,
    close_in_minutes: closeInMin,
    note: 'US regular session check; exchange holidays are not modeled',
  };
}

/** Premium/discount in bps of a DEX pool price vs a CoinGecko RWA reference. */
export function rwaPremium(dexPrice, referencePrice) {
  return {
    premiumBps: bps((dexPrice - referencePrice) / referencePrice),
    dexPrice,
    referencePrice,
  };
}

/** Z-score block with an explicit minimum-history guard. */
export function basisZ(series, minPoints = 10) {
  const values = series.map((p) => p.basisBps);
  if (values.length < minPoints) {
    return { value: null, unit: 'z', n: values.length, reason: `insufficient history (${values.length}<${minPoints})` };
  }
  const { z, mean: m, sd, n } = zScore(values);
  return { value: z, unit: 'z', n, mean_bps: m, sd_bps: sd };
}

export { mean, stdev };
