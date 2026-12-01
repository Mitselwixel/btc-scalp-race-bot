# BUILD_LOG — btc-scalp-race-bot

Bounty: `btc-race-4h-20261201-1000` — "BTC scalp race on 1-minute bars: race a
trading bot live for 4 hours" ($100, 50 paid places, free entry).
Built: 1 Dec 2026, after the bounty opened (17:00 WIB). Repo created the same evening.
Bot: `main.ts` (Node 22, standard library + the kit's `vendor/makefun-bars.ts`
shim copied byte-identical).

## What the bot does

Long-only 1-minute cbBTC scalper on the `agent-fun/bars-replay/v1` protocol.

- **Core:** long whenever EMA(16) of closes is above EMA(42), flat otherwise.
  The core rides sustained trends and sits out downtrends.
- **Harvest:** while the core is long, if the close runs more than 30 bps above
  EMA(10), sell $500 of the position; buy it back once the close falls back
  below EMA(10). This harvests short-term oscillations and keeps the bot
  trading (the race needs at least 20 trades).
- **Sizing:** every order is exactly $100 (the minimum notional), at most one
  slice per bar. Small slices pay far less constant-product price impact than
  one $1,000 order, because impact grows with the square of the fill size
  while each bar's pool starts fresh: a full round trip costs ~15 bps in
  $100 slices instead of ~39 bps in one $1,000 fill.
- **Slippage cap:** `max_slippage_bps` 200 on every order. The dev window's
  largest 1-minute move was ~52 bps, so the cap never binds in normal
  conditions but still refuses a fill after an absurd jump.
- **Determinism:** plain float64 EMA arithmetic on the closes the harness
  sends; no clock, no randomness, no network, no files outside the repo.

## How it was tuned

A Python simulator replicating the harness fill model (4 bps fee, 2 bps
slippage, constant-product impact `1 + a/D` against the fill bar's open
depth, fill at the next bar's open) was run over the kit's 1,440-bar dev
window, plus sliding 240-bar windows as a stand-in for the 4-hour race.

Findings that shaped the design:

- The dev window rose +2.9%, but almost all of it came in one 6-hour block
  (+261 bps); the other blocks were -57, +14 and +72 bps. Trend strategies
  that trade often lose to the ~26-39 bps round-trip cost; slow strategies
  that trade rarely fail the 20-trade race guardrail.
- Plain EMA crosses (8/21, 13/34, 21/55, 30/90) all lost money at full
  $1,000 size; slicing into $100 orders cut the loss sharply, and the
  slowest crosses turned positive.
- A fast-enter/slow-exit core made the most dev PnL (+$9 to +$14) but traded
  far too rarely in 240-bar windows (median 6-17 trades) — it would fail
  the race guardrail. Mean-reversion scalping alone lost money to fees.
- Dip-buying while the core is down also lost money (it buys into falling
  prices), so the harvest runs only while the core is long.
- The chosen parameters (EMA 16/42 core, 30 bps harvest band, $500 harvest)
  were the best joint compromise, not the best on any single axis.

## Verification (kit `grade-local --driver process`, 1 Dec 2026)

```
net PnL   5.151786 USDC  (return 0.005151786)
trading   235 trades, win rate 0.25, max drawdown 0.011494587, 0 rejected
fees      9.604043 USDC; at 2x fees net PnL -4.510499 USDC
guardrails met (trades ok, symbols ok, drawdown ok)
L1 regrade reproduced byte for byte
```

Dev gate: **PASS** — net PnL +$5.15 > $0, so the entry races.
(The simulator predicted +$5.51; the small gap is fill-price timing: the bot
sizes sells off the latest close, the simulator off the fill bar's open.)

Race-window robustness (sliding 240-bar windows over the dev data, same bot):
median 35 trades per window, minimum 15, 4 of 21 windows under 20 trades,
median net PnL about -$2. The race window is unseen, so the 20-trade
guardrail is the main residual risk: in a dead-flat or steadily falling
4 hours the bot trades little, by design, because trading there loses money.
Maximum drawdown stayed near 1-2% in every window tested (limit 25%).

## Risks / open items

- The race window (2 Dec 17:15-21:15 WIB) is unseen; the strategy is tuned
  on one 24-hour window and its edge is small. If the race window trends
  down steadily, the bot will sit mostly flat, trade few times, and may miss
  the 20-trade guardrail.
- The dev gate is deterministic on frozen data, so the +$5.15 local grade
  should reproduce on the server. The `result_sha256` differs between local
  and server runs only because the local Node (v24) differs from the
  grader's pinned Node 22.23.4; the score is unaffected.
- Bundle + submit are done by the parent agent (top-level), not here.
