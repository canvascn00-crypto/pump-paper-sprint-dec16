// Dec-16 pump.fun 6h paper sprint — concentrated flow-confirmed trader.
//
// Economics: 10 SOL paper, ~1.25% curve fees each way plus a fixed tx
// fee per order, 2-slot latency, buys capped at 1% of a curve's real
// reserve per batch, at most 5 open positions, prize only above 0 SOL
// net on an unseen 6-hour window. Churn is a fee donation, so this bot
// takes a handful of sizable positions on deep-reserve curves and uses
// tiny probes only to clear the 20-coin round-trip guardrail (target
// 24 for margin).
//
// Every main entry must pass the same flow gate on the recent tape:
// heavy net inflow over ~12s, several distinct buyers, no single wallet
// dominating the buying, sell pressure contained, no recent creator
// sell, last trade a buy, and price not wildly extended above its
// ~1-minute VWAP. On top of the gate, three sleeves:
//   breakout       near the ~12-minute high after a strong ~1-minute
//                  advance on a 25-74 SOL reserve curve (largest size);
//   re-acceleration older deep curve (38+ SOL) pushing again after a
//                  modest pullback;
//   shallow dip    15-32% below the high with the 1-minute trend
//                  already turning up (deeper = collapse, refused).
// A relaxed pacing sleeve and 0.012 SOL probes on the deepest curves
// only fill in when round trips fall behind guardrail pace. One entry
// per coin ever; top-ups only near the entry price.
//
// Exits: 8% stop on liquidation value, trailing stop after +20%
// (9% giveback), +50% take-profit, creator-sell / heavy-outflow fade,
// dead-money and time stops, unfilled sells retried, unknown positions
// closed, full flatten near the window end, and a portfolio brake
// after a real drawdown.
//
// Deterministic: no clock, no randomness, no I/O beyond SDK state,
// stable tie-breaking by mint; signals only on coins traded this batch.
import { LAMPORTS_PER_SOL, type Bot, type OrderInput, type Pubkey } from './vendor/makefun-bot.ts';

const SOL = Number(LAMPORTS_PER_SOL);
const SELL_HAIRCUT = 0.9875;
const MIN_COUNTING_BUY = 10_000_000n; // 0.01 SOL guardrail floor
const WINDOW_SECONDS = 6 * 3600;

const CFG = {
  flowSlots: 45,
  momSlots: 150,
  highSlots: 2200,
  maxSellRatio: 0.6,
  maxBuyerShare: 0.55,
  devSellBlockSlots: 300,
  buySlippageBps: 600,
  maxExtensionVsVwap: 1.45,
  boRealMin: 25, boRealMax: 74, boAgeMin: 40, boDdMax: 0.15,
  boMomMin: 0.25, boMomMax: 1.6, boNetMin: 4, boBuyersMin: 4, boSizeSol: 0.8,
  dipRealMin: 15, dipRealMax: 78, dipAgeMin: 150, dipDdMin: 0.15, dipDdMax: 0.32,
  dipMomMin: 0, dipNetMin: 4, dipBuyersMin: 4, dipSizeSol: 0.35,
  reRealMin: 38, reRealMax: 78, reAgeMin: 700, reDdMin: 0.04, reDdMax: 0.18,
  reMomMin: 0.12, reMomMax: 0.8, reNetMin: 5, reBuyersMin: 5, reSizeSol: 0.5,
  paceRealMin: 22, paceNetMin: 2.5, paceDdMax: 0.3, paceSizeSol: 0.06,
  probeSizeSol: 0.012, probeRealMin: 12, targetRoundTrips: 24,
  maxMainPositions: 4, addBand: 0.06, addGapSlots: 15,
  stopLoss: 0.08, trailArm: 0.2, trailDrop: 0.09, takeProfit: 0.5,
  fadeNetSol: -5, deadMoneySlots: 900, deadMoneyMaxGain: 0.03,
  maxHoldSlots: 1600, equityFloorSol: 9.35, peakGivebackHalt: 0.06,
};

interface Tick { slot: number; buy: boolean; sol: number; user: string; price: number }
interface Coin { creator: string | null; devSellSlot: number; tape: Tick[]; lastSlot: number }
interface Position {
  entrySlot: number; entryPrice: number; targetSol: number; spentSol: number;
  lastBuySlot: number; peakValueSol: number; probe: boolean;
  exiting: boolean; lastSellSlot: number;
}
interface Flow { net: number; buySol: number; sellSol: number; buyers: number; maxShare: number; lastBuy: boolean }

const priceOf = (vq: bigint, vt: bigint): number => (vt === 0n ? 0 : Number(vq) / Number(vt));

