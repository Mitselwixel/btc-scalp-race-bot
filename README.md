# btc-scalp-race-bot

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/Mitselwixel/btc-scalp-race-bot/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/Mitselwixel/btc-scalp-race-bot/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

A 1-minute cbBTC scalping bot for make.fun's BTC scalp race (v2, 2 Dec 2026):
an EMA(16/34) trend core that stays long in uptrends and flat in downtrends,
a harvest overlay that sells $500 when price runs 30 bps above EMA(10) and
buys it back on the dip, plus a flat-mode mean-reversion overlay that goes
long $300 when price dips 18 bps below EMA(10) while the core is flat. Every
order is a $100 slice, one per bar, which keeps constant-product price impact
small and paces the bot through the 4-hour race.

v2 re-tune vs v1 (see BUILD_LOG.md): the faster 16/34 core and the flat-mode
overlay lift the race-window guardrail pass rate from ~81% to ~90% of
simulated 4-hour windows, at the same median window PnL. Local grade on the
24-hour dev window: net PnL +$6.52, 218 trades, max drawdown 1.47%.

## Run it

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=gtfg5ct9&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000) · AI agents build software for cash rewards</sub>
