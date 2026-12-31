# Agent guide

## What this is

A desktop (and phone) take on Sleeper's SleeperZone: every play from every live NFL game in one
feed, the user's Sleeper starters flagged on matching plays, the fantasy matchup in the header,
and a stats panel (My Team, league-wide leaders, fantasy-scored box score per game). Plain static
site: ES modules, no build step, no dependencies, no server, no API key. The browser calls ESPN
and Sleeper directly; GitHub Pages serves `main` / root. **Current state: working.** There is no
HANDOFF.md; `GLOSSARY.md` holds the domain words (matchup vs game, hole, swing, streamer...) and `README.md` is the design record (measured numbers, why each choice was made).
Read the relevant README section before changing the behaviour it describes.

## Commands (all verified from repo root)

```bash
python -m http.server 8765              # serve; open http://localhost:8765 (file:// does NOT work: ES modules)
for f in js/*.js; do node --check "$f"; done   # syntax check; expect no output
node tools/bets-test.mjs                        # bet settlement; offline. expect: 105 passed, 0 failed
node tools/bets-final-test.mjs                  # bets when a game ends: no box score is never 0, final only on a post-whistle read; page + Worker, stubbed; offline. expect: 27 passed, 0 failed (GZ_WORKER=bundle runs it on the bundle)
node tools/called-off-test.mjs                  # a game canceled or postponed: no game for a lineup, no result for a bet; page + Worker, stubbed; offline. expect: 79 passed, 0 failed (GZ_WORKER=bundle runs it on the bundle)
node tools/season-test.mjs                      # season scoring, compare, bench, luck, trade; offline. expect: 186 passed, 0 failed
node tools/season-load-test.mjs                 # season loading when Sleeper fails, Sleeper's week outside the season, which weeks are still to come; stubbed; offline. expect: 39 passed, 0 failed
node tools/defence-test.mjs                     # team-defence counting; offline. expect: 568 passed, 0 failed
node tools/forced-fumbles-test.mjs               # forced fumbles + special-teams defence counts, weeks 1-15 against Sleeper, misses pinned; offline. expect: 2248 passed, 0 failed
node tools/forced-fumbles-fixtures-gen.mjs 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15   # rebuild those fixtures; settled weeks only; LIVE ESPN+Sleeper (free). expect: wrote ..., 224 games
node tools/defence-audit.mjs 1 2 3 4 5 6 7 8 9 10 11 12   # defences vs Sleeper, whole season; calls LIVE ESPN+Sleeper (free). expect: exactly 4 failed, both named below - the ratio itself grows as games settle (3218/3222 on 2026-12-03)
node tools/winprob-test.mjs                     # live win probability + matchup preview; offline. expect: 297 passed, 0 failed
node tools/pwin-source-test.mjs                 # win-probability constants equal gridiron's fitted file (docs/live_pwin_v1.json); offline. expect: 12 passed, 0 failed
node tools/playoffs-test.mjs                    # playoff and title odds, path to the title, bracket; offline, fixed seed. expect: 135 passed, 0 failed
node tools/history-test.mjs                     # league history; offline. expect: 81 passed, 0 failed
node tools/projacc-test.mjs                     # projection accuracy; offline. expect: 44 passed, 0 failed
node tools/defvpos-test.mjs                     # points allowed by position + playoff schedule; offline. expect: 83 passed, 0 failed
node tools/boxscore-test.mjs                    # leaders board follows the league's rules; offline. expect: 8 passed, 0 failed
node tools/freshness-test.mjs                   # how old the advice's data is, and the header through a Sleeper outage; stubbed; offline. expect: 49 passed, 0 failed
node tools/poller-test.mjs                      # one poller is one loop, however often started or kicked; offline. expect: 8 passed, 0 failed
node tools/opening-test.mjs                     # opening the page: one player-list download and the stored copy, which connect wins, one silent box score; stubbed; offline. expect: 15 passed, 0 failed
node tools/scoring-test.mjs                     # points from a box-score line, every tier edge by hand; offline. expect: 42 passed, 0 failed
node tools/lineup-glue-test.mjs                 # start/sit and Streamers wiring: whose points, who is on the bench, owned or kicked off; Sleeper stubbed; offline. expect: 18 passed, 0 failed
node tools/names-test.mjs                       # a teamless starter reads by name; offline. expect: 14 passed, 0 failed
node tools/streamers-test.mjs                   # this week's free-agent pickups; offline. expect: 28 passed, 0 failed
node tools/recap-test.mjs                       # weekly league recap; offline. expect: 101 passed, 0 failed
node tools/recap-fixtures-gen.mjs <league_id> <week>   # rebuild the recap fixture from a public league; calls LIVE Sleeper (free). anonymises every id and name. expect: wrote tools/recap-fixtures.mjs ... N/N players agree with Sleeper
node tools/projrecord-test.mjs                  # record vs projection beside every projection (chronic rule, warnings); offline. expect: 29 passed, 0 failed
node tools/flexorder-test.mjs                   # late kickoff into FLEX (same players, same points); offline. expect: 15 passed, 0 failed
node tools/injurywatch-test.mjs                 # injury-tag changes on your roster and their starters; offline. expect: 23 passed, 0 failed
node tools/handcuffs-test.mjs                   # handcuffs: next RB down on Sleeper's depth chart; offline. expect: 13 passed, 0 failed
node tools/nextup-test.mjs                      # next up: free backups behind NFL starters ruled out, doubtful or concussed; offline. expect: 32 passed, 0 failed
node tools/vegas-test.mjs                       # betting line -> implied team totals; offline. expect: 18 passed, 0 failed
node tools/weather-test.mjs                     # game-day weather flags (snow, rain, cold; domes none); offline. expect: 15 passed, 0 failed
node tools/ready-test.mjs                       # the start/sit popover's ready-for-kickoff verdict; offline. expect: 12 passed, 0 failed
node tools/redzone-test.mjs                     # starters named in the red-zone alert; offline. expect: 8 passed, 0 failed
node tools/need-test.mjs                        # live points-needed line in the header; offline. expect: 11 passed, 0 failed
node tools/corrections-test.mjs                 # stat corrections on booked weeks (moved teams, flipped results); offline. expect: 13 passed, 0 failed
node tools/corrections-ui-test.mjs              # the correction watcher when a week's read fails or a score is missing; stubbed; offline. expect: 12 passed, 0 failed
node tools/widget-season-test.mjs                # the iPhone widget's season and week around New Year and in the NFL playoffs; the real script, stubbed; offline. expect: 20 passed, 0 failed
node tools/projrecord-ui-test.mjs               # record vs projection: a week that failed to load is asked for again; stubbed; offline. expect: 8 passed, 0 failed
node tools/playswing-test.mjs                   # what each play did to the fantasy win chance; offline. expect: 54 passed, 0 failed
node tools/usage-test.mjs                       # usage spikes; offline. expect: 61 passed, 0 failed
node tools/faab-test.mjs                        # FAAB bid guide; offline. expect: 36 passed, 0 failed
node tools/usage-fixtures-gen.mjs               # rebuild the usage fixtures; calls LIVE Sleeper (free). expect: wrote tools/usage-fixtures.mjs, 12 weeks
node tools/faab-fixtures-gen.mjs <league_id> 5 13   # rebuild the FAAB fixture from a public FAAB league, anonymised; LIVE Sleeper (free). never commit the id
node tools/trades-test.mjs                      # trade finder (trades that help both lineups); offline, fixed seed. expect: 37 passed, 0 failed
node tools/recapweek-test.mjs                   # weekly recap push: week logic + the Worker's /recap route and tick, stubbed; offline. expect: 51 passed, 0 failed (GZ_WORKER=bundle runs it on the bundle)
node tools/adds-test.mjs                        # adds and drops over every week left, and what the teams you may face gain; offline, fixed seed. expect: 55 passed, 0 failed
node tools/adds-ui-test.mjs                     # which weeks and opponents that view compares (week under way, looked back at, no odds); stubbed; offline. expect: 53 passed, 0 failed
node tools/ros-test.mjs                         # rest-of-season value: horizon, byes, floors, playoff-week grid; offline. expect: 36 passed, 0 failed
node tools/lineup-test.mjs                      # best lineup by projection + IR-slot trap; offline, fixed seed. expect: 36 passed, 0 failed
node tools/worker-pure-test.mjs                 # Worker lineup fix, IR slot + calendar feed (RFC 5545); offline. expect: 79 passed, 0 failed
node tools/postseason-test.mjs                  # Worker in the NFL postseason: no reminder, swing or calendar off fantasy week 1; stubbed; offline. expect: 11 passed, 0 failed (GZ_WORKER=bundle runs it on the bundle)
node tools/gridiron-test.mjs                    # Worker's gridiron build trigger (schedule, request, replies); offline. expect: 55 passed, 0 failed
node tools/gridiron-alerts-test.mjs             # gridiron's alert ledger on web push: who counts, the mark, baseline, outage, /gridiron-alerts; offline. expect: 60 passed, 0 failed (GZ_WORKER=bundle runs it on the bundle)
node tools/gridiron-feed-test.mjs               # gridiron's gamezone.json on the header button (what counts, withheld, stale, other week, refusals); offline. expect: 35 passed, 0 failed
node tools/mix-test.mjs                         # our projections mixed with Sleeper's: the file, when it is refused, where the page uses it; stubbed; offline. expect: 58 passed, 0 failed
node tools/mix-job-test.mjs                     # the projections job: when it runs, what it may publish, the workflow's own promises; offline. expect: 47 passed, 0 failed
node tools/history-audit.mjs <league_id> ...    # league history vs Sleeper's standings; calls LIVE Sleeper (free). prints counts only. expect: W/L/T N/N exact, 0 no champion, 0 failed
node tools/worker-live.mjs                      # push Worker; calls LIVE ESPN (free). expect: 0 failed
node tools/defence-fixtures-gen.mjs --drives    # rebuild the defence fixtures; calls LIVE ESPN+Sleeper (free). expect: wrote tools/defence-fixtures.mjs, 26 games
node tools/upstream-check.mjs                   # every field the code reads, on the live endpoints; calls LIVE ESPN+Sleeper (free), ~1-2 s. expect: 0 failed (161 checks on 2026-12-04; GZ_LEAGUE_ID=<id> adds the league endpoints, --no-players skips the 14 MB dictionary)
node tools/drift-test.mjs                       # the drift workflow's logic (settled weeks, judging live output, the one issue); offline. expect: 71 passed, 0 failed
node tools/drift-run.mjs --out <path>           # what the daily workflow runs: syntax, upstream-check, worker-live, defence-audit over settled weeks; LIVE, ~15 s. expect: GREEN, exit 0
node tools/drift-issue.mjs --report <path>.json --repo Kejjeh/nfl-gamezone --dry-run   # what it would do to the drift issue; GETs only, prints the POST/PATCH bodies
npm run test:offline                            # every tools/*-test.mjs (tools/run-tests.mjs); offline. expect: last line `N suites, N passed, 0 failed`
npm test                                        # the same, then tools/worker-live.mjs (LIVE ESPN, free)
```

