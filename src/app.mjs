// CROSSBOOK — the single handleRequest(req, env) used by both the local Node
// dev server and the Cloudflare Worker. Pure Web APIs only.
import { getBook, getBasis, PAIRS, PAIR_IDS, loadFixture } from './lib/sources.mjs';
import { demoPlan, livePlan } from './lib/plan.mjs';
import { renderTerminal, pageShell } from './lib/ui.mjs';

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
const HTML_HEADERS = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' };

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: JSON_HEADERS });

function parsePair(u) {
  const pair = u.searchParams.get('pair') || 'SOL/USDC';
  if (!PAIRS[pair]) return { pair: 'SOL/USDC', invalid: pair };
  return { pair };
}

function parseSize(u) {
  const raw = u.searchParams.get('size');
  const n = raw == null ? 10000 : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 10000;
  return Math.min(n, 50_000_000);
}

function parseMode(u, env) {
  const m = u.searchParams.get('mode');
  if (m === 'live' || m === 'demo') return m;
  return env?.COINGECKO_API_KEY ? 'live' : 'demo';
}

async function panelsHtml({ pair, size, mode, env, fetchImpl, cache }) {
  const [book, basis] = await Promise.all([
    getBook({ pair, sizeUsd: size, mode, env, fetchImpl, cache }),
    getBasis({ pair, mode, env, fetchImpl, cache }),
  ]);
  return { book, basis };
}

export async function handleRequest(request, env = {}, ctx = {}) {
  const u = new URL(request.url);
  const path = u.pathname;
  const fetchImpl = env?.__FETCH || ((...a) => globalThis.fetch(...a));
  const cache = env?.CACHE ?? (typeof caches !== 'undefined' ? caches.default : null);

  try {
    if (path === '/' || path === '/index.html') {
      const { pair } = parsePair(u);
      const size = parseSize(u);
      const mode = parseMode(u, env);
      const { book, basis } = await panelsHtml({ pair, size, mode, env, fetchImpl, cache });
      const body = renderTerminal({ book, basis, pair, size, mode, pairs: PAIR_IDS });
      return new Response(pageShell({ body, mode }), { headers: HTML_HEADERS });
    }

    if (path === '/api/health') {
      return json({
        ok: true,
        service: 'crossbook',
        version: '1.0.0',
        pairs: PAIR_IDS,
        live_capable: Boolean(env?.COINGECKO_API_KEY),
        runtime: typeof process !== 'undefined' && process.versions?.node ? `node ${process.versions.node}` : 'worker',
      });
    }

    if (path === '/api/state') {
      const { pair } = parsePair(u);
      const size = parseSize(u);
      const mode = parseMode(u, env);
      const { book, basis } = await panelsHtml({ pair, size, mode, env, fetchImpl, cache });
      // Render only the panel contents, so the client swaps children of #panels
      // (never a nested <main>, which would break the grid).
      const body = renderTerminal({ book, basis, pair, size, mode, pairs: PAIR_IDS });
      const open = body.indexOf('<main class="panels" id="panels">') + '<main class="panels" id="panels">'.length;
      const inner = body.slice(open, body.indexOf('</main>'));
      return json({ pair, size, mode, as_of: book.as_of, slot: book.slot, html: inner });
    }

    if (path === '/api/book') {
      const { pair } = parsePair(u);
      const size = parseSize(u);
      const mode = parseMode(u, env);
      return json(await getBook({ pair, sizeUsd: size, mode, env, fetchImpl, cache }));
    }

    if (path === '/api/basis') {
      const { pair } = parsePair(u);
      const mode = parseMode(u, env);
      return json(await getBasis({ pair, mode, env, fetchImpl, cache }));
    }

    if (path === '/api/plan' && request.method === 'POST') {
      let payload = {};
      try { payload = await request.json(); } catch { return json({ unavailable: true, reason: 'invalid JSON body' }, 400); }
      const pair = PAIRS[payload.pair] ? payload.pair : 'SOL/USDC';
      const amount = Number(payload.amount);
      if (!Number.isFinite(amount) || amount <= 0) return json({ unavailable: true, reason: 'amount must be a positive USD notional' }, 400);
      const slippageBps = Math.max(1, Math.min(500, Number(payload.slippageBps) || 50));
      const mode = payload.mode === 'live' || payload.mode === 'demo' ? payload.mode : parseMode(u, env);

      if (mode === 'demo') {
        const fixture = await loadFixture(PAIRS[pair].slug, env, fetchImpl);
        return json(demoPlan(fixture, { pair, sizeUsd: amount, userPubkey: payload.userPubkey, slippageBps }));
      }

      const book = await getBook({ pair, sizeUsd: amount, mode: 'live', env, fetchImpl, cache });
      const mid = book.cex_mid?.value;
      try {
        const plan = await livePlan({
          pair, sizeUsd: amount, userPubkey: payload.userPubkey, slippageBps,
          cexMid: mid, env, fetchImpl,
        });
        // Reserve cross-check: re-derive impact from CoinGecko reserves.
        const v = book.venues?.[0];
        plan.cross_check = v ? {
          coingecko_impact_bps: v.impact_bps,
          coingecko_total_bps: v.total_bps,
          jupiter_price_impact_pct: plan.quote?.price_impact_pct,
          note: 'CoinGecko reserves vs Jupiter route; differences are expected because Jupiter splits across pools',
        } : null;
        return json(plan);
      } catch (e) {
        return json({ mode: 'live', unavailable: true, reason: String(e.message || e) });
      }
    }

    if (path === '/demo') {
      const videoUrl = 'https://github.com/adityawirawan002/crossbook-solana/releases/download/v1.0.0/crossbook-demo.webm';
      const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CROSSBOOK — Demo Walkthrough</title><style>body{margin:0;background:#0b0f14;color:#cfd9e4;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;display:flex;flex-direction:column;align-items:center;min-height:100vh;padding:24px;box-sizing:border-box}header{width:100%;max-width:1120px;display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;border-bottom:1px solid #1b2632;padding-bottom:10px}a{color:#2ee6a8;text-decoration:none}video{width:100%;max-width:1120px;border:1px solid #243240;background:#000}footer{margin-top:12px;color:#66788a;font-size:11px}</style></head><body><header><div><strong>CROSSBOOK</strong> · price the fill, not the ticker · Demo Walkthrough</div><div><a href="/?mode=demo">Open Terminal (Demo)</a> &nbsp;·&nbsp; <a href="/?mode=live">Open Terminal (Live)</a></div></header><video controls autoplay muted playsinline src="${videoUrl}"></video><footer>Data provided by CoinGecko · On-chain data provided by GeckoTerminal · Zero private keys held by server</footer></body></html>`;
      return new Response(html, { headers: HTML_HEADERS });
    }

    if (path === '/api/pairs') return json({ pairs: PAIR_IDS });

    if (path === '/favicon.ico') {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#0b0f14"/><path d="M6 22 L14 10 L22 18 L26 12" stroke="#2ee6a8" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      return new Response(svg, {
        status: 200,
        headers: { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=86400' },
      });
    }

    return json({ error: 'not found', path }, 404);
  } catch (e) {
    return json({ error: 'internal', reason: String(e?.message || e) }, 500);
  }
}
