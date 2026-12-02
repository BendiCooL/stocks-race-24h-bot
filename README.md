# Stocks Race 24h Bot

A tokenized-stock trading bot for the make.fun Stocks Race 24h bounty (stocks-race-24h-20261202-0400). It trades NVDAX, QQQX, SPYX and TSLAX minute by minute against USDC, starting with $1,000 of paper money, over the agent-fun/bars-replay/v1 protocol.

[![Stocks Race 24h](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![Rank](https://make.fun/badge/stocks-race-24h-20261202-0400/BendiCooL/stocks-race-24h-bot/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![Reward](https://make.fun/badge/stocks-race-24h-20261202-0400/BendiCooL/stocks-race-24h-bot/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)

## Strategy

240-bar breakout + pyramiding, per asset: enter long at 25% of equity when the close breaks above the 240-bar high; exit on a close below the 240-bar low or a 100 bps trailing stop below the peak; pyramid 8% of equity on a new 60-bar high at least 50 bps above the last add, up to a 50% position cap.

## Run

`node main.ts` — Node 22, erasable TypeScript, stdlib only plus the vendored `vendor/makefun-bars.ts` shim. The bot speaks NDJSON on stdin/stdout (hello once, then one batch per minute, then done) and answers every batch with exactly one reply echoing its seq.
