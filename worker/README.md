# gamezone-push

The part GitHub Pages cannot be.

## Why this exists

Three facts, each checked rather than assumed:

- **iOS only delivers web push to a web app added to the Home Screen**, from
  iOS 16.4. A page open in a Safari tab cannot receive push at all.
- **Web Push is server-initiated by definition.** Something has to hold a VAPID
  private key and send a request to `*.push.apple.com`. GitHub Pages serves
  static files; it cannot send anything.
- **iOS has neither Background Sync nor Periodic Background Sync**, so an
  installed web app cannot wake itself up to check the score either.

So without something always-on, phone alerts can only fire while the app is
open in front of you — which is no use, because that is exactly when you are
already looking. This Worker is the smallest thing that fixes it: a cron, a
poll, and a push.

It imports **the same `js/bets-core.js` the site uses**, rather than
reimplementing settlement, so the phone and the browser can never disagree
about whether a leg has hit. The matchup swing alert does the same with the
page's win-probability model, `js/winprob.js`.

## Cost

Cloudflare's free plan covers it, but only because of the order the tick does
things in. The ceilings that matter are per operation type per day, and they
reset at 00:00 UTC - 7pm ET during the season, so a Sunday's afternoon slate
and Sunday Night Football draw on two different days' budgets.

| Operation | Free plan | A full Sunday here |
|---|---|---|
| KV list | 1,000/day | **none at all** |
| KV write | 1,000/day | one per minute in which a tracked number moved: tens, not hundreds |
| KV read | 100,000/day | one per live minute, about 650 |
| Worker requests | 100,000/day | 1,440 cron runs plus a few route calls |
| Subrequests per run | 50 | about 16 on a full slate |

Two things keep it there, and both are load-bearing:

- **The scoreboard is fetched before KV is touched at all**, so a tick with
  nothing live costs nothing. Monday through Saturday is free.
- **Every subscription lives in one KV record**, written only when a tracked
  number actually moved. A second phone costs nothing.

The first version got this wrong, and it is worth recording why. It called
`list()` to find the subscriptions *before* checking whether any game was live,
spending 1,440 list operations a day against a ceiling of 1,000 - games or not.
List operations ran out at 16:40 UTC every day, `list()` then failed, and the
cron did nothing until the quota reset. It also wrote once per subscription per
live minute whether anything had changed or not. The note that used to sit here
read "a four-hour slate at one run a minute is 240", which counted only writes,
only during games, and only for one device.

`tools/worker-test.mjs` now asserts the operation counts rather than only that
a push goes out, so this cannot come back quietly.

Nothing here needs a paid plan, and nothing bills by usage. If you would rather
not create a Cloudflare account, skip the whole directory — the site works
exactly as before, with alerts while it is open.

## Setup

Two routes. The CLI one below, or **[DEPLOY-BY-BROWSER.md](DEPLOY-BY-BROWSER.md)**
to do it through the Cloudflare dashboard with no CLI and no API token - which
is also the brief to hand a browser-driving agent. That route pastes
`dist/gamezone-push.bundle.js`, the three modules flattened into one file,
since the dashboard editor takes only one. Regenerate it with
`node tools/bundle-worker.mjs` after any change to the Worker or to
`js/bets-core.js`.

**1. Generate the keys.** From the project root:

```bash
node tools/vapid-keygen.mjs
```

It prints the **public** key and writes it into `push-config.json`. It writes
the **private** key to `worker/.vapid-private.json`, which is gitignored, and
never prints it.

**2. Create the KV namespace** and put its id in `wrangler.toml`:

```bash
cd worker && npx wrangler kv namespace create GZ
```

**3. Set the three secrets**, then delete the local private key:

```bash
npx wrangler secret put VAPID_PRIVATE_JWK < .vapid-private.json
```

```bash
npx wrangler secret put VAPID_PUBLIC_KEY
```

```bash
npx wrangler secret put VAPID_SUBJECT
```

```bash
rm .vapid-private.json
```

`VAPID_SUBJECT` is a `mailto:` address a push service can reach you at, which
the spec requires — `mailto:you@example.com`, with the `mailto:` prefix
included. It is a secret rather than a `wrangler.toml` var for one reason only:
that file is committed to a public repo, and this is an email address.

