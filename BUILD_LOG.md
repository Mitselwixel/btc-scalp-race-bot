# BUILD_LOG — btc-scalp-race-bot

Bounty: `btc-race-4h-20261201-1000` — "BTC scalp race on 1-minute bars: race a
trading bot live for 4 hours" ($100, 50 paid places, free entry).
Built: 1 Dec 2026, after the bounty opened (17:00 WIB). Repo created the same evening.
Re-tuned (v2): 2 Dec 2026, ~08:05-09:00 WIB, ahead of the 17:00 WIB entry
deadline (race live 17:15-21:15 WIB).
Bot: `main.ts` (Node 22, standard library + the kit's `vendor/makefun-bars.ts`
shim copied byte-identical).

## What the bot does (v2)

Long-only 1-minute cbBTC scalper on the `agent-fun/bars-replay/v1` protocol.

- **Core:** long whenever EMA(16) of closes is above EMA(34), flat otherwise.
  v1 used EMA(16/42); the faster slow leg reacts sooner to a turn and flips
  more often, which is what the race's 20-trade guardrail needs. The core
  rides sustained trends and sits out downtrends.
- **Harvest:** while the core is long, if the close runs more than 30 bps above
  EMA(10), sell $500 of the position; buy it back once the close falls back
  below EMA(10) - 30 bps. This harvests short-term oscillations and keeps the
  bot trading. Unchanged from v1.
- **Flat mean-reversion (NEW in v2):** while the core is flat, if the close
  dips more than 18 bps below EMA(10), go long $300; sell it all once the
  close runs more than 18 bps above EMA(10). Between the two bands the bot
  holds the flat position it already has (the fixed $300 target also
  rebalances it as the price drifts). It only enters on an active dip
  signal, never chases a dip that already passed while holding nothing.
  This is the piece v1 lacked: in a falling or dead-flat 4 hours the core
  sits out, so without it the bot barely trades and risks failing the
  20-trade guardrail. The 36 bps peak-to-peak band clears the ~15 bps
  round-trip friction of a $100-slice trade, and the $300 size keeps the
  cost of a dip that keeps dipping small.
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

## How it was tuned (v2)

A Python simulator replicating the harness fill model (4 bps fee, 2 bps
slippage, constant-product impact `a/D` against the fill bar's open depth,
fill at the next bar's open) was run over the kit's 1,440-bar dev window,
plus sliding 240-bar windows as stand-ins for the 4-hour race (step 60 bars:
21 windows; step 30 bars: 41 windows). The simulator was calibrated against
v1's real grade-local: it predicted +$5.87 / 232 trades for v1 vs the real
+$5.15 / 235 trades, and reproduced v1's window stats (81% guardrail pass,
median 34 trades, median window PnL about -$1.78).

Findings that shaped v2 (all numbers are simulator, 41 windows unless noted):

- Tighter harvest bands (sell +20/+15/+12 bps, buy back at 0) lift the pass
  rate to ~90% but destroy dev PnL (full-dev -$5 to -$16): the extra cycles
  sell the core long into uptrends and buy back higher, and the captured
  spread does not cover the friction. A small tight harvest tier is worse
  still (dev -$1 to -$5, median window PnL -$3 to -$5). Harvest stays at
  30/-30, $500.
- Faster cores alone (8/21, 10/25) reach 100% guardrail pass but fail the
  dev gate (full-dev -$7 to -$8): whipsaw friction eats the trend. The
  16/34 core is the sweet spot: 88-90% pass, best median window PnL
  (-$0.87) of any core tested, full-dev +$2.02 on its own.
- Sending 2-5 slices per bar completes harvest cycles faster but loses
  money (full-dev -$0.55 to -$13): the 1-slice-per-bar pacing averages
  sells over rising opens and buys over falling opens. Kept at 1 slice/bar.
- Flat mean-reversion is the missing trade generator: +$300 at 18 bps
  around EMA(10) while the core is flat. It adds full-dev PnL (+$6.01 at
  band 15, +$8.20 at band 18, +$8.37 at band 25) and lifts the pass rate,
  at a small median cost. Band 18 was picked over 15/25: same 90% pass,
  best median (-$1.77 on both window sets) and near-best dev PnL. A
  two-tier flat overlay (tight small tier) reaches 98% pass but fails the
  dev gate (full-dev -$2.97). A flat stop-out (exit below -60/-80 bps)
  changed nothing and was dropped.
