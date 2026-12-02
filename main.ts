// BTC scalp race bot v2: faster trend core + harvest overlay + flat-mode
// mean-reversion, long only, $100 slices.
//
// Strategy (tuned on the kit's 24h dev window, 1,440 one-minute bars of cbBTC,
// and on sliding 240-bar windows as stand-ins for the 4-hour race):
//   - Core: long whenever EMA(16) of closes is above EMA(34) (a faster
//     trend filter than v1's EMA(16/42), so the bot reacts sooner to a turn
//     and flips more often, which is what the race's >= 20-trade guardrail
//     needs). Flat otherwise; the core rides sustained trends and sits out
//     downtrends.
//   - Harvest: while the core is long, if the close runs more than 30 bps
//     above EMA(10), sell $500 of the position in $100 slices; buy it back
//     once the close falls back below EMA(10) - 30 bps. This harvests
//     short-term oscillations around the trend and keeps the bot trading.
//   - Flat mean-reversion: while the core is flat, if the close dips more
//     than 18 bps below EMA(10), go long $300; sell it all once the close
//     runs more than 18 bps above EMA(10). Between the two bands the bot
//     holds whatever flat position it already has (the fixed $300 target
//     also rebalances it as the price drifts). This is the piece v1 lacked:
//     in a falling or dead-flat 4 hours the core sits out, so without it
//     the bot barely trades and risks failing the 20-trade guardrail.
//     The band is wide enough (36 bps peak to peak) to clear the ~15 bps
//     round-trip friction of a $100-slice trade, and the size is small
//     ($300) so a dip that keeps dipping costs little.
//   - Sizing: every order is exactly $100 (the minimum notional), one slice
//     per bar. Small slices pay far less constant-product price impact than
//     one $1,000 order (impact grows with the square of the fill size, while
//     each bar's pool starts fresh), so a full round trip costs ~15 bps
//     instead of ~39 bps. One slice per bar also paces the bot through the
//     4-hour race window.
//   - max_slippage_bps 200 (2%): 1-minute moves on the dev window peaked near
//     52 bps, so 200 bps never binds in normal conditions but still refuses a
//     fill after an absurd jump.
//
// Everything is deterministic: plain float64 EMA arithmetic on the closes the
// harness sends, no clock, no randomness, no network, no files. The same bars
// always produce the same orders.
//
// Verification (see BUILD_LOG.md): local simulator over sliding 240-bar
// windows, 41 windows: guardrail pass 37/41 (90%, v1 was 33/41 = 80%),
// median window PnL about -$1.77 (v1: -$1.67), median 36 trades per window.
// Full dev window in the simulator: net PnL about +$8.20, 215 trades,
// max drawdown about 1.5%. Kit grade-local result in BUILD_LOG.md.

