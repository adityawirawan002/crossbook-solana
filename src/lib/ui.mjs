// CROSSBOOK — single-screen terminal. Server-rendered HTML + inline CSS + vanilla JS.
// Every number is a <button class="n"> carrying its provenance record.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const fmtUsd = (v, dp = 2) => (v == null || !Number.isFinite(v))
  ? '—'
  : v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B`
    : v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M`
      : v >= 1e3 ? `$${(v / 1e3).toFixed(v >= 1e5 ? 0 : 1)}k`
        : `$${v.toFixed(dp)}`;

const fmtSize = (v) => {
  if (v == null || !Number.isFinite(v)) return '—';
  if (v >= 1e6) return `$${+(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${+(v / 1e3).toFixed(2)}k`;
  return `$${v}`;
};

const fmtNum = (v, dp = 2) => (v == null || !Number.isFinite(v)) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
const fmtPx = (v) => (v == null || !Number.isFinite(v)) ? '—' : v >= 100 ? v.toFixed(2) : v >= 1 ? v.toFixed(4) : v.toFixed(6);
const fixZero = (v, dp = 2) => (Math.abs(v) < 0.5 * 10 ** -dp ? 0 : v);

function provAttr(prov, label, value, unit) {
  const rec = { label, value, unit, ...prov };
  return `data-prov="${esc(JSON.stringify(rec))}"`;
}

/** A clickable number. `tone` picks the colour class. */
function n(value, unit, prov, { label = '', dp = 2, tone = '', suffix = '', text = null } = {}) {
  const v = typeof value === 'number' ? fixZero(value, dp) : value;
  const shown = text ?? (unit === 'USD' ? fmtUsd(v, dp) : `${fmtNum(v, dp)}${suffix}`);
  const cls = ['n', tone].filter(Boolean).join(' ');
  return `<button class="${cls}" ${provAttr(prov, label, value, unit)}>${esc(shown)}</button>`;
}

function bpsTone(v, warn = 25, bad = 75) {
  if (v == null) return '';
  const a = Math.abs(v);
  return a >= bad ? 't-red' : a >= warn ? 't-amber' : 't-green';
}

function statusPill(mode) {
  return mode === 'demo'
    ? `<span class="pill pill-demo">DEMO · FROZEN</span>`
    : `<span class="pill pill-live">LIVE</span>`;
}

// ---------------------------------------------------------------- SVG

function capacitySvg(venues, { width = 660, height = 186 } = {}) {
  const padL = 40, padR = 8, padT = 10, padB = 22;
  const w = width - padL - padR, h = height - padT - padB;
  const sizes = venues[0]?.curve?.map((c) => c.size) ?? [1e3, 5e6];
  const x0 = Math.log10(sizes[0]), x1 = Math.log10(sizes[sizes.length - 1]);
  const maxBps = 300;
  const X = (s) => padL + ((Math.log10(s) - x0) / (x1 - x0)) * w;
  const Y = (b) => padT + h - (Math.min(b, maxBps) / maxBps) * h;

  const colors = ['#2ee6a8', '#57c7ff', '#f5b544', '#b58cff', '#ff8f6b', '#7d8fa3'];
  const paths = venues.map((v, i) => {
    const pts = v.curve.map((c) => `${X(c.size).toFixed(1)},${Y(c.impact_bps).toFixed(1)}`).join(' ');
    return `<polyline points="${pts}" fill="none" stroke="${colors[i % colors.length]}" stroke-width="1.4" stroke-linejoin="round" opacity="0.95"/>`;
  }).join('');

  const gridY = [0, 50, 100, 150, 200, 250, 300].map((b) => `
    <line x1="${padL}" x2="${padL + w}" y1="${Y(b)}" y2="${Y(b)}" stroke="#1a2531" stroke-width="0.7"/>
    <text x="${padL - 5}" y="${Y(b) + 3}" text-anchor="end" class="ax">${b}</text>`).join('');

  const thr = [25, 50, 100].map((t) => `
    <line x1="${padL}" x2="${padL + w}" y1="${Y(t)}" y2="${Y(t)}" stroke="${t === 50 ? '#ff5c72' : '#33414f'}" stroke-width="0.8" stroke-dasharray="${t === 50 ? '4 3' : '2 4'}"/>
    <text x="${padL + w - 2}" y="${Y(t) - 3}" text-anchor="end" class="ax ax-thr">${t}bps</text>`).join('');

  const xTicks = [1e3, 1e4, 1e5, 1e6, 5e6].map((s) => `
    <text x="${X(s)}" y="${height - 6}" text-anchor="middle" class="ax">${fmtUsd(s, 0)}</text>`).join('');

  return `<svg viewBox="0 0 ${width} ${height}" class="chart" role="img" aria-label="Capacity curve: one-way impact in bps by order size">
    ${gridY}${thr}
    ${paths}
    ${xTicks}
    <text x="${padL + 4}" y="${padT + 9}" class="ax ax-unit">impact bps (clipped 300)</text>
  </svg>`;
}

