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
| Worker requests | 100,000/day | 1,440 cron runs plus a few route calls, plus calendar polls (a few an hour per subscribed calendar) |
| Subrequests per run | 50 | about 16 on a full slate; 43 at the theoretical worst (5 leagues, 20 live games, a lineup-lock window due with holes to fix) |
| Lineup fix and IR slot | - | in a due window, 1 rosters fetch per league (the IR slot is checked every window), plus 1 league fetch only for a lineup with a fixable hole or someone in the IR slot, and only if the swing alert has not already cached this week's (`rec.matchup.slots`, `irAllow`). The worst case above already counted both. No extra KV: the record is written that minute anyway |
| gridiron alerts | - | a look every 5 minutes, every day: 1 KV read and 2 GitHub reads (issue, comments), so 288 reads a day. A write only when a new comment was pushed or the read's outcome changed (an outage costs one write, not one a look) |
| Calendar feed | - | **no KV at all**; 3 fetches (scoreboard, matchups, projections) per cache miss, at most one miss per 30 minutes per calendar URL per Cloudflare location |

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

`tools/worker-live.mjs` now asserts the operation counts rather than only that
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
`node tools/bundle-worker.mjs` after any change to the Worker or to a `js/`
module it imports (the bundler's `MODULES` list), and commit it in the same
PR as the change, as its own commit; CI fails a PR whose bundle is stale.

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
npx wrangler secret put SIGNUP_CODE
```

```bash
rm .vapid-private.json
```

`VAPID_SUBJECT` is a `mailto:` address a push service can reach you at, which
the spec requires — `mailto:you@example.com`, with the `mailto:` prefix
included. It is a secret rather than a `wrangler.toml` var for one reason only:
that file is committed to a public repo, and this is an email address.

`SIGNUP_CODE` is a code you make up, at least 12 characters. A new device types
it once to switch alerts on; see "Who can sign up" below.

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
accepted. `SIGNUP_CODE` is the exception: without it, signed-up devices still
get their alerts, and only new ones are refused. The same reply carries `"swing"`: the thresholds in force
(`{"on":true,"lowPct":30,"highPct":70,"movePct":20,"cooldownMin":3}`), or
`{"on":false,"invalid":[...]}` naming a `SWING_*` value in `wrangler.toml`
that could not be read. And `"lock"`: the lineup-lock lead time in force,
`last` - what the most recent reminder check did (`sent`, `clean` or
`failed` with the reason, and since when) - and `lastScoreboardFailure`, the
most recent time ESPN's scoreboard would not load.

## Who can sign up

Only a device that knows the code in the secret `SIGNUP_CODE`. The Worker's
address is in `push-config.json`, so without a code anyone who read it could
sign a device up and use the day's free allowance.

- **A new device** types the code once, in Settings under **Phone alerts**. The
  page keeps it on that device, so switching alerts off and on does not ask
  again.
- **A device already signed up** needs nothing while alerts stay on. Its
  sign-up, bets and switches stay as they are. Switching alerts off removes it,
  so switching on again asks for the code once.
- **No code set, or one under 12 characters:** nobody new can sign up.
- **To change the code**, set the secret again. Signed-up devices stay.
- **`/health`** shows `"signups":{"code":true,"devices":1}`: whether a code is
  set, and how many devices are signed up. If the number is higher than the
  devices you own, delete the key `subs:all` in the `GZ` namespace, then
  switch alerts off and on again on your own.

`node tools/signup-test.mjs` checks all of this offline.

## Moving to another address

The middle part of `gamezone-push.<subdomain>.workers.dev` belongs to the whole
Cloudflare account: Workers & Pages, then **Change** next to **Your subdomain**.
Do these steps close together, and not during games.
The Worker, its storage, secrets and timer stay, and so do the sign-ups: a phone
reads the address from `push-config.json` on every push.

1. Change it, then open the new address with `/health`. It can take a few
   minutes to answer.
2. Put the new address in `push-config.json` and publish. Until then a push that
   arrives shows only a general message, because the page still asks the old
   address.
3. Close and reopen the app on the phone: an open page keeps the old address.
   Then send a test alert.
4. On the phone, delete the old GameZone calendar and tap **Subscribe in
   Calendar** again. A calendar keeps the address it was given.

## In the NFL postseason

The swing alert, the lineup-lock reminder and the calendar feed work in the
regular season only. ESPN numbers the postseason from week 1 again, while
Sleeper's `/matchups/<n>` counts the league's own weeks, so reading one as the
other took wild-card weekend for fantasy week 1 and warned about September's
lineup. Outside the regular season all three fetch nothing: no reminder is due,
`/health` says `no regular-season week on the scoreboard` for the swing alert,
and the calendar answers a valid feed with no games in it. Bet-leg alerts are
about NFL games, not a fantasy week, and keep working.
`tools/postseason-test.mjs` pins it.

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
  the cooldown ends is sent then. `tools/worker-live.mjs` drives 41 polls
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

## Lineup-lock reminders

About an hour before each **kickoff window** - Thursday, Sunday early, late
and night, Monday, and any other slot the scoreboard carries (Saturdays,
London, Christmas) - one push names every starter who will score nothing as
things stand:

- **Out** - the page's own rule, `isOut()` from `js/winprob.js`: Out, IR,
  Doubtful, Sus, PUP, NA and the rest of its list. The tag is in the push:
  `Ruth Out (IR)`. Questionable is not on the list.
- **On a bye** - his team is on no game on ESPN's scoreboard for the week.
- **Game called off** - ESPN lists it as canceled or postponed before kickoff.
- **On no team** - Sleeper has him on no NFL team.
- **An empty slot** (`"0"` in Sleeper's `starters`).
- **Could not check** - no projection row and not a defence. Named, never
  skipped, so a starter the check cannot see never lets the lineup read as
  clean.
- **The IR slot**, first, and on its own if nothing else is wrong: a player
  in the IR slot whose tag the league does not allow there (activated, or
  upgraded to Questionable). While he is there **Sleeper blocks every lineup
  move, add and drop** for the team, and he cannot be moved once his own game
  kicks off. Ported from Kejjeh/gridiron (`gridiron.irslot`, its ADR-0002),
  after an activated back left in the slot froze that league's lineup for a
  whole Sunday in week 10 of 2026. The allowed tags are read off the league
  (`IR` plus every `reserve_allow_<tag>` switch that is 1 - never
  `reserve_slots`, a count), not listed here. A player in the slot with no
  projection row, or a league whose settings would not load, is named
  "could not check", never passed. The slot comes from
  `/league/<id>/rosters`; if that will not load, the starters' reminder still
  goes unchanged and `/health`'s `lock.last.ir` reads `not checked: <why>`.

A clean lineup sends nothing. The lead time is `LOCK_LEAD_MIN` in
`wrangler.toml` - **the owner's call**, default 60, `"off"` to stop them.

- **Windows** are the scoreboard's kickoffs grouped so that any two less than
  90 minutes apart share one: Sunday's 4:05 and 4:25 are one late window, not
  two pushes. The reminder is due from `LOCK_LEAD_MIN` before the first
  kickoff until that kickoff; past it, nothing is sent.
- **Which starters count.** Those whose game kicks off in this window or a
  later one and has not started. A player who locked on Thursday is not in
  Sunday's reminder; a Sunday starter tagged Out shows up in Thursday's
  already, and again on Sunday if he is still in the lineup. A bye or an
  empty slot is named in every window until it is fixed.
- **Exactly one push per window per device.** A device is marked done for a
  window (`lock` on its record) only once its check succeeded, pushed or
  clean. Relinking a matchup clears the mark.
- **It fails loud, never green.** If Sleeper's matchups or projections, or
  ESPN's scoreboard, will not load, nothing is sent, nothing is marked, the
  next minute tries again, and `/health` shows `"outcome":"failed"` with the
  reason. There is no "all clear" push to send by mistake.
- **The injury tag** comes from `api.sleeper.app/projections/nfl/<season>/<week>`,
  the same rows the page and the swing alert read - fetched fresh for the
  check, not from the swing alert's ten-minute cache, because an inactive tag
  that landed five minutes ago is the point. Names come off the same rows. A
  player on a bye still has a row, with his team and no real stats
  (measured week 13: all 108 bye-team rows); a **defence** on a bye has none,
  so a starter id that is a team abbreviation stands in for its own row.
  `worker-live.mjs` checks the live rows still carry names and bye players.
- **Cost.** Deciding whether a window is due needs only the scoreboard the
  cron already fetches, so a quiet minute still costs no KV. In a due window:
  one matchups and one rosters fetch per linked league plus one projections
  fetch, once (and the league, only if someone is in the IR slot); then
  one KV read a minute until kickoff, and the outcome for `/health` written
  only when it changes.

Known limit: the projections fetch covers QB/RB/WR/TE/K/DEF, the page's set,
so a league that starts individual defensive players will see those starters
named as "could not check" in every reminder.

### The best fix

When the reminder has a starter to fix, it says how:

```
Lineup: 2 starters to fix
Ruth Out (Out), 1 empty slot. Fix: start Kay Moore for Ruth Out (+4.2) or
add FA Lou Lutz (+6.0); add FA Wes Wide for empty FLEX (+4.5). Kickoff in 50 min.
```

With one hole it reads `Fix: start Kay Moore (+4.2), or add FA Lou Lutz (+6.0).`
`worker/src/fix.js` decides; it is pure and tested offline by
`tools/worker-pure-test.mjs`.

- **Which holes.** Out, bye, game called off, no team and empty - the slot will score 0. A
  starter the check "could not check" is not replaced: he may be fine.
- **Bench swap first**, because it is free. The best bench player (projection
  under the league's own rules, `projectedPoints()`) whose slot label takes
  his position (`eligible()` from `js/winprob.js`), whose game is on the
  scoreboard and has not kicked off, who is not `isOut()`, who is not on IR
  or taxi, and who is projected above 0.
- **Free agent** when no bench player helps, or one helps more: the top of
  `streamers()` from `js/streamers.js` - the page's Streamers ranking -
  aimed at that one slot. Rostered anywhere in the league (IR and taxi
  included), out, filler rows, kicked off or no game: never offered.
- **One player per hole.** A bench player or free agent offered for one hole
  is not offered for the next.
- **Points, not win chance.** `(+4.2)` is projected points. Pre-game win
  probability is barely better than a coin flip, so it is not quoted.
- **Never a fix that is illegal or unchecked.** If the league's
  `roster_positions` do not line up with the lineup, its scoring rules are
  missing, the rosters or projections did not load, no fix is sent: the
  reminder goes as before, and `/health` shows `lock.last.fix` as
  `"not checked: <why>"`. Otherwise it reads `"suggested"` or `"none helps"`.
- **Limit: waivers.** Sleeper's public API does not say whether a free agent
  is on waivers, so "add FA" can turn out to be a waiver claim, and a full
  roster needs a drop. The Streamers view has the same limit.
- **Cost.** The league's rosters, one fetch per league, only in a due window
  and only for a lineup with a fixable hole. Its slot labels come from the
  league record the swing alert already keeps for the week; when that is
  missing or last week's, one league fetch, kept on the record the same way.
  The record is written that minute anyway (the window is marked done), so
  the fix costs no extra KV, and a quiet minute still costs none at all.

## Calendar feed

`GET /calendar.ics?league=<league_id>&roster=<roster_id>` is an iCalendar
feed of this week's games that have at least one of your starters in them.
Each event is titled with those starters and the game (`Kay Cee, Ruth Out
(BUF @ KC)`), says `Lineup locks at kickoff.`, and carries a reminder
`LOCK_LEAD_MIN` before kickoff (none when the reminders are `off`).
Starters on a bye, and any the feed could not place, are named in the
calendar's description rather than dropped.

The page shows a **Subscribe in Calendar** link in Settings, under the phone
alert buttons, once a league is connected. It is the same URL with
`webcal://`, which iOS and macOS Calendar open as a subscription.

- **Who it is for comes from the query string**, not from the push
  subscription. Sleeper serves every league's rosters and matchups to anyone
  without a key, so a league id and a roster id are public and the URL holds
  no secret. That also means it works on a device with no phone alerts, and
  a request needs no KV lookup. The ids are checked as strictly as
  `POST /matchup` checks them.
- **Cheap.** No KV read or write, ever. A cache miss fetches the scoreboard,
  the week's matchups and the projections (for each starter's team and
  name). `Cache-Control: public, max-age=1800` and Cloudflare's edge cache
  serve the repeats; calendar apps poll every few hours anyway.
