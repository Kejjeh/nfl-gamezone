---
name: verify
description: Prove that a change to GameZone works in the running page, end to end. Use after any change to index.html, app.css, app-v2.css, js/ or sw.js, before opening or merging a PR, when reviewing someone else's PR, and whenever you are about to say that the page works.
---

# Verify GameZone

The tests in `tools/` check the logic one module at a time. Nothing there loads the page, so a broken import, a renamed element or a view that crashes passes all of them. This does load it.

## 1. Use the page offline (about 15 seconds)

```bash
node .claude/skills/verify/verify.mjs
```

It boots the real `index.html` and every module against an invented Sunday: three games and a four-team league. Then it connects the league, reads the matchup, opens Diagnostics, filters the feed, opens every panel tab and Players view, lets a touchdown arrive, takes ESPN down and brings it back, changes week, does a return visit on a phone, and one on a bad line, where the lineup has to arrive without the plays, the box scores or the day's player list. Any console error or warning fails the step it happened in.

Pass: the last line is `VERIFY PASSED`. Exit 2 means jsdom is missing; the message has the one command that installs it outside the repo.

When it fails, decide which of the two is wrong before editing either:

- **The page:** fix it.
- **The expectation,** because behaviour was meant to change: work the new number out by hand from the stat lines in `world.mjs`. Never copy what the page printed.

If your change adds a view, a control or an upstream address, add it to `world.mjs` and `verify.mjs` in the same PR. An address the world doesn't know fails the run and is named.

## 2. Run the module tests

`npm run test:offline`

## 3. Look at it, for anything visible

Step 1 has no layout engine. It cannot see CSS, overlap, scrolling, the service worker or real data. For a change to markup or styles, open the page in whatever real browser this session has: Chromium through Playwright, the `gamezone` preview, or Claude in Chrome.

- `python -m http.server 8765`, then `http://localhost:8765/?week=8`. That week is finished, so it has content on any day.
- If the browser can't reach localhost, look at the live site after the merge and say that is what you did.
- Check 1440x900, 375x812 and 812x375, reloading after each resize. Check Settings -> Classic look too if you touched shared CSS.

A finished week should show the final scores, a full feed and a Leaders board. With a league connected, Diagnostics should read "all league starters linked" and every final game exact.

## 4. Report

Say which steps ran, on which commit, and paste the last lines of step 1. Name anything you didn't check, such as "no real browser here, so layout is unchecked". A step you skipped is not a pass.
