# CROSSBOOK — *price the fill, not the ticker*

**Solana Cross-Venue Execution, Slippage, CEX-vs-DEX Basis & Tokenized Equity (RWA) Terminal**  
Built for the **Superteam Earn — Long Tail: Trading & Financial Markets with CoinGecko Data** hackathon.

- **Live App (Demo — zero key, deterministic):** https://crossbook-terminal.moni-craft.workers.dev/?mode=demo
- **Live App (Live CoinGecko Pro + Solana RPC):** https://crossbook-terminal.moni-craft.workers.dev/?mode=live
- **Demo Video (<=3 min):** https://crossbook-terminal.moni-craft.workers.dev/demo
- **Source Repository:** https://github.com/adityawirawan002/crossbook-solana

---

## Why CROSSBOOK exists

Most crypto dashboards show a spot ticker. A market maker, RWA desk, or size trader needs one concrete answer before routing size:

> *"$250k of SOL/USDC or SPYx/USDC — which Solana venue gives the lowest all-in fill cost vs. CEX/RWA reference, where does impact break 50 bps, is the basis telling me to wait, and what is the hard size cap?"*

CROSSBOOK delivers three synchronized panels on a single zero-framework terminal screen:

1. **01 · Quote Ladder & Capacity Curve** — Per-venue fill price, one-way price impact, venue fee, and priority fee drag in **bps vs. reference mid** across Orca Whirlpool, Raydium CLMM, Meteora DLMM, PancakeSwap V3, ZeroFi, and Byreal; plus a log-scale SVG capacity curve showing where each venue crosses 25 / 50 / 100 bps.
2. **02 · Basis Tape, Perps, CEX Depth & RWA Premium Strip** — Live DEX-vs-reference basis with a 30-day z-score sparkline (`|z| > 2` anomaly flag), Solana perpetual funding & open interest (explicitly labeled as raw CoinGecko fields, never silently rescaled), CoinGecko `tickers?depth=true` ±2% CEX orderbook depth, and **Tokenized Equities (SPYx / NVDAx / TSLAx)** premium/discount vs. CoinGecko RWA reference prices with US equity session status (`US SESSION OPEN` / `REFERENCE CLOSED`).
3. **03 · Regime, Hard Size Cap & Unsigned Jupiter Execution Plan** — 30-day realized volatility, 60-day max drawdown, 60-day volume percentile, an explicit **Hard Size Cap** (`min(notional@50bps_impact, 1% × pool_TVL)`) that triggers an **`OVER CAP · SPLIT`** warning when selected order size exceeds venue capacity, and a **Jupiter unsigned execution plan** (`POST /api/plan`) that never touches private keys.

Every displayed number is clickable and opens the **Provenance Drawer** showing `{value, unit, source, endpoint, as_of, slot}`.

---

## Screenshots

| Quote Ladder, Perps & CEX Depth (`SOL/USDC · $10k`) | Tokenized Equity RWA Premium & Over-Cap Alert (`SPYx/USDC · $250k`) |
|---|---|
| ![SOL/USDC Quote Ladder](docs/screenshots/01-sol-ladder.png) | ![SPYx/USDC RWA Basis](docs/screenshots/02-rwa-spyx-basis.png) |

| Unsigned Jupiter Execution Plan (`SOL/USDC · $250k`) | Click-Any-Metric Provenance Audit Drawer |
|---|---|
| ![Unsigned Jupiter Execution Plan](docs/screenshots/03-execution-plan.png) | ![Provenance Drawer](docs/screenshots/04-provenance-drawer.png) |

---

## How CoinGecko API is used

Every CoinGecko Pro / Onchain / RWA endpoint directly powers a live numeric calculation (nothing decorative):

