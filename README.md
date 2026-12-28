# Scruhtzee

Multiplayer Yahtzee-style dice game using **NIP-07 (`window.nostr`)** browser-extension authentication and **`scruple-mint`** eCash buy-ins over the Scruple (`XSL` / `℈`) stack.

> **WARNING: Experimental & Unaudited Mint**
>
> `scruple-mint` is experimental, unaudited software. Keep buy-in soft caps conservative (`MAX_BUY_IN_GRAINS`), never deposit more `XSL` than you can afford to lose, and use `MINT_MODE=mock` for local testing.

## Features

- Classic 13-round Yahtzee for 2–6 players (3 rolls per turn, hold/unhold dice, all 13 categories).
- Upper section **+35 bonus** at 63+ points.
- **Yahtzee Bonus (+100)** when rolling additional 5-of-a-kinds after scoring 50 in Yahtzee.
- Live potential-score preview on every open scorecard row after rolling.
- Provably fair commit-reveal SHA-256 + rejection-sampled HMAC-SHA256 dice rolls with an in-browser Web Crypto verifier.
- Exact-grain score-proportional settlement (`sum(payouts) === totalBuyIns`) with lobby refunds and `scashA...` note / L1 melt claims.

## Quick Start

```bash
cp .env.example .env
npm start
```

Open `http://127.0.0.1:3002` in a browser with a NIP-07 extension (e.g. Alby or nos2x).

Run tests:

```bash
npm test
```