export function createStrategy(): Bot {
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Position>();
  const everEntered = new Set<Pubkey>();
  const boughtCounting = new Set<Pubkey>();
  const roundTrips = new Set<Pubkey>();
  let firstTs: number | null = null;
  let lastTs = 0;
  let peakEquitySol = 10;

  return {
    onBatch(state, batch) {
      const slot = batch.slot;
      const orders: OrderInput[] = [];
      const maxOrders = state.hello.caps.max_orders_per_batch;
      const tradedNow = new Set<Pubkey>();

      for (const e of batch.events) {
        const ts = Number(e.timestamp);
        if (ts > 0) {
          if (firstTs === null) firstTs = ts;
          if (ts > lastTs) lastTs = ts;
        }
        let coin = coins.get(e.mint);
        if (!coin) {
          coin = { creator: null, devSellSlot: -1e9, tape: [], lastSlot: slot };
          coins.set(e.mint, coin);
        }
        if (e.event === 'CreateEvent') coin.creator = e.creator;
        if (e.event === 'TradeEvent') {
          tradedNow.add(e.mint);
          coin.tape.push({
            slot: e.slot, buy: e.is_buy,
            sol: Number(BigInt(e.quote_amount)) / SOL, user: e.user,
            price: priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves)),
          });
          coin.lastSlot = e.slot;
          if (coin.creator !== null && e.user === coin.creator && !e.is_buy) coin.devSellSlot = e.slot;
          const cutoff = e.slot - CFG.highSlots - 100;
          if (coin.tape.length > 64 && coin.tape[0].slot < cutoff) {
            let drop = 0;
            while (drop < coin.tape.length && coin.tape[drop].slot < cutoff) drop++;
            coin.tape.splice(0, drop);
          }
        }
      }
      for (const f of batch.fills) {
        if (f.status !== 'filled') continue;
        if (f.side === 'buy' && BigInt(f.quote_lamports) >= MIN_COUNTING_BUY) boughtCounting.add(f.mint);
        if (f.side === 'sell' && boughtCounting.has(f.mint)) roundTrips.add(f.mint);
      }

      const pendingMints = new Set<Pubkey>();
      for (const p of state.pending.values()) pendingMints.add(p.order.mint);

      const valueSol = (mint: Pubkey): number => {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (!pos || !curve) return 0;
        const tok = Number(pos.token_amount);
        const vt = Number(curve.virtual_token_reserves);
        const vq = Number(curve.virtual_quote_reserves);
        if (tok <= 0 || vt <= 0) return 0;
        return ((vq * tok) / (vt + tok)) * SELL_HAIRCUT / SOL;
      };

      let equitySol = Number(state.cash) / SOL;
      for (const mint of state.positions.keys()) equitySol += valueSol(mint);
      if (equitySol > peakEquitySol) peakEquitySol = equitySol;
      const halted = equitySol <= CFG.equityFloorSol || equitySol <= peakEquitySol * (1 - CFG.peakGivebackHalt);
      const elapsed = firstTs === null ? 0 : Math.max(0, lastTs - firstTs);
      const frac = Math.min(1, elapsed / WINDOW_SECONDS);
      const flattening = frac >= 0.965;

      const flowOf = (coin: Coin, fromSlot: number): Flow => {
        let net = 0, buySol = 0, sellSol = 0, lastBuy = false;
        const byBuyer = new Map<string, number>();
        for (const t of coin.tape) {
          if (t.slot < fromSlot) continue;
          lastBuy = t.buy;
          if (t.buy) { buySol += t.sol; net += t.sol; byBuyer.set(t.user, (byBuyer.get(t.user) ?? 0) + t.sol); }
          else { sellSol += t.sol; net -= t.sol; }
        }
        let maxShare = 0;
        if (buySol > 0) for (const v of byBuyer.values()) maxShare = Math.max(maxShare, v / buySol);
        return { net, buySol, sellSol, buyers: byBuyer.size, maxShare, lastBuy };
      };

      let free = state.freeCashLamports();
      const tx = state.txFeeLamports();
      const pushBuy = (mint: Pubkey, solAmount: number, slippageBps = CFG.buySlippageBps): number => {
        if (orders.length >= maxOrders) return 0;
        const cap = state.maxBuyLamports(mint);
        let lamports = BigInt(Math.floor(solAmount * SOL));
        if (lamports > cap) lamports = cap;
        if (lamports < MIN_COUNTING_BUY) return 0;
        if (free < lamports + tx) return 0;
        orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: slippageBps });
        free -= lamports + tx;
        return Number(lamports) / SOL;
      };
      const pushSell = (mint: Pubkey, tokenAmount: bigint): boolean => {
        if (orders.length >= maxOrders || pendingMints.has(mint) || tokenAmount <= 0n) return false;
        orders.push({ side: 'sell', mint, token_amount: tokenAmount, max_slippage_bps: 10_000 });
        pendingMints.add(mint);
        return true;
      };

      // Exits first; unfilled sells retried, never forgotten.
      for (const [mint, meta] of [...held]) {
        const pos = state.positions.get(mint);
        if (!pos) {
          if (!pendingMints.has(mint) && slot - Math.max(meta.entrySlot, meta.lastSellSlot) > 30) held.delete(mint);
          continue;
        }
        if (meta.exiting || meta.probe || flattening) {
          if (pushSell(mint, pos.token_amount)) { meta.exiting = true; meta.lastSellSlot = slot; }
          continue;
        }
        const costSol = Number(pos.cost_lamports) / SOL;
        const value = valueSol(mint);
        if (value > meta.peakValueSol) meta.peakValueSol = value;
        const coin = coins.get(mint);
        const fade = coin ? flowOf(coin, slot - CFG.flowSlots) : null;
        const heldSlots = slot - meta.entrySlot;
        const fullExit =
          (costSol > 0 && value <= costSol * (1 - CFG.stopLoss)) ||
          (costSol > 0 && value >= costSol * (1 + CFG.takeProfit)) ||
          (costSol > 0 && meta.peakValueSol >= costSol * (1 + CFG.trailArm) &&
            value <= meta.peakValueSol * (1 - CFG.trailDrop)) ||
          (coin !== undefined && coin.devSellSlot >= meta.entrySlot) ||
          (fade !== null && fade.net <= CFG.fadeNetSol && value < costSol) ||
          (heldSlots >= CFG.deadMoneySlots && costSol > 0 && value <= costSol * (1 + CFG.deadMoneyMaxGain)) ||
          heldSlots >= CFG.maxHoldSlots;
        if (fullExit && pushSell(mint, pos.token_amount)) { meta.exiting = true; meta.lastSellSlot = slot; }
      }
      for (const [mint, pos] of state.positions) {
        if (!held.has(mint)) pushSell(mint, pos.token_amount);
      }

      const mainOpen = [...held.values()].filter((m) => !m.probe && !m.exiting).length;
      let slotsFree = Math.min(CFG.maxMainPositions, state.hello.caps.max_open_positions - 1) - mainOpen;

      // Top-ups toward target while price is near entry.
      if (!halted && !flattening) {
        for (const [mint, meta] of held) {
          if (meta.probe || meta.exiting || meta.spentSol >= meta.targetSol) continue;
          const curve = state.curves.get(mint);
          if (!curve || curve.complete || pendingMints.has(mint)) continue;
          if (!state.positions.has(mint)) continue;
          if (slot - meta.lastBuySlot < CFG.addGapSlots) continue;
          const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
          if (price > meta.entryPrice * (1 + CFG.addBand)) continue;
          const got = pushBuy(mint, meta.targetSol - meta.spentSol);
          if (got > 0) { meta.spentSol += got; meta.lastBuySlot = slot; }
        }
      }

      const paceTarget = Math.floor((CFG.targetRoundTrips * frac) / 0.8);
      const behindPace = roundTrips.size + held.size < paceTarget - 1;
      const latePace = frac >= 0.8 && roundTrips.size + held.size < CFG.targetRoundTrips;

      if (!halted && !flattening && frac < 0.93 && slotsFree > 0) {
        interface Cand { mint: Pubkey; score: number; price: number; sizeSol: number }
        const cands: Cand[] = [];
        for (const mint of tradedNow) {
          const curve = state.curves.get(mint);
          const coin = coins.get(mint);
          if (!curve || !coin || curve.complete || curve.created_slot === null) continue;
          if (held.has(mint) || everEntered.has(mint) || pendingMints.has(mint)) continue;
          if (state.positions.has(mint)) continue;
          if (slot - coin.devSellSlot < CFG.devSellBlockSlots) continue;
          const realSol = Number(curve.real_quote_reserves) / SOL;
          const age = slot - curve.created_slot;
          const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
          if (price <= 0) continue;
          let high = 0, momBase = 0, vwapNum = 0, vwapDen = 0;
          for (const t of coin.tape) {
            if (t.slot >= slot - CFG.highSlots && t.price > high) high = t.price;
            if (t.slot >= slot - CFG.momSlots) {
              if (momBase === 0) momBase = t.price;
              vwapNum += t.price * t.sol; vwapDen += t.sol;
            }
          }
          if (high <= 0 || momBase <= 0 || vwapDen <= 0) continue;
          const dd = 1 - price / high;
          const mom = price / momBase - 1;
          if (price / (vwapNum / vwapDen) > CFG.maxExtensionVsVwap) continue;
          const f = flowOf(coin, slot - CFG.flowSlots);
          if (!f.lastBuy) continue;
          if (f.sellSol > f.buySol * CFG.maxSellRatio) continue;
          if (f.maxShare > CFG.maxBuyerShare) continue;
          const strength = Math.min(realSol, 60) + Math.min(f.net, 20) * 2 + Math.min(f.buyers, 12) * 1.5;
          const breakout =
            realSol >= CFG.boRealMin && realSol <= CFG.boRealMax && age >= CFG.boAgeMin &&
            dd <= CFG.boDdMax && mom >= CFG.boMomMin && mom <= CFG.boMomMax &&
            f.net >= CFG.boNetMin && f.buyers >= CFG.boBuyersMin;
          const dip =
            realSol >= CFG.dipRealMin && realSol <= CFG.dipRealMax && age >= CFG.dipAgeMin &&
            dd >= CFG.dipDdMin && dd <= CFG.dipDdMax && mom >= CFG.dipMomMin &&
            f.net >= CFG.dipNetMin && f.buyers >= CFG.dipBuyersMin;
          const reaccel =
            realSol >= CFG.reRealMin && realSol <= CFG.reRealMax && age >= CFG.reAgeMin &&
            dd >= CFG.reDdMin && dd <= CFG.reDdMax && mom >= CFG.reMomMin && mom <= CFG.reMomMax &&
            f.net >= CFG.reNetMin && f.buyers >= CFG.reBuyersMin;
          const pacing =
            (behindPace || latePace) && realSol >= CFG.paceRealMin && dd <= CFG.paceDdMax &&
            mom >= -0.05 && f.net >= CFG.paceNetMin && f.buyers >= 3;
          if (breakout) cands.push({ mint, score: 200 + strength + Math.min(mom, 1) * 20, price, sizeSol: CFG.boSizeSol });
          else if (reaccel) cands.push({ mint, score: 150 + strength, price, sizeSol: CFG.reSizeSol });
          else if (dip) cands.push({ mint, score: 100 + strength, price, sizeSol: CFG.dipSizeSol });
          else if (pacing) cands.push({ mint, score: strength, price, sizeSol: CFG.paceSizeSol });
        }
        cands.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));
        for (const c of cands) {
          if (slotsFree <= 0 || orders.length >= maxOrders) break;
          const got = pushBuy(c.mint, c.sizeSol);
          if (got > 0) {
            held.set(c.mint, {
              entrySlot: slot, entryPrice: c.price, targetSol: c.sizeSol, spentSol: got,
              lastBuySlot: slot, peakValueSol: 0, probe: false, exiting: false, lastSellSlot: -1e9,
            });
            everEntered.add(c.mint);
            slotsFree -= 1;
          }
        }
      }

      // Guardrail probes: tiny, deepest curves, sold next batch.
      const committed = state.committedPositionCount() + orders.filter((o) => o.side === 'buy').length;
      if (
        frac >= 0.35 && frac < 0.96 &&
        roundTrips.size + held.size < CFG.targetRoundTrips &&
        (behindPace || latePace) &&
        ![...held.values()].some((m) => m.probe) &&
        committed < state.hello.caps.max_open_positions &&
        orders.length < maxOrders
      ) {
        let bestMint: Pubkey | null = null;
        let bestReal = CFG.probeRealMin;
        for (const [mint, curve] of state.curves) {
          if (curve.complete || held.has(mint) || everEntered.has(mint)) continue;
          if (state.positions.has(mint) || pendingMints.has(mint)) continue;
          if (roundTrips.has(mint)) continue;
          const realSol = Number(curve.real_quote_reserves) / SOL;
          if (realSol > bestReal || (realSol === bestReal && bestMint !== null && mint < bestMint)) {
            bestReal = realSol; bestMint = mint;
          }
        }
        if (bestMint !== null) {
          const got = pushBuy(bestMint, CFG.probeSizeSol, 3000);
          if (got > 0) {
            held.set(bestMint, {
              entrySlot: slot, entryPrice: 0, targetSol: CFG.probeSizeSol, spentSol: got,
              lastBuySlot: slot, peakValueSol: 0, probe: true, exiting: false, lastSellSlot: -1e9,
            });
            everEntered.add(bestMint);
          }
        }
      }

      if (coins.size > 4000) {
        for (const [mint, coin] of coins) {
          if (!held.has(mint) && !state.positions.has(mint) && slot - coin.lastSlot > 4000) coins.delete(mint);
        }
      }
      return orders;
    },
  };
}