| Endpoint | Role in CROSSBOOK |
|---|---|
| `GET /onchain/networks/solana/tokens/{mint}/pools?include=base_token,quote_token,dex` & `/onchain/pools/megafilter` | Discovers top Solana USDC pools for `SOL/USDC`, `JUP/USDC`, and `SPYx/USDC` with live `reserve_in_usd`, pool spot price, and 24h volume to compute venue dispersion, CLMM/constant-product impact, and the `1% × TVL` size cap. |
| `GET /simple/price?ids={id}&vs_currencies=usd&include_24hr_vol=true` | Provides the CEX spot reference mid for `SOL` and `JUP` to price every DEX fill in bps vs. reference. |
| `GET /coins/{id}/tickers?depth=true&order=volume_desc` | Supplies ±2% CEX orderbook depth (`cost_to_move_up_usd`, `cost_to_move_down_usd`), bid-ask spread, and `is_stale` / `is_anomaly` flags (stale tickers are excluded and counted explicitly). |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/day?aggregate=1&limit=60` | Drives 30-day realized volatility (`bps`), 60-day max drawdown (`bps`), 60-day volume percentile, and daily DEX closes for basis alignment. |
| `GET /coins/{id}/market_chart?vs_currency=usd&days=30&interval=daily` | Aligns daily CEX closes against daily DEX OHLCV closes to compute the 30-day basis time series and `z-score`. |
| `GET /derivatives?include_tickers=all` | Populates the SOL perpetuals funding rate, basis, and OI-weighted summary table with explicit raw-field unit disclosure. |
| `GET /rwas/markets`, `GET /rwas/{id}/tickers?depth=true`, `GET /rwas/{id}/market_chart` | Powers the Tokenized Equity (`SPYx` / `NVDAx` / `TSLAx`) reference price, live Solana pool premium/discount in bps, and RWA reference venue spreads. |

---

## How Solana is used

1. **On-Chain Pool Owner Program Verification (Solana Mainnet RPC):** Calls `getSlot`, `getRecentPrioritizationFees`, and a single batched `getMultipleAccounts` (`dataSlice: { offset: 0, length: 0 }`) per pair against a 3-RPC failover set (`api.mainnet-beta.solana.com`, `solana.api.pocket.network`, `solana-rpc.publicnode.com`). Every discovered pool is verified against its expected AMM program — Orca Whirlpool `whirLbMiic…`, Raydium AMM v4 `675kPX9M…`, Raydium CLMM `CAMMCzo5…`, Raydium CPMM `CPMMoo8L…`, Meteora DLMM `LBUZKhRx…`, Meteora Pools `Eo7WjKq6…`, Phoenix `PhoeNiXZ…`, OpenBook v2 `opnb2LAf…`, Lifinity `2wT8Yq49…`, PumpSwap `pAMMBay6…`, PancakeSwap V3 `HpNfyc2S…`, ZeroFi `ZERor4xh…`, Byreal `REALQqNE…` — and displays the verified `✓` badge and live slot in provenance.
2. **Unsigned Jupiter Execution Plan Builder (`lite-api.jup.ag/swap/v1`):** `POST /api/plan` queries Jupiter `/quote` and `/swap` (or `/swap-instructions` in demo) for the user's selected pair, order size, and slippage tolerance, cross-checks Jupiter's route impact against CoinGecko reserve math, and returns an **unsigned** `swapTransaction` (base64) for the user's browser wallet (**Phantom** or **Solflare**) to sign and broadcast directly. **CROSSBOOK never requests, receives, or holds a private key.**

---

## Architecture & Honesty Rails

- **Zero runtime npm dependencies:** Pure ES modules running identically in Node 22+ (`src/server.mjs`) and Cloudflare Workers (`dist/worker.mjs`, bundled via `scripts/build-worker.mjs`, `compatibility_date = "2025-11-01"` + `nodejs_compat`).
- **Cloudflare Free-plan safe:** Concurrent upstream requests are bounded via `waveMap(..., 5)` and cached via the Workers Cache API (`30s` book, `60s` basis, `300s` RWA, `6h` OHLCV).
- **Deterministic Demo Mode (`?mode=demo`):** Serves frozen real CoinGecko Pro + Solana mainnet snapshots (`fixtures/*.json`, slot `478675303`, zero outbound sockets, byte-identical output across runs).
- **Explicit Degradation (`?mode=live`):** If any upstream fails or `COINGECKO_API_KEY` is absent, panels degrade transparently to `unavailable` with the concrete error reason—never fabricated numbers.
- **Published Model Assumptions:** Every venue prints whether impact uses the CLMM concentration approximation (`clmm-approx`) or full-range constant product (`reserves = TVL/2`), and funding rates are labeled as raw CoinGecko fields.

---

## Quickstart (Run & Test Locally in <30s)

Requires **Node.js 22+**. Zero `npm install` needed.

```bash
git clone https://github.com/adityawirawan002/crossbook-solana.git
cd crossbook-solana

# 1. Run all 55 unit, math, fixture, API, owner-verification, favicon, and degradation tests
npm test

# 2. Start local server (defaults to ?mode=demo with zero API keys needed)
npm start
# -> http://127.0.0.1:8787

# 3. Optional: enable live mode with your CoinGecko Pro Analyst key
cp .env.example .env
# Set COINGECKO_API_KEY=... in .env, then:
COINGECKO_API_KEY=your_key npm start
# Open http://127.0.0.1:8787/?mode=live

# 4. Build the single-file Cloudflare Worker bundle (dist/worker.mjs)
npm run build:worker
```

---

## Attribution & License

- **Data provided by CoinGecko**
- **On-chain data provided by GeckoTerminal**
- Licensed under the [MIT License](LICENSE). Not investment advice; CROSSBOOK never custodies funds or private keys.