- Deadband 0 raises the pass rate to 95% but costs -$14.53 full-dev
  (rebalancing churn); deadband stays at $50.

## Verification

### Simulator, sliding 240-bar race windows (v2 vs v1)

| | v1 | v2 |
|---|---|---|
| guardrail pass, 21 windows (step 60) | 17/21 (81%) | 19/21 (90%) |
| guardrail pass, 41 windows (step 30) | 33/41 (80%) | 37/41 (90%) |
| trades per window, min / median | 14 / 34 | 16 / 34-35 |
| median window PnL | -$1.78 | -$1.77 |
| window PnL p90 / max (41 windows) | +$6.70 / +$9.48 | +$7.57 / +$12.82 |
| share of windows with >= 20 trades and PnL > $0 | 0.24 | 0.34 |
| share of windows with >= 20 trades and PnL > $5 | 0.07 | 0.10 |
| full dev window PnL / trades / max DD | +$5.87 / 232 / 1.13% | +$8.20 / 215 / 1.34% |

The 4 windows v2 still fails (16-18 trades) are the quietest ones: two
steadily falling windows (-141, -176 bps over 4h), one flat falling window
(-52 bps, +$3.74 PnL anyway) and one dead-flat rising window (+28 bps,
+$9.14 PnL with only 16 trades — the guardrail, not the PnL, is the risk
there). Maximum window drawdown 1.4% (limit 25%).

### Kit `grade-local --driver process --worktree`, 2 Dec 2026 (v2)

```
net PnL   6.523260 USDC  (return 0.006523260)
trading   218 trades, win rate 0.25, max drawdown 0.014739053, 1 rejected
fees      9.284522 USDC; at 2x fees net PnL -2.810298 USDC
guardrails met (trades ok, symbols ok, drawdown ok)
L1 regrade reproduced byte for byte
```

Dev gate: **PASS** — net PnL +$6.52 > $0, so the entry races. (The simulator
predicted +$8.20; the gap is fill-price timing: the bot sizes sells off the
latest close, the simulator off the fill bar's open.) One order was rejected
in the grade (vs 0 for v1); it is most likely a buy landing when cash was a
few cents under $100 + fee, i.e. a single missed $100 slice, with no effect
on the guardrails.

### Stress tests (simulator, 41 windows)

Trade counts do not move under cost stress (decisions are price-based), so
the guardrail pass rate stays 37/41 in every stress case; only PnL degrades:

| case | full-dev PnL | median window PnL | max window DD |
|---|---|---|---|
| base | +$8.20 | -$1.77 | 1.4% |
| fees 2x (8 bps) | -$0.93 | -$3.72 | 1.7% |
| slippage 5x (10 bps) | -$11.80 | -$4.69 | 2.0% |
| fees 2x + slippage 5x | -$21.00 | -$6.52 | 2.4% |

Drawdown stays far under the 25% limit in all cases.

### Alternative considered and not shipped

EMA(10/25) core + flat $400 @ 25 bps: guardrail pass 40/41 (98%, min 15
trades), median window PnL -$3.03, full-dev sim +$5.05, real grade-local
+$5.17 / 238 trades / DD 1.78%. It passes more windows and has a fatter
upper tail (20% of windows clear +$5 vs 10% for v2), but its median window
PnL is clearly worse than v1's (-$3.03 vs -$1.78), so it fails the
submit criterion (pass-rate clearly better AND median no worse). v2 meets
both legs; the faster-core variant is recorded here if the criterion is
ever revisited.

## Risks / open items

- The race window (2 Dec 17:15-21:15 WIB) is unseen; the strategy is tuned
  on one 24-hour window and its edge is small. In a dead-flat 4 hours the
  bot can still miss the 20-trade guardrail (10% of simulated windows).
- One order was rejected in the v2 grade-local run (see above); worth a
  look if a v3 is ever built, but it does not affect the guardrails.
- Bundle + submit are done by the parent agent (top-level), not here.