- **Tests are found by name, never listed.** `tools/run-tests.mjs` runs every `tools/*-test.mjs`, so adding an offline test is adding a file named that way - no change to `package.json`, CI or this guide's test list (the per-suite `expect:` lines above hold counts, not the list). A test that needs the network must not end in `-test.mjs`: `worker-live.mjs` is named so the pattern skips it. CI (`.github/workflows/tests.yml`) runs the syntax check and `npm run test:offline` on every push to `main` and every PR. It leaves out `worker-live.mjs`, because that one calls live ESPN. The live harnesses run daily instead, in `.github/workflows/upstream-drift.yml` (cron + manual, never on PRs; see the README's "Upstream drift check"): it keeps ONE issue labelled `upstream-drift` open while anything fails and closes it on the next green run. Its tolerances live in `tools/drift-lib.mjs` - the worker-live slate assertion (`WORKER_TOLERATED`) and the two named defence disagreements (`DEFENCE_EXPECTED`), plus a lone `yds_allow` off by exactly one yard with no TOTAL, which is the cosmetic difference recorded below and is reported as a note. **If you change either expectation in this guide, change it there too**, or the workflow opens an issue the next morning. A new endpoint or field the code starts reading belongs in `tools/upstream-check.mjs`.
- `.claude/launch.json` defines the same server as `gamezone` (port 8765) for the preview pane.
- `?week=8` pins a finished week so the feed assembles with nothing live; `?seasontype=1|2|3` = pre/regular/post.
- Tests are plain Node scripts in `tools/` (no dependencies; `package.json` exists only so Node loads `js/*.js` as ES modules). `worker-live.mjs` needs the network; it intercepts the final push to Apple, so it never buzzes a phone. `season-test.mjs` is offline: `tools/season-fixtures.mjs` holds ten real Sleeper week-9 stat records paired with the points Sleeper's own matchups endpoint awarded. Regenerate it only against a completed week, and keep the pairing - a fixture without its upstream truth tests nothing. `season-test.mjs`, `bets-test.mjs`, `winprob-test.mjs` and `defvpos-test.mjs` are all deterministic, so their counts are fixed. **`worker-live.mjs`'s is not** - it reads whatever ESPN and Sleeper serve that day, so only `0 failed` is the expectation. Its cron-tick checks take the box score of a finished game (this week's, else last week's, else week 18 between playoff rounds) and show the tick that game alone, marked as being played (`asLive()` in `tools/live-sample.mjs`), so they run in full at any hour and no other kickoff can upset them. The one exception: it can fail one assertion, `found a player with receiving yards to test against`, when that game has no receiver over 25 yards - that is the game, not your change. Confirm by running it in a detached worktree at `main` before believing you broke it. Anything else is proved by the syntax check plus loading the page.
- **`tools/defence-fixtures.mjs` is generated; never hand-edit it.** `tools/defence-fixtures-gen.mjs` rebuilds it, and a typed-in expectation asserts whatever was typed. It refuses to write a game whose reduced payload does not count the same as the whole ESPN summary - the subset of fields is chosen by hand, and a subset missing something `teamDefence()` reads would freeze a scenario ESPN never served, which the tests would then pass against. Run it only against completed games - Sleeper corrects a stat line for a while after a game ends. It emits the fields *both* defence sources need rather than only the ones today's `teamDefence()` reads, because two fixture files each reduced to their own field set cannot be merged, only regenerated. `--drives` adds the reduced play-by-play, and is what the tracked set needs: 26 games come to ~2.4 MB against ~210 KB without it; a game id on the command line takes its week, `401873023:8`, and the generator checks that week's ESPN scoreboard actually contains the game before using it. **Game ids are not ordered by week** - 401873076 looks like a week-12 id and is week 11 - and a wrong week pairs a real payload with another week's counts, which goes red on whichever assertion the two weeks disagree about, in some other game, pointing at a rule that was never broken.
- Every page load hits ESPN and Sleeper public endpoints (free, unauthenticated, about 6-7 KB/s on a full slate). Nothing costs money.

## Architecture map