- **This week only.** Sleeper's `starters` for later weeks are whatever the
  lineup is now, not what will be started, so a later week would be a guess.
  The feed rolls on when ESPN's scoreboard does (Tuesday or Wednesday).
- **Fails loud.** Any upstream failure is a `502` with `no-store`, never an
  empty calendar - an empty one would make the calendar app delete every
  game it shows. Bad ids are a `400`; a roster not in the week's matchups a
  `404`.
- **RFC 5545.** CRLF line endings, lines folded at 75 octets (never inside a
  UTF-8 character), text escaped, times in UTC so no `VTIMEZONE` is needed,
  and a stable `UID` per game, league and roster so an updated feed edits the
  event rather than duplicating it. `tools/worker-pure-test.mjs` checks the
  output with a validator of its own.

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

## Weekly recap push

Opt-in, per device (Settings -> **Weekly recap**, shown once phone alerts are
on and a league is connected). On Tuesday and Wednesday, Eastern time, every
30 minutes, the Worker reads each opted-in league's `last_scored_leg`. When
Sleeper has booked a week newer than the last one sent to that device it
pushes one notification - "Week 13 recap: You beat X 120.40-98.20. Top
score: Y, 151.30." - and a tap opens the page's Recap view on that week
(`?recap=13`). Which week and when are `js/recapweek.js`, shared with the
page and flattened into the bundle.

