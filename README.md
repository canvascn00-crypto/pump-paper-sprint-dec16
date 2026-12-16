[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911/canvascn00-crypto/pump-paper-sprint-dec16/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911/canvascn00-crypto/pump-paper-sprint-dec16/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911)

# Pump.fun 6H Paper Sprint (Dec 16)

Deterministic paper-trading bot for make.fun's `pumpfun-replay/v2`
template (10 SOL paper capital, ranked by net PnL on a future 6-hour
window, prize only above 0 SOL). Paper money only; no real funds are
traded. `main.ts` runs the strategy in `strategy.ts` on the kit SDK
vendored in `vendor/makefun-bot.ts`.

## Strategy

Few trades, sized up. Round-trip curve fees (~1.25% each way) plus
per-order tx fees make churn a guaranteed bleed, so this bot takes a
handful of high-conviction positions on deep-reserve curves:

- **Flow gate (all sleeves):** heavy net inflow over ~12s, several
  distinct buyers with no single wallet dominating, contained sell
  pressure, no recent creator sell, last trade a buy, price not wildly
  extended above its ~1-minute VWAP.
- **Breakout:** near the ~12-minute high after a strong ~1-minute
  advance on a 25–74 SOL reserve curve (largest size, 0.8 SOL target).
- **Re-acceleration:** older deep curve (38+ SOL) pushing again after
  a modest pullback (0.5 SOL).
- **Shallow dip:** 15–32% below the high with the 1-minute trend
  already turning up (0.35 SOL); deeper is treated as collapse.
- **Exits:** 8% stop on liquidation value, trailing stop after +20%,
  +50% take-profit, creator-sell / heavy-outflow fade, dead-money and
  time stops, unfilled sells retried, full flatten near the end.
- **Guardrail:** relaxed pacing entries and tiny 0.012 SOL probes on
  the deepest curves only fill in if round trips fall behind the pace
  for 24 (guardrail is 20); a portfolio brake pauses entries after a
  real drawdown.

`candidates.md` records the variant comparison behind these
parameters. Deterministic: no clock, no randomness, no I/O beyond the
SDK state, stable tie-breaking by mint.

## License

MIT — see [LICENSE](LICENSE).