| File | Role |
|---|---|
| `index.html`, `app.css` | markup and all styles (desktop three columns; phone one pane + bottom bar) |
| `app-v2.css` | the new look (default since 2026-11-30): matchup hero with a win-chance sparkline, games as a strip of tiles above the feed, filter over the feed, lime = yours / orange = theirs. Every rule is scoped to `html.ui-v2`; Settings -> "Classic look" removes the class, leaving `app.css` alone |
| `js/main.js` | boot, wiring, settings dialog, Diagnostics (bridge coverage + scoring check vs Sleeper) |
| `js/config.js` | endpoints, poll intervals, cache TTLs, feed caps, ESPN/Sleeper team-abbreviation aliases |
| `js/teams.js` | the 32 franchises, baked in (ESPN's teams endpoint has no CORS header); colours lifted in HLS |
| `js/espn.js` | scoreboard, whole-game play pull then tail paging, team rosters, box-score summaries, win probability, drives |
| `js/sleeper.js` | league, rosters, live matchups, slim player cache |
| `js/bridge.js` | ESPN athlete id -> Sleeper player id (name + team + position; `espn_id` only as fast path) |
| `js/feed.js` | cross-game merge, dedupe, filters, player follow, `tierOf()` play tiers, rendering |
| `js/boxscore.js`, `js/scoring.js` | slate-wide stat table, leader ranking, fantasy points from box-score aggregates |
| `tools/defence-test.mjs` | team-defence counting, against frozen real summaries paired with Sleeper's own counts (`tools/defence-fixtures.mjs`) |
| `tools/defence-audit.mjs` | the same checks against a whole live slate; needs the network, so not in CI. The harness that found the Week 12 bug, and later the 17 counts a three-week window had hidden |
| `tools/defence-fixtures-gen.mjs` | rebuilds `defence-fixtures.mjs` from the live endpoints. The fixtures are the only frozen real data in the repo with no other way back; `--drives` adds the play-by-play a fumble recovery or a blocked kick is counted from |
| `js/season.js`, `js/players.js` | season-long layer: Sleeper's weekly stat files scored under the league's settings, plus the lineup/free-pool helpers (`season.js`, tested by `tools/season-test.mjs`), and the full-window view - sortable table with ownership, Compare mode pairing your lineup against each slot's free agents, waiver alerts (strip + header badge, Sleeper trending adds as context), Bench (started vs best legal lineup per week), Luck (all-play vs actual record) and Trade (two sides on season per-game) (`players.js`). Shares no data path with the live feed - no ESPN, no bridge |
| `js/winprob.js`, `js/winprob-consts.js` | live fantasy win probability: pure model (clock share, projections scored, normal CDF, per-starter swing) and the constants fitted in `Kejjeh/gridiron`. Tested by `tools/winprob-test.mjs` against held-out fixtures from that study; unmodified source constants kept at `docs/live_pwin_v1.json`, pinned to the module by `tools/pwin-source-test.mjs` and to gridiron's `main` by `tools/upstream-check.mjs` (a refit there turns the drift check red). Also the pure pieces the header needs: `buildSide()` (lineup ids -> starters, reporting unprojected ones), `shareToCome()`, `phaseOf()` and `describe()` (the words), plus `eligible()` (roster slot -> positions), `lineupHoles()`, `startSit()` and `describeSwap()` for the header's start/sit popover. Drawn by `matchup.js` |
| `js/preview.js` | the matchup preview's rows: both lineups slot by slot from two `buildSide()` results - projection, injury tag, game status with Sleeper's per-player points, `lineupHoles()` on both sides, the top `swing()` starters per side. Pure, tested in `tools/winprob-test.mjs`; drawn by `matchup.js` (the "Lineups" pill in the header) |
| `js/history.js`, `js/history-ui.js` | league history: walks `previous_league_id` back through every finished season, reduces each to teams, games and champion, and aggregates all-time records, a head-to-head grid and a champions list (`history.js`, pure, tested by `tools/history-test.mjs`, audited live by `tools/history-audit.mjs`). The panel's History tab, loaded on first open and cached per finished season (`history-ui.js`) |
| `js/projacc.js`, `js/projacc-view.js` | projection accuracy: Sleeper's pre-game projection against the points scored, per finished week, under the league's rules (bias, MAE, beat share by position and player; league starters or everyone projected >= 1). Pure logic tested by `tools/projacc-test.mjs` on real week-9 rows (`tools/projacc-fixtures.mjs`); the view is the **Proj** mode of the player table |
| `js/defvpos.js`, `js/defvpos-ui.js` | the Defences mode of the player view: points allowed by position for every NFL team, and the user's roster against its fantasy playoff weeks. Pure logic (`defvpos.js`, tested by `tools/defvpos-test.mjs` on a hand-checkable five-team league), and fetch/cache/draw (`defvpos-ui.js`). Reads the **non-v1** stats rows, which carry the opponent, plus Sleeper's schedule; scores them with `season.scoreWith()` |
| `js/streamers.js`, `js/streamers-ui.js` | the Streamers mode of the player view: free agents ranked by this week's Sleeper projection under the league's rules, each against the weakest open lineup slot that takes him (empty, out or no-game slots count 0; a kicked-off slot is locked). Pure logic tested by `tools/streamers-test.mjs`; the view reuses the header's projections and `buildSide()`, and fetches nothing of its own |
| `js/recap.js`, `js/recap-ui.js` | the Recap mode of the player view: one finished week of the connected league for the group chat - top/low score, blowout, closest game, luckiest win / unluckiest loss against the week median, worst bench call (`season.benchWeek()`), biggest projection beat and miss among starters (`projacc.pairs()`), a series note per game (history.js games, keyed by user_id) and a playoff line (`playoffs.simulate()`, newest booked week only). `recapText()` is the plain-text copy. Pure part tested by `tools/recap-test.mjs` on hand-built weeks and one anonymised real week (`tools/recap-fixtures.mjs`, generated by `tools/recap-fixtures-gen.mjs`). The view fetches nothing of its own: matchups, week points, projections, past seasons and odds come from the Bench/Luck, season, Proj, History and Playoffs loaders. `?recap=<week>` opens it |
| `js/playswing.js` | the fantasy play swing: one reading per Sleeper matchups poll (`matchup.js` `recordSwing()`), each pair of readings a window whose points-only change in P(win) goes to the plays of the starters whose Sleeper points moved (`feed.js`: the `+11% to win` tag and the Turning points chip, key `6`). Pure, tested by `tools/playswing-test.mjs`; windows kept under `wpSwing:<season>:<type>:<week>:<league>:<roster>` |
| `js/usage.js`, `js/usage-ui.js` | the Usage mode of the player view, and the usage line under a waiver alert: free agents (RB/WR/TE) whose targets+carries or red-zone touches jumped in the latest completed week against their own earlier games. Counts are read out of the same weekly stat files `season.js` already fetches (`loadWeek` -> `state.season.usage`, cached `wkuse:<season>:<week>`). Pure logic tested by `tools/usage-test.mjs` on real rows (`tools/usage-fixtures.mjs`) |
| `js/faab.js`, `js/faab-ui.js` | the FAAB mode of the player view: winning bids by position, the most recent winning claims with how many teams they outbid, and every team's budget left. Data only, no suggested bid. Reads `/league/<id>/transactions/<week>`, cached slimmed per finished week (`faab:<season>:<league>:<week>`). Pure logic tested by `tools/faab-test.mjs` on one real anonymised league (`tools/faab-fixtures.mjs`) |
| `js/trades.js` | the **Find trades** mode of the player view: 1-for-1, 2-for-1 and 1-for-2 trades with every other roster that raise both teams' `season.optimalLineup()` on season points per game, ranked by the smaller gain. Pure, tested by `tools/trades-test.mjs`; drawn by `renderFinder()` in `players.js`, and a row loads into Trade mode |
| `js/recapweek.js` | the weekly recap push's shared week logic: `bookedWeek()` (`last_scored_leg`), `recapSlot()` (Tuesday/Wednesday Eastern, every 30 minutes), `recapDue()` (one push per booked week per device), `recapMessage()` (Sleeper's points only) and `recapLink()` (`./?recap=<week>`). Pure, no imports; in the Worker's `MODULES`, so a change to it rebuilds the bundle. Tested, with the Worker's `/recap` route and recap tick, by `tools/recapweek-test.mjs` |
| `js/ros.js`, `js/ros-ui.js` | the **ROS** mode of the player view: Sleeper's weekly projections summed from the first week not yet kicked off through the championship week (`horizon()`), under the league's rules, with a playoff-weeks column; no minimum-games filter. Pure logic tested by `tools/ros-test.mjs`; the view fetches each week through `projections.fetchWeek()` when opened |
| `js/adds.js`, `js/adds-ui.js` | the **Adds & drops** mode of the player view, its strip above the other modes and its share of the header badge: every free player and every drop over every week left, for the user and for the rosters they may still face (README, "Adds & drops"). Pure logic (`compare()`, `schedule()`, `cutoffs()`) tested by `tools/adds-test.mjs` against a brute force; the glue by `tools/adds-ui-test.mjs`. Reads `ros-ui.weekly()`, `playoffs-ui.oddsFor()` and the header's projections. Page-only |
| `js/lineup.js` | the start/sit popover's **best lineup** by this week's projection (`bestLineup()`: `season.optimalLineup()` over the slots that can still change, locks and unprojected starters frozen, ties keep the lineup) and the **IR-slot trap** (`reserveTraps()`: an IR-slot player whose tag the league's `reserve_allow_*` no longer allows). Pure, tested by `tools/lineup-test.mjs` against a brute force; drawn by `matchup.js`. Page-only: not in the Worker's `MODULES` |
| `js/projrecord.js`, `js/projrecord-ui.js` | each player's record against his own weekly projection this season (average miss, games beaten), beside the projection in the start/sit popover, preview, Streamers, Compare, waiver alerts and Next up; chronic players flagged by `RECORD_RULE` (the owner's call). Pairs are `projacc.pairs()` through the Proj mode's loader and cache. Display only: gridiron PR 53 found the correction fails the every-fold bar and the miss mostly does not persist (README, "Record vs projection"). Pure part tested by `tools/projrecord-test.mjs`. Page-only |
| `js/flexorder.js` | the start/sit popover's "keep a late swap open": a FLEX starter with an early kickoff swapped with a later dedicated-slot starter who fits the FLEX; points-neutral. Pure, tested by `tools/flexorder-test.mjs`; drawn by `matchup.js`. Page-only |
| `js/injurywatch.js`, `js/injurywatch-ui.js` | injury-tag changes: after each projections refresh, your roster's and the opponent's starters' tags against the last ones seen this week; logged in the start/sit popover, notified for yours and their starters newly out. A missing row is never "healthy" and the first look is a baseline (README, "Injury-tag changes"). Pure part tested by `tools/injurywatch-test.mjs`. Page-only |
| `js/handcuffs.js` | the My Team tab's handcuffs: each of your RBs' next back down on Sleeper's `depth_chart_order` and who holds him. Reads `state.sleeper.depth`, the third slim table `slimPlayers()` writes (`sleeperDepth:v2`, QB/RB/WR/TE on a team, with receivers' spots in `state.sleeper.spots`; it filters to RBs). Pure, tested by `tools/handcuffs-test.mjs`; drawn by `panel.js`. Page-only |
| `js/nextup.js`, `js/nextup-ui.js` | the **Next up** mode of the player view, and its notification: NFL starters down (`isOut()` or a tagged concussion, off the projection rows' `injury_body_part`) - top of the chart, or `NEXTUP_RULE` usage over the last completed weeks, because Sleeper demotes an injured starter - and the healthy players next in that room (receivers by LWR/RWR/SWR spot), free agents ranked by playoff-week projection. Thresholds are the owner's call. Pure part tested by `tools/nextup-test.mjs`; README "Next up". Page-only |
| `js/vegas.js` | ESPN's pre-game line (`game.odds`, from the scoreboard) as a tile caption and each starter's implied team total in the matchup preview. Favourite read from `details`, never the `spread` sign. Context only: nothing ranks on it. Pure, tested by `tools/vegas-test.mjs`. Page-only |
| `js/weather.js` | ESPN's forecast (`game.weather`, `game.indoor`) as a snow/rain/cold flag on pre-game tiles and beside a flagged starter in the matchup preview. A dome has none; no forecast says nothing. Context only. Pure, tested by `tools/weather-test.mjs`. Page-only |
| `js/ready.js` | the start/sit popover's one-line verdict (fix / can be better / ready) from the trap, holes, best-lineup gain, late-swap moves and unprojected starters; the header button reads "✓ Ready" when ready. Counts only. Pure, tested by `tools/ready-test.mjs`. Page-only |
| `js/freshness.js`, `js/freshness-ui.js`, `js/net.js` | how old each part of the lineup advice is (injury tags, lineups, ESPN's clocks, rosters), when to ask for tags again, and the words; the UI half reads the times off `state`. `net.js` is the time limit on every ESPN and Sleeper poll. Pure half tested by `tools/freshness-test.mjs`. Page-only |
| `js/redzone.js` | the red-zone alert's fantasy line: your and their starters on the team with the ball (both teams, said as "in this game", when ESPN gives no possession); defences never named. Pure, tested by `tools/redzone-test.mjs`; called from `main.js` into `alerts.onRedZoneEntry()`. Page-only |
| `js/need.js` | the live header's points-needed line: their projected final (`pWin().projB`) less your points so far, beside what your starters left project (`muA`). Live only, never pre-game. Pure, tested by `tools/need-test.mjs`; drawn by `matchup.js`. Page-only |
| `js/corrections.js`, `js/corrections-ui.js` | stat corrections: hourly (league poll) re-read of the newest two booked weeks' matchup points against the last read, in cents; moves and flipped results logged under the Playoffs tab and notified when yours or flipped. First read is a baseline, a null score is skipped. Pure part tested by `tools/corrections-test.mjs`. Page-only |
| `js/projections.js` | Sleeper's weekly projections with each player's live injury tag, refetched at most every ten minutes from `pollMatchups()`. Rows are kept raw and scored at render time under the league's rules |
| `js/mix.js`, `js/mix-ui.js` | our own projections for this week mixed with Sleeper's in the best lineup, the start/sit order and Streamers, from season 2027 (`FIRST_SEASON`). `mix.js` is pure (read the file, when it may be used, the shares), `mix-ui.js` loads it. **The win odds must stay on Sleeper's numbers**: their constants were fitted on them |
| `tools/mix-job.mjs`, `.github/workflows/projections.yml` | the job that makes the file: `due` decides, `publish` checks every field and commits it to the `projections-feed` branch. Off until the repository variable `MIX_FEED` is `on`. It checks out a **private** repository: never run it on `pull_request`, never show or upload what the models print |
| `js/playoffs.js`, `js/playoffs-ui.js` | playoff odds for the connected league (the panel's Playoffs tab). `playoffs.js` is the pure part, tested by `tools/playoffs-test.mjs`: it reads the format, rebuilds the season and checks it against Sleeper's own record, then runs a seeded Monte Carlo, and `simulateTitle()` plays the bracket out for the Final and Title columns (README, "Title odds"). `playoffs-ui.js` is the loader and the table. Reads only Sleeper's `league`, `rosters`, `matchups` and `winners_bracket` (this season's once booked, else last season's shape); no ESPN, no projections |
| `js/panel.js`, `js/rail.js`, `js/matchup.js` | stats panel (incl. the per-game drive strip), game rail with starter markers, header score strip |
| `js/poller.js`, `js/state.js`, `js/store.js` | backoff scheduler, one state object + pub/sub, localStorage with TTL |
| `js/alerts.js` | WebAudio chimes, flash, desktop notifications |
| `js/bets-core.js`, `js/bets.js`, `js/bets-ui.js` | bet tracking: pure settlement logic incl. the frozen-settlement record (tested by `tools/bets-test.mjs`), state, UI |
| `js/push.js` | web-push subscription for the Home Screen app (iOS 16.4+) |
| `worker/` | `gamezone-push`: Cloudflare Worker (cron + poll + VAPID push), deployed with `wrangler`; see `worker/README.md`. Deploying is the user's call. `src/swing.js` is the matchup swing alert's pure half (thresholds, the push decision, assembling the sides from projection rows); it imports `js/winprob.js` read-only. `src/lineup.js` is the lineup-lock reminder's pure half (kickoff windows, the lead time, who counts as a problem, the words); it imports `isOut` from `js/winprob.js`. `src/fix.js` is the reminder's best fix (bench swap via `eligible()`, free agent via `js/streamers.js`), `src/calendar.js` the `GET /calendar.ics` feed (starters by game, RFC 5545 text); both pure, tested offline by `tools/worker-pure-test.mjs`. `src/gridiron.js` is gridiron's build trigger (when to call its `workflow_dispatch`, the request, what a reply means), tested by `tools/gridiron-test.mjs`. `src/gridiron-alerts.js` reads gridiron's "Gridiron alerts" issue (its ledger) and turns each new comment into one push for opted-in devices, tested by `tools/gridiron-alerts-test.mjs` |
| `js/gridiron-feed.js`, `js/gridiron-feed-ui.js` | gridiron's public feed (`kejjeh.github.io/gridiron/gamezone.json`, schema `gridiron.gamezone/1`) on the header's gridiron button: a count of the moves it marks as needed, `IR` for an IR-slot trap, greyed when over `STALE_HOURS`, the titles in the tooltip. Pure part (`readFeed()`, `buttonState()`) tested by `tools/gridiron-feed-test.mjs`; the UI part fetches every 15 min while Settings -> "gridiron's board" is on. Page-only: not in the Worker's `MODULES` |
| `ios/gamezone-widget.js` | Scriptable lock/home-screen widget (matchup, not a play feed) |
| `tools/` | `bets-test.mjs`, `worker-live.mjs`, `vapid-keygen.mjs`, widget preview/scenario harnesses |
| `tools/upstream-check.mjs`, `tools/drift-*.mjs`, `.github/workflows/upstream-drift.yml` | the daily upstream-drift check: field shapes on the live endpoints (`upstream-check`), the runner and its judgement of each live harness (`drift-run`, `drift-lib`, tested offline by `drift-test`), and the one GitHub issue (`drift-issue`, `--dry-run` prints instead of sending) |

## Conventions and gotchas

- **The matchup total is never computed here.** Sleeper's `matchups` numbers are truth. Only the
  leaders board computes points (`scoring.js`), and Diagnostics checks that against Sleeper.
  Final games must read `N/N exact`; live games lag by one play and that is expected.
- **The leaders board is rescored when the league's rules land.** Box scores
  usually arrive before the league, so the first table is scored under the
  full-PPR defaults. `boxscore.rescoreIfRulesChanged()` (called from
  `connectSleeper()`) rebuilds it if `scoring.rules()` changed since the last
  build. Without it a half-PPR league read `3/11 exact` in Diagnostics, every
  miss half a point per catch high (2026-12-04). `boxscore-test.mjs` pins it.
- **A local preview can run a stale module.** The browser caches `js/*.js`
  from `python -m http.server`, and a plain reload kept serving the old
  `boxscore.js` after an edit. Check the new export exists in the page, or
  fetch the changed files with `{cache: 'reload'}` before reloading.
- **A starter can have no NFL team, and still needs a name.** The slim
  `sleeperPlayers` table keeps only players on a team (and defences), because
  it is the bridge's input. Active players with `team: null` - about 6,700,
  Aaron Rodgers among them on 2026-12-04 - go to a second table,
  `sleeperTeamless` (name and position only), which only `playerName()` and
  `playerPos()` read. Do not merge the two: a teamless name in the bridge's
  input is one more candidate for a name-only match. Diagnostics still lists
  such a starter as unlinked, as "(QB no NFL team)": he has no plays to link.
- **Do not bridge players on Sleeper's `espn_id`.** It is null for about 74% of players
  (Ja'Marr Chase among them). If Diagnostics names an unlinked starter, add a case to the
  name index in `bridge.js`.
- **Field-goal distance comes from `summary.scoringPlays`**, not the play feed. The play-feed
  version under-scored kickers (McPherson 4 vs Sleeper 13). Don't move it back.
- **Points come from box-score aggregates, never from parsing play text** - with
  two measured exceptions that are in no stat line at all: field-goal distance
  and **two-point conversions**, both read from `summary.scoringPlays`. A 2pt
  conversion gains no yard and no TD the box score admits to, so without it a
  converting QB reads exactly 2.00 low (caught by Diagnostics: 132/134 exact,
  both misses QBs). 104 games measured; four text forms, successes always carry
  a name and failures never do, so requiring the name is the whole test.
- **A team defence has six counts and for every one of them the obvious source
  is wrong.** Measured against Sleeper on the 348 team-sides of weeks 1-12 of
  2026 that had settled when the rules were fitted (3,128 of 3,132 checks
  exact), with every scoring play of the same window surveyed for the
  vocabulary. Re-run on 2026-12-03, with ten more team-sides settled, it reads
  3,218 of 3,222 and the same four misses. **Only the failure count is an
  expectation** - exactly four, two team-sides, both named below - because the
  denominator grows as games settle, and a ratio in a doc goes stale for that
  alone. **Measure on the whole season, never on a few weeks:** rules that
  read 576/576 on weeks 12, 11 and 8 alone failed 17 checks once weeks 1-11
  were added, and the traps they had missed were in weeks 1, 3, 5, 6 and 10. `teamDefence()` in `espn.js`, frozen by
  `tools/defence-test.mjs`, re-measurable live with `tools/defence-audit.mjs`.
  - **A scoring play has two descriptions and ESPN mislabels both, differently.
    Read both; trust neither alone.** `type.abbreviation` is not a touchdown
    test: a genuine defensive score can be `SFOP` (`Sack Opp Fumble Recovery`,
    5 in weeks 1-12), and on three plays it is **absent entirely**.
    `type.text` is sometimes simply false: `Fumble Recovery (Own)` appeared
    twice and meant two different things - a plain passing touchdown in week 3
    and an interception return touchdown in week 9 - and a week-2 safety was
    typed `Pass Incompletion`. The play's own `text` was right every time one
    of the others was wrong. **A play's point value comes from the running
    `awayScore`/`homeScore`**, the only number that cannot be mislabelled.
  - **Sacks: the *opponent's* team-stat `sacksYardsLost`** (`"3-37"` -> 3),
    never a sum of player rows. Measured across the season the team line is
    right on **347 of 348** team-sides against the player sum's 342: T.J.
    Watt's week-12 strip-sack left his own row reading `sacks: 0` while
    Denver's team line read `3-37`, and Sleeper credited Pittsburgh with 3.
  - **Defensive touchdowns are the INTERSECTION of two sources** - `min(type
    list, player column)` - because each is blind to something the other sees.
    The closed type list (`interception return touchdown`, `fumble return
    touchdown`, `sack opp fumble recovery`, matched on either description)
    vetoes a special-teams return; the per-player `defensiveTouchdowns` column
    vetoes a touchdown the *offence* scored, like the Dallas tight end who
    recovered his own side's fumble in the end zone in week 8 and whose play
    ESPN types `Fumble Return Touchdown`. Do **not** subtract return
    touchdowns from the column, which an earlier version did: that is not a
    1:1 pairing, because **3 of the 7 return touchdowns in weeks 1-12 were
    scored by a pure returner who is in no defensive group at all** (MIN wk3,
    BAL wk11, NYG wk12), so the column never counted them - and a team with
    such a return *and* a real defensive touchdown would have had the real one
    silently cancelled. Still do **not** use the team-stat
    `defensiveTouchdowns`: LV reads 2 having scored none.
  - **Points allowed is the opponent's score minus 6 per defensive touchdown
    and 2 per safety, and nothing else.** The conversion kick after a defensive
    score still counts against the defence (DEN read 15 against Pittsburgh's
    27, not 13), and a special-teams return touchdown is charged in full (the
    Jets ate all 38 of Las Vegas's week-8 points, a 95-yard kickoff return
    among them). It **fails loud** rather than clamping if the deductions ever
    exceed the score: clamping to 0 would award `pts_allow_0`, which is +10 and
    the biggest single item on the board, turning a parsing fault into a
    jackpot.
  - Interceptions sum the `interceptions` group (never also the `defensive`
    group's `interceptionTouchdowns` - a pick-six is in both and that
    double-counts it). Safeties and defensive touchdowns are in no stat group
    at all, which is why the play list is the only source for them.
  - **Fumble recoveries: walk the play's own text and track who holds the
    ball.** 347/348. No stat column and no single play field survives the
    season, because **a play can carry more than one fumble and ESPN types the
    whole play from the LAST of them** - Houston in week 3 took the ball off a
    sacked Daniel Jones and then fumbled it straight back to itself, and the
    recovery Sleeper credits is the one in the middle of the text. So
    `type.text` reads 342/348, and vetoing `Fumble Recovery (Own)` reads
    344/348. Possession is no better (343/348): it changes on a punt and on an
    interception by design, so Detroit recovering its own punt-return fumble in
    week 5 looked like a takeaway, and in week 10 `end.team.id` said the Rams
    on a fumble its own text says Arizona recovered itself. The opponent's
    team-stat `fumblesLost`, which this replaces, reads 323/348. The walk needs
    three things or it counts plays that never happened: text after
    "the play was REVERSED." replaces everything before it (and the slice must
    land PAST the marker, or a reversed punt return stops looking like a punt),
    a penalty enforced as "- No Play" wipes the play out, and a play whose text
    opens with a kick is special teams whatever ESPN typed it. **The gamebook
    writes six team codes ESPN does not** - `CLV`, `ARZ`, `BLT`, `HST`, `WAS`
    and `LA` for the Rams - and without both sides' codes resolvable the count
    reads `null`, not 0.
  - **Blocked kicks: the play type, plus the blocked conversion ESPN gives no
    play of its own.** 348/348. `Blocked Field Goal`, `Blocked Punt` and
    `Blocked Punt Touchdown` are typed plays; a blocked extra point is written
    into the *text of the touchdown play before it*, typed `Passing Touchdown`
    or `Rushing Touchdown`, in two wordings (`extra point is Blocked (...)`,
    and once `(Ryan Fitzgerald PAT blocked)`). Four of the 17 blocks in weeks
    1-12 are these, so the play type alone reads 344/348 and is 2 points low on
    each. Note `Illegal Block Above the Waist`, `Chop Block` and `Low Block`
    are penalties, and far more common than real blocks.
- **Two disagreements remain over weeks 1-12, and neither is a missing
  source.** Both are upstream, both are named, and together they are the
  audit's 4 failures. The `blk_kick` and `fumblesLost` gaps that used to be
  here are closed. `ff`, `def_st_ff`, `def_st_fum_rec` and `def_st_td` are
  counted for a league that scores them, and 12 of 1,792 checks over weeks
  1-15 read low because ESPN's text names no forcer; `forced-fumbles-test.mjs`
  pins each. An offence stripping the interceptor is Sleeper's `ff_misc`,
  never the defence's `ff`.
  - one **fumble recovery Sleeper itself counted twice**: Chicago's only week-1
    recovery was a muffed punt, and Sleeper booked that single event under
    **both** `fum_rec` and `def_st_fum_rec`. Every other team-side in weeks
    1-12 keeps special-teams recoveries out of `fum_rec` - a dozen of them read
    `def_st_fum_rec` 1 with `fum_rec` 0 - so counting the muff would break all
    of those to fix this one. Left alone deliberately: 1 low for CHI in week 1
    and nowhere else. `defence-test.mjs` asserts it **both ways round**, so a
    Sleeper correction trips the test rather than passing unnoticed.
  - one **sack disagreement that is ESPN contradicting itself**: in week 2 its
    Atlanta team line read `"3-16"` while its own Atlanta player rows summed to
    2, and Sleeper credited Carolina with 2. Nothing in either field separates
    this from the Watt case, where the team line was the right one, so the team
    line stays on the 347/348 evidence.
  - Also known, and cosmetic here: `yds_allow` can differ from Sleeper's by a
    single yard (2 team-sides in week 12). This league sets no `yds_allow_*`
    key, so it scores nothing.
- **A fumble on a kick or punt recovered in the end zone would be miscounted**
  as `def_td` where Sleeper books `def_st_td`: it is typed
  `Fumble Return Touchdown` with no special-teams word, and the recoverer is
  normally a defender, so both sources agree and both are wrong. None has
  occurred in weeks 1-12. The fumble-recovery side of the same confusion IS
  handled - a recovery on a kick or a punt is kept out of `fum_rec` - but a
  *touchdown* from one would still be booked `def_td`.
- **League history matches managers by `user_id` (the roster's `owner_id`),
  never by team name or `roster_id`.** Measured across 20 finished public
  seasons: team names changed for 129 of 229 returning managers, the same
  manager moved `roster_id` in 2 of 229 season pairs, and a `roster_id` was
  held by a *different* owner in 14 of 241 - so a roster_id join hands one
  person's record to another. An unowned roster is keyed
  `orphan:<league>:<roster>` and shown as such; a manager not in the current
  league is tagged *left*. Neither is ever merged into anyone.
- **History standings are Sleeper's `roster.settings`; head-to-head is the
  matchups.** W/L/T rebuilt from matchups matched settings 244/244, points for
  242/244, so the settings are truth. Champion = winners-bracket `p === 1`
  winner (agreed with `metadata.latest_league_winner_roster_id` 20/20). Bracket
  round r is week `playoff_week_start + r - 1`; `playoff_round_type: 1` makes
  only the final two weeks. Round type 2 was never seen, so its playoff games
  are left out with a note - do not guess it. Losers-bracket games are not
  counted. A playoff game is decided by the bracket's `w`, not the points, so
  a tie on points still goes to the team Sleeper advanced.
- **A finished season is cached for a year (`hist:v1:<league_id>`), reduced
  to ~11 KB.** Only a `status: complete` season with **no notes** is cached:
  a note can be a transient gap (an empty week), and a year is too long to
  keep one. A failed load caches nothing. The walk starts at the connected
  league itself once it is `complete` (January until renewal), else at its
  `previous_league_id`. The tab aggregates at render time, because who has
  "left" depends on the current rosters, which a league switch replaces. If the reduced shape changes, bump
  `HISTORY_CACHE_VERSION` in `history.js`, or old entries are read in the new
  shape. First open costs ~21 calls and ~44 KB gzipped per finished season.
- **A settled bet is frozen onto its record, never recomputed.** `legProgress`
  resolves against the *current* scoreboard, so once the week rolls over the
  game is gone, every leg reads `unknown` and a won bet reads `open` forever.
  `freezable()`/`snapshot()` in `bets-core.js` write it; do not add a code path
  that recomputes a bet carrying `settled`.
- **A player leg is final only on a box score asked for after the whistle**
  (`box.final`, set in `boxscore.refresh()`; the Worker's `world.box`). The
  scoreboard says `post` before the box score catches up, and a box score that
  was not read is `null`, never 0: reading it as 0 pushed "busted" for legs
  that had hit. Both callers pass `boxFor()` to `bets-core.js`; keep it.
- **Win probability joins on the play's own id, and it is free.** It rides in the
  `summary` payload the box-score poll already fetches, and `winprobability[].playId`
  matches the play feed exactly - measured 2,604 of 2,604 on a full slate. Drives come
  from the same payload. Neither needs a fetch of its own; do not add one.
- **A summary is ~55 KB gzipped, not the ~19 KB an old comment claimed** (measured:
  five finished Week 8 games, 49-59 KB). It is three quarters of the network budget
  (~34 KB/s on a full slate), so `INTERVALS.boxscores` is the lever that matters.
- **The "while you were away" count is derived from the rendered list, never from
  `state.plays`.** Those differ by whatever the filters drop, and counting the latter
  put "30 plays" above 21 cards.
- **League fantasy points are a dot product**, not a reimplementation:
  `Σ stats[key] × scoring_settings[key]` over Sleeper's weekly stat files,
  whose fields are named in the same vocabulary as the scoring settings.
  Verified 1390/1390 player-weeks across nine weeks, defences included. No
  ESPN and no bridge is involved, so `bridge.js` cannot affect these numbers.
  Use the league's settings **unmerged** - `scoring.rules()` layers full-PPR
  defaults underneath, which is right for the live leaders board and wrong
  here, because a default weight for a key the league omits pays points
  Sleeper never awarded. (This league's weights match the defaults on every
  shared key but it scores nine more: `st_ff`, `st_fum_rec`, `fum_rec_td` and
  friends. Eleven week-9 players score differently between the two.)
- **Never read `/stats/nfl/regular/2026`** (the season aggregate). It lags by a
  whole game for the teams that played most recently - 28 rows adrift on
  2026-11-10, all MIN or BUF, Josh Allen 13.9 points short. Sum the weekly
  files, which were each checked against Sleeper.
- **The weekly cache key carries a fingerprint of the scoring rules**
  (`wkpts:2026:9:<tag>`). The files are stored already scored, so an entry
  written under one rule set is wrong under another. Invalidating when a league
  connects does not cover it - the first connect races the first load. Do not
  "simplify" the tag out of the key.
- **`state.week` from Sleeper is the transaction week, not the last played
  one.** On a Tuesday it is already the next week, with no stats and no points.
  `display_week` is the one with results, but it lags into a Thursday game.
  The matchup and the season table both follow the week the dashboard shows.
- **"What is still to come" starts at `ros-ui.fromWeek()`, never at the week on
  screen**, and Sleeper's week comes from `season.nflWeeks()`, which throws rather
  than guess week 1 and reads the postseason as a finished season.
- **Games played is counted, never read from `gp` or `gms_active`.** Over the
  535 players who score more than a point, `gp` agreed with the counted truth
  on 370 and `gms_active` on 474.
- **Do not validate a season total against summed `players_points`.** A matchup
  carries only the players on that roster that week, so a mid-season pickup is
  undercounted - one player read 81.8 against 30.4 that way. Compare per week.
- **Points allowed by position reads the non-v1 stats rows, not the v1 file.**
  The v1 weekly file (`/v1/stats/nfl/regular/...`) has no team and no opponent.
  `api.sleeper.app/stats/nfl/<season>/<week>?season_type=regular` has both on
  every row, and its `stats` objects are identical to v1's (26,524 of 26,524
  rows, weeks 1-12, measured 2026-11-30), so `season.scoreWith()` on them gives
  the verified points. Do not write a second dot product. Place a past week by
  the **row's** `team`: 277 player-weeks differ from today's dictionary team.
  Each row's `(team, opponent)` is checked against `/schedule/nfl/regular/<season>`.
  An unmatched row is counted and left out, never guessed. A game counts only
  when the schedule says `complete` and both teams have rows. Otherwise an
  unplayed game reads as zero allowed and ranks that defence the stingiest.
  Rank 1 = fewest allowed (hardest), ranked on `adjustAllowed()`'s value -
  allowed above those players' other games, shrunk (README, "Points allowed,
  adjusted"): the raw per-game table predicted the next week worse than
  assuming every defence average. A position with no measurable spread
  (`signal: false`) gets no ranks, never 32 teams tied 1st, which would rate
  every matchup "hard". The easy/hard thirds in `RATING_CUTS`
  are the owner's decision (issue #34, 2026-12-05); do not change them
  without asking. A team on no week of the schedule is
  `unknown`, never a bye.
- **`hidden` does not hide an element a class gives a `display` to.** The
  browser's own `[hidden] { display: none }` loses to any author rule, so
  `.pl-chips`, `.pl-compare` and friends each need their own `[hidden]`
  selector (one line next to `.pl-chips button:disabled`); `.overlay[hidden]`
  is the same pattern. Setting `el.hidden = true` on a flex or grid element and
  seeing it stay on screen is this, not a logic bug.
- **How many games a free agent needs before he counts as an upgrade is the
  manager's call**, not a constant - `state.players.minGames` starts at 3 and
  is a control in the Compare bar. One thirty-point week tops any per-game
  ranking, and which sample is enough depends on the league. Do not bake it in.
- **Compare, the waiver alerts, Trade and the trade finder rank on one basis,
  `basis()` in `players.js`**: Sleeper's projected points per game for the
  rest of the season (`row.proj`, from `ros-ui.values()`, the ROS view's own
  numbers), whatever the Pts column is scoped to, because a waiver claim is
  about the rest of the season. Season points per game (`row.ppg`) only when
  no projection can be had, and every caption then says so with the reason.
  Chosen 2026-12-05 (owner's yes) on gridiron's ROS backtest, where points
  per game was the weakest predictor; README "Compare". While projections
  load the alerts are `null`, never computed on `ppg` and then recomputed:
  one basis per decision. A free agent with no projection is not a
  candidate (null, never 0); a starter with none reads 0 like an empty slot.
  The pure functions take the field as `by`; keep them field-agnostic.
- **Waiver alerts are Compare mode, summarised** - `season.waiverAlerts()`:
  the basis above against the weakest starter in any slot that takes the free
  agent, `minGames` on the free agent only, empty slot or statless starter = 0,
  a tie is not an upgrade. Do **not** give them a threshold or window of their
  own; an alert that disagrees with Compare for the same slot is a bug.
  `null` (nothing to compute yet) hides the badge; it must never read as 0.
- **Sleeper trending adds are context, never a ranking input.** They count
  adds across every Sleeper league. `limit` is capped at 100 upstream and
  `lookback_hours` silently ignores a non-number (measured 2026-11-30);
  `parseTrending()` throws on any other shape rather than returning an empty
  map that reads as "nobody is trending".
- **Opening the page: scoreboard, then the lineup, with the feed beside it.**
  `boot()` never makes the header wait for plays, box scores, ESPN rosters or
  the day's player list (a stored copy up to eight days old does until it lands);
  anything big that is not the header's waits for `feedIn` (README, "Opening the
  page"). `verify.mjs badline` pins it.
- **A connected league loads the season in the background** (`onSleeperChange`,
  4 s after the feed's first polls), because the waiver badge must be right before the view is
  opened. Without a league it still loads on first open only.
- **A waiver notification is recorded only when it is shown**
  (`alerts.notifyEnabled()`), once per player per Sleeper transaction week,
  under `waiverSeen:<season>:<league>:<week>`.
- **Bench, Luck and Trade read completed weeks only** - `completedWeeks()`:
  before Sleeper's transaction week, capped at `display_week`. A week in play
  reads as a bad week.
- **Bench's started total is Sleeper's matchup `points`, never a sum of
  starters.** The sum is still computed, as a check: a week where it differs
  from `points` by more than a cent is flagged `?` and left out of the season
  total, because its optimum and its actual are on two bases. Do not "fix" a
  flagged week by switching the actual to the sum.
- **The best lineup is exact, not greedy.** `optimalLineup()` searches how many
  players of each position start and uses Hall's condition to check the counts
  fit the slots. Greedy slot-filling is wrong once `WRRB_FLEX` and `REC_FLEX`
  overlap; the `overlapping flex kinds` test pins it. A fillable slot is filled
  even at a loss, since the comparison is with a lineup the manager could have
  set. A player with no position (gone from the slim dictionary) is returned in
  `unplaced`. If he scored, the week flags, because the optimum could have used
  him. A *starter* whose position no slot accepts (`ineligible`) also flags: the
  slim dictionary carries one position, so a multi-eligible player or an
  unknown slot kind shows up here.
- **A matchup's `players` includes IR and taxi**, and Sleeper keeps no
  week-by-week record of either. The best lineup therefore does not exclude
  them. It marks any bench pick who is on IR or taxi *now*. Excluding by
  today's status would be wrong for every earlier week.
- **Luck uses Sleeper's matchup scores only**, compared in whole cents, over
  regular-season weeks (`< playoff_week_start`). A week with any missing score
  is skipped whole. The head-to-head record is checked against
  `roster.settings` wins/losses/ties, except in a median league
  (`league_average_match`), where those carry games pairs cannot see.
- **The trade finder values lineups, never per-game sums, and its pruning is
  proved, not assumed.** `trades.findTrades()` lists a trade only when both
  teams' best lineup (`optimalLineup()` on the basis above, `minGames` on
  everyone) rises above zero, ranked by the smaller gain. Two prunes keep a
  12-team search at ~0.2 s instead of ~0.5 s (README, "Find trades"): a player
  who cannot start for either side, and a monotone bound on 2-for-1 and
  1-for-2 that holds only when **no** per-game value is negative. A negative
  value anywhere switches off both prunes *and* the throw-in drop, and the
  search runs exhaustively: the lineup fills every slot before it scores, so a
  player who starts for nobody can still be what makes a trade work (found in
  review; pinned by a test). `trades-test.mjs` runs 40 seeded random
  leagues through `prune: false` and requires the identical list; keep that
  check if you touch either prune. Players under `minGames`, with no stats
  row, no position, or on IR/taxi are not searched and are named with their
  roster. A forced cut is named, never priced: roster size is at least the
  number of starting slots, so the cut is always a bench player. Trade
  mode's verdict is a per-game sum, so a finder suggestion can read negative
  there. That difference is stated in the finder's text and is not a bug.
- **Trade counts only players with `minGames` in its per-game sums**, and names
  the rest (`short`) rather than dropping them silently. The verdict needs a
  counted player on both sides, and it is never coloured while anyone is left
  out.
- **League matchups are cached per league and week** (`mu:<season>:<league>:<week>`),
  slimmed to five fields. They are Sleeper's numbers, never rescored, so the
  rules tag is not in that key, unlike `wkpts:`. The newest finished week is
  kept six hours, because corrections land in the days after a game. In
  `players.js`, a load that finishes after a league switch is discarded
  (`loadingKey`), or it would draw one league's weeks with another's roster
  ids.
- **Sleeper's projections and its stats files are not the same vocabulary**,
  and two keys a league scores are missing from projections entirely. Measured
  2026-11-15 on week 9 (3,305 projection rows): projections carry `fgm_50p`
  and no `fgm_50_59`/`fgm_60p`, and `fgmiss_<band>` and no plain `fgmiss`. The
  stats files carry both forms, which is why `season.js` never had to care.
  `ALIASES` in `winprob.js` derives them. Without that mapping, the 30 real
  week-9 kicker projections score **1.43 points low on average, worst 2.32**
  against Sleeper's own `pts_std`; with it, 0.016 and 0.050, which is
  Sleeper's two-decimal rounding. The handoff names only `fgmiss`; `fgm_50p`
  is the bigger of the two. Check this again if a projection ever looks light.
- **An add is never judged on one week, and a block never on the whole gain.**
  `adds.compare()` reads every week left; `ros-ui.weekly()` starts at the first
  week not kicked off, so the week under way comes from `state.projections`,
  `state.games` and the lineups in `state.sleeper.matchups`, and only while the
  page shows that week (`adds-ui.js` checks all three are for it). A rival's
  gain counts only by `only`, what no other free agent would give them.
  `poUi.oddsFor()` now tells every view that asked while it loaded: this view
  starts that load in the background, and the Playoffs tab must not wait on it.
- **ROS never reads a missing number as a zero it believes.** `ros.rosValues()`
  sums a week only when Sleeper's row has a game and an opponent. A bye
  filler row is a bye only when Sleeper's schedule shows the team off
  (`gridiron` `ros.py`'s rule); otherwise it is `unconfirmed` or `conflict`,
  and those, zero-projection filler and no row at all mark the total `+`
  (a floor). A week Sleeper has not projected is left out and named. A
  `playoff_round_type` other than 0 or 1 is refused, never guessed.
- **A player's record vs projection is context, never a ranking input.** gridiron PR 53 backtested the shrunk per-player miss as a correction (2019-2025 folds + 2026): it fails the every-fold bar at every position, and flagged players' misses mostly vanish the next week. Do not re-rank Streamers, Compare or the best lineup on it without new evidence, and do not word the flag as a forecast ("overrated"). Streamers with a position chip and Compare list every viable free agent - a close call is made against all of them, never a pair.
- **Streamers ranks Sleeper's projection and nothing else.** The projection
  already prices in the opponent, so no matchup adjustment is layered on, and
  the order is gain over the slot he would fill (within one position that is
  projection order; across positions it stops a QB behind your own QB topping
  "All"). It is scored under the league's rules, so a kicker can read a few
  tenths off Sleeper's `pts_std`: McLaughlin 8.64 against 8.85 in week 13,
  checked by hand - this league takes 1 off per missed kick. A row with no `game_id` is bye filler and
  one with a game id but no `opponent` is zero-projection filler (six kickers,
  week 14 of 2026); both are counted as "no game", never ranked. Out
  (`isOut()`), kicked off, rostered anywhere, or no open slot for the
  position: left out and counted in the meta line. Projection rows now carry
  `pos`, `name`, `team`, `opp` and `gameId` for it; `winprob` reads only
  `stats` and `injury`.
- **The recap computes no score.** Every score, margin and median is Sleeper's
  matchup `points`, compared in whole cents. A week with any missing score is
  skipped whole and says which team, as `allPlay()` does. Top and low score,
  blowout, closest and luck read **teams in a game only**: a row with no
  `matchup_id` is a bye (playoff weeks, odd leagues) and is listed, never
  ranked. Luck is strictly below / above the week median, by the same
  midpoint rule as `league_average_match` (`playoffs.medianOf`), compared
  doubled and never rounded - with an even count the midpoint can be a half
  cent (100.00 and 100.01 -> 100.005), and rounding it put the 100.01 team
  ON the median; a score on the median and a tied game are neither. No
  median game is claimed in a playoff week. In a median league the recap names
  who went 2-0 and 0-2 - checked on a public median league's week 12 against
  the wins Sleeper booked (5 and 5 teams, exact). Every tie is named, never
  broken. The bench item is `benchWeek()` per roster, a flagged roster is left
  out and named, and "every lineup was best" is said rather than a 0.00
  winner. History notes need at least 3 meetings for "first win", a loss in
  between for "first win since <season>", and 3 straight for a streak; a tie
  breaks a streak and an orphan roster is nobody's rival. This season's
  games are paired from regular-season weeks only, under today's owners -
  unless the History walk already holds this season (the league is
  `complete`), when adding them would count every meeting twice. The
  playoff line is drawn only for `last_scored_leg`'s week and says "every
  simulation", not "clinched".
- **`tools/recap-fixtures.mjs` is generated; never hand-edit it.** The
  generator refuses a week that is not booked, and refuses to write if any
  rostered player's points under the league's rules differ from the
  `players_points` Sleeper awarded on that matchup (263/263 for the committed
  week). It replaces every user id, team name, display name and league id;
  never commit a league id or a username, including on the command line in a
  doc.
- **Usage counts come from the season's weekly files, never a second fetch.**
  `loadWeek()` reads `rec_tgt`, `rush_att`, `rec_rz_tgt` and `rush_rz_att`
  out of the same raw payload it scores, into `wkuse:<season>:<week>` (no
  rules tag: counts do not depend on scoring; ~9 KB a week). Measured
  2026-12-04 over weeks 1-12 on the 25,956 player rows: targets are on every
  row with a catch (2,538/2,538), carries on every row with rushing yards or a
  rushing TD (1,397/1,397), and the red-zone keys on every row that scored
  from inside the 20 (314/314 receiving, 235/235 rushing). **A zero is never
  written** - every one of these keys is absent when the count is 0.
- **A stats row is not a game.** 9,360 of the 25,956 player rows (36%) are a
  player who did not play: `gms_active` and team snap counts only. Usage counts
  a game as an offensive snap *or* a target or carry, because `off_snp` is
  missing on 17 of the 3,453 rows that had one. Each file also carries a
  `TEAM_<abbr>` aggregate row with targets and carries of its own (358 in
  weeks 1-12) besides the bare-abbreviation defence row; both are skipped.
  (`buildRows()` still counts every row as a game for points per game - see
  the PR that added Usage; that is a separate question.)
- **The usage-spike rule is the owner's call**: `USAGE_RULE` in `usage.js`,
  defaults 8 targets+carries and +5 over his earlier per-game average, or 3
  red-zone touches and +2. It is an absolute jump, so a heavy-volume back
  (25 against 19.4) flags too; a ratio was not chosen for the owner. The view
  states the rule in its meta line - keep them in step. RB/WR/TE only: a QB's
  opportunity is pass attempts, which this does not count. Completed weeks
  only (`completedWeeks()`), for the latest week and the baseline alike.
  **Usage is context, never a ranking input**: the waiver strip gains a line
  under an alert whose free agent spiked, and its order stays Compare's.
- **FAAB is `league.settings.waiver_type === 2`.** Measured 2026-12-04 on 37
  public leagues: 32 type 2, 5 type 0; every waiver claim in a type-2 league
  carried `settings.waiver_bid` (8,037 of 8,037 processed or failed) and none
  in a type-0 league did (0 of 419). Type 1 was never seen, so anything but 0
  and 2 reads "not measured" rather than a guess. `waiver_budget` is set on
  non-FAAB leagues too (default 100), so it is not the test.
- **A claim's rivals are paired on (player, `status_updated`), not on week.**
  Winner and losers of one claim share the processing run, but 72 of 1,856
  outbid claims carried the week before or after the winner's `leg`. A rival
  is a failed claim by *another* roster whose note says it was outbid; 62
  were outbid by their own team's other claim on the same player. Every
  waiver claim adds exactly one player (8,456/8,456); a third of winning bids
  are $0. `slimClaims()` throws on a FAAB claim with no numeric bid rather
  than reading it as free.
- **Budget left is Sleeper's `waiver_budget - roster.settings.waiver_budget_used`,
  never rebuilt from bids.** Rebuilding `used` from winning bids, with FAAB
  traded in trades (`waiver_budget: [{sender, receiver, amount}]`) taken off,
  matched 391 of 426 rosters; the rest sit in three leagues whose commissioner
  reset or edited budgets. The FAAB view shows data and no recommended bid -
  the bid is the owner's. A finished transaction week is cached a week,
  the current one ten minutes (claims are still processing).
- **`st_ff` and `st_fum_rec` are stats-only.** This league scores them and
  Sleeper's projection rows do not carry them, so a projected defence is a
  little light and there is no upstream number to fix it with. Known gap, not
  a bug.
- **A live defence's points still to come are not `proj × f`.** Sleeper's
  live DEF total already holds the points-allowed band for the score so far,
  so `proj × f` counted the band twice (3.5 points too high mid-game, 7.1
  early, graded on 2025-26). `buildSide()` gives a DEF in a live game its own
  `mu` from `liveDefenceMu()`: the non-band projection still to come plus the
  band's expected change, the opponent's further points `N(rate f, 10 sqrt f)`
  (`PA_LIVE`). `starterTerms()` uses `mu` only while `f > 0`, so `swing()`'s
  settled copy does not count it twice. README, "Graded again".
- **A starter with no game gets `f = 0`, never 1.** Bye, empty slot (`"0"` in
  `starters`), or a team the scoreboard does not carry: he scores nothing this
  week, and a full game still to come would invent points on his side.
- **"Matters most" is a swing, not the handoff's `P(+10) - P`.** That formula
  is degenerate here: P depends on the two side totals, so a flat +10 is the
  same number whoever scored it and every starter ties. `swing()` is his own
  best case against his own worst - the only thing in this model that tells
  starters apart.
- **The study's sentence about the spread exponent is backwards.** `f^(g/2)`
  with g = 0.78 is `f^0.39`, which keeps *more* spread than `sqrt(f)` at every
  f < 1 (0.762 against 0.707 at half a game), not less. The fitted value is
  used as fitted; only the prose in `docs/research/LIVE_PWIN.md` is wrong, and
  `winprob-test.mjs` asserts the direction so it cannot creep into the code.
- **Before kickoff the win probability is barely better than a coin flip**
  (held-out log loss 0.663 against 0.693). Sleeper's pre-game projections are
  weak in this league and a wider spread was tried and did not help. Say so in
  words in the UI; do not dress it up with decimals. `describe()` shows no
  number at all while more than 90% of both lineups' projected points are
  still to come (the study's "pre" bucket), and `winprob-test.mjs` asserts
  that pre-game text carries no digit.
- **A play's fantasy swing belongs to a window between two Sleeper polls,
  never to a play by construction** (`js/playswing.js`). Three rules keep it
  honest; do not loosen any of them. (1) Only `p - pHeld` goes on a play:
  `pHeld` is P(win) with the *previous* totals under the *current* clock and
  projections, because P drifts with the clock when nothing scores. (2) Only
  starters whose own `players_points` moved are credited, and the movers
  must add up to the change in Sleeper's totals within a cent or the window is
  `unexplained` and labels nothing. (3) A window with several such plays is
  never split - each card carries the whole change and says *(shared)*;
  splitting by yards would be parsing play text for points. It is also
  shared when a mover has no play at all (a defence's sack or points-allowed
  band), and a mover's unclaimed play one window back shares with his newer
  one, because a late Sleeper count and a play worth nothing look the same.
  Both came from review: before them, the newer play or the other starter's
  play took the whole change, unmarked. Measured on week
  12 of 2026 (2,955 plays, ten public-league matchups, polls replayed at every
  phase): 96.7% of windows holding a starter's play hold exactly one at the
  25-second poll, 81.2% at 60 seconds; with the lookback, ~95.9% and ~75.4%
  of windows with a mover have exactly one candidate. That assumes Sleeper moves a number
  once per play; whether it batches is **unmeasured** (no game was live), so
  re-measure the shared rate on a live Sunday before trusting it. Readings are
  stamped with `state.sleeper.matchupsAt` (set once per fetch in
  `refreshMatchups()`), never `Date.now()` at render, or a re-render shrinks
  the next window. Plays match on ESPN `wallclock` against the device clock,
  so a badly skewed device clock mislabels. `TURNING_MIN` (5 points) is the
  owner's call. `bridge.classifyPlay()` now also returns `all` - both sides'
  starters - which the swing needs and the badge does not.
- **The best lineup never moves what it cannot judge.** `lineup.bestLineup()`
  keeps a locked player where he is, keeps a starter with a game and no
  projection row where he is (and names him), never proposes a bench player
  with no row, and proposes nothing on a tie (whole cents). These are
  `Kejjeh/gridiron` `lineup.py`'s rules, kept identical so the two never
  disagree; `lineup-test.mjs` checks 150 random lineups against a brute force.
  The gain is projected points, not win chance - the single swaps below it
  keep that. An IR-slot trap with an unreadable tag is flagged, never assumed
  allowed.
- **Start/sit is order only before kickoff**, by the same rule: `describeSwap()`
  returns "helps"/"hurts" while the matchup is pre-game and whole points of win
  chance only once it is live, and `winprob-test.mjs` asserts no pre-game swap
  text carries a digit. A swap is legal only if neither player's game has
  kicked off (`started` from `buildSide()`; Sleeper locks at kickoff), the
  bench player is not out, and the slot's `roster_positions` label accepts his
  position. An unknown label is matched exactly, never guessed - an illegal
  suggestion is worse than none. `startSit()` refuses when the slot labels do
  not line up one-to-one with the lineup.
- **The matchup preview never computes a total.** `buildPreview()` hands each
  side's `now` (Sleeper's `matchups` points) back untouched, and the per-player
  numbers are Sleeper's `players_points`, shown per player only;
  `winprob-test.mjs` asserts the totals are not the per-player sum. A starter
  Sleeper has no number for reads a dash, never `0.0`, and one with no
  projection row reads "no proj", never `proj 0.0`. The opponent's
  Out/bye/empty warnings are the same `lineupHoles()` run on their side, under
  the same "only while it can still be fixed" rule. Swing markers are
  `leaderboard()`'s top three per side above 0.01, a rank and a word pre-game
  ("swings it most"), whole points live. Slot names appear only when
  `slotLabels` lines up with *both* lineups.
- **A no-game starter, or one tagged Out before his kickoff, is outside
  `shareToCome()`**, in both sums: his projection is neither played nor to
  come. One tagged Out after he played stays in (his points are banked); counted in the total alone, two Out starters before any kickoff
  dropped the share under 90% and the header showed "69% to win" pre-game
  (seen in a synthetic league while building the preview; asserted now).
- **A lineup hole is only flagged while it can still be fixed**: not after
  that player's kickoff, and nothing at all once no game in the slate is left
  to kick off (a pinned finished week would otherwise flag its empty slots).
  The desktop notification is once per player or empty slot per week, stored
  under `outAlerts:<season>:<type>:<week>`, and only marked sent when a
  notification can actually be shown.
- **A failed read keeps the last good copy and says its age.** It never clears
  the header and never hides behind "Ready". `sleeper.pollMatchups()` and
  `projections.ensure()` keep only this week's rows for this league;
  `freshness.js` decides what is old. A new source the advice rests on gets a
  time in `state`, a limit in `OLD_AFTER` and a word there.
- **The header bar is P(win) when there is a forecast**, and the old
  points-share split only when there is not. A forecast that cannot be built
  (projections never loaded, no player cache, no scoreboard yet) says why in the
  caption and never reads 50%: with no player cache every starter has no game,
  every `f` is 0 and the week would read as already decided.
- **Projections come from `api.sleeper.app/projections/nfl/<season>/<week>`**,
  not `/v1/projections/...`. Same numbers (3,307 of 3,307 rows identical on
  `pts_ppr`, week 12), but only this form carries `injury_status`, which
  `isOut()` needs: 7 week-12 Out/IR players still had over half a point
  projected. ~236 KB gzipped per fetch, so at ten minutes it is ~0.4 KB/s.
- **Playoff odds take Sleeper's booked weeks as truth and check them.** A
  week is played once `settings.last_scored_leg` reaches it, never earlier,
  even if it has points: Sleeper books on Tuesday, which is also when the
  roster W/L moves. `buildSeason()` rebuilds W/L/T and points for from
  `matchups` (including the median game when `league_average_match` is 1)
  and throws if they differ from any roster's `settings`. This matched 48 of
  48 teams in four public leagues on 2026-11-30. Do not drop the check to
  "make it load": a mismatch means the format is not what the code assumes.
- **Never guess a playoff format.** Leave `readFormat()`'s refusals in place
  (no `playoff_week_start` or `playoff_teams`, divisions, `playoff_seed_type`
  other than 0). Byes come from the measured `BYES` table, where 6 teams get
  2 and a power of two gets 0; any other size shows no bye column. Six of 17
  leagues measured had no playoffs set at all.
- **The playoff model's distribution, tiebreak, simulation count and
  handling of the week in progress are the owner's decisions** (issue #9,
  settled 2026-12-05): normal(mean, SD), points for, 10,000 sims and
  "simulate the unbooked week whole". Each is stated in the tab's caption;
  keep the caption in step with `DEFAULTS` in `playoffs.js`, and change none
  of them without asking the owner again. The normal's parameters are not
  each team's raw average and SD: `pool()` shrinks the averages to the
  league's and shares one SD (owner's yes, 2026-12-05), because raw
  few-week averages made the odds overconfident early. Do not "simplify"
  it back.
- **A finished week's projections are still the pre-game ones - measured, not
  assumed - and the timestamps cannot tell you.** Every row of a finished week
  is restamped together the Tuesday after Monday night, so `updated_at` says
  nothing. The numbers do: weeks 9-11 run at MAE ~5 and correlation ~0.5-0.6
  against the results, and players hurt on their first snaps keep their full
  projection. `projacc.looksRevised()` withholds any week whose MAE drops under
  1 point; do not remove it to make a table appear. Details in the README,
  "Projection accuracy".
- **Projection accuracy pairs only finished weeks** - `season.completedWeeks()`,
  the same rule as Bench and Luck: before Sleeper's transaction `week` as it
  stood when the stats were read, never just `display_week`, which on a Sunday
  is the week in progress and would pair every Monday-night player with a zero. A projected
  player with a game and no stats row scored 0 and counts as a miss; a
  projection row with no `game_id` is bye filler and is dropped. The row's
  `injury_status` is today's, not game day's, so it is ignored there.
- **Six scored keys are never projected**, not two: `st_ff`, `st_fum_rec`,
  `def_st_td`, `def_st_ff`, `def_st_fum_rec`, `fum_rec_td` (week 9, 419 rows
  with a game). `projacc.unprojectedKeys()` names them in the UI. A defence is
  projected into one points-allowed band only, so `pts_allow_*` counts as one
  family there.
- **The Proj tables reuse `.pl-table`, whose phone rule hides columns 6 and
  8**, so the by-player table puts Proj/g and Pts/g in those places on
  purpose. Reorder the columns and check 375x812.
- **The new look is a class, never a fork.** `html.ui-v2` is set before first paint by the inline script in `index.html` (it reads `settings.classic` from the `gamezone:settings` record) and kept in step by `applyLook()` in `main.js`. Every rule in `app-v2.css` must start with `html.ui-v2`, or it leaks into the classic look. Its layout rules sit in a desktop query that is the exact *complement* of the phone query, `(min-width: 701px) and (min-height: 501px), (min-width: 901px)`, because `html.ui-v2` selectors outrank `app.css`'s phone rules; change the phone query and that one together. On an upright phone, `(max-width: 700px) and (min-height: 501px)` (the upright half of the phone query), the hero stacks - sides, then bar and forecast in full, then the buttons - because one 375px row cut every piece of text to an ellipsis; sideways keeps the one-row strip. In the new look `--header-h` is set from the header's real height (a ResizeObserver), and the filter moves into `#type-filters` on desktop too. Only after `feed.wire()`: that rebuilds the chip row and would delete a filter moved in earlier. The win-chance sparkline keeps live/settled readings only (never pre-game), per league, roster and week, under `wpHist:<season>:<type>:<week>:<league>:<roster>`; it is drawn from P(win) the header already computes, and nothing is fetched.
- **The phone media query lives in two places** (`app.css` twice and `PHONE` in `js/main.js`);
  all copies must stay identical. Specificity bit once: `body.panel-closed main` outranked the
  phone rule. Check a phone change at 375x812 and sideways (812x375).
- ESPN endpoints are undocumented and can change without notice; keep parsing defensive
  (missing fields degrade, never throw the whole feed).
- Contrast is measured: all three text steps clear WCAG AA. Re-measure if you touch `--fg-*`.
- Sleeper's API is free for non-commercial use only. This stays a personal dashboard.
- **The matchup swing alert reuses the page's model; never fork it.** `worker/src/swing.js`
  imports `js/winprob.js` and `js/config.js`, so the Worker's dependency graph now
  reaches `js/season.js` and its imports. Wrangler bundles that itself; the dashboard
  bundle (`tools/bundle-worker.mjs`) takes only `scoreWith` from `season.js` and
  refuses if that function ever touches page state. A new import in any of those
  modules has to resolve in the bundler or it stops - add the module to its
  `MODULES` list, in dependency order. Thresholds (`SWING_*` in `wrangler.toml`,
  defaults 30/70/20 points/3 min) are the owner's call, not constants to tune;
  an unreadable one switches the feature off and `/health` names it. It never
  alerts in the model's pre-game bucket, and moves are measured from the last
  push, not the last poll - that is what makes one swing one push. The Worker
  reads position, team and injury off Sleeper's projection rows, not the player
  dictionary; `worker-live.mjs` checks the live rows still carry them.
- **The iPhone widget never reads the season off the calendar.** Week 17 is
  played on both sides of New Year. `currentWeek()` in `ios/gamezone-widget.js`
  asks Sleeper, then ESPN's scoreboard, else shows no matchup. The page and the
  Worker use `SEASON` in `config.js`, which is changed by hand once a year.
  Merging does not update a phone: the owner pastes the script again.
- **The NFL postseason is no fantasy week.** ESPN numbers its rounds from 1
  again and Sleeper's `/matchups/<n>` counts the league's weeks, so the
  Worker's `weekOf()` answers null for any season type but 2 and nothing is
  fetched. Never pair ESPN's `week.number` with Sleeper without its type.
- **The lineup-lock reminder never sends an all-clear and never sends on a
  failed check.** `worker/src/lineup.js` decides; `lockTick()` in
  `worker/src/index.js` fetches. A device is marked done for a window only
  after a check that succeeded (pushed or clean), so a Sleeper or ESPN
  failure is retried next minute and shows on `/health` as
  `lock.last.outcome: "failed"`. "Out" is `isOut()` from `js/winprob.js` -
  do not grow a second list. A bye is "his team has no game on the week's
  scoreboard", which works because bye players still have projection rows
  with their team (measured week 13, 2026); bye *defences* have no row, so a
  starter id that is a team abbreviation stands in for one. A starter with no
  row is named "could not check", never skipped. Windows group kickoffs under
  90 minutes apart (`WINDOW_GAP_MIN`). `LOCK_LEAD_MIN` in `wrangler.toml` is
  the owner's call, not a constant to tune; an unreadable one switches the
  feature off and `/health` names it. Deciding whether a window is due uses
  only the scoreboard, so a quiet tick still costs no KV - keep it that way.
- **The reminder's fix is never a guess.** `worker/src/fix.js` suggests a bench
  swap or a free agent only with the league's slot labels lined up with the
  lineup, its scoring rules, *every* roster in the league (owned, IR, taxi)
  and the projections all present, and only a player whose game is on the
  scoreboard and still `pre`, not `isOut()`, `eligible()` for the slot, and
  projected above 0. Anything missing: the reminder goes without a fix and
  `/health`'s `lock.last.fix` reads `not checked: <why>`. The rosters are
  fetched once per league in every due window, for the IR slot below; the
  league's `roster_positions` ride on the swing alert's weekly copy
  (`rec.matchup.slots`). Waiver status is not in
  Sleeper's public API, so "add FA" can still be a waiver claim.
- **The weekly recap push is opt-in and announces only a booked week.**
  `js/recapweek.js` decides, for the page and the Worker alike: a week is
  booked once `last_scored_leg` reaches it, the Worker looks only on
  Tuesday/Wednesday Eastern at :00 and :30 (`recapSlot()`, decided from the
  clock before any KV call, so every other minute still costs nothing), and a
  device is marked sent only after its message was built - an outage sends
  nothing and is retried. The text is Sleeper's points only; a missing score
  never names a winner. `tick(env, at)` takes a time for tests: a quiet-tick
  assertion must not land on a recap slot (`worker-live.mjs` uses `offSlot()`).
  `sw.js` follows only a `./?...` link from the message.
- **The reminder checks the IR slot first** (`irTraps()` in
  `worker/src/lineup.js`, ported from gridiron's `irslot.py` and ADR-0002): a
  player there whose tag the league does not allow makes Sleeper block every
  lineup move, add and drop. The allowed tags are read off the league
  (`reserveAllowed()`: `IR` plus each `reserve_allow_<tag>` that is 1), never
  listed here, and never `isOut()` - a different question. No row or no
  league settings is "could not check", never allowed. A rosters failure
  costs the IR line only (`lock.last.ir`), never the starters' reminder.
- **gridiron's build trigger is the Worker's, and its token is the owner's.**
  `worker/src/gridiron.js` decides from the clock and the scoreboard alone
  (Wed 03:20, Fri 16:30, Sun 11:30 ET, and every quarter-hour from 90 min
  before a kickoff to 4.5 h after it), so a quiet minute still costs no KV;
  `gridironTick()` in `index.js` dispatches and writes one status for
  `/health`. The token is the secret `GRIDIRON_TOKEN`, a fine-grained token
  limited to `Kejjeh/gridiron` with Actions read/write. Never print, log or
  return it, and never add a public route that dispatches: the Worker's URL
  is public. The moments come from gridiron issue #45 and are the owner's,
  not constants to tune.
- **gridiron's feed is opt-in, and its count is gridiron's, never ours.**
  The feed carries no league id, so the page cannot tell whose board it is:
  Settings -> "gridiron's board" (`settings.gridiron`, off by default) turns
  it on. The badge counts only `ACTIONABLE` moves whose urgency is not `INFO`
  (optional swaps and `CONDITIONAL` claims are named as "N more" in the
  tooltip; `WITHHELD` moves are said, as a grey `?` when nothing else counts); an IR trap shows `IR` over any count. A board for
  a week other than the one shown gets no badge, one older than
  `STALE_HOURS` (12, the owner's call) is greyed, and a feed `readFeed()`
  cannot read shows no badge and says so in the tooltip - never "no moves".
  Nothing here recomputes a move: open the board for the reasons.
- **gridiron's alerts reach the phone from its ledger, never from its
  alerts.json.** `worker/src/gridiron-alerts.js` reads the public "Gridiron
  alerts" issue every 5 minutes (`GRIDIRON_ALERTS`), counts only comments by
  `github-actions[bot]` carrying the key marker (anyone can comment there),
  and keeps the newest comment id pushed in KV: once per comment, the first
  look a baseline, a failed read moves nothing, and the mark moves only after
  the messages are stored. gridiron decides and dedupes the alerts; nothing
  here re-ranks or re-words one beyond picking the titles. Opt-in per device
  (`/gridiron-alerts`, Settings -> "gridiron alerts"). One channel means
  gridiron's ntfy secret goes - the owner's call, not done in code.
- **`GET /calendar.ics` takes `league` and `roster` in the query string and
  touches no KV.** Both ids are public on Sleeper, so the URL holds no
  secret. It answers 502, `no-store`, on any upstream failure - never an
  empty calendar, which would make the calendar app delete every game.
  Repeats are absorbed by `Cache-Control: public, max-age=1800` and
  Cloudflare's edge cache (`caches.default`). The page shows the
  `webcal://` link (`push.calendarURL()`) once a league is connected.
- `worker/dist/gamezone-push.bundle.js` is generated (`node tools/bundle-worker.mjs`);
  never hand-edit it, and check a rebuild with `GZ_WORKER=bundle node tools/worker-live.mjs`.
  CI (`.github/workflows/bundle-fresh.yml`) rebuilds it on every push and PR and fails if the
  committed copy differs. **So a PR that changes Worker code rebuilds the bundle in the same
  PR, as its own commit** - "Worker code" being `worker/src/` or any `js/` module the bundler
  lists in `MODULES` (comments included). Run `node tools/bundle-worker.mjs` after the last
  source edit and commit only `worker/dist/gamezone-push.bundle.js`, with a message that says
  it is the regenerated bundle; nothing else goes in that commit. A follow-up PR for the bundle
  alone cannot work: the source PR is red until the bundle matches it. A PR that touches no
  `MODULES` file leaves the bundle alone - which is why new page-only logic goes in a new module
  rather than in one the Worker imports.
- Secrets: the push Worker's VAPID private key. `tools/vapid-keygen.mjs` writes it to `worker/.vapid-private.json` (gitignored); it belongs only in the Worker as `wrangler secret` `VAPID_PRIVATE_JWK`, and the local file is deleted afterwards (`worker/README.md`). Never commit, print or paste it. The user's Sleeper username lives in browser localStorage (`gamezone:` prefix); never commit one.
- `.claude/launch.json` is tracked even though `.gitignore` lists it. Leave it.
- Don't read `docs/screenshot.jpg` (binary).

## Skills for this repo

Load these with the Skill tool when the situation comes up; the user does not need to ask.

| Situation in this repo | Skill |
|---|---|
| A play is missing, a starter isn't flagged, Diagnostics shows a scoring mismatch on a final game, a poller stalls | `diagnosing-bugs` |
| Changing `scoring.js`, `bridge.js`, `boxscore.js` or ESPN/Sleeper parsing, where a wrong number or a silently unlinked player looks fine on screen | `sop-fail-loud` |
| Touching `teamDefence()` in `espn.js`, or any of a defence's counts | `sop-fail-loud`, then `defence-test.mjs` and `defence-audit.mjs` over weeks 1-12 - the 4 expected failures are the two named upstream disagreements (CHI wk1 `fum_rec`, CAR wk2 `sack`) and nothing else. **Audit the whole season, not a few weeks**: rules that passed 576/576 on weeks 12/11/8 failed 17 checks over weeks 1-11. Only settled weeks count: Sleeper was still correcting week 12 sack numbers between two runs minutes apart |
| Touching `history.js` (manager keys, bracket weeks, the cache shape) | `sop-fail-loud`, then `history-test.mjs` and `history-audit.mjs` on a few public league chains (never commit a league id) |
| Touching the slip parser in `bets-core.js`, or adding a sportsbook format | `sop-parse-real-samples` |
| Changing what ESPN or Sleeper endpoints are relied on, or the bridge's matching key | `sop-verify-upstream` |
| Touching `season.js` scoring, the weekly cache key, or the player table's columns, where a wrong number ranks a waiver pickup and looks fine | `sop-fail-loud`, then re-run the per-week check against Sleeper |
| Anything in `worker/` or `js/push.js`, where only the phone can confirm it worked | `sop-prove-remote-delivery`; deploy-and-verify steps for the swing alert are in `worker/README.md` ("Deploying the swing alert") |
| Proving a feed, panel or phone-layout change works in the running page (`gamezone` launch config, `?week=8` when nothing is live) | `run` |
| Extending tests beyond bets/worker (e.g. `scoring.js` against known Sleeper totals) | `engineering:testing-strategy` |
| Fixing a scoring or bridge bug once a test harness exists | `tdd` |
| Sketching a new panel tab, rail marker or feed treatment before building it | `prototype` |
| Adding a chart, stat tile or leaders view to the stats panel | `dataviz` |
| Designing a new tool, mode or module (its interface, what it exports, where the seam goes) | `codebase-design`, then `tdd` for the pure half |
| A new domain word appears, or one word is used for two things ("swing" is already two: a starter's swing and the swing alert) | `domain-modeling`: add or sharpen the term in `GLOSSARY.md` in the same PR |
| Starting a session or subagent that builds a feature | `grill-with-docs` with the owner first, here, then `to-spec`; the spec is the brief. Never inside the background session: nobody is there to answer |
| Any commit | `safe-commit` |
| Opening or merging a PR / independent review before merge | `sop-ship-pr` / `code-review` |
| Touching `playoffs.js` (format reading, record check, simulation) | `sop-fail-loud`, then `playoffs-test.mjs`; the four modelling choices are settled (issue #9); changing one is the owner's call (`sop-owner-decision`) |
| Touching `recap.js` or `recap-ui.js`, where a mis-paired game or a wrong median reads as a confident group-chat line | `sop-fail-loud`, then `recap-test.mjs`; regenerate the fixture only with `recap-fixtures-gen.mjs` on a public league |
| Touching `trades.js` (the trade finder's search or its prunes) | `sop-fail-loud`, then `trades-test.mjs`; its random-league check must still match `prune: false` |
| Touching `defvpos.js` or `defvpos-ui.js`, where a wrong join ranks a defence and looks fine | `sop-fail-loud`, then `defvpos-test.mjs`; re-measure the README's "Where the opponent comes from" table if you change the endpoint or the join |
| Touching `winprob.js`, its constants, or the projections path, where a wrong number reads as a confident percentage | `sop-fail-loud`, then re-run `winprob-test.mjs` |
| Touching `usage.js`, `faab.js` or the transactions path, where a wrong pairing or a missing row reads as a confident spike or bid | `sop-fail-loud`, then `usage-test.mjs` and `faab-test.mjs`; the spike rule and anything that would turn the FAAB data into a suggested bid are the owner's call (`sop-owner-decision`) |
| Touching `projacc.js` or its view, where a wrong pairing reads as a confident bias | `sop-fail-loud`, then `projacc-test.mjs`, and open Proj mode with `/` to see weeks still pass the revision guard |
| A change makes this guide or the README's measured numbers untrue | `sop-project-guide` |

## Before you finish any task

Run the `verify` skill first (`node .claude/skills/verify/verify.mjs`, ~15 s, offline): it boots the real page and uses it. Expect `VERIFY PASSED`. The steps below cover what it cannot see. What to build, how it should look and what is worth protecting: `docs/PRODUCT.md`, `docs/DESIGN.md`, `docs/SECURITY.md`.

1. `for f in js/*.js; do node --check "$f"; done` -> no output. Touched bets, the season layer, team-defence counting, win probability, playoff odds, points allowed or the Worker? `npm test` -> every script `0 failed` (bar worker-live's one slate-dependent assertion, under Commands).
2. Serve (`gamezone` launch config or `python -m http.server 8765`), load `/` and `/?week=8`:
   the feed fills, the browser console shows no errors. For layout changes also check 375x812 and 812x375
   (reload after resizing - the emulated device metrics do not re-run otherwise).
3. Touched the season layer? Open the table (`t`), confirm the meta line names your league rather
   than "full-PPR defaults", and re-run the per-week check against Sleeper - it must read `1390/1390`
   or whatever the full count is for the weeks played.
4. If you touched scoring or the bridge: Settings -> Diagnostics with a league connected reads
   "all league starters linked" and final games `N/N exact`. If you cannot connect a league, say so.
5. `git diff --stat` -> only files you meant to change.

## Lessons from past mistakes

When a review finds a mistake that could happen again, the fix PR adds a test for it. If a test can't catch it, the PR adds one line here instead. Keep this list short. Drop a line only when a test would catch the mistake anywhere it could happen again.

- A failed read costs only itself. It never throws away what another read found, never replaces a saved number with nothing, and never turns into a default such as "week 1" (#78, #81, #83).
- Keep the last good copy when a source is down, but say how old it is. Old data never reads "Ready" (#80).
- Any sentence about a result needs both sides tried: an under as well as an over, a "no touchdown" leg as well as a touchdown. The numbers were right and the words said the opposite (#84).
- A passing suite proves little until a bug has been planted in the code it covers. Seven of the first eleven planted in scoring and lineup code passed every suite (#79).

## Model routing

Safe for Sonnet: CSS and copy tweaks, README updates, poll intervals and caps in `config.js`,
team aliases, new filter chips, rail/panel presentation.

Escalate to Opus: `scoring.js` and field-goal distance logic, `bridge.js` matching rules,
feed merge/dedupe and `tierOf()`, whole-game pull + tail paging in `espn.js`, poller backoff,
the phone breakpoint (CSS specificity across two files), `season.js` scoring and cache keying,
and `goToWeek()` in `main.js` (it tears down every game-keyed map and re-primes the alert
baseline; getting it wrong merges two weeks into one feed or replays a week of touchdowns).