function basisSpark(series, { width = 330, height = 54 } = {}) {
  if (!series?.length) return `<div class="empty">no basis history</div>`;
  const vals = series.map((p) => p.basisBps);
  const lo = Math.min(...vals, 0), hi = Math.max(...vals, 0);
  const span = hi - lo || 1;
  const X = (i) => 2 + (i / Math.max(1, vals.length - 1)) * (width - 4);
  const Y = (v) => 2 + (1 - (v - lo) / span) * (height - 4);
  const pts = vals.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
  const zeroY = Y(0);
  return `<svg viewBox="0 0 ${width} ${height}" class="spark" role="img" aria-label="30-day DEX vs reference basis, bps">
    <line x1="0" x2="${width}" y1="${zeroY}" y2="${zeroY}" stroke="#2a3745" stroke-width="0.8" stroke-dasharray="2 3"/>
    <polyline points="${pts}" fill="none" stroke="#57c7ff" stroke-width="1.2"/>
    <circle cx="${X(vals.length - 1)}" cy="${Y(vals[vals.length - 1])}" r="2" fill="#2ee6a8"/>
  </svg>`;
}

// ---------------------------------------------------------------- panels

function ladderPanel(book, size) {
  const sizes = [1000, 10000, 50000, 100000, 250000, 1000000];
  const rows = book.venues.map((v, i) => `
    <tr>
      <td class="venue"><span class="dot" style="background:${['#2ee6a8', '#57c7ff', '#f5b544', '#b58cff', '#ff8f6b', '#7d8fa3'][i % 6]}"></span>${esc(v.venue)}</td>
      <td class="r">${n(v.tvl_usd, 'USD', v.provenance, { label: 'Pool TVL', dp: 0 })}</td>
      <td class="r">${n(v.spot_price, 'USD/base', v.provenance, { label: 'Pool spot price', dp: 4 })}</td>
      <td class="r">${n(v.fill_price, 'USD/base', v.provenance, { label: 'All-in fill price', dp: 4 })}</td>
      <td class="r ${bpsTone(v.impact_bps)}">${n(v.impact_bps, 'bps', v.provenance, { label: 'One-way price impact', dp: 1, tone: bpsTone(v.impact_bps) })}</td>
      <td class="r">${n(v.fee_bps, 'bps', v.provenance, { label: 'Pool fee (assumed from venue)', dp: 0 })}</td>
      <td class="r ${bpsTone(v.total_bps)}">${n(v.total_bps, 'bps', v.provenance, { label: 'All-in cost', dp: 1, tone: bpsTone(v.total_bps) })}</td>
      <td class="r ${v.owner_verified ? 't-green' : 't-dim'}">${v.owner_verified ? '✓' : '—'}</td>
    </tr>`).join('');

  const head = book.cex_mid?.value == null ? '—' : fmtPx(book.cex_mid.value);
  const best = book.venues.find((v) => v.venue === book.best_venue);

  return `<section class="panel p-ladder">
    <header class="ph">
      <h2>01 · QUOTE LADDER</h2>
      <div class="ph-meta">SIZE ${fmtSize(size)} · REF ${esc(head)} <span class="dim">${esc(book.cex_source ?? '')}</span></div>
    </header>
    <div class="kv">
      <div><span class="k">CEX / REFERENCE MID</span>${book.cex_mid?.value == null ? '<span class="v">—</span>' : n(book.cex_mid.value, 'USD', book.cex_mid, { label: 'Reference mid', dp: 4 })}</div>
      <div><span class="k">VENUE DISPERSION</span>${book.dispersion_bps?.value == null ? '<span class="v">—</span>' : n(book.dispersion_bps.value, 'bps', book.dispersion_bps, { label: 'Max/min venue spot dispersion', dp: 1, suffix: ' bps' })}</div>
      <div><span class="k">BEST EXECUTION</span><span class="v v-best t-green">${esc(book.best_venue ?? '—')} <span class="dim">${book.best_total_bps == null ? '' : fmtNum(book.best_total_bps, 1) + ' bps'}</span></span></div>
      <div><span class="k">STALE TICKERS</span>${n(book.stale_excluded, 'count', { source: 'coingecko', endpoint: book.cex_mid?.endpoint ?? '', as_of: book.as_of, slot: book.slot }, { label: 'Stale tickers excluded', dp: 0 })}</div>
    </div>
    <div class="tbl-wrap">
      <table class="tbl">
        <thead><tr>
          <th>VENUE</th><th class="r">TVL</th><th class="r">SPOT</th><th class="r">FILL</th>
          <th class="r">IMPACT</th><th class="r">FEE</th><th class="r">ALL-IN</th><th class="r">OWNER</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <div class="chart-wrap">
      <div class="chart-hd"><span>CAPACITY CURVE · ONE-WAY IMPACT</span><span class="dim">50bps cap rule</span></div>
      ${capacitySvg(book.venues)}
    </div>
    <div class="sizeline">
      ${sizes.map((s) => `<button class="sz ${s === size ? 'on' : ''}" data-size="${s}">${fmtSize(s)}</button>`).join('')}
      <label class="sz-custom"><span>$</span><input id="custom-size" inputmode="decimal" placeholder="custom" value="${sizes.includes(size) ? '' : size}" aria-label="Custom order size in USD"></label>
      <span class="dim sz-note">all-in bps vs reference mid · model: ${esc(best?.model ?? '—')}</span>
    </div>
  </section>`;
}