import { runBars, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// --- strategy parameters (see BUILD_LOG.md) -------------------------------
const FAST_SPAN = 16; // core trend: fast EMA span (bars)
const SLOW_SPAN = 34; // core trend: slow EMA span (bars) -- v1 used 42
const REF_SPAN = 10; // harvest / mean-reversion reference EMA span (bars)
const BAND_BPS = 30; // harvest band around the reference EMA, in bps
const HARVEST_USD = 500; // how much of the position the harvest may sell
const FLAT_SIZE_USD = 300; // flat-mode mean-reversion position, in USD
const FLAT_BAND_BPS = 18; // flat mean-reversion band around the ref EMA, in bps
const SLICE_USD = 100; // every order is exactly this many USDC
const TARGET_USD = 1000; // full position, the whole starting capital
const DEADBAND_USD = 50; // ignore position errors smaller than this
const MAX_SLIPPAGE_BPS = 200; // 2% from the latest close

// --- state ------------------------------------------------------------------
let seen = 0; // closes seen so far
let fastEma = 0; // EMA(FAST_SPAN) of closes (raw price units, float64)
let slowEma = 0; // EMA(SLOW_SPAN) of closes
let refEma = 0; // EMA(REF_SPAN) of closes
let harvested = 0; // USD of the core position currently sold by the harvest

function emaStep(prev: number, close: number, span: number): number {
  return prev + (2 / (span + 1)) * (close - prev);
}

/** Quantity of CBBTC worth `usdUnits` (quote units) at `closeRaw`. */
function qtyForUsd(state: BarsState, usdUnits: bigint, closeRaw: bigint): bigint {
  const s = state.symbols.get(SYMBOL)!;
  const exp = s.qty_scale + s.price_scale - state.hello.capital.quote_scale;
  // value = qty * price / 10^exp  =>  qty = value * 10^exp / price (ceiling,
  // so the fill is worth at least the requested amount at the latest close).
  return (usdUnits * 10n ** BigInt(exp) + closeRaw - 1n) / closeRaw;
}

await runBars({
  onBatch(state, batch: Batch): OrderInput[] {
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return []; // no CBBTC bar this minute: nothing to do
    const closeRaw = BigInt(bar.c);
    if (closeRaw <= 0n) return [];
    const close = Number(closeRaw);

    // Update indicators on every fresh close, warm-up bars included.
    if (seen === 0) {
      fastEma = close;
      slowEma = close;
      refEma = close;
    } else {
      fastEma = emaStep(fastEma, close, FAST_SPAN);
      slowEma = emaStep(slowEma, close, SLOW_SPAN);
      refEma = emaStep(refEma, close, REF_SPAN);
    }
    seen += 1;

    // The EMAs need SLOW_SPAN closes before the slow one means anything, and
    // the first decision is taken one bar after that, exactly as tuned.
    if (seen <= SLOW_SPAN + 1 || state.warmingUp) return [];

    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
    const held = state.positions.get(SYMBOL);
    const heldQty = held === undefined ? 0n : held.qty;
    const curUsd = Number(state.value(SYMBOL, heldQty)) / 1e6;
    const cashUsd = Number(state.cash) / 1e6;

    // --- core + harvest + flat mean-reversion target ----------------------
    const coreUp = fastEma > slowEma;
    const devBps = ((close - refEma) / refEma) * 10000;
    let target: number;
    if (coreUp) {
      // Harvest overlay: sell into strength above the band, buy back on a
      // dip below the band. While the core is long the flat overlay is off.
      if (devBps > BAND_BPS) harvested = HARVEST_USD;
      else if (devBps < -BAND_BPS) harvested = 0;
      target = Math.max(0, Math.min(TARGET_USD, TARGET_USD - harvested));
    } else {
      // Core is flat: the harvest is off, and the mean-reversion overlay
      // takes over. Enter only on an active dip signal (close more than the
      // band below the reference EMA); exit on a rip above the band; in
      // between, hold the flat position already held (a fixed target also
      // rebalances it as the price drifts). Never chase a dip that already
      // passed while holding nothing.
      harvested = 0;
      if (devBps < -FLAT_BAND_BPS) target = FLAT_SIZE_USD;
      else if (devBps > FLAT_BAND_BPS) target = 0;
      else target = curUsd > DEADBAND_USD ? FLAT_SIZE_USD : 0;
    }

    // --- drive one $100 slice toward the target ---------------------------
    if (curUsd < target - DEADBAND_USD) {
      // Buy one slice, if the gap and the cash both cover a full slice.
      if (target - curUsd >= SLICE_USD && cashUsd >= SLICE_USD && state.cash >= minNotional) {
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: minNotional, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      return [];
    }
    if (curUsd > target + DEADBAND_USD) {
      const excess = curUsd - target;
      if (excess >= SLICE_USD) {
        // Sell one $100 slice at the latest close.
        let qty = qtyForUsd(state, minNotional, closeRaw);
        if (qty >= heldQty) qty = heldQty; // never sell more than held
        if (qty > 0n) {
          return [{ side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
        }
        return [];
      }
      // The excess is under one slice: empty the position instead (a sell
      // that empties the position is allowed below the minimum notional).
      if (heldQty > 0n) {
        return [{ side: 'sell', symbol: SYMBOL, qty: heldQty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      return [];
    }
    return [];
  },
});
