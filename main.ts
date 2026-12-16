// pump-paper-sprint-dec16: concentrated flow-confirmed paper trader for
// make.fun's pumpfun-replay/v2 template. Strategy and rationale live in
// strategy.ts; vendor/makefun-bot.ts is the kit SDK vendored byte for
// byte. Paper money only; no real funds are traded.
// Acceptance (2026-12-16): dev replay +0.5389 SOL, 24 round trips,
// maxDD 2.63%, 0 rejected orders, guardrails met.
import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';

await runBot(createStrategy());