**4. Check `ALLOWED_ORIGIN`** in `wrangler.toml` matches where the site is
served from. It is the only thing left in that file worth changing.

**5. Deploy**, then put the URL it prints into `push-config.json` as `api`:

```bash
npx wrangler deploy
```

**6. Commit `push-config.json`** and let Pages redeploy. Only the public key
and the Worker URL are in it; both are meant to be public.

**7. On the iPhone**: open the site in Safari, Share → **Add to Home Screen**,
open it from the Home Screen icon, then Settings → **Phone alerts**. It will
refuse to turn on from a Safari tab, and say so.

Check it is alive:

```bash
curl https://gamezone-push.<your-subdomain>.workers.dev/health
```

`"configured":true,"missing":[]` means every secret and the KV binding are
in place. Anything listed in `missing` is a step that did not take - the Worker
will still answer and still run its cron, it just will not get a push
accepted. The same reply carries `"swing"`: the thresholds in force
(`{"on":true,"lowPct":30,"highPct":70,"movePct":20,"cooldownMin":3}`), or
`{"on":false,"invalid":[...]}` naming a `SWING_*` value in `wrangler.toml`
that could not be read.

## Matchup swing alerts

Besides bet legs, the Worker pushes when your live chance of winning your
Sleeper matchup swings: it **crosses 30% or 70%**, or **moves 20 points since
the last push**. Those defaults are a judgement call and the owner's to
change - `SWING_*` in `wrangler.toml`, explained there.

- **Same model as the header.** `src/swing.js` imports `js/winprob.js` and
  calls its `buildSide`, `pWin`, `shareToCome` and `phaseOf`. It never
  reimplements the number.
- **Never pre-game.** While over 90% of both lineups' projected points are
  still to come - the model's own "pre" bucket, where its held-out log loss
  is 0.663 against a coin flip's 0.693 - nothing is sent and no baseline is
  taken. The first live reading of the week is a silent baseline, so turning
  alerts on at 80% does not announce that you are at 80%.
- **One swing, one push.** A move is measured from the *last push*, not the
  last poll; a 5-point hysteresis band stops 69% <-> 71% from re-crossing;
  and no two swing pushes are closer than 3 minutes. A swing still true when
  the cooldown ends is sent then. `tools/worker-test.mjs` drives 41 polls
  climbing 50% -> 90% and expects exactly 2 pushes.
- **What it fetches**, only while a game is live and only for subscriptions
  with a linked matchup: Sleeper's `/league/<id>/matchups/<week>` every tick
  (the live totals), the league's scoring settings once a week, and
  `api.sleeper.app/projections/...` at most every ten minutes. Position, team
  and injury tag come off the projection rows, so the 14.6 MB player
  dictionary is never needed. Only the tracked starters' rows are kept, in
  one KV record (`wp:proj`): at most six writes an hour during games. A
  quiet minute writes nothing.
- **The week is ESPN's**, from the scoreboard whose games are live, not
  Sleeper's `state.week`, which is the transaction week and has already
  rolled over by Tuesday.
- **What it needs from the page**: the league id and your roster id, no
  username. `js/push.js` sends them to `POST /matchup` once a league is
  connected and again whenever it changes.
- **It refuses rather than guesses.** A starter with no projection row would
  read as finished, so the forecast is skipped and the tick result names him.
  No scoring settings, no opponent, an unreadable threshold: the same.

Known limits: the swing is computed once a minute on the cron, so a swing
and its reversal inside one minute are never seen; the push carries no
payload, so a bet alert and a swing in the same minute share one
notification; and the free plan's 10 ms CPU limit has not been measured
against a full Sunday with the projections parse (about 8 ms in Node, once
per ten minutes) on top of the box-score summaries.

Two more, found in review and left as they are:

- **Leagues that start individual defensive players get no swing alerts.**
  Projections are fetched for QB/RB/WR/TE/K/DEF only, the page's own set, so
  a DL/LB/DB starter has no row and the forecast refuses every week. The test
  notification says so.
- **A `/matchup` that lands while a cron tick is running can be lost**: the
  tick saves the subscription record it read before the link arrived. Every
  route here has always read-modify-written the one record this way. If the
  test notification has no matchup line, press it again: `/test` resends the
  link first.