function basisPanel(basis, book, pair) {
  const perps = (basis.perps ?? []).slice(0, 6).map((p) => `
    <tr>
      <td>${esc(p.market.replace(' (Futures)', ''))}</td>
      <td class="r">${n(p.open_interest_usd, 'USD', p.provenance, { label: `${p.market} open interest`, dp: 0 })}</td>
      <td class="r ${p.funding_rate_raw >= 0 ? 't-green' : 't-red'}">${n(p.funding_rate_raw, 'raw', p.provenance, { label: `${p.market} funding_rate (raw field)`, dp: 6 })}</td>
      <td class="r ${p.basis_pct >= 0 ? 't-green' : 't-red'}">${n(p.basis_pct, '%', p.provenance, { label: `${p.market} basis (field is %)`, dp: 3 })}</td>
    </tr>`).join('');

  const ps = basis.perp_summary;
  const z = basis.basis_z;
  const rwa = basis.rwa;

  const strip = rwa ? rwa.strip.map((s) => `
    <tr>
      <td class="sym">${esc(s.symbol)}</td>
      <td class="r">${n(s.pool_price_usd, 'USD', s.provenance, { label: `${s.symbol} Solana pool price`, dp: 2 })}</td>
      <td class="r">${n(s.reference_price_usd, 'USD', s.provenance, { label: `${s.symbol} CoinGecko RWA reference`, dp: 2 })}</td>
      <td class="r ${bpsTone(s.premium_bps, 40, 100)}">${n(s.premium_bps, 'bps', s.provenance, { label: `${s.symbol} premium vs reference`, dp: 0, suffix: ' bps', tone: bpsTone(s.premium_bps, 40, 100) })}</td>
    </tr>`).join('') : '';

  return `<section class="panel p-basis">
    <header class="ph"><h2>02 · BASIS TAPE</h2><div class="ph-meta">${esc(pair)}</div></header>
    <div class="big">
      <div class="big-l">DEX − REFERENCE</div>
      <div class="big-v">${basis.dex_vs_cex_bps?.value == null ? '<span class="dim">—</span>' : n(basis.dex_vs_cex_bps.value, 'bps', basis.dex_vs_cex_bps, { label: 'DEX vs reference basis', dp: 1, tone: bpsTone(basis.dex_vs_cex_bps.value) })}<span class="unit">bps</span></div>
      <div class="big-s">30D Z ${z?.value == null ? '—' : n(z.value, 'z', z, { label: '30-day basis z-score', dp: 2, tone: Math.abs(z.value) > 2 ? 't-red' : 't-dim' })} ${z?.value != null && Math.abs(z.value) > 2 ? '<span class="flag">|Z|&gt;2</span>' : ''}</div>
    </div>
    ${basisSpark(basis.basis_series)}
    <div class="sub">PERP FUNDING / OI</div>
    ${perps ? `<table class="tbl tbl-sm"><thead><tr><th>VENUE</th><th class="r">OI</th><th class="r">FUNDING*</th><th class="r">BASIS</th></tr></thead><tbody>${perps}</tbody></table>
      <div class="foot">* raw funding field, not normalized · OI ${fmtUsd(ps.open_interest_usd, 0)} · ${ps.venues} venues · median ${fmtNum(ps.median_funding_rate_raw, 6)}</div>`
      : '<div class="empty">no derivative rows</div>'}
    ${rwa ? `<div class="sub">RWA TOKENIZED EQUITY <span class="badge ${rwa.market.open ? 'badge-open' : 'badge-closed'}">${rwa.market.open ? 'US SESSION OPEN' : 'REFERENCE CLOSED'}</span></div>
      <table class="tbl tbl-sm"><thead><tr><th>ASSET</th><th class="r">POOL</th><th class="r">REF</th><th class="r">PREM</th></tr></thead><tbody>${strip}</tbody></table>
      <div class="foot">${esc(rwa.market.et_time)} ET · ${esc(rwa.market.weekday)} · ${rwa.stale_tickers_excluded} stale tickers excluded</div>
      ${rwa.tickers?.length ? `<div class="sub">REFERENCE VENUES · ${esc(rwa.reference_symbol.toUpperCase())}</div>
      <table class="tbl tbl-sm"><thead><tr><th>MARKET</th><th class="r">LAST</th><th class="r">SPREAD</th></tr></thead><tbody>
        ${rwa.tickers.slice(0, 5).map((t) => `<tr><td class="venue">${esc(t.market)}</td><td class="r">${n(t.last_usd, 'USD', { source: 'coingecko-rwa', endpoint: rwa.reference_endpoint, as_of: rwa.tickers_as_of ?? basis.as_of, slot: basis.slot }, { label: `${t.market} SPYx reference last`, dp: 2 })}</td><td class="r">${t.spread_pct == null ? '—' : n(t.spread_pct, '%', { source: 'coingecko-rwa', endpoint: rwa.reference_endpoint, as_of: basis.as_of, slot: basis.slot }, { label: `${t.market} bid/ask spread`, dp: 2, suffix: '%' })}</td></tr>`).join('')}
      </tbody></table>` : ''}` : (book.cex_depth?.length ? `<div class="sub">CEX ORDERBOOK DEPTH (±2% MOVE)</div>
      <table class="tbl tbl-sm"><thead><tr><th>EXCHANGE</th><th class="r">+2% DEPTH</th><th class="r">−2% DEPTH</th><th class="r">SPREAD</th></tr></thead><tbody>
        ${book.cex_depth.map((t) => `<tr><td class="venue">${esc(t.exchange)} <span class="dim">${esc(t.pair || "")}</span></td><td class="r">${n(t.cost_to_move_up_usd, 'USD', t.provenance, { label: `${t.exchange} +2% orderbook depth`, dp: 0 })}</td><td class="r">${n(t.cost_to_move_down_usd, 'USD', t.provenance, { label: `${t.exchange} -2% orderbook depth`, dp: 0 })}</td><td class="r">${t.spread_pct == null ? '—' : n(t.spread_pct, '%', t.provenance, { label: `${t.exchange} bid/ask spread`, dp: 3, suffix: '%' })}</td></tr>`).join('')}
      </tbody></table>
      <div class="foot">CoinGecko /tickers?depth=true · ${book.stale_excluded} stale excluded</div>` : '')}
  </section>`;
}

