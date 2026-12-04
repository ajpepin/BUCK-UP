# BUCK UP — Deer Camp Edition

A private-room, browser-based multiplayer 3-card trick-taking game prototype.

## Run locally
1. Install Node.js 18 or newer.
2. In this folder run:
   ```bash
   npm install
   npm start
   ```
3. Open http://localhost:3000.
4. Host creates a room; friends join with the six-character room code.

## Put it online
Deploy this folder to a Node.js host that supports persistent WebSocket connections (for example, Render, Railway, or Fly.io). Set the start command to `npm start`. Share the hosted URL and room code with friends.

## Current game behavior
- 3–9 players, private room codes, nicknames and deer selection.
- $3 ante stays in the pot even if a player folds.
- Trump is the top card after the deal.
- Decision order starts left of dealer; choosing Play also chooses 0, 1, or 2 exchanges.
- First lead is left of dealer; trick winner leads next.
- Must follow suit when possible; trump beats other suits; Ace high.
- Each trick is one-third of the pot. Players who play and win zero tricks are bucked.
- Buck liability is capped at $99 per player; the owed amount is added to their next round's pot contribution, in addition to the $3 ante.
- Folded players cannot be bucked.

## Important prototype notes
- This is a game ledger only. It does not accept, hold, transfer, or pay real money.
- The room state is held in server memory; restarting the server clears active rooms.
- For a production launch, add persistent storage, reconnect handling, stronger validation, anti-cheat protections, and a clear rule for edge cases such as an all-fold hand or fractional-cent pot splits.
- The interface is a functional starter, not a finished audited gambling product. Check local laws before using it for wagering.