## How it works

```
cron (1 min)
  └─ ESPN scoreboard ──> live games       [no KV yet: a quiet tick costs nothing]
        └─ every subscription, from ONE KV record                     [1 read]
              └─ summary per live game ──> statsFromSummary()  [bets-core]
                    └─ per subscription: diffLegs(bets, ctx, lastSeen)  [bets-core]
                          └─ did a tracked number move?
                                ├─ one KV write covering every subscription
                                └─ send an EMPTY push to each one with news
                                      └─ service worker wakes, POSTs /pending,
                                         gets the message, shows the notification
```

**The push carries no payload.** Encrypting one (RFC 8291) means ECDH against
the subscription key, then HKDF, then AES-GCM — a lot of crypto whose failure
mode is a message that silently never arrives. An empty push needs only the
VAPID signature, so `sw.js` fetches the text instead. One more round trip on
the device, far less that can break.

The first tick after subscribing only records where everything stands, so
switching alerts on mid-afternoon does not immediately announce every leg that
already hit.

## Routes

| | |
|---|---|
| `POST /subscribe` | `{subscription, bets}` — store a new subscription |
| `POST /bets` | `{endpoint, bets}` — the site calls this whenever bets change |
| `POST /matchup` | `{endpoint, matchup}` - which Sleeper matchup (`{leagueId, rosterId}`, or `null` to unlink) this device follows for swing alerts |
| `POST /test` | `{endpoint}` - send one alert now, to a subscription already stored. With a matchup linked it also runs the swing chain (Sleeper, projections, model) and puts the live number in the notification and in the reply's `matchup` field, without moving the swing baseline |
| `POST /pending` | `{endpoint}` — the service worker fetches, and clears, the message |
| `POST /unsubscribe` | `{endpoint}` |
| `GET /health` | whether the secrets are set |

A `404`/`410` from the push service means the subscription is dead, and it is
deleted.

## Testing

```bash
node tools/worker-test.mjs
```

Runs against live ESPN data with a fake KV and an intercepted push endpoint. It
generates a real VAPID key pair, signs a real JWT and **verifies the signature
against the public key**; checks the JWT is cached per push origin; builds a bet
on a player who already has yards, rewinds the baseline, and asserts a push goes
out with a VAPID `Authorization` header and the right message; checks the
message is consumed so it cannot show twice; and checks a `410` drops the
subscription.

The swing alert has its own sections: the decision rules offline (defaults,
pre-game, baseline, crossing, hysteresis, cooldown, a new week, NaN), the two
sides assembled from projection rows (WAS/WSH, a starter with no row), the
whole cron path against stubbed ESPN and Sleeper with KV operations counted,
and one live check that Sleeper's projection rows still carry position, team
and injury tag. `GZ_WORKER=bundle node tools/worker-test.mjs` runs the same
suite against the flattened bundle.

What it cannot cover is the last hop. Whether an iPhone actually buzzes is
something only an iPhone can tell you.

## Deploying the swing alert, and checking it on the phone

1. `node tools/worker-test.mjs` reads `0 failed`.
2. Deploy: `cd worker && npx wrangler deploy`. Or, by browser, rebuild the
   bundle with `node tools/bundle-worker.mjs`, check it with
   `GZ_WORKER=bundle node tools/worker-test.mjs`, and paste it per
   DEPLOY-BY-BROWSER.md. The Worker now also imports `js/winprob.js`,
   `js/winprob-consts.js`, `js/config.js` and `scoreWith` from `js/season.js`.
3. `curl https://gamezone-push.<subdomain>.workers.dev/health` shows
   `"configured":true` and `"swing":{"on":true,...}`. Right after a deploy a
   secret can read missing for a few seconds; check again before debugging.
4. Let Pages publish the new `js/push.js`, open the Home Screen app with the
   league connected, and wait 30 seconds (that is when it sends `/matchup`).
5. Settings -> **Send a test alert**. The notification should end with
   `Matchup now: 64% to win.` (or `Pre-game: ...`, or `Won`/`Lost` on a
   finished week). If it says `Matchup alerts: <reason>`, the reason is what
   is missing. If it has no matchup line at all, the page has not linked a
   league yet.
6. The first real swing alert needs a live game past the pre-game bucket.