function regimePanel(basis, book, size, pair) {
  const r = basis.regime ?? {};
  const capVenue = book.venues.find((v) => v.venue === book.best_venue) ?? book.venues[0];
  const cap = capVenue?.hard_cap;
  const pv = basis.regime?.provenance ?? { source: 'coingecko', endpoint: '', as_of: basis.as_of, slot: basis.slot };

  return `<section class="panel p-regime">
    <header class="ph"><h2>03 · REGIME &amp; CAP</h2><div class="ph-meta">${esc(pair)}</div></header>
    <div class="grid2">
      <div class="cell"><span class="k">REALIZED VOL 30D</span>${r.realized_vol_bps_30d == null ? '—' : n(r.realized_vol_bps_30d, 'bps', pv, { label: 'Realized volatility, 30d annualized', dp: 0, suffix: ' bps' })}</div>
      <div class="cell"><span class="k">DRAWDOWN 60D</span>${r.drawdown_bps_60d == null ? '—' : n(r.drawdown_bps_60d, 'bps', pv, { label: 'Max drawdown, 60d', dp: 0, suffix: ' bps' })}</div>
      <div class="cell"><span class="k">VOLUME PCTL 60D</span>${r.volume_percentile_60d == null ? '—' : n(r.volume_percentile_60d, '%', pv, { label: 'Volume percentile, 60d', dp: 0, suffix: '%' })}</div>
      <div class="cell"><span class="k">CANDLES</span>${n(r.candles ?? 0, 'count', pv, { label: 'Daily candles', dp: 0 })}</div>
    </div>
    <div class="cap ${cap && size > cap.capUsd ? 'cap-over' : ''}">
      <div class="cap-hd"><span>HARD SIZE CAP</span><span style="display:flex;gap:4px">${cap && size > cap.capUsd ? `<span class="badge badge-red">OVER CAP ${(size / cap.capUsd).toFixed(1)}× · SPLIT</span>` : ''}<span class="badge ${cap?.binding === 'tvl' ? 'badge-amber' : 'badge-green'}">${esc(cap?.binding ?? '—')} binds</span></span></div>
      <div class="cap-v">${cap ? n(cap.capUsd, 'USD', capVenue.provenance, { label: 'Hard size cap', dp: 0, tone: cap && size > cap.capUsd ? 't-amber' : 't-green' }) : '—'}</div>
      <div class="cap-f">${esc(cap?.formula ?? '—')}</div>
      <div class="cap-b">@50bps ${fmtUsd(cap?.byImpactUsd, 0)} · 1% TVL ${fmtUsd(cap?.byTvlUsd, 0)} · ${esc(capVenue?.venue ?? '')}</div>
    </div>
    <div class="assume">
      <div class="assume-hd">MODEL ASSUMPTIONS</div>
      <div class="assume-row"><span>impact model</span><span>CLMM approx, per-venue concentration</span></div>
      <div class="assume-row"><span>full-range venues</span><span>constant product, reserves = TVL/2</span></div>
      <div class="assume-row"><span>fee</span><span>venue tier, assumed not read from pool state</span></div>
      <div class="assume-row"><span>priority fee</span><span>${esc(book.priority_fee?.value ?? 0)} lamports median (RPC)</span></div>
      <div class="assume-row"><span>cap rule</span><span>min(50bps notional, 1% TVL)</span></div>
    </div>
    <div class="plan">
      <div class="plan-hd"><span>UNSIGNED EXECUTION PLAN</span><span class="dim">JUPITER</span></div>
      <div class="plan-row">
        <button class="btn" id="btn-phantom">PHANTOM</button>
        <button class="btn" id="btn-solflare">SOLFLARE</button>
        <span class="wallet" id="wallet-state">not connected</span>
      </div>
      <div class="plan-row">
        <label class="slip">SLIP <input id="slippage" value="50" inputmode="numeric" aria-label="Slippage bps"> bps</label>
        <button class="btn btn-primary" id="btn-plan">BUILD PLAN</button>
      </div>
      <div id="plan-out" class="plan-out"><div class="empty">no plan built · server never holds keys</div></div>
    </div>
  </section>`;
}

// ---------------------------------------------------------------- page

