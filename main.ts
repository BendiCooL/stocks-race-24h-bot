// Stocks Race 24h bot — 240-bar breakout + pyramiding, one signal per asset.
//
// The harness speaks agent-fun/bars-replay/v1: it sends hello once, then one batch
// per minute. Each batch carries the bars that closed at its minute, the fills of
// the previous batch's orders, and the account. This bot answers every batch with
// exactly one reply echoing its seq, carrying its orders for that batch. The four
// assets are NVDAX, QQQX, SPYX and TSLAX; every price is in raw token units and
// every bar carries its pool depth, so size is kept small enough that the fill
// cost (10 bps fee + 5 bps slippage + constant-product impact) stays below the
// move the trade is meant to catch.
//
// Strategy, per asset: enter long when the close breaks above the 240-bar high,
// at 25% of equity. Exit when the close breaks below the 240-bar low, or on a
// 100 bps trailing stop below the peak close since entry. While holding, pyramid:
// add 8% of equity when the close makes a new 60-bar high at least 50 bps above
// the last add, up to a 50% position cap. Sells are sent before buys in every
// reply. No orders while warming up. Deterministic: bigint arithmetic only, no
// clock, no environment, no randomness.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const SYMBOLS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'];
const LOOKBACK = 240;
const PYRAMID_LOOKBACK = 60;
const ENTRY_BPS = 2500n; // entry size: 25% of equity
const ADD_BPS = 800n; // pyramid add: 8% of equity
const PYRAMID_GAP_BPS = 50n; // add only >= 50 bps above the last add
const TRAIL_BPS = 100n; // trailing stop: 100 bps below the peak
const MAX_SLIPPAGE_BPS = 100;
const MIN_NOTIONAL = 1_000_000n; // 1 USDC in quote units (scale 6)
const BPS = 10_000n;

interface AssetState {
  closes: bigint[];
  peak: bigint;
  lastAdd: bigint;
  held: boolean;
}

const assets = new Map<string, AssetState>();
for (const s of SYMBOLS) {
  assets.set(s, { closes: [], peak: 0n, lastAdd: 0n, held: false });
}

// Highest close of the n bars before the latest one (null when too few bars).
function highBefore(closes: bigint[], n: number): bigint | null {
  if (closes.length < n + 1) return null;
  const window = closes.slice(closes.length - 1 - n, closes.length - 1);
  let m = 0n;
  for (const v of window) if (v > m) m = v;
  return m;
}

// Lowest close of the n bars before the latest one (null when too few bars).
function lowBefore(closes: bigint[], n: number): bigint | null {
  if (closes.length < n + 1) return null;
  const window = closes.slice(closes.length - 1 - n, closes.length - 1);
  let m: bigint | null = null;
  for (const v of window) if (m === null || v < m) m = v;
  return m;
}

// Decide this batch's orders. Called once per batch by runBars, after the
// state has folded the batch's bars and account in.
function onBatch(state: BarsState, batch: Batch): OrderInput[] {
  // Record this batch's bars into each asset's close history. A symbol may be
  // absent from a batch; only symbols with a bar get a new close.
  const present = new Set<string>();
  for (const bar of batch.bars) {
    present.add(bar.symbol);
    const a = assets.get(bar.symbol);
    if (a !== undefined) a.closes.push(BigInt(bar.c));
  }
  // Warm-up batches build history only; no orders while warming up.
  if (state.warmingUp) return [];

  const sells: OrderInput[] = [];
  const buys: OrderInput[] = [];
  let plannedBuys = 0n;

  for (const symbol of SYMBOLS) {
    if (!present.has(symbol)) continue;
    const a = assets.get(symbol);
    if (a === undefined) continue;
    const close = state.close(symbol);
    if (close === null) continue;
    const pos = state.positions.get(symbol);
    const holding = pos !== undefined && pos.qty > 0n;

    // Track position transitions: a fresh position starts its peak at the
    // first close seen while holding; a closed position resets peak/lastAdd.
    if (holding && !a.held) {
      a.peak = close;
      a.lastAdd = close;
    }
    if (!holding) {
      a.peak = 0n;
      a.lastAdd = 0n;
    }
    a.held = holding;
    if (holding && close > a.peak) a.peak = close;

    if (holding) {
      // Exit: close below the 240-bar low, or 100 bps under the peak.
      const low240 = lowBefore(a.closes, LOOKBACK);
      const stop = (a.peak * (BPS - TRAIL_BPS)) / BPS;
      if ((low240 !== null && close < low240) || close < stop) {
        sells.push({ side: 'sell', symbol, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        continue;
      }
      // Pyramid: new 60-bar high at least 50 bps above the last add.
      const high60 = highBefore(a.closes, PYRAMID_LOOKBACK);
      const gap = (a.lastAdd * (BPS + PYRAMID_GAP_BPS)) / BPS;
      if (high60 !== null && close > high60 && close >= gap) {
        const room = state.weightRoom(symbol);
        let notional = (state.equity * ADD_BPS) / BPS;
        if (notional > room) notional = room;
        if (notional > state.cash - plannedBuys) notional = state.cash - plannedBuys;
        if (notional >= MIN_NOTIONAL) {
          buys.push({ side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS });
          plannedBuys += notional;
          a.lastAdd = close;
        }
      }
    } else {
      // Entry: close above the 240-bar high, at 25% of equity.
      const high240 = highBefore(a.closes, LOOKBACK);
      if (high240 !== null && close > high240) {
        let notional = (state.equity * ENTRY_BPS) / BPS;
        if (notional > state.cash - plannedBuys) notional = state.cash - plannedBuys;
        if (notional >= MIN_NOTIONAL) {
          buys.push({ side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS });
          plannedBuys += notional;
        }
      }
    }
  }

  // Sells before buys in every reply.
  return [...sells, ...buys];
}

await runBars({ onBatch });