Cost: nothing on any other minute (the slot is decided from the clock before
any KV call). On a look, the one KV read every busy tick makes, and one
Sleeper fetch per opted-in league; a newly booked week costs three more
(matchups, rosters, users) once. A device is marked sent only after its
message was built, so a Sleeper outage sends nothing and the next look tries
again. A week booked after Wednesday is not announced.

The tap: `sw.js` now keeps the `url` the Worker's message carries (only a
`./?...` link; anything else opens the app as before). With the app already
open it moves that window there (`navigate()`, or a message `js/push.js`
acts on).

## gridiron's build trigger

Kejjeh/gridiron rebuilds its decision pages from a GitHub Actions cron meant
to run every 15 minutes. GitHub ran 15 of those in the week to 2026-12-04,
about two a day (gridiron issue #45, item 3), and a build takes ~45 s, so the
trigger was the bottleneck. This Worker already wakes every minute, so it
calls the workflow's `workflow_dispatch` itself (`src/gridiron.js`):

- Wednesday 03:20 ET (waivers), Friday 16:30 ET (injury designations),
  Sunday 11:30 ET (inactives);
- every 15 minutes, on the quarter-hour, from 90 minutes before any kickoff on
  the scoreboard to 4.5 hours after it - 54 builds on a full Sunday.

Decided from the clock and the scoreboard alone, so a minute that is not one
of these costs no KV and no subrequest. A dispatch writes one status for
`/health`. The fixed slots still fire when ESPN is down; game-day builds do
not. A GitHub failure never stops a bet alert, and the next moment tries
again. `GRIDIRON_DISPATCH` in `wrangler.toml` names the workflow (or `off`).

**The token.** A fine-grained GitHub token, created by the owner at
<https://github.com/settings/personal-access-tokens/new>: resource owner
Kejjeh, *Only select repositories* -> `Kejjeh/gridiron`, repository
permissions -> **Actions: Read and write** (Metadata read-only is added by
GitHub), nothing else. Then, from `worker/`:

```
npx wrangler secret put GRIDIRON_TOKEN
```

and paste it at wrangler's prompt. It lives only in the Worker: never in a
file, the repo, a chat or a log. Nothing in the Worker prints it, and
`/health` shows only whether the trigger is on. When it expires, `/health`'s
`gridiron.last` reads `HTTP 401 (token rejected or expired)`; make a new one
and put it again.

### Checking it

1. After deploying, `/health` shows `"gridiron":{"on":true,"workflow":"Kejjeh/gridiron/dashboard-artifact.yml@main",...}`.
   `"invalid":"GRIDIRON_TOKEN not set ..."` means the secret is missing.
2. After the next moment, `/health`'s `gridiron.last` reads
   `{"outcome":"sent","why":"...","at":"..."}`, and gridiron's Actions tab
   (or `gh run list -R Kejjeh/gridiron --event workflow_dispatch`) shows a run
   started within a minute of `at`.
3. `node tools/gridiron-test.mjs` covers the schedule, the request and the
   replies offline.

## gridiron's alerts on this push

gridiron already decides its alerts (a lead back's role at risk, a role
opening, a workload collapse, a free handcuff, a trending free agent, injury
news) and posts each new batch as one comment on its public "Gridiron alerts"
issue, which is its ledger: gridiron posts a key only if no earlier comment
carries it. This Worker reads that ledger every 5 minutes (`GRIDIRON_ALERTS`
in `wrangler.toml`, `src/gridiron-alerts.js`) and pushes each new comment to
the devices that switched **gridiron alerts** on in Settings. So the phone
gets one channel, and what it shows is exactly what the issue logged as sent.

- Only comments by gridiron's own job (`github-actions[bot]`) that carry its
  key marker count. The issue is public; nobody else's comment reaches a phone.
- The newest comment id pushed is kept in KV (`gridiron-alerts:mark`). A
  comment is pushed once, and an edited old comment is dropped on its id.
- The first look after deploying is a baseline: the issue's history is not
  replayed.
- A failed read moves nothing, so the next look picks the batch up, and a push
  for a comment found more than an hour late says how late. An ESPN scoreboard
  outage skips the look too (the tick stops early); the comments wait in the
  ledger.
- `GRIDIRON_TOKEN` is sent when set, which lifts GitHub's anonymous limit of
  60 reads an hour per address. If GitHub refuses it for reading, the read is
  retried anonymously.

To make this the only channel, delete gridiron's `GRIDIRON_NTFY_TOPIC`
Actions secret (gridiron then stops pushing ntfy) and, if you watch the
Alerts issue on GitHub mobile, unwatch it. The issue keeps being written
either way; it is the record.

### Checking it

1. After deploying, `/health` shows `"gridironAlerts":{"on":true,"repo":"Kejjeh/gridiron","everyMin":5,...}`.
2. Within 5 minutes its `mark` appears with `issue` and `since` (the
   baseline). `lastError` names a failed read.
3. In Settings on the phone, turn on **gridiron alerts**. The next comment
   gridiron posts arrives within about 5 minutes; to force one, dispatch
   gridiron's workflow with `alert_test`.
4. `node tools/gridiron-alerts-test.mjs` covers all of the above offline.

## Routes

| | |
|---|---|
| `POST /subscribe` | `{subscription, bets}` — store a new subscription |
| `POST /recap` | `{endpoint, on}` - opt this device in or out of the weekly recap push (`on` must be a boolean). Off by default; turning it off keeps the last week sent |
| `POST /gridiron-alerts` | `{endpoint, on}` - opt this device in or out of gridiron's alerts (`on` must be a boolean). Off by default |
| `POST /bets` | `{endpoint, bets}` — the site calls this whenever bets change |
| `POST /matchup` | `{endpoint, matchup}` - which Sleeper matchup (`{leagueId, rosterId}`, or `null` to unlink) this device follows for swing alerts |
| `POST /test` | `{endpoint}` - send one alert now, to a subscription already stored. With a matchup linked it also runs the swing chain (Sleeper, projections, model) and puts the live number in the notification and in the reply's `matchup` field, without moving the swing baseline; and runs the lineup-lock check against every starter whose game has not started, putting the result in the notification (`Lineup: ...`) and the reply's `lineup` field - with the same best fix the cron would send, or `(No fix: <why>)` - without marking any window as reminded |
| `POST /pending` | `{endpoint}` — the service worker fetches, and clears, the message |
| `POST /unsubscribe` | `{endpoint}` |
| `GET /health` | whether the secrets are set; the swing thresholds; the lineup-lock lead time and the last check's outcome, with `fix` saying whether a fix was suggested or why not; the weekly recap's days, time zone and look interval; gridiron's trigger, its moments and the last dispatch's outcome (never the token); gridiron's alerts: the ledger, the look interval and the mark (last comment pushed, last read failure) |
| `GET /calendar.ics` | `?league=<id>&roster=<n>` - this week's kickoffs for that roster's starters, as iCalendar. No KV |

A `404`/`410` from the push service means the subscription is dead, and it is
deleted.

## Testing

```bash
node tools/worker-live.mjs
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
and injury tag. The lineup-lock reminder likewise: windows, the lead time,
who counts (Out/IR, bye, no team, empty, unreadable, locked) and the words
offline; then the cron path - one push per window, a clean lineup silent,
projections or scoreboard down sending nothing and showing on `/health`, the
test route marking nothing - and a live check that projection rows carry
names and that bye teams' players still have rows. The best fix and the
calendar feed are tested twice: their pure halves offline in
`tools/worker-pure-test.mjs` (in CI), and through the Worker here - the fix
in the push, on `/health` and on the test route, and missing rosters or
mismatched slot labels sending no fix; the calendar with no KV operation,
its headers, 400/404/502, and a repeat served from the edge cache.
`GZ_WORKER=bundle node tools/worker-live.mjs` runs the same
suite against the flattened bundle.

What it cannot cover is the last hop. Whether an iPhone actually buzzes is
something only an iPhone can tell you.

## Deploying the swing alert, and checking it on the phone

1. `node tools/worker-live.mjs` reads `0 failed`.
2. Deploy: `cd worker && npx wrangler deploy`. Or, by browser, rebuild the
   bundle with `node tools/bundle-worker.mjs`, check it with
   `GZ_WORKER=bundle node tools/worker-live.mjs`, and paste it per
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

### And the lineup-lock reminder

1. `/health` shows `"lock":{"on":true,"leadMin":60,...}`. `last` is `null`
   until the first window comes due.
2. Settings -> **Send a test alert**. With a league linked the notification
   ends `Lineup: nothing to fix (N unlocked starters checked).` or
   `Lineup: Lineup: 2 starters to fix. <names>.` - the same check the cron
   runs, against every starter whose game has not started. `Lineup: check
   failed, ...` names what did not load.
3. The real one arrives `LOCK_LEAD_MIN` before the next window's first
   kickoff, and only if something needs fixing. Afterwards `/health` reads
   `"last":{"outcome":"sent",...}` or `"clean"` for that window. To see one
   without waiting for a real injury, leave a slot empty before a window
   and watch the phone an hour before kickoff.
4. The IR slot: Send a test alert's reply carries `irTraps` (empty when the
   slot is legal), and its text starts `IR slot: ...` when it is not. With
   someone in the slot `/health`'s `lock.last` has no `ir` key after a
   window; `"ir":"not checked: ..."` means the rosters or league did not
   load. An old Worker has no `irTraps` in the reply at all.

### And the weekly recap

The Worker now also imports `js/recapweek.js` (listed in
`tools/bundle-worker.mjs`). `node tools/recapweek-test.mjs` and
`GZ_WORKER=bundle node tools/recapweek-test.mjs` test the route and the tick
offline.

1. After deploying: `/health` shows `"recap":{"days":["Tue","Wed"],"tz":"America/New_York","everyMin":30}`.
2. Let Pages publish the new `sw.js` and `js/push.js`; open the Home Screen
   app once so the new service worker takes over. Settings -> **Weekly
   recap** -> on. An old Worker answers that it needs redeploying.
3. The first push arrives at the first Tuesday or Wednesday half-hour after
   Sleeper books the week. Tapping it should open the Recap view on that
   week, from a closed app and from an open one. Only the phone can show
   either.

### And the best fix, and the calendar

The Worker now also imports `js/streamers.js`; `tools/bundle-worker.mjs`
lists it, with `worker/src/fix.js` and `worker/src/calendar.js`. Rebuild the
bundle before a browser deploy and check it with
`GZ_WORKER=bundle node tools/worker-live.mjs`.

1. After deploying, with a league linked: Settings -> **Send a test alert**.
   If a starter needs fixing, the `Lineup:` line ends with
   `Fix: start ... (+x.x)` and/or `add FA ... (+x.x)`. `(No fix: not
   checked: <why>)` names what was missing. A lineup with nothing to fix
   says `nothing to fix`, as before.
2. After the next real window: `/health` shows `lock.last.fix` -
   `"suggested"`, `"none helps"` or `"not checked: ..."`.
3. Calendar: `curl -i "https://gamezone-push.<subdomain>.workers.dev/calendar.ics?league=<id>&roster=<n>"`
   answers `200`, `content-type: text/calendar`, `cache-control: public,
   max-age=1800`, and one `BEGIN:VEVENT` per game with a starter in it.
4. Let Pages publish the new `js/push.js`, open Settings with the league
   connected, and tap **Subscribe in Calendar** on the iPhone. Calendar asks
   to subscribe; afterwards the week's games appear with your starters in the
   titles and an alert `LOCK_LEAD_MIN` before each. Only the phone can show
   that the alert fires.