export function renderTerminal({ book, basis, pair, size, mode, pairs = ['SOL/USDC', 'JUP/USDC', 'SPYx/USDC'] }) {
  return `<div class="topbar">
      <div class="brand"><span class="mark">CROSSBOOK</span><span class="tag">price the fill, not the ticker</span></div>
      <div class="pairs">${pairs.map((p) => `<button class="pair ${p === pair ? 'on' : ''}" data-pair="${esc(p)}">${esc(p)}</button>`).join('')}</div>
      <div class="modes">${statusPill(mode)}<button class="mode" data-mode="${mode === 'demo' ? 'live' : 'demo'}">${mode === 'demo' ? 'SWITCH TO LIVE' : 'SWITCH TO DEMO'}</button></div>
      <div class="clock"><span class="k">AS OF</span><span class="mono">${esc(book.as_of ?? '—')}</span><span class="k">SLOT</span><span class="mono">${esc(book.slot ?? '—')}</span></div>
    </div>
    <main class="panels" id="panels">
      ${ladderPanel(book, size)}
      ${basisPanel(basis, book, pair)}
      ${regimePanel(basis, book, size, pair)}
    </main>
    <footer class="footer">
      <span>Data provided by CoinGecko</span><span class="sep">·</span><span>On-chain data provided by GeckoTerminal</span>
      <span class="sep">·</span><span class="dim">model: CLMM approximation, assumed concentration per venue; full-range = constant product</span>
      <span class="sep">·</span><span class="dim">not investment advice · no private keys</span>
    </footer>
    <aside class="drawer" id="drawer" aria-hidden="true">
      <div class="drawer-hd"><span>PROVENANCE</span><button class="x" id="drawer-x" aria-label="Close">×</button></div>
      <div class="drawer-b" id="drawer-b"></div>
    </aside>`;
}

