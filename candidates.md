# Variants — Pump.fun 6H Paper Sprint (Dec 16)

Win rate at scan: top 10 of only ~19 submissions (field will grow
before the deadline), $2 pool, prize only above 0 SOL on a forward 6h
window. Blind final: no past winners to copy; kit pilot baselines
(momentum / sniper / reversion) were read — the max-buyer-share
concentration filter came from the momentum pilot. Objective task, so
deep work: every variant below was run through the kit's grade-local
(process driver) on the dev window (128,058 events). All variants met
guardrails (24 round trips >= 20, drawdown far under 50%) with
0 rejected / 0 failed orders and byte-identical regrade.

| Variant | dev net PnL (SOL) | fills / coins / round trips | max DD | win rate |
|---|---|---|---|---|
| P1 base sizes 0.45/0.35/0.25 (breakout/re-accel/dip) | +0.227 | 53 / 24 / 24 | 1.84% | 16.7% |
| P2 sizes 0.6/0.4/0.3 | +0.326 | 57 / 24 / 24 | 2.31% | 16.7% |
| P3 sizes 0.35/0.28/0.2 | -0.115 | 53 / 24 / 24 | 1.68% | 12.5% |
| P4 P1 + looser flow gate (net 3/3/4) | +0.236 | 54 / 24 / 24 | 1.78% | 20.8% |
| P5 P1 + stricter flow gate (net 6/6/7) | +0.182 | 54 / 24 / 24 | 2.27% | 16.7% |
| **P6 SELECTED sizes 0.8/0.5/0.35** | **+0.539** | **57 / 24 / 24** | **2.63%** | **16.7%** |
| P7 P2 + take-profit 35%, trail arm 15% | +0.163 | 57 / 24 / 24 | 2.07% | 20.8% |
| P8 P2 + stop-loss 6% | -0.212 | 53 / 24 / 24 | 2.17% | 8.3% |
| P9 P2 + 5 main positions | +0.326 | 57 / 24 / 24 | 2.31% | 16.7% |
| P10 sizes 1.0/0.6/0.4 | +0.684 | 59 / 24 / 24 | 2.68% | 16.7% |
| P11 P6 + looser flow gate | +0.539 | 59 / 24 / 24 | 2.63% | 20.8% |

Pairwise: sizing is the dominant lever (P3 < P1 < P2 < P6 < P10) —
the same picks, scaled; dev gains are concentrated (top 3 coins made
~100% of gains, without them about -0.20 to -0.24 SOL), so bigger size
is leverage on a concentrated signal, not free money. P6 was chosen
over P10 as the risk-adjusted point: most of the dev gain, while a
single rug at the 8% stop costs ~0.064 SOL instead of ~0.08 and exit
liquidity on a 25-74 SOL curve stays comfortable. Flow-gate loosening
(P4/P11) and tightening (P5) were both ~neutral, so the base gate
stays. Earlier exits hurt (P7 take-profit, P8 stop 6% flips negative):
winners need room. Max drawdown stays under 2.7% in every variant,
far inside the 50% guardrail, and round trips sit at 24 vs the 20
minimum in all of them.

Note: a `--stress 20` run on the selected variant was started but did
not finish within ~15 minutes and was stopped; stress percentiles are
therefore not claimed. The dev grade above is the platform evidence.