export function pageShell({ body, mode }) {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>CROSSBOOK — price the fill, not the ticker</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' fill='%230b0f14'/%3E%3Cpath d='M3 11 L7 5 L11 9 L13 6' stroke='%232ee6a8' stroke-width='1.6' fill='none'/%3E%3C/svg%3E">
<style>${CSS}</style>
</head>
<body data-mode="${esc(mode)}">
${body}
<script>${CLIENT_JS}</script>
</body></html>`;
}

const CSS = `
:root{
  --bg:#0b0f14; --panel:#0e141b; --panel2:#101820; --line:#1b2632; --line2:#243240;
  --text:#cfd9e4; --dim:#66788a; --dim2:#48596a; --green:#2ee6a8; --amber:#f5b544;
  --red:#ff5c72; --cyan:#57c7ff; --violet:#b58cff;
}
*{box-sizing:border-box;margin:0;padding:0}
html,body{height:100%}
body{
  background:var(--bg); color:var(--text); font:11px/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  font-variant-numeric:tabular-nums; -webkit-font-smoothing:antialiased; overflow:hidden;
  background-image:radial-gradient(1200px 500px at 20% -10%, #10202a 0%, transparent 60%);
}
button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}
.topbar{
  height:46px; display:flex; align-items:center; gap:18px; padding:0 14px;
  border-bottom:1px solid var(--line); background:linear-gradient(180deg,#0d141b,#0b1016);
}
.brand{display:flex;align-items:baseline;gap:9px;min-width:270px}
.mark{font-weight:700;letter-spacing:.14em;font-size:13px;color:#e8f1f8}
.tag{color:var(--dim2);font-size:9.5px;letter-spacing:.02em}
.pairs{display:flex;gap:2px}
.pair{padding:5px 10px;border:1px solid transparent;color:var(--dim);letter-spacing:.04em}
.pair:hover{color:var(--text);border-color:var(--line2)}
.pair.on{color:var(--green);border-color:#1e5c49;background:#0d2019}
.modes{display:flex;align-items:center;gap:8px;margin-left:auto}
.pill{font-size:9px;letter-spacing:.1em;padding:2px 6px;border:1px solid}
.pill-demo{color:var(--amber);border-color:#5a4413;background:#1a1408}
.pill-live{color:var(--green);border-color:#1e5c49;background:#0a1f18}
.mode{font-size:9px;letter-spacing:.08em;color:var(--dim);border:1px solid var(--line2);padding:3px 7px}
.mode:hover{color:var(--text);border-color:#3a4a5b}
.clock{display:flex;align-items:center;gap:6px;color:var(--dim);font-size:9.5px}
.clock .k{color:var(--dim2);letter-spacing:.08em}
.clock .mono{color:#9fb2c4}
.panels{
  height:calc(100vh - 46px - 30px); display:grid;
  grid-template-columns:minmax(0,1.55fr) minmax(0,1.05fr) minmax(0,1fr);
  gap:1px; background:var(--line);
}
.panel{background:var(--panel); display:flex; flex-direction:column; min-width:0; min-height:0; overflow:hidden}
.ph{display:flex;align-items:center;justify-content:space-between;padding:6px 9px;gap:8px;border-bottom:1px solid var(--line);background:var(--panel2)}
.ph h2{font-size:9px;letter-spacing:.13em;color:#8fa3b6;font-weight:600;white-space:nowrap}
.ph-meta{font-size:8.5px;color:var(--dim);letter-spacing:.04em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kv{display:grid;grid-template-columns:1fr .92fr 1.48fr .72fr;gap:1px;background:var(--line);border-bottom:1px solid var(--line)}
.kv>div{background:var(--panel);padding:5px 8px;display:flex;flex-direction:column;gap:1px;min-width:0}
.k{font-size:8.5px;letter-spacing:.1em;color:var(--dim2)}
.v{font-size:11.5px;color:#dbe6f0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.v-best{font-size:10.5px}
.cap-over{border-color:#5a2630!important;background:#160d11!important}
.badge-red{color:var(--red);border-color:#6a2531;background:#240d12}
.tbl-wrap{padding:0;overflow:auto;flex:0 0 auto}
.tbl{width:100%;border-collapse:collapse;font-size:10px}
.tbl th{font-size:8.5px;letter-spacing:.09em;color:var(--dim2);text-align:left;padding:5px 8px;border-bottom:1px solid var(--line);font-weight:500;position:sticky;top:0;background:var(--panel)}
.tbl td{padding:4px 7px;border-bottom:1px solid #141d26;white-space:nowrap}
.tbl tbody tr:hover{background:#111a22}
.tbl .r{text-align:right}
.venue{color:#b9c8d6}
.dot{display:inline-block;width:5px;height:5px;border-radius:50%;margin-right:6px;vertical-align:1px}
.tbl-sm{font-size:10px}
.tbl-sm td{padding:4px 7px}
.tbl-sm th{padding:4px 7px}
.n{font-variant-numeric:tabular-nums;color:#d7e3ee;border-bottom:1px dotted #2a3a49;padding:0 1px;text-align:right}
.n:hover{color:#fff;border-bottom-color:var(--cyan);background:#13202b}
.t-green{color:var(--green)!important}
.t-amber{color:var(--amber)!important}
.t-red{color:var(--red)!important}
.t-dim{color:var(--dim)!important}
.dim{color:var(--dim)}
.chart-wrap{padding:6px 8px 0;border-top:1px solid var(--line);flex:1 1 auto;min-height:0;display:flex;flex-direction:column}
.chart-hd{display:flex;justify-content:space-between;font-size:8.5px;letter-spacing:.1em;color:var(--dim2);padding:0 2px 2px}
.chart{width:100%;height:100%;max-height:190px;flex:1 1 auto}
.ax{fill:#4f6173;font-size:7.5px;font-family:inherit}
.ax-thr{fill:#7d8fa3}
.ax-unit{fill:#3f5061}
.sizeline{display:flex;align-items:center;gap:4px;padding:6px 8px;border-top:1px solid var(--line);flex-wrap:wrap}
.sz{font-size:9.5px;padding:3px 6px;border:1px solid var(--line2);color:var(--dim)}
.sz:hover{color:var(--text);border-color:#3a4a5b}
.sz.on{color:#07110d;background:var(--green);border-color:var(--green);font-weight:600}
.sz-custom{display:flex;align-items:center;gap:2px;border:1px solid var(--line2);padding:1px 5px;color:var(--dim)}
.sz-custom input{width:64px;background:none;border:0;color:var(--text);font:inherit;outline:none}
.sz-custom input::placeholder{color:var(--dim2)}
.sz-note{margin-left:auto;font-size:8.5px}
.big{padding:8px 10px 4px}
.big-l{font-size:8.5px;letter-spacing:.1em;color:var(--dim2)}
.big-v{font-size:24px;line-height:1.15;color:#e6f0f8;display:flex;align-items:baseline;gap:4px}
.big-v .n{font-size:24px;border-bottom:0}
.big-v .unit{font-size:10px;color:var(--dim)}
.big-s{font-size:10px;color:var(--dim);display:flex;gap:6px;align-items:center}
.flag{font-size:8.5px;color:var(--red);border:1px solid #5a1f2a;background:#1d0b10;padding:0 4px;letter-spacing:.08em}
.spark{width:100%;height:54px;display:block;padding:0 10px}
.sub{font-size:8.5px;letter-spacing:.1em;color:var(--dim2);padding:8px 10px 3px;border-top:1px solid var(--line);display:flex;align-items:center;gap:6px}
.badge{font-size:8px;letter-spacing:.07em;padding:1px 4px;border:1px solid}
.badge-open{color:var(--green);border-color:#1e5c49;background:#0a1f18}
.badge-closed{color:var(--amber);border-color:#5a4413;background:#1a1408}
.badge-green{color:var(--green);border-color:#1e5c49;background:#0a1f18}
.badge-amber{color:var(--amber);border-color:#5a4413;background:#1a1408}
.foot{padding:3px 10px 6px;font-size:8.5px;color:var(--dim2)}
.empty{padding:8px 10px;font-size:9px;color:var(--dim2)}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:1px;background:var(--line)}
.cell{background:var(--panel);padding:6px 9px;display:flex;flex-direction:column;gap:2px}
.cell .n{text-align:left;font-size:13px;border-bottom:0}
.cap{margin:8px 9px;padding:7px 8px;border:1px solid #1e5c49;background:linear-gradient(180deg,#0c1a16,#0b1512)}
.cap-hd{display:flex;justify-content:space-between;font-size:8.5px;letter-spacing:.1em;color:#7d9c90}
.cap-v .n{font-size:22px;border-bottom:0;color:var(--green);text-align:left}
.cap-f{font-size:8.5px;color:#8fb3a4;letter-spacing:.02em}
.cap-b{font-size:8.5px;color:var(--dim2);margin-top:2px}
.assume{border-top:1px solid var(--line);padding:6px 9px 4px;font-size:9px}
.assume-hd{font-size:8.5px;letter-spacing:.1em;color:var(--dim2);padding-bottom:3px}
.assume-row{display:flex;justify-content:space-between;gap:8px;padding:2px 0;border-bottom:1px solid #131c25;color:var(--dim)}
.assume-row span:last-child{color:#8fa3b6;text-align:right}
.plan{margin-top:auto;border-top:1px solid var(--line);padding:8px 9px;display:flex;flex-direction:column;gap:6px}
.plan-hd{display:flex;justify-content:space-between;font-size:8.5px;letter-spacing:.1em;color:var(--dim2)}
.plan-row{display:flex;align-items:center;gap:6px}
.btn{font-size:9px;letter-spacing:.07em;border:1px solid var(--line2);padding:4px 7px;color:#a9bccd}
.btn:hover{border-color:#3d5063;color:#fff}
.btn-primary{background:#0f2a22;border-color:#1e5c49;color:var(--green);margin-left:auto}
.btn-primary:hover{background:#143a2e}
.wallet{font-size:9px;color:var(--dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.slip{font-size:9px;color:var(--dim);display:flex;align-items:center;gap:3px}
.slip input{width:46px;background:#0a1015;border:1px solid var(--line2);color:var(--text);font:inherit;padding:2px 4px;outline:none}
.plan-out{font-size:9px;border:1px solid var(--line);background:#0a1015;min-height:96px;max-height:210px;overflow:auto;padding:6px}
.plan-out .row{display:flex;justify-content:space-between;gap:8px;padding:2px 0;border-bottom:1px solid #131c25}
.plan-out .row span:first-child{color:var(--dim)}
.plan-out .row span:last-child{color:#d7e3ee;text-align:right}
.plan-out .hdr{color:var(--green);font-size:8.5px;letter-spacing:.1em;padding:3px 0}
.footer{height:30px;display:flex;align-items:center;gap:8px;padding:0 14px;border-top:1px solid var(--line);font-size:8.5px;color:#5d7082;background:#0a0f14;white-space:nowrap;overflow:hidden}
.sep{color:#2b3947}
.drawer{position:fixed;top:0;right:0;width:360px;height:100vh;background:#0c1218;border-left:1px solid #22303e;transform:translateX(100%);transition:transform .16s ease;z-index:50;display:flex;flex-direction:column;box-shadow:-20px 0 40px rgba(0,0,0,.45)}
.drawer.open{transform:translateX(0)}
.drawer-hd{display:flex;justify-content:space-between;align-items:center;padding:9px 11px;border-bottom:1px solid var(--line);font-size:9px;letter-spacing:.12em;color:#8fa3b6}
.drawer-hd .x{font-size:16px;color:var(--dim);line-height:1}
.drawer-hd .x:hover{color:#fff}
.drawer-b{padding:9px 11px;overflow:auto;font-size:10px}
.drawer-b .lbl{font-size:14px;color:#e6f0f8;margin-bottom:6px}
.drawer-b .val{font-size:20px;color:var(--green);margin-bottom:10px}
.drawer-b dl{display:grid;grid-template-columns:88px 1fr;gap:4px 8px}
.drawer-b dt{color:var(--dim2);font-size:8.5px;letter-spacing:.06em;text-transform:uppercase}
.drawer-b dd{color:#b9c8d6;word-break:break-all}
@media (max-width:1180px){
  body{overflow:auto}
  .panels{grid-template-columns:1fr;height:auto}
  .panel{min-height:420px}
  .footer{position:sticky;bottom:0}
}
`;

const CLIENT_JS = String.raw`
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const state = { pair: document.querySelector('.pair.on')?.dataset.pair || 'SOL/USDC', size: 10000, mode: document.body.dataset.mode || 'demo', wallet: null };
  const sizeBtn = document.querySelector('.sz.on');
  if (sizeBtn) state.size = Number(sizeBtn.dataset.size);
  const custom = $('#custom-size');
  if (custom && custom.value) state.size = Number(custom.value) || state.size;

  function money(v){ if(!isFinite(v)) return '—'; return '$' + Math.round(v).toLocaleString('en-US'); }

  async function refresh(){
    const url = '/api/state?pair=' + encodeURIComponent(state.pair) + '&size=' + encodeURIComponent(state.size) + '&mode=' + encodeURIComponent(state.mode);
    const r = await fetch(url, { headers: { accept: 'application/json' } });
    if (!r.ok) return;
    const j = await r.json();
    const panels = $('#panels');
    if (panels && j.html) panels.innerHTML = j.html;
    document.querySelectorAll('.pair').forEach(b => b.classList.toggle('on', b.dataset.pair === state.pair));
    document.body.dataset.mode = state.mode;
    const pill = document.querySelector('.pill');
    if (pill) { pill.textContent = state.mode === 'demo' ? 'DEMO · FROZEN' : 'LIVE'; pill.className = 'pill ' + (state.mode === 'demo' ? 'pill-demo' : 'pill-live'); }
    const mb = document.querySelector('.mode');
    if (mb) mb.textContent = state.mode === 'demo' ? 'SWITCH TO LIVE' : 'SWITCH TO DEMO';
    const cs = $('#custom-size');
    if (cs && !document.querySelector('.sz.on')) cs.value = state.size;
  }

  document.addEventListener('click', async (e) => {
    const num = e.target.closest('.n');
    if (num) { openDrawer(num.dataset.prov); return; }
    const pair = e.target.closest('.pair');
    if (pair) { state.pair = pair.dataset.pair; await refresh(); return; }
    const sz = e.target.closest('.sz');
    if (sz) { state.size = Number(sz.dataset.size); await refresh(); return; }
    const mode = e.target.closest('.mode');
    if (mode) { state.mode = mode.dataset.mode; await refresh(); return; }
    if (e.target.closest('#drawer-x') || e.target.id === 'drawer') { closeDrawer(); return; }
    if (e.target.closest('#btn-plan')) { await buildPlan(); return; }
    if (e.target.closest('#btn-phantom')) { await connect('phantom'); return; }
    if (e.target.closest('#btn-solflare')) { await connect('solflare'); return; }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeDrawer();
    if (e.key === 'Enter' && e.target.id === 'custom-size') {
      const v = Number(e.target.value.replace(/[^0-9.]/g, ''));
      if (v > 0) { state.size = v; refresh(); }
    }
  });

  function openDrawer(json){
    let rec; try { rec = JSON.parse(json); } catch { return; }
    const body = $('#drawer-b');
    const rows = [
      ['value', rec.value == null ? '—' : Number(rec.value).toLocaleString('en-US', { maximumFractionDigits: 6 })],
      ['unit', rec.unit ?? '—'],
      ['source', rec.source ?? '—'],
      ['endpoint', rec.endpoint ?? '—'],
      ['as_of', rec.as_of ?? '—'],
      ['slot', rec.slot == null ? '—' : rec.slot],
    ];
    if (rec.note) rows.push(['note', rec.note]);
    body.innerHTML = '<div class="lbl">' + (rec.label || 'metric') + '</div><div class="val">' + rows[0][1] + ' <span style="font-size:10px;color:#66788a">' + (rec.unit || '') + '</span></div><dl>' +
      rows.map(([k, v]) => '<dt>' + k + '</dt><dd>' + String(v) + '</dd>').join('') + '</dl>';
    const d = $('#drawer');
    d.classList.add('open'); d.setAttribute('aria-hidden', 'false');
  }
  function closeDrawer(){ const d = $('#drawer'); if (d) { d.classList.remove('open'); d.setAttribute('aria-hidden', 'true'); } }

  async function connect(kind){
    const el = $('#wallet-state');
    try {
      const provider = kind === 'phantom' ? (window.phantom?.solana ?? window.solana) : (window.solflare ?? window.phantom?.solana);
      if (!provider || !provider.connect) { if (el) el.textContent = kind + ' not detected'; return; }
      const res = await provider.connect();
      state.wallet = res.publicKey?.toString?.() || provider.publicKey?.toString?.() || null;
      if (el) el.textContent = state.wallet ? state.wallet.slice(0, 4) + '…' + state.wallet.slice(-4) : 'connected';
    } catch (err) {
      if (el) el.textContent = 'connect rejected';
    }
  }

  async function buildPlan(){
    const out = $('#plan-out');
    if (!out) return;
    const slip = Number($('#slippage')?.value || 50);
    out.innerHTML = '<div class="empty">building…</div>';
    try {
      const r = await fetch('/api/plan', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pair: state.pair, amount: state.size, userPubkey: state.wallet, slippageBps: slip, mode: state.mode }),
      });
      const j = await r.json();
      renderPlan(out, j);
    } catch (err) {
      out.innerHTML = '<div class="empty">plan unavailable: ' + String(err.message || err) + '</div>';
    }
  }

  function renderPlan(out, j){
    if (j.unavailable) { out.innerHTML = '<div class="empty">unavailable · ' + (j.reason || 'unknown') + '</div>'; return; }
    const q = j.quote || {};
    const counts = j.instruction_counts || {};
    const rows = [
      ['mode', (j.mode || '').toUpperCase() + (j.unsigned ? ' · UNSIGNED' : '')],
      ['size', money(j.size_usd)],
      ['route', (q.route_labels || []).join(' → ') || '—'],
      ['est out', q.estimated_out_usdc != null ? '$' + Number(q.estimated_out_usdc).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ' + (q.output_symbol || 'USDC') : (q.estimated_out_raw_for_size || q.out_amount_raw || '—')],
      ['min out', q.min_out_usdc != null ? '$' + Number(q.min_out_usdc).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ' + (q.output_symbol || 'USDC') : (q.min_out_raw || '—')],
      ['ix', Object.entries(counts).map(([k, v]) => k + ':' + v).join(' ') || '—'],
      ['ALT', (j.address_lookup_tables || []).length + ' tables'],
      ['wallet', j.wallet ? j.wallet.slice(0, 4) + '…' + j.wallet.slice(-4) : 'demo (none)'],
    ];
    out.innerHTML = '<div class="hdr">DECODED PLAN</div>' + rows.map(([k, v]) => '<div class="row"><span>' + k + '</span><span>' + v + '</span></div>').join('') +
      '<div style="font-size:8.5px;color:#5d7082;padding-top:4px">' + (j.note || '') + '</div>';
  }
})();
`;
