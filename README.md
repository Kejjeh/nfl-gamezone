# NFL GameZone

A desktop version of Sleeper's SleeperZone: every play from every live NFL game
in one feed, with your Sleeper starters flagged and your fantasy matchup running
in the header — plus a live stats panel with your lineup, league-wide leaders
and a fantasy-scored box score for whichever game you click.

Static site. No build step, no server, no API key, no dependencies. Push it to
GitHub Pages and the browser talks to ESPN and Sleeper directly.

![layout](docs/screenshot.jpg)

*Live Sunday slate. The fantasy overlay — starter badges and the matchup strip —
is not shown here because it renders a personal lineup; connect a Sleeper
account and it appears in the header and on matching plays.*

## Run it locally

```bash
python -m http.server 8765
```

Then open <http://localhost:8765>. Any static file server works; `file://` does
not, because ES modules are blocked there.

## Deploy to GitHub Pages

```bash
git remote add origin git@github.com:<you>/nfl-gamezone.git
git push -u origin main
```

Then **Settings → Pages → Source: Deploy from a branch → `main` / `(root)`**.

`.nojekyll` is already committed, which stops Jekyll from ignoring `js/`.

## How it works

| Source | Used for | Interval |
|---|---|---|
| `site.api.espn.com/.../scoreboard` | scores, clock, down/distance, red zone | 6 s |
| `sports.core.api.espn.com/.../plays` | play-by-play text | whole game once, then tail every 10 s |
| `api.sleeper.app/v1/league/.../matchups` | live fantasy points | 25 s |
| `site.api.espn.com/.../summary?event=` | box scores, scoring plays, win probability, drives | 30 s per live game |
| `site.api.espn.com/.../teams/{t}/roster` | player ID bridge | once a day |
| `api.sleeper.app/v1/players/nfl` | player names and positions | once a day |

Roughly **34 KB/s** late on a full Sunday slate, about 120 MB an hour, and the
`summary` poll is 75% of it:

| Poll | Measured | Rate on 14 games |
|---|---|---|
| scoreboard, 6 s | 13–21 KB gzip | ~3 KB/s |
| plays tail, 10 s each | 4.8 KB gzip | ~7 KB/s |
| `summary`, 30 s each | **49–59 KB gzip**, mean 55 | **~26 KB/s** |

The earlier figure in this file was 6–7 KB/s and 23 MB an hour, and `config.js`
described the summary as "~19 KB gzipped per game". Both were measured before
the box-score poller existed in its current form and against games that had
barely started; a summary grows all afternoon as drives accumulate, and five
finished Week 8 games average 55 KB. Nothing here costs money — ESPN is free
and unauthenticated — but the number was wrong by about 5×, so it is restated
rather than quietly corrected.

### Two things worth knowing

**Your matchup total is never computed here.** Sleeper's `matchups` endpoint
already returns live per-player points under your league's own scoring settings
(43 of them, in this case). Those numbers are read as truth, so the header
always agrees with the Sleeper app exactly.

The leaders board is the one place points *are* computed, because Sleeper only
reports on players rostered in your league and the board covers every player in
the NFL. That calculation is checked against Sleeper's own numbers rather than
trusted — see [Stats and scoring](#stats-and-scoring).

**Sleeper's `espn_id` field is not a usable player bridge.** It is populated for
only 221 of 864 active fantasy-relevant players — about 26%. Ja'Marr Chase,
Evan McPherson, Jaylen Waddle, Breece Hall and Brandon Aubrey all return
`espn_id: null`. Building on it looks like it works and then silently fails to
flag your best players.

So `js/bridge.js` pulls all 32 ESPN team rosters and matches on normalized
name + team + position, with `espn_id` as a fast path only. Measured on the
live slate: **2,509 of 2,567 ESPN athletes linked** (601 via `espn_id`, 1,908 via
name match), and **96 of 96 starters across all 12 league rosters resolved**.

Settings → Diagnostics runs that coverage check live and names any starter that
failed to link. If it ever says anything other than "all league starters
linked", the name matcher needs a new case — add it to the index in
`bridge.js`.

## Moving between weeks

The arrows beside the matchup in the header move the whole dashboard — feed,
rail, box scores and your matchup — to another week, and rewrite `?week=` so the
URL can be shared or reloaded. `[` and `]` do the same from the keyboard.
The week between the arrows is a dropdown: pick any week to jump straight to it
instead of stepping one at a time. It lists weeks 1-18 and marks the week in
progress `· now`; like the arrows, it is disabled while a switch is loading.

A switch tears down everything keyed by a game id, because a different week is a
different set of games and leaving the old plays behind would merge two weeks
into one feed. Alerts stay suppressed across the reload for the same reason they
are at boot: ingesting a week of finished plays would otherwise replay every
touchdown in it.

`?week=8` still works as a starting point, and `?seasontype=1|2|3` selects pre /
regular / post season. The regular season is 18 weeks; the playoffs are a
different `seasontype`, not a week past 18, so the arrows and the dropdown stop there.

**The matchup follows the week on screen.** It used to be set from Sleeper's own
`/state/nfl` `week`, which is the *transaction* week: from Tuesday it has already
rolled forward to a week with no results. That read as a 0.0–0.0 matchup beside a
finished slate, and made the scoring check compare this week's box scores against
next week's empty points — `0 of 146 exact`, with nothing actually wrong.
`display_week` is the field that holds the last week with results, but it lags
into a Thursday night game, so neither is right in both directions and the week
being displayed is.

## Win probability

**Status: live in the header.** The bar between the two scores is now P(win),
with a caption under it: a whole percent once games are under way, words only
before kickoff, and "Won" / "Lost" once every starter on both sides is
finished. A second line names the starter with the most still riding on him,
on either side (`swing()`; hidden on a phone held sideways, where the header
is one row). This section is the record of what the number is worth.

How the pieces arrive, with no new ESPN fetch:

- **Totals** are Sleeper's own matchup `points`, as before.
- **Clock share** `f` per starter comes from the scoreboard the feed already
  polls: his team's game state, period and clock. No game, an empty slot, or
  an Out/IR/Doubtful tag is `f = 0`.
- **Projections** are one Sleeper fetch per week, refreshed at most every ten
  minutes (`js/projections.js`), scored under the league's own settings with
  the two aliases below. A starter with game left and no projection row is
  counted as zero *and* named in the caption's tooltip and the console, not
  silently zeroed.

"Pre-game" means more than 90% of both lineups' projected points are still to
come, which is the study's own "pre" bucket below.

The header's bar used to split the two totals by share of points scored. As a
forecast that is bad — worse than a coin flip. `js/winprob.js` replaces it with
a model fitted in [`Kejjeh/gridiron`](https://github.com/Kejjeh/gridiron) on
this league's 2023–24 seasons and tested on 2025–26, which the fit never saw.

For every starter on both sides:

```
f    = share of his game still to play     1 pre-game, 0 final/bye/no game
mu   = proj * f                            points still to come
sd   = f^(g/2) * (a[pos] + b[pos] * proj)  their spread

P(A wins) = Phi( (nowA - nowB + sum muA - sum muB) / (k * sqrt(sum sd^2)) )
```

`now` is Sleeper's own matchup total and is never recomputed — the same rule
the matchup strip has always followed. The model only ever adds what is left.

### What it is worth

Held-out 2025–26, 1,884 matchup × checkpoint states. Log loss, lower better,
a coin flip is 0.693:

| share of projected points still to come | live | pre-game, frozen at kickoff | the old points-share bar |
|---|---|---|---|
| all | **0.424** | 0.680 | 1.153 |
| late (<25%) | **0.215** | 0.675 | 0.594 |
| mid (25–60%) | **0.455** | 0.690 | 0.626 |
| early (60–90%) | **0.573** | 0.682 | 1.224 |
| pre (>90%) | **0.663** | 0.681 | 2.547 |

Two things to carry into the UI. It gets genuinely sharp once games are played
— at 80% late in the day, that side wins about 80% of the time. And **before
kickoff it is barely better than a coin flip**, because Sleeper's pre-game
projections are weak in this league; a wider pre-game spread was tried and did
not help. Label it as a soft estimate rather than adding decimals.

### Graded again on the real games, and the live defence (2026-12-06)

Re-graded the shipped model on this league's 2025 and 2026 regular seasons
(2026 through week 13), rebuilding each starter's points play by play from
nflverse at the same checkpoints the fit used: one minute before each kickoff
slot and 95 minutes after it. 2,076 matchup × checkpoint states; weeks 10-13
of 2026 came after the fit and had never been seen. Log loss (Brier):

| share still to come | 2025 | 2026 | 2026 weeks 10-13 |
|---|---|---|---|
| all | 0.440 (0.148) | 0.409 (0.136) | |
| late (<25%) | 0.211 | 0.205 | 0.165 |
| mid (25-60%) | 0.425 | 0.458 | 0.266 |
| early (60-90%) | 0.587 | 0.456 | 0.309 |
| pre (>90%) | 0.694 | 0.608 | 0.550 |

Calibrated: in every tenth of stated probability the win rate is within 0.05
of what was said (e.g. said 0.75, won 0.83 on 145; said 0.97, won 0.99 on
312). The spread scale `k` stays 1.0: 0.9 reads 0.4241 against 1.0's 0.4244,
noise. Pre-game is still a coin flip in 2025 (0.694), as the fit said.

**The live defence was counted twice.** Sleeper's live DEF total already
holds the points-allowed band for the score so far, and the model added
`proj × f` on top, whose projection includes a band too. Measured as the
defence's final points minus its points at the checkpoint minus what the
model said was still to come:

| share of the game left | n | `proj × f` | now |
|---|---|---|---|
| more than 2/3 | 31 | -7.14 | +1.18 |
| 1/3 to 2/3 | 355 | -3.49 | +0.05 |
| under 1/3 | 149 | +0.07 | +0.49 |

A live defence now expects the rest of its non-band projection plus the
expected *change* of its band, `liveDefenceMu()` in `js/winprob.js`, with the
opponent's further points `N(rate × f, 10 × sqrt(f))`: `rate` is Sleeper's own
projected `pts_allow`, and 10 is the spread measured on all 452 games of the
two seasons (9.9-10.1 at f = 0.5-0.9). The win probability barely moves
(2025 log loss 0.440 → 0.437, 2026 0.409 → 0.409) because one slot in ten
is a defence, but the number it adds is no longer biased. Before kickoff and
after the final nothing changes. A game that names neither side as the
defence's team keeps `proj × f` and is listed in `noOpponent`.

### Two projection keys that are not in the stats vocabulary

The season table scores Sleeper's weekly *stats* files. Projections use a
slightly different vocabulary, and two keys this league scores are absent from
them. Measured 2026-11-15 across week 9's 3,305 projection rows:

| league scores | projections carry | fix |
|---|---|---|
| `fgmiss` | `fgmiss_30_39`, `fgmiss_40_49`, `fgmiss_50p` | sum the bands |
| `fgm_50_59`, `fgm_60p` | `fgm_50p` only | credit the band to `fgm_50_59` |

A plain dot product drops both. Scored against Sleeper's own `pts_std`, the 30
real week-9 kicker rows come out **1.43 points low on average, worst 2.32**;
with the mapping, 0.016 and 0.050, which is Sleeper's own two-decimal
rounding. The gridiron handoff names the first of these; the second is larger
and was found here.

Still light, with no upstream fix: `st_ff` and `st_fum_rec` are in the stats
files and not in projections, so a projected defence is slightly under.

### Tests

`tools/winprob-test.mjs` — 274 checks, offline, in CI. Eight held-out
snapshots from the study, each carrying the probability gridiron's own
implementation produced, reproduce to within 2×10⁻⁴ against a ±5×10⁻⁴ bar; the
rest covers the clock, the projection mapping, out tags and the arithmetic the
fixtures cannot reach. Ten deliberate mutations — dropping either alias,
treating a bye as a full game, reading the clock as minutes, letting a settled
week read 50%, removing the `f` shrink, nudging `k` to the training argmin —
were each caught. The other 41 cover the header's side of it: a lineup
with an empty slot, a bye, an Out tag, a live clock and an unprojected starter
becomes the right `f` and points for each, and the pre-game caption carries no
digit at any probability. The last 61 cover start/sit and lineup holes (below);
eleven more mutations there — a QB allowed in FLEX, an unknown slot guessed
at, a locked starter swapped out, a locked or Out bench player offered, a slot
list that does not line up accepted, the ranking reversed, a pre-game swap
given a number, an Out starter missed, a kicked-off one flagged — were each
caught. The last 63 cover the matchup preview (below) and the pre-game
share fix that came with it.

### Start/sit and lineup holes

**Status: in the header, built and tested offline; not yet seen against a real
league.** Both reuse the model above and fetch nothing new.

**Lineup holes.** A starter who will score nothing this week while there is
still time to act: an empty slot (`"0"`), a player with no game (a bye, a game
called off before kickoff, or a team the scoreboard does not carry), or one Sleeper tags Out, IR, Doubtful or
Inactive (`isOut()`, from the `injury_status` the projections fetch already
carries). Once his game has kicked off Sleeper has locked him, so he stops
being flagged; and a week with no game left to kick off flags nothing. The
header shows a warning button naming the hole (or the count), and one desktop
notification goes out per player — or per empty slot — per week, remembered
in localStorage across reloads. It is only marked sent once a notification was
actually shown (`alerts.notify()` now says whether it was), so turning
notifications on later still delivers it once, and a browser that allows
notifications only from a service worker records nothing it never showed.
Doubtful counts as out here because it does in the model (`isOut()`); the
notification names the tag rather than claiming he will not play.

**Start/sit.** The same button (it reads "Start/sit" when nothing is wrong)
opens a list of every legal single swap: a bench player whose game has not
kicked off and who is not out, into any lineup slot that has not locked and
whose `roster_positions` label accepts his position. FLEX is RB/WR/TE,
SUPER_FLEX adds QB, WRRB_FLEX is RB/WR, REC_FLEX is WR/TE, IDP_FLEX is
DL/LB/DB; any other label takes only its own position, and a label the table
has never seen is matched exactly rather than guessed. The bench is the
week's matchup `players` minus the starters, IR (`reserve`) and taxi. Each
swap is P(win) with that one starter's terms replaced; the list is the swaps
that help, biggest first, with a count of the ones that would not.

Pre-game the list is **order only**: each row says "helps" and the panel says
why there is no number — the same rule as the caption. Live it is whole
percentage points of win chance ("+7 pts", "under 1 pt"). If the slot labels
do not line up one-to-one with the lineup, it refuses and says so instead of
ranking swaps against someone else's slots.

Known limits: eligibility uses each player's primary position from the slim
player cache, so a player Sleeper lists at two positions is offered only at
his first. Free agents are not considered — that is the Players view's
Compare mode. Checked in the browser against a synthetic league built from
real week-12 player ids and projections, at desktop, 375×812 and 812×375; it
has not been run against a connected league.

### Keep a late swap open

The start/sit popover suggests swapping a FLEX starter with an
early kickoff for a starter in a dedicated slot (RB, WR, TE) who
kicks off at least 30 minutes later and also fits the FLEX (`flexorder.js`,
tested by `tools/flexorder-test.mjs`). It's the same players and the same
points, but Sleeper locks each player at his own kickoff, and in the FLEX
the late player can still be replaced by any position the slot takes. A
started player, an empty slot or an unknown kickoff is never moved, each
dedicated slot is used once, and a slot is a FLEX when `eligible()` lets
more than one position in (so `SUPER_FLEX` counts).
### Injury-tag changes

After each projections refresh (at most every ten minutes, from the matchup
poll), `injurywatch-ui.js` compares the injury tag on Sleeper's projection
row for every player on your roster and each of the opponent's starters
with the tag last seen this week (`injTags:<season>:<type>:<week>:<league>:<roster>`).
What changed is logged (`injLog:...`, newest first) and shown at the top of
the start/sit popover. A desktop notification goes out for your own players
and for an opponent's starter newly ruled out. Three rules keep a gap from
reading as news (`injurywatch.js`, tested by `tools/injurywatch-test.mjs`):
the first look at a week is only a baseline; a player with no row now is not
"healthy" and keeps his last tag; `Active` and no tag are the same. Out means
`isOut()` from `winprob.js`, so Doubtful counts. The advice is limited to the
two plain cases: your starter ruled out (swap him before his kickoff) and
your bench player cleared.

### Handcuffs

The panel's My Team tab lists, for each running back on your roster, the
next back below him on his NFL team's Sleeper depth chart
(`depth_chart_order`, 1 = starter) and who holds him: you, another team, or a
free agent (`handcuffs.js`, tested by `tools/handcuffs-test.mjs`). The order
is Sleeper's; nothing is inferred from snaps or names. A back with no order
says so, and a team with nobody listed below him says so, rather than naming
someone. The depth orders ride on the daily player-list fetch as a third
slim table, `sleeperDepth:v2` (`{ depth, spots }`: QBs, running backs,
receivers and tight ends on a team, a few KB; the RB-only `sleeperDepth` it
replaced is no longer read). A cache written before it existed refetches the
list once, as the teamless table did.

### Next up

The Players view's **Next up** mode lists every NFL room where a starter is
down, and the healthy players next on Sleeper's depth chart there, marking
the free agents in your league (`nextup.js`, tested by
`tools/nextup-test.mjs`; `nextup-ui.js`). Built after week 14 of 2026, when
Cleveland's lead back was in the concussion protocol on Wednesday and ruled
out on Friday, and his RB3 was picked up overnight by another team: the usage
alert needs the touches to have happened, and handcuffs cover only your own
backs.

- **Down** is Sleeper's live tag on the projection row (every ten minutes):
  `isOut()` (Out, Doubtful, IR, PUP, Sus...) or any tag on a concussion
  (`injury_body_part`, carried on the same row). Questionable alone is not.
- **A starter** is the top of his room on the chart, **or** averaged 10+
  targets and carries a game (WR 5, TE 4) over his games in the last 3
  completed weeks. The second rule is needed because Sleeper moves an injured
  starter down its chart: on 2026-12-13 Judkins read 5th behind Sampson and
  Sanders. It also keeps a scratched fringe player out (Cleveland had three
  "Coach's Decision" Outs that day). The thresholds are `NEXTUP_RULE`, the
  owner's call; the meta line states them. Without the season loaded, only
  the chart's starters count, and the view says so.
- **A room** is team and position, and for a receiver his spot (LWR, RWR,
  SWR), so the slot receiver's backup is the next slot receiver. Measured
  2026-12-13: 98 QBs, 146 RBs, 151 TEs and 195 WRs carried an order and a
  spot. Backups listed: RB 3, WR 2, TE 2, QB 1, skipping anyone down himself.
- **Ranked** by Sleeper's projection summed over the fantasy playoff weeks
  still to come (the ROS view's numbers) once they are loaded, else this
  week's. Those later weeks may not price the injury in yet; the view says so.
- One desktop notification per free backup and the starters he is behind, for
  the season (`nextUpSeen:<season>:<league>`), so a long injury is announced
  once and a second starter down in the room is news again; recorded only
  when it was shown. A receiver with no LWR/RWR/SWR spot (or one Sleeper lists
  at KR, PR, RB or TE) is in no room, and a room with nobody healthy left on
  the chart is not listed. The depth chart is the daily player list, so it can
  be a day old; the tags are ten minutes old at most.

### Vegas lines

Before kickoff each game tile shows ESPN's line ("DET -7.5 · 48.5", the
favourite and spread, then the over/under), and each starter in the matchup
preview shows his team's implied total, the favourite's
(total + spread) / 2 and the underdog's (total - spread) / 2 (`vegas.js`,
tested by `tools/vegas-test.mjs`). It comes from the scoreboard the page
already polls (`competitions[0].odds[0]`), so there's no new fetch. The
favourite is read from the `details` text, not the numeric `spread`, whose
sign has changed sides between ESPN versions. Anything that does not parse,
or names a team not in the game, shows nothing. It's context only: no
ranking, forecast or swap reads it.

### Weather

Before kickoff, a game tile whose ESPN forecast is snow (❄), rain (☂) or 25°F
and colder (the temperature) shows it in warn colour. Every tile's tooltip
holds the forecast or "Indoors". In the matchup preview, a starter whose game
is flagged shows the forecast beside his kickoff (`weather.js`, tested by
`tools/weather-test.mjs`). It comes from the scoreboard the page already
polls (`event.weather`, `competitions[0].venue.indoor`). A dome has no
weather, and a game with no forecast says nothing, never "clear". It's a
nudge to look, not an adjustment: nothing ranks or projects on it.

### Ready for kickoff

The top of the start/sit popover gives one verdict from checks that already
exist (`ready.js`, tested by `tools/ready-test.mjs`):

- **Not ready** for an IR-slot trap or a lineup hole.
- **Playable, and it can be better** when the best lineup projects more (whole
  cents, the best lineup's tie rule) or a late-swap move is open.
- **Ready for kickoff** otherwise.

Starters with no projection are listed as "check by hand" under any verdict,
and never make a lineup ready on their own. When the verdict is ready, the
header button reads "✓ Ready". It decides nothing the pieces did not.

### When Sleeper or ESPN stops answering

One failed request used to clear the header: a missed projections refresh took
the forecast, start/sit and the IR-slot check with it, and a missed lineups poll
took the scores as well. The last good copy now stays, because advice from
twenty minutes ago beats none just before a kickoff, but only with its age said
and never under "Ready". `js/freshness.js` holds the rules.

| What | Asked for | Called old after |
|---|---|---|
| Injury tags and projections | every 10 minutes; every 2 from 100 minutes before a kickoff | 21 minutes; 6 near a kickoff |
| Lineups and scores | every 25 s live, 60 s otherwise | 4 minutes |
| Game clocks and kickoffs (ESPN) | every 6 s live, 60 s otherwise | 4 minutes |
| League rosters | every 10 minutes | 25 minutes |

Sleeper serves projections, tags included, from a cached copy it renews every
10 minutes (`s-maxage=600`), so a tag can be that much older than the time shown.
The popover says so. At one moment on 2026-12-25 the tags on the projection rows
matched Sleeper's own player list for all 885 players who had a row, of 894 on a
team; the daily live check repeats that count.

Each limit is at least two missed reads, so one slow answer never raises it.
The 6-minute limit starts 94 minutes before a kickoff, not 100: at 100 the last
copy may be ten minutes old by the slower rule, and that is not a missed read.
When something is old, the header says which part and from when, the start/sit
button reads "Old data" and the verdict tells you to check in Sleeper. If a
kickoff time has gone by since the last scoreboard, it adds that Sleeper may
have locked those players. The popover always says when each part was read, and
Streamers and Next up carry the same warning. A copy for another week, league or
team is never shown: changing league clears the old matchup at once, and an
answer still on its way for the old one is dropped.

Three smaller causes of old data went with it. A request that never answers now
fails after 30 seconds instead of freezing its poll. The header checks its own
age every 15 seconds, because with no poll nothing else redraws it. Coming back
to the page, or back online, asks for everything again at once.

The two-minute refresh costs about 2 KB/s in that window, against about 34 KB/s
for a full slate. Pinned offline by `tools/freshness-test.mjs`
and, for the page's own timers and events, by the `verify` skill.

### Opening the page

The lineup used to come last: scoreboard, every live game's plays, every box
score one after another, and only then Sleeper. Now the scoreboard is followed by
your lineup and the feed side by side. Time until the header gives a win chance
and its start/sit button, in Chromium against a made-up Sunday with ten live games
(`verify`'s world, answers delayed and squeezed to the line; 2026-12-25):

| Line | Before | After |
|---|---|---|
| 5 Mbps, 120 ms | 5.3 s | 1.5 s |
| the same, first open of the day | 18.5 s | 1.5 s |
| the same, one game's plays never answer | 34 s | 1.4 s |
| 1.5 Mbps, 200 ms | 13.9 s | 4.8 s |
| 5 Mbps, a browser with no stored player list | 18.5 s | 15.0 s |

The first open of a day waited for Sleeper's player list (assumed 2.5 MB
compressed here). A copy up to eight days old now serves until the new one lands;
injury tags never came from it. If Sleeper cannot be reached at all, the page
keeps trying instead of stopping at the first failure. These are simulated
lines, not a phone.

### Red-zone alerts name your starters

The red-zone notification (one per drive, on the rising edge) adds a line with
the starters of yours and your opponent's on the team that has the ball, and
a ★ in the title when one of them is yours (`redzone.js`, tested by
`tools/redzone-test.mjs`). ESPN often leaves the possession team null on a
red-zone game. Then the starters on both teams are named "in this game",
never guessed onto one side. A team defence is never named: it is on the
field when the other team drives.

### Points needed

While the matchup is live, the header adds one line: "Need 68.2 more to pass
their projected 132.4 · 9 starters left project 65.1" (`need.js`, tested by
`tools/need-test.mjs`). Their projected final is `pWin()`'s `projB`: Sleeper's
points so far plus what the model expects from their starters still to play.
What you need is that, less your points so far. Beside it is `muA`, what your
own starters still to play are expected to add, and how many of them have
game left (`f > 0`). It is live only, by the same rule as the win chance: a
pre-game "need 112.4" would read as a measured target. It is hidden on a
sideways phone, as the matters-most line is.

### Best lineup and the IR-slot trap

**Status: in the start/sit popover, built and tested offline; not yet seen
against a real league.** `js/lineup.js`, pure, tested by
`tools/lineup-test.mjs`. It is a page-only module, so the Worker bundle does
not change; `winprob.js` is untouched.

**Best lineup.** Above the single swaps, the popover lists the moves that turn
the lineup into the best one by Sleeper's projection under the league's rules
(the number the forecast uses; from season 2027 mixed with our own, below), and the projected points
gained. The search is `season.optimalLineup()` - exact, so overlapping flex
slots cannot fool it - over the slots that can still change. The rules that
make the answer a lineup Sleeper would take, and a change the projections can
support, are the ones `Kejjeh/gridiron`'s `lineup.py` settled on:

- a player whose game has kicked off stays where he is (locked starters keep
  their slots; locked bench players never come in);
- a starter with a game and **no projection row** stays where he is and is
  named: not knowing what he will score is not evidence that the bench is
  better. A bench player with no projection is never proposed;
- out (`isOut()`), no game and empty slots are worth 0;
- ties keep the current lineup: a change is listed only when the best lineup
  projects more in whole cents. Among equal answers it moves as few players
  as it can - a starter keeps his own slot unless a newcomer needs it, and a
  starter who only changes slot reads "Move", not "Start".

`lineup-test.mjs` checks 150 seeded random lineups (three slot sets, locks,
outs, byes, unprojected players, empty slots) against a brute force over every
legal lineup: same best total, frozen players unmoved, no one in two slots,
every player in a slot that takes him.

**IR-slot trap.** Sleeper lets a player sit in the IR slot only while he
carries a tag the league allows there: IR always, and Out, Doubtful, Sus, NA,
COV and DNR when the league's `reserve_allow_*` flag is 1. When the tag
clears and he is still in the slot, Sleeper blocks every lineup move, add and
drop for the team until he is moved, and he cannot be moved once his own game
kicks off. In week 10 of 2026 that froze the owner's lineup for a Sunday
(gridiron ADR-0002). The popover's first line, and the header button, name any
such player with the deadline: the first kickoff still to come among the
roster's players. The tag is the live one on the projection row; a player with
no row is flagged as "a tag that could not be read", never assumed allowed.

Known limit: a tag outside that list (PUP, say) is flagged even if the league
allows it, because no flag for it has been seen.

### Our projections, mixed with Sleeper's

**Status: built and tested offline; nothing shows before season 2027.** From
then on, this week's choices - the best lineup, the start/sit order and
Streamers - use our own models' points mixed with Sleeper's:

| | our share | right order, mix | right order, Sleeper |
|---|---|---|---|
| QB | 80% | 64.1% | 63.0% |
| RB | 50% | 69.6% | 69.5% |
| WR | 50% | 66.5% | 66.1% |
| TE | 80% | 62.0% | 61.5% |
| K | 100% | 56.9% | 54.1% |
| DEF | 80% | 61.7% | 60.8% |

"Right order" is how often the player projected higher scored more, over every
pair at a position in the same week: 2022-2026, weeks 4-18, each season
forecast by models that never saw it. In made-up lineups the mix was worth
about 0.8 points a week over Sleeper alone (range 0.5 to 1.2). Running back and
tight end cannot be told from luck; the other four can.

The job itself, not only the models, was run on 16 of those weeks as they stood
before kickoff: +0.87 points a week over Sleeper, against +0.82 for the tested
numbers in the same weeks. Without the last look before kickoffs it is +0.65,
which is why the job runs again when someone is ruled out. Going by Sleeper
alone for the teams with late news was tried in its place and gave +0.55.
Weeks 1-3, which were not in the tests, were run the same way: the mix is ahead of
or level with Sleeper at every position, so it is used from week 1.

**What stays on Sleeper's numbers**, on purpose: the win odds and all that is
built on them (header, preview, points needed, play swings), because their
constants were fitted on Sleeper's projections (the start/sit box starts from
the header's chance and adds only what the mix says separates the two players);
every later week (ROS, Adds &
drops, Next up), because our models forecast one week; and Proj accuracy and
the season records, which grade Sleeper. The Worker's phone reminder does not
read the mix either. So a best lineup here can differ from the one on the phone
or on gridiron's board.

**The page never mixes quietly.** `js/mix.js` uses Sleeper alone, and the line
under the list says why, when the file does not load, is malformed, is for
another week, is over 36 hours old, or was made for other scoring rules than
the league's. A position whose data check failed and a player the file lacks
go by Sleeper too. A player ruled out never counts for anything: that comes from Sleeper's live tag,
as before. Settings -> "Our projections" turns it off.

**Where the file comes from.** `.github/workflows/projections.yml`, plain code
on GitHub's computers, from September to January: once a day about 12:30 PM
New York time (1:30 PM before November), after the day's rosters and injury reports are out, and
again before a kickoff when the list of players ruled out has changed. It looks
every 15 minutes and nearly always stops there; after a failed run it waits an
hour. It runs the models from a
private repository at one reviewed commit and commits one ~4 KB file, points by
Sleeper id, to the `projections-feed` branch. Nothing of Sleeper's is copied
into it: the mixing happens in the browser. Every version stays in that
branch's log, so the live numbers can be graded later. Each run also compares
our points for the last finished week with Sleeper's own statistics and stops
if a scoring rule no longer matches.

**To switch it on** (each September): a read-only token for the private
repository as the secret `FOOTBALL_DB_READ`; the repository variable `MIX_FEED`
set to `on`; and Actions -> Projections -> Enable, because GitHub turns a timer
off after 60 quiet days. **To switch it off**: set `MIX_FEED` to anything else.

`tools/mix-test.mjs` covers the page and `tools/mix-job-test.mjs` the timer,
what may be published and the workflow's own promises.

### Matchup preview

**Status: in the header, built and tested offline; not yet seen against a real
league.** The "Lineups" pill beside start/sit (☰ on a phone) opens both
lineups side by side, slot by slot. It fetches nothing: every number is
already on the page for the header's forecast.

Each starter shows his projection under the league's rules (the same
`projectedPoints()` the forecast uses, aliases and all, or "no proj" when
Sleeper has no row for him), his injury tag, and his game: kickoff time before
it starts, "playing" or "played" with Sleeper's own points for him so far
after. The totals at the top are Sleeper's `matchups` points, the same numbers
as the header; nothing is summed from the starters.

The Out/bye/empty warnings are `lineupHoles()`, the check the header runs on
your lineup, run on your opponent's too, under the same rule: only while the
player has not kicked off and some game is still to start. The three starters
on each side who swing the result most are marked from `swing()`. Before
kickoff they are a rank and a word ("swings it most", "swings it") and the
panel says why there is no number; live, whole points of win chance.

Building it turned up a pre-game bug in the header: `shareToCome()` counted an
Out starter's projection in the total but never as still to come, so two Out
starters before any kickoff pushed the forecast out of the pre-game bucket and
the caption read "69% to win". No-game starters, and Out starters who have
not kicked off, are now outside both sums; one tagged Out after he played
stays in.

Known limits: slot names are left off (and the panel says so) if the league's
slot list does not line up with both lineups. The opponent's bench is not
shown. Checked in the browser against a synthetic league over a pinned week
with games set pre-game, live and final, at desktop, 375×812 and 812×375; it
has not been run against a connected league.

## Playoff odds

The stats panel's **Playoffs** tab appears once a league is connected. It shows
the standings with three numbers beside each team: P(makes the playoffs),
P(first-round bye) and P(finishes first). It is a Monte Carlo of the rest of
the regular season, built in `js/playoffs.js` and drawn by `js/playoffs-ui.js`.

**Method (the owner's choice).** Each team's score in each remaining week is
drawn from a normal curve built from the season so far. Projections are not
used. The weeks already played use Sleeper's `matchups` `points`, never a
recomputed number.

**Averages are shrunk, the spread is shared (2026-12-05).** A team's own
average over a few weeks is part luck: after six weeks at a weekly SD of ~23
it is off by ~9 points, about the real gap between typical teams. Used as
exact, it reads a hot start as a strong team and the odds come out too sure.
`pool()` therefore draws each team's level from its average pulled toward
the league average by B = tau² / (tau² + sigma²/n) (empirical Bayes, tau²
by method of moments, floored at 0), with the leftover doubt about the level
drawn once per simulation, and every week from one pooled league SD. On
simulated 12-team leagues (300 per setting, true-strength SD 6, 9 and 12,
weekly SD 23) this lowered the log loss on who made the playoffs at every
cut week and setting: by 0.11-0.18 at week 4, 0.04-0.07 at week 6, ~0.01 at
week 10. The caption states how far the averages were pulled. A seeded
60-league replay in `playoffs-test.mjs` keeps the comparison (0.513 vs
0.669 at week 4).

**What it reads.** It reads `league.settings`, `/rosters` and `/matchups/<w>`
for every regular-season week, about 16 requests of about 2 KB each. It
loads when the tab opens and then at most hourly, or when you press Refresh.

### What was measured (2026-11-30)

- **Future weeks are already paired.** `/matchups/<w>` for weeks not yet
  played returns every roster with its `matchup_id` and `points: 0`, through
  the playoff weeks. The remaining schedule is read from there.
- **The record rebuilds exactly.** Wins, losses, ties and points for were
  rebuilt from `matchups` over weeks 1 to `last_scored_leg`. They matched
  every roster's `settings` on 48 teams in four public 2026 leagues: 10, 12
  and 14 teams, plus a 12-team league with the median game
  (`league_average_match: 1`). The median game is booked as one more result
  against the midpoint of the week's two middle scores. `buildSeason()`
  repeats this check on every load. If the check fails, the tab refuses and
  names the rosters that disagree.
- **A week counts once Sleeper books it.** That happens when
  `last_scored_leg` moves, which is also when the roster W/L moves (on
  Tuesday). On 2026-11-30, week 12 already had points, but `last_scored_leg`
  was 11 and the rosters still showed 11 games.
- **Seeding is wins, then points for.** Three finished 2025 six-team brackets
  all seeded this way, with seeds 1-2 on a bye. One had a four-way tie at 9
  wins, ordered exactly by points for. No league exposes a tiebreak setting.
- **The format comes from `playoff_week_start` and `playoff_teams`.** The
  regular season ends the week before `playoff_week_start`. If either field
  is missing or 0, the tab says so. Of 17 leagues measured, 6 had no
  playoffs set.

### Fail loud, never guessed

- **Missing playoff fields.** If either field is missing, the tab shows the
  reason instead of odds.
- **Divisions.** These are refused, because how Sleeper seeds division
  winners has not been measured.
- **`playoff_seed_type` other than 0.** Also refused, for the same reason.
- **Byes.** Byes come from a measured table: 6 teams get 2, and a
  power-of-two bracket gets none. For any other size the bye column is
  dropped and the caption says why.
- **Bad schedule data.** These are all errors:
  - a missing week;
  - a matchup with more or fewer than two teams;
  - a roster with no `matchup_id`;
  - fewer than two booked weeks for any team.
- **Rounding.** A probability shows as 100% or 0% only when every simulation
  agreed. Otherwise it shows >99% or <1%, never rounded into a clinch. The
  caption also says that 100% is not a mathematical clinch.

### Modelling choices (issue #9)

The owner chose all four on 2026-12-05, keeping the original defaults. Each
is stated in the tab's caption, with the measured effect of the alternative
in [issue #9](https://github.com/Kejjeh/nfl-gamezone/issues/9):

| Choice | Decision | Measured effect of the alternative |
|---|---|---|
| Score distribution | normal: each team's level its booked average shrunk to the league's, one pooled SD (shrinkage added 2026-12-05, owner's yes) | resampling its own scores moves P(playoffs) by up to 5.7 pts |
| Tiebreak | points for | decides the last spot in 48-65% of simulations |
| Simulations | 10,000, seeded, 32-72 ms | 100,000 moves any P(playoffs) by at most 0.9 pts |
| Week in progress | simulated whole until booked | conditioning on points so far would reuse `winprob.js` |

### Title odds

The tab's **Final** and **Title** columns play the bracket out in every
simulation (`simulateTitle()` in `playoffs.js`). The regular season is the
same draws `simulate()` makes (same seed, same order), so the Playoffs, Bye
and #1 columns do not move; the bracket games take each team's level for
that simulation and a fresh weekly draw from a second, separately seeded
stream. A tie on points goes to the better seed, which is what Sleeper's
brackets do (see `history.js`).

Which bracket is never typed in:

- Once the regular season is booked (`last_scored_leg` reaches the week
  before `playoff_week_start`), the league's own `/winners_bracket`, its
  finished games kept as Sleeper booked them (`w`). Before that, Sleeper's
  bracket can hold provisional teams, so it is not read.
- Until then, the shape of the league's last finished bracket
  (`previous_league_id`), each placed team turned back into the seed it held
  in that season's final standings (wins, then points for). Refused, with the
  reason in the caption, when last season sent a different number of teams,
  had divisions or another seed type, or placed anything but seeds 1..N.

A failure costs the two title columns only. The final is the game with
`p: 1`; the semifinal round is the round before it on the winners' path
(games reached from placed teams and winners only, so the 3rd- and
5th-place games are left out). This uses the owner's score model from issue
#9 for the playoff weeks too; nothing new was chosen.

**Your path to the title**, under the table, comes from the same run
(`simulateTitle(..., { focus })`, which changes no odds): per round of the
winners' path, how often your team plays it, the three opponents it meets
most, and how often it won each meeting in the simulations where it
happened. Week numbers are shown only for `playoff_round_type` 0, where one
round is one week.

**The bracket** above it (`bracketView()`) is the winners' path round by
round. A live bracket shows Sleeper's matchup points for each round's week
(fetched for the playoff weeks already under way) and marks a winner only
from Sleeper's `w`, never from the higher score, because a week in progress
has a leader and no winner. Before the bracket exists it shows today's
standings placed in last season's shape, labelled "if the season ended
today", with no points. With the title columns on, PF and #1 are hidden so
the team name fits the panel.

### Stat corrections

At most once an hour (from the league poll), `corrections-ui.js` re-reads
Sleeper's matchups for the newest booked week and the one before it, where
corrections still land, and compares each team's points with the last read
in whole cents (`corrections.js`, tested by `tools/corrections-test.mjs`).
Anything that moved is logged (`muFix:<season>:<league>`, newest first) and
listed under the Playoffs tab, and a result that changed is called out.
Snapshots are kept as `muSnap:<season>:<league>:<week>` for 30 days. A
desktop notification goes out when your team or your opponent moved, or any
result flipped. The first read of a week is the baseline. A null score is
skipped, never 0, and that team keeps the score it had, so the correction is
still found when its score comes back. Each week is logged as soon as it is
read: a failed read of one week costs the other nothing, and is retried at the
next league poll (`tools/corrections-ui-test.mjs`). Sleeper's points are truth: nothing is recomputed.

### Tests

`node tools/playoffs-test.mjs` runs offline with a fixed seed, on hand-built
leagues small enough to check on paper:

- A clinched team reads exactly 100%, and an eliminated team exactly 0%.
- In a symmetric eight-team league, the odds sum exactly to 6 spots, 2 byes
  and 1 top seed, and each team is within 2 pts of 6/8, 2/8 and 1/8.
- Median games are booked as Sleeper books them.
- Every refusal names its cause.

The rosters' records in the fixtures are typed by hand, not derived, so the
cross-check is tested against an independent answer. Each of five planted
bugs makes the test fail: an off-by-one cut, the tiebreak reversed, the
median dropped, the record check disabled, and ties not counted as half a
win. The test runs in `npm test` and in CI.

## The season player table

Press `t`, or the table icon in the header, for a full-window sortable table of
every fantasy-relevant player — 835 of them through week 9 — scored under your
league's own settings, with ownership from your league's rosters. Your team and
the waiver wire sit in one list, so "who is the best free-agent running back"
is a position chip, an ownership chip and a sort.

Sort by any column. Search matches a name or a team. Scope to the whole season
or to the week the dashboard is on; selecting a week re-ranks by that week's
points while games, per-game and best stay season-wide, which is the comparison
worth having. Players on a bye are absent from a week rather than listed at
zero, because zero reads as "played and did nothing".


### My team and the free pool, two ways

A waiver decision is one question: *is anyone available better than the player
in this slot?* The ownership chips were mutually exclusive, so the table could
show your team or the free agents but never both, and the question had no
answer on one screen. There are now two arrangements of the same rows, because
the question has two shapes.

**Mine + FA** is a fifth ownership chip. It keeps your players and the free
pool and drops the other eleven rosters — the only players in the league you
cannot sign at any price. Sort by any column and anyone above one of yours is
an upgrade. This is the arrangement for browsing: *who are the best available
backs, and where do mine fall among them.*

**Compare** is a second mode, beside Table in the bar. Your lineup runs down
the left in Sleeper's own slot order — QB, RB, RB, WR, WR, TE, FLEX, K, DEF,
then the bench — each row carrying its points, per-game, and a green badge
showing how much better the best available player at that slot is. The right
column is that slot's free-agent board. Click any lineup row to change it.

```
MY TEAM                      Pts   PPG   Gap  │ BEST FREE AGENTS · RB
QB   Josh Allen            206.7  25.8  -5.1  │ 4g  Kyle Monangai   59.3  14.8  +7.0
RB   Devin Singletary       39.4   7.9  +7.0  │ 8g  RJ Harvey       67.4   8.4  +0.6
RB   D'Andre Swift         153.8  17.1  -2.3  │ …
```

The left column is the whole report: a negative gap means you already hold the
best there is at that slot, and the green ones are the roster spots worth
spending a waiver claim on. The badge is the only colour in the view.

A slot's eligible positions come from the slot itself, not from the player
standing in it — FLEX offers RB, WR and TE, `WRRB_FLEX` drops the tight end,
`SUPER_FLEX` admits the quarterback — so the board is what could legally fill
the spot. A bench slot has no position of its own and takes one from its
occupant. A rostered player with no stats row keeps his slot rather than
renumbering the ones below him, and if he is not in Sleeper's active-player
dictionary either, the row says so: not being on an NFL team is itself the
finding about that roster spot.

**Minimum games is a control, not a constant.** It starts at 3. One
thirty-point week puts a waiver flyer at the top of any per-game ranking, and
how much of a sample counts as evidence is a judgement about your own league
and your own risk appetite, not a number this code gets to pick for you. It
sits in the bar in compare mode and the meta line states whichever value is in
force.

Both sides are ranked by **projected points per game for the rest of the
season** however the Pts column is scoped, because a waiver claim is about
the rest of the season rather than the week just gone. The number is the ROS
view's: Sleeper's weekly projections from the first week not kicked off
through the championship week, under the league's rules, divided by the
weeks with a projected game, so a bye is not held against anyone
(`ros-ui.values()`). The column header reads **Proj** and the meta line names
the weeks.

*Why projections and not season points per game (2026-12-05, owner's yes).*
In Kejjeh/gridiron's ROS backtest (seven held-out seasons, `ROS_BACKTEST.md`)
season points per game was the weakest or near-weakest predictor of the rest
of the season at every position: Spearman 0.48 / 0.59 / 0.51 / 0.39 for QB /
RB / WR / TE against 0.55 / 0.64 / 0.57 / 0.49 for the best methods, 2-4
points of pairwise order. A few-game average is also mostly touchdown luck.
That backtest compared Gridiron's models with points per game; Sleeper's own
future-week projections have not been backtested against points per game,
because Sleeper does not keep past ones. In Gridiron's live 2026 grade
(weeks 4-11) Sleeper's weekly projection ordered start/sit pairs slightly
better than every other system it tracks (59.2% against 58.4% for the next).

**When there are no projections** (no league, the fantasy season is over, a
fetch failed for every week) the views fall back to season points per game
and every caption says so, with the reason. While the projections load
(one file per week left, ~236 KB gzipped each, the ROS view's cache), Compare
ranks on season points per game and says so, and the waiver alerts wait: no
badge, rather than flag players on one basis and then another. A free agent
Sleeper does not project is not a candidate; a starter it does not project
counts as zero, as an empty slot does.

### Waiver alerts

A free agent is flagged when his **projected points per game** (season points
per game when there are no projections) beat the weakest starter in any slot
that could take him - Compare mode's basis exactly, with
Compare's **Min games** applied to the free agent and nothing new to set. An
empty slot, or a starter with no stats row, counts as zero, as it does in
Compare; a tie is not an upgrade. Each free agent is flagged once, against his
weakest eligible starter, biggest gap first. The top three sit in a short list
above the meta line in every mode, and tapping one opens Compare on the
starter it beats. The count rides on the table button in the header (`9+`
above nine), so it is seen from the feed. With no league, no lineup or no
season loaded yet, there is no badge rather than a 0.

So that the badge is right before the view is ever opened, **a connected
league now loads the season in the background**, once the feed's first polls
are done. Scored weeks are cached, so after the first load that is the
current week's file and the trending list. Without a league nothing loads
until the view opens, as before.

With desktop notifications on (Settings), new alerts are announced once per
player per waiver week (Sleeper's transaction week), recorded per league and
week in `localStorage` (`waiverSeen:` keys). Nothing is recorded while
notifications are off, so turning them on later still announces.

**Trending** is Sleeper's free
`/players/nfl/trending/add?lookback_hours=24&limit=100`, shown as a muted
`▲rank` beside the player in the table, in Compare's free-agent list and in
the alerts. It is adds across *every* Sleeper league, so it is context and
never changes who is flagged or the order. Measured 2026-11-30: CORS open;
`[{ player_id, count }]` most-added first, team defences as bare abbreviations
(6 of the top 100); `limit` defaults to 25 and is **capped at 100** (200 and
1000 both return 100); `lookback_hours` defaults to 24 (identical list to
`=24`), and a non-number is silently ignored; 100 rows are 3.5 KB, 0.8 KB
gzipped; the CDN serves it with `s-maxage=600`, so it is cached ten minutes
here too. A payload in any other shape throws and the strip says trending is
unavailable, rather than reading as "nobody is trending".

### Adds & drops: every week left, and the teams you may face

A waiver alert says who beats a starter on average from here, Streamers who
helps this week. Neither says what a player is worth in one later week, or
what he would be worth to the team you play in it. The Players view's **Adds & drops** mode
compares every free player and every player of yours over **every week left
through the championship** (`adds.js`, tested by `tools/adds-test.mjs`;
`adds-ui.js`, tested by `tools/adds-ui-test.mjs`). It is worked out as soon as
the league, the rosters and the projections are in, and again whenever one of
them changes: nobody has to ask for it.

- **What matters most**: up to six players. A free one your best lineup would
  use, with the drop that costs least; a free one a team you may face would
  gain from and could not replace; one of yours you could spare and they could
  use. The rule is `ADDS_RULE` (1 point or more in a week, this week and the
  next three, a team you meet at least 10% of the time), the owner's call, and
  the meta line states it. The same players sit in a strip above the other
  modes and count in the header badge, each once with the waiver alerts.
- **Best free player by week**, defences and kickers first, for every week
  left. **Your players**, cheapest to drop first. **Free players**, 30 at a
  time; the position chips and the search reach the rest. **Who you may face**
  each week and which free players they would want.
- **What this could not check** is on the page: weeks Sleeper has not
  projected, opponents nobody can know yet, bids and waivers.

**The numbers** are Sleeper's projections under the league's rules, the ones
ROS and the header read. A team's week is its best lineup that week
(`season.optimalLineup()`), so a player counts only for what he adds over the
starter he pushes out. For one lineup that is his points less a threshold
that depends only on his position, because a best lineup is a matching of
players to slots; the threshold is read off with one extra solve, so every
free player can be looked at in every week. The test checks it against a
solver that tries every seating, on 1,250 random newcomers.

**A gain for them is given two ways**: the whole of it, and how much of it no
other free player would give them. If the next defence helps them as much,
taking this one stops nothing. Only the second counts toward the list.

**Who you may face** is the league schedule for the regular season and the
title simulation (Playoff odds, above) for the playoffs, both sides of the
bracket. Points are never multiplied by a chance; the chance is printed beside
them and only orders the list. Before two weeks are booked there is nothing to
simulate from, so the regular season's opponents come from Sleeper's own
pairings and the playoff weeks say that they are not known yet.

**The week under way** counts while the page shows it and a game is left:
starters who have kicked off keep their slots, and nobody else who has played
can be used. So in the final, from its first kickoff to the last, the view
still says who is worth adding or keeping from them.

It does not add up two claims by one team, price what they would have to drop,
or know who is on waivers. Each of your adds is weighed with one drop. A
player tagged out counts 0 in the first week shown; after that Sleeper's
projection stands. An injury after today moves all of it.

Cost: the weeks' projections were already read for the waiver alerts. New for
a connected league is the Playoffs tab's load (about 17 small Sleeper reads,
hourly), which used to wait for that tab, or about 35 in a season's first two
weeks, when the pairings are read as well. The comparison took 60 ms for two
weeks and 270 ms for all seventeen in Node, and is kept until an input moves:
rosters and tags every ten minutes, or a game starting or ending.

### Bench, Luck and Trade

Three more modes sit beside Table and Compare. All three read only **completed
weeks**: those before Sleeper's transaction week, capped at `display_week`.
A week still being played would read as a bad week.

**Bench: points left on the bench.** For each completed week, the lineup you
started against the best legal lineup your roster *that week* allowed. The
roster comes from that week's `matchups` entry (`players`), not today's roster.
The two numbers come from different places, on purpose:

- **Started** is Sleeper's own `points` for your roster that week. It is never
  a sum of starters.
- **Best** scores every rostered player with the same weekly dot product as the
  table, under the league's settings unmerged, and finds the best lineup
  exactly. A greedy fill goes wrong when two flex kinds overlap without
  nesting (`WRRB_FLEX` and `REC_FLEX`). So the search is over how many players
  of each position start, which is a few thousand combinations at most, with
  Hall's condition deciding whether those counts fit the slots. A slot is left
  empty only when nobody eligible exists; a negative scorer still fills it,
  because the comparison is with a lineup you could actually have set.

Starters are summed anyway, as a **check**. If the starters' sum differs from
Sleeper's `points` by more than a cent (a stat correction since the file was
cached, say), the two numbers are on different bases. The week then shows
**?**, explains why, and is left out of the season total. The same happens when
a player who scored can't be placed in a slot because he has no current
position, which happens when he is no longer in Sleeper's active-player
dictionary: the best lineup could have used him, so the figure would only be a
floor. The season line says how many weeks were left out. Picking a week shows
that week's best lineup with **BN** on everyone who was on your bench, then the
starters who lost their places. A week where the best lineup would have beaten
the opponent's real score says *best lineup wins*.

Two limits come from the data, not the code. A week's `players` includes IR
and taxi, and Sleeper records no week-by-week history of either, so a bench
pick who is on IR or taxi *today* is marked "may not have been startable"
rather than dropped. Dropping him by today's status would be wrong for every
earlier week. And the player dictionary holds one position per player, so a
starter at a position no slot here accepts flags the week rather than
silently lowering the best lineup.

**Luck: the all-play record.** Each completed regular-season week (before
`playoff_week_start`), every team's Sleeper score is ranked against every other
team's. The resulting all-play record and rate sit beside the head-to-head
record the real schedule gave. **Luck** = actual wins minus the wins the
all-play rate predicts over the same games, so +1.3 means about one more win
than the team's scoring earned. Scores are compared in whole cents, so float
noise cannot split a tie. A week with any missing score is skipped whole and
named; ranking around the gap would give every other team a free all-play win.
As a check, the head-to-head record is compared with Sleeper's own standings,
and the meta line names how many teams differ. Leagues with median games are
the exception: there, Sleeper's record includes a game a week that pairs
cannot see, so the check doesn't run and the meta line says the record is
head-to-head only.

**Trade.** Search any player, rostered or free, and add him to *You give* or
*You get*. Each side is valued like Compare mode: projected points per game
for the rest of the season (season points per game when there are none),
because a trade is about the rest of the season. Each side shows games, season
points and per-game totals. A player Sleeper does not project is listed and
named but not counted, like one under the minimum. **Minimum games** applies. A player under it is
listed and greyed and named in the side's total line, but not counted in the
per-game sum, because a two-game sample doesn't measure the rest of a season.
In an uneven trade (2-for-1), the line says the per-game sum assumes every
player starts, so the side with more players reads high. The verdict needs a
counted player on both sides, and it isn't coloured while anyone is left out.
The view doesn't tell you whether to accept.

### Find trades

**Find trades** searches your roster against every other roster for trades
that raise *both* teams' best weekly lineup (`js/trades.js`, tested by
`tools/trades-test.mjs`). The shapes are 1-for-1, 2-for-1 and 1-for-2.

- **Basis.** Compare's: projected points per game for the rest of the season
  (season points per game when there are none), players with at least
  **Minimum games** (the same control as Trade). A lineup is `season.optimalLineup()` over those
  players, before and after, so overlapping flex slots are valued exactly.
- **Listed** only when both gains are above zero. **Ranked** by the smaller
  gain (the one the other manager would also take), then the sum, then your
  gain. Both gains are shown in lineup points per week. The top 30 are listed,
  with a count of the rest.
- **Not searched, and named:** players under the minimum or not projected,
  players with no stats row, players with no position, and players on IR or taxi. A
  season-ending IR stash with a high per-game average would otherwise top the
  list. All of them still count toward roster size.
- **Roster spots.** Giving two for one frees a spot. Taking two for one with a
  full roster means a cut. Roster size is at least the number of starting
  slots, so the cut is always a bench player. It is named, not priced.
- **Tapping a row** loads the trade into Trade. Trade's verdict sums per-game
  points without lineups, so a 2-for-1 can read negative there and positive
  here. The finder's text says so.

**What it costs.** It was measured on a public 12-team league (rosters of 13 to 15, week 13,
minimum 3 games). Node 24 timings are the median of 15 runs:

| Slots | Mutual trades | Trades fully valued | Time (pruned) | Time (exhaustive) |
|---|---|---|---|---|
| The league's own (QB, FLEX, 2 W/R, 3 W/T, SUPER_FLEX) | 220 | 2,582 of 7,903 | 177 ms | 543 ms |
| Standard 1QB (QB, 2 RB, 2 WR, TE, FLEX, K, DEF) | 412 | 2,715 of 7,939 | 216 ms | 471 ms |

In both cases the pruned and exhaustive searches return the identical list.
Two prunes do the work, and both are sound:

1. **Player-level prune.** A player is searched only if he starts for his own
   team now, or could start for the other team after a trade. He can't start
   for them if at least `room + 2` of their players at his position score more,
   where `room` is the number of slots that take his position. After the
   search, the same rule is applied exactly to each trade, and a trade carrying
   a throw-in is dropped.
2. **Monotone bound.** When no player's per-game value is negative, adding a
   player never lowers a lineup. So a 2-for-1 can help you only if both of its
   1-for-1 halves do, and a 1-for-2 can help them only if both of theirs do.
   One negative value anywhere switches this bound off, along with the
   player-level prune and the throw-in drop. Every slot is filled before
   points are counted, so taking a player away can push a negative one into
   an empty slot. A player who starts for nobody can then be what makes a
   trade work. Such a league is searched exhaustively instead.

The test runs 40 seeded random leagues, a quarter of them with negative
values, through both searches and requires identical lists. Making either
prune unsound turns the test red.

The result is cached by season, rosters and minimum games, so the search runs
once per change and not on every render.

### Defences: points allowed by position, and the playoff schedule

**Defences** is the last mode in the bar, drawn into the same tool host as Bench, Luck, Trade and Proj. It has two tables:

- **My playoff schedule.** Each player on your roster, with his opponent in
  each fantasy playoff week, that opponent's rank against his position, and an
  overall rating. The weeks start at the league's `playoff_week_start`, one
  per round, and the bracket size sets the number of rounds: 4 teams is 2
  weeks, 6 or 8 is 3, 12 is 4. A league that sets no start (some read 0)
  gets week 15, and the heading says so. Two-week rounds
  (`playoff_round_type` not 0) are not modelled, and the heading says that
  too.
- **Points allowed by position.** For all 32 teams, what opposing QBs, RBs,
  WRs, TEs and kickers scored per game *above what those same players usually
  score*, shrunk toward the league average, with a rank from 1 to 32 for each
  (see "Points allowed, adjusted" below). Hovering a cell shows the raw
  per-game number and its old rank. Click a position to sort by it. The search
  box filters by team.

**1st allows the fewest points (the hardest matchup); 32nd allows the most
(the easiest).** "Ranks 32nd against the run" means the same thing. Cells are
green in the easy third and red in the hard third. The rating averages a
player's ranks over his non-bye weeks and splits by thirds of the ranked teams:
with 32 ranked, 1–10 is *hard*, 11–21 *neutral* and 22–32 *easy*. The thirds are
a threshold, not a measurement, and the owner chose them on 2026-12-05 (issue
#34) over quartiles, fifths and a cut on points allowed. Averaging three
playoff weeks already pulls a player toward the middle: with each week's rank
taken as independent, thirds flag about 15% of players hard and 18% easy,
quartiles 6% and 8%, fifths 3% and 5%. They sit in `RATING_CUTS` in
`js/defvpos.js`.

A **bye** reads `BYE` and is left out of the average. A player whose team
does not appear anywhere on the schedule reads `?`, never `BYE`. A player not
on an NFL team, or a team defence (this table has no rank for defences), is
listed but has no rating. As measured on 2026-11-30, all 32 teams play in
each of weeks 15, 16 and 17 of 2026, so no real bye shows there this season.
The test checks how byes are handled.

#### Points allowed, adjusted (2026-12-06)

Raw points allowed rank a defence partly on the offences it happened to
meet, and a dozen games is mostly noise. Graded on 2025 (weeks 4-17) and 2026
(weeks 4-12): each week, the table as it stood was used to predict what the
next week's opposing players would score against what they usually score.
Mean squared error per defence-position-game, lower better; "nothing" is
assuming every defence is average:

| | n | nothing | raw (old) | adjusted (now) |
|---|---|---|---|---|
| QB | 671 | 76.6 | 79.0 | **75.6** |
| RB | 678 | 106.9 | 116.1 | 107.3 |
| WR | 678 | 136.6 | 150.0 | **135.7** |
| TE | 678 | 53.0 | 58.8 | 53.5 |
| K | 648 | 23.5 | 26.1 | 23.6 |

The raw table was worse than knowing nothing at every position. Now each
defence is judged on its points allowed minus what the same players scored in
their *other* games (leave-one-out, so a game is never its own yardstick),
and that excess is shrunk toward the league by empirical Bayes, the same
method as playoff odds' `pool()`: the share kept is `tau² / (tau² + sigma² /
games)`, where `tau` is the spread between defences once game-to-game noise
`sigma` is taken off (`adjustAllowed()` in `js/defvpos.js`). Where `tau` is 0
no defence measurably differs, and that position is **not ranked** rather
than ranked on noise: in 2026 through week 12 that is RB (sigma 9.5) and K;
QB `tau` 1.9, TE 2.1, WR 1.0.

Be honest about the size: the thirds still separate by under two points a
game. A player facing a defence in the easy third scored 0.9 above his usual
the next week, one in the hard third 0.8 below (raw ranks: 1.2 and -0.6). The
rating says which way a matchup leans, not that it decides a start. The
thirds themselves are unchanged (`RATING_CUTS`, the owner's call).

#### Where the opponent comes from (measured 2026-11-30, weeks 1–12)

The v1 weekly file that the season table reads (`/v1/stats/nfl/regular/...`)
has **no team and no opponent**. It maps each player id to his stats and
nothing else. The non-v1 form does:
`api.sleeper.app/stats/nfl/2026/{week}?season_type=regular` returns one row
per player-week with `team`, `opponent` and `game_id` next to the same
`stats` object.

| Check | Result |
|---|---|
| Non-v1 `stats` identical to the v1 file's | **26,524 of 26,524** rows, none missing either way |
| `opponent` present on QB/RB/WR/TE/K rows | **8,280 of 8,280** |
| `opponent` agrees with ESPN's scoreboard for that week | 8,280 of 8,280 |
| `(team, opponent)` agrees with Sleeper's `/schedule/nfl/regular/2026` | 26,524 of 26,524 |
| Sleeper's schedule agrees with ESPN for weeks 13–17 (future) | 77 of 77 games |
| Row's `team` differs from the player's team in today's dictionary | 277 player-weeks |

The stats objects are identical, so scoring these rows with
`season.scoreWith()` under `season.settings()` (the league's own rules,
unmerged) gives exactly the points the 1390/1390 check verified. Nothing is
scored a second way. The row's own `team` places a past week. The
dictionary's team is wrong for those 277 player-weeks of traded or released
players, so it is used only for the playoff weeks still to come.

The row's opponent is the join, and Sleeper's schedule is the check on it. A
row whose `(team, opponent)` is not a game on that week's schedule is counted
as unmatched and left out. None has occurred.

#### What is counted, and what is said out loud

A game counts only when the schedule marks it `complete` **and** both teams
have rows in that week's file. If either condition were dropped, a game that
had not happened yet would add zero points allowed, and that defence would rank
as the toughest in the league. Games per team are counted, not read from a
field, and all five positions share that count. A week in which a team's
kicker never attempted a kick is therefore a real zero in a real game.

The meta line lists everything left out:

- weeks that failed to load
- games not yet final (on 2026-11-30, `CAR@TB wk 12`, Monday night)
- final games with no stats yet
- rows whose opponent is not on the schedule
- rows with no opponent

It also gives the number of FB and two-way DB rows not counted. The
`position[]` filter matches `fantasy_positions`, so those rows arrive anyway,
but the slim dictionary keys on `position`, and they are not in the season
table either.

#### What it costs

| Call | Gzipped | When |
|---|---|---|
| `/stats/nfl/2026/{week}?season_type=regular&position[]=QB…K` | ~90 KB | once per played week, on first opening this mode |
| `/schedule/nfl/regular/2026` | 3 KB | cached 6 hours |

The `position[]` filter works: it cut week 11 from 227 KB to 87 KB with the
same 623 fantasy rows. Twelve weeks come to about 1.1 MB on first open. Each
week is stored already reduced to `[pos, team, opponent, points]`, about
15 KB, under a key that carries `season.rulesTag()` for the same reason the
season cache's key does. Finished weeks are kept for a week. The current week
is kept for two minutes.

#### Tests

`tools/defvpos-test.mjs` runs 67 checks offline, in CI, on a made-up
five-team league small enough to add up by hand. Each expected number has its
sum written beside it. The cases are:

- a pending game
- a final game with no rows
- a row whose opponent is not on the schedule
- a FB row
- a row with no opponent
- a week that never loaded
- tied ranks
- a team with no game, which gets no rank rather than ranking stingiest
- byes, against teams the schedule does not know
- rating boundaries
- the bracket size setting the playoff weeks
- a rostered player missing from the dictionary, kept apart from one with no team

Five deliberate faults were each caught:

- counting pending games
- skipping the schedule check
- counting rowless games
- averaging a gameless team as 0
- reading a bye as unknown

### Fantasy points are a dot product

Sleeper publishes per-week stat files for every player, and names their fields
in the same vocabulary as a league's scoring settings — `rec`, `fgm_30_39`,
`def_td`, `pts_allow_7_13`. So league points are exactly:

```
points = Σ  stats[key] × scoring_settings[key]
```

Measured against the league's own `matchups` endpoint, which is what Sleeper
actually awarded: **1390 of 1390 player-weeks exact**, across all nine completed
weeks, team defences included.

| Week | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
|---|---|---|---|---|---|---|---|---|---|
| Exact | 166/166 | 161/161 | 165/165 | 163/163 | 152/152 | 143/143 | 143/143 | 143/143 | 154/154 |

Fifteen lines replace every piece of scoring machinery for historical weeks.
There is also **no bridge in this path** — both sides are Sleeper ids, so none
of `bridge.js`'s 58 unresolved athletes can affect these numbers. Ja'Marr Chase,
the player whose null `espn_id` the bridge exists for, needs no special case here
at all.

### Season totals are summed from the weekly files

There is a season aggregate at `/stats/nfl/regular/2026`, and it is **not** used.
It lags by a whole game for whichever teams played most recently: measured
2026-11-10, 28 rows adrift, every one of them Minnesota or Buffalo, every one
last played in week 9. Josh Allen read 234 passing yards, a touchdown and an
interception short — 13.9 points of a 206-point season.

Summing the nine weekly files, each of which was checked against Sleeper, is the
only total that agrees with what the league actually awarded week by week. It
also makes games played exact and the weekly breakdown free.

### When Sleeper does not answer

One failed request for Sleeper's week number used to read as "week 1", and the
table, the waiver alerts and every season tool then ran on a one-week season
until a reload. It is an error now, and it is asked again with the ten-minute
roster poll. A week whose file does not load is left out, named in the table's
caption and asked for again after ten minutes. A week already on screen keeps
its copy, is named the same way and is asked for as soon; if that copy was read
while the week was being played, Bench, Luck, Usage and the other finished-week
tools leave it out until it is read again. A page left open reads the week in play again every hour.

Outside this season's regular season Sleeper's week counts something else, so
the season reads as finished: eighteen weeks, all complete. The waiver alerts
stop once the league's championship week is over.

What is "still to come" (Compare, the alerts, trades, ROS) follows Sleeper's own
week, never the week the page is showing. Looking back at week 8 used to count
the weeks since as future points. All pinned by `tools/season-load-test.mjs`.

### Games played is counted, not read

Both `gp` and `gms_active` exist on a stats record and neither is the number a
per-game average should divide by. Against a count of the weeks a player has a
stats row at all, over the 535 players who score more than a point: `gp` agreed
on **370**, `gms_active` on **474**. So games are counted here.

Every row that lacks `gp` entirely scores exactly 0.00, so nobody who matters is
affected by its absence — only by its disagreement.

### `players_points` is per roster-week, not a season total

Summing a player's `players_points` across the season looks like an obvious
check and is wrong: a matchup only carries the players on that roster that week,
so anyone picked up mid-season is undercounted. One player read 81.8 in the table
against 30.4 from that sum — he had been rostered in weeks 1, 7, 8 and 9 only.
The table's figure is his actual production. Compare per week, not per season.

### What it costs

| Call | Gzipped | When |
|---|---|---|
| `/stats/nfl/regular/2026/{week}` | 67-70 KB | once per week of the season, on first open - or in the background once a league is connected (waiver badge) |
| `/players/nfl/trending/add?lookback_hours=24&limit=100` | 0.8 KB | with a league connected; cached ten minutes, re-asked on the ten-minute roster poll |
| `/state/nfl` | 0.1 KB | once, cached 5 minutes |
| `/league/{id}/rosters` | 1.9 KB | already fetched for the dashboard |
| `/league/{id}/matchups/{week}` | not measured | once per completed week, the first time Bench or Luck opens; slimmed to five fields and cached a week, the newest finished week six hours (`mu:` keys) |

About 600 KB on first open, which is why it loads when the view is first opened
rather than at boot — the live feed never needs any of it. The exception is a
connected league, where the waiver badge needs it: then it loads in the
background a few seconds after boot. Weeks before the
current one are final and cached for a week; the current one gets two minutes.

The raw payloads are never stored. Nine of them is 4.8 MB against a ~5 MB
`localStorage` cap, so each week is projected to `{ playerId: points }` the
moment it arrives — about 32 KB a week.

**The cache key carries a fingerprint of the scoring rules.** The files are
stored already scored, so an entry written under one set of rules is simply
wrong under another. Invalidating when a league connects cannot cover it: the
first connect races the first load, and switching leagues would serve the
previous league's points until something thought to clear them. Keying on the
rules means a change misses the cache and refetches. This was a real bug —
week 9 served points scored under the full-PPR defaults after the league had
connected — and the key is what fixed it.

### Rest-of-season value (ROS)

**Status: the ROS mode of the player view, built and tested offline; not yet
seen against a real league.** `js/ros.js` (pure, `tools/ros-test.mjs`) and
`js/ros-ui.js`.

Every player's value from the first week that has not kicked off through the
league's **championship week**: Sleeper's own weekly projection for each of
those weeks, scored under the league's rules with `winprob.projectedPoints()`
(the forecast's and Streamers' dot product, kicker aliases included), and
summed. A second column sums the fantasy playoff weeks alone, and a third
divides by projected games. Owner, position and search filter it like the
table. There is **no minimum-games filter**: the value looks forward and
divides by nothing played.

Why Sleeper's numbers rather than a model of our own: `Kejjeh/gridiron`
graded its served projection against Sleeper's and Sleeper's was closer in 7
of 8 weeks (gridiron issue #45). Each week's row also already knows the bye
and the opponent.

The championship week is the last playoff round from `playoff_week_start` and
the bracket size (the Defences view's `playoffWeeks()`), one week later with
`playoff_round_type` 1, where the final spans two weeks (as `history.js` reads
the bracket). Any other round type is refused, not guessed.

No missing number is read as a real zero. Each player-week is one of:

| kind | what Sleeper sent | counted |
|---|---|---|
| game | a row with `game_id` and an opponent | its projection |
| bye | a row with no `game_id`, and Sleeper's NFL schedule shows the team off that week | 0 |
| unconfirmed | the same row, with no schedule or a team it does not know | 0, total marked `+` |
| conflict | bye filler while the schedule shows a game, or a projected game in a week the schedule calls a bye | 0, total marked `+` |
| unprojected | a `game_id` and no opponent (zero-projection filler) | 0, total marked `+` |
| missing | no row that week | 0, total marked `+` |

A bye counts only when the schedule proves it, as `gridiron`'s `ros.py`
does. A week Sleeper has not projected at all is left out of the sum and
named in the meta line. Today's injury tag is shown beside the name; it does
not change the number, which is Sleeper's.

Cost: one projections file per week left (~236 KB gzipped, the header's
endpoint, through the shared `projections.fetchWeek()`), kept in memory six
hours, plus the ~3 KB schedule the Defences view already caches. Nothing is
fetched until the mode is opened.

#### By playoff week (the streamer grid)

The ROS view's **By playoff week** button swaps per game, games and notes for
one column per fantasy playoff week: the projected points under the league's
rules and the opponent (`ros.playoffCells()`, tested in `tools/ros-test.mjs`),
sorted by the playoff total. Filtered to DEF, K or TE and Free agents, it is a
streaming plan for weeks 15-17. A week it could not count says why ("bye",
"no row", "no proj", "bye?"), never 0, and a playoff week already kicked off
is blank. It uses the same numbers as the ROS table, with no new fetch. On a
phone it drops Owner so the last week fits at 375.

### Record vs projection

Wherever a projection is used to choose a player - the start/sit popover
(best lineup and single swaps), the matchup preview, Streamers, Compare, the
waiver alerts and Next up - each player now carries his **record against his
own projection this season**: his average miss (actual minus Sleeper's
pre-game projection, under the league's rules) and how many of his projected
games he beat it, e.g. `−1.8 · 4/11`. The pairs are the Proj mode's own
(`projacc.pairs()`, same revision guard, same cache), so the two always agree.
The popover also lists every player on your roster whose record is chronic.

**Why.** Week 14 of 2026: a TE projected 7.2 was started over a free agent
projected 5.3. He had averaged 5.1 against 6.9 projected and beaten it 4 times
in 11; he scored 2.7 and the free agent 17. The record was nowhere on screen,
and only two players had been compared.

**Chronic** (`RECORD_RULE` in `js/projrecord.js`, the owner's call): at least 4
projected games, a mean miss of at least 1.5 points a game, and a beat share
that agrees - under 40% for "below proj all year", over 60% for "above". The
beat share is there so one 30-point game cannot flag a player alone.

**It is shown, never used to re-rank.** gridiron tested exactly this
correction (`scripts/research/bias_correction_backtest.py`, gridiron PR 53:
season folds 2019-2025 plus 2026 live, Sleeper's own past projections, the
shrunk mean miss added to the projection). It fails the every-fold bar at
every position, against Sleeper and against gridiron's stack, and the stable
per-player part is tiny (fitted shrinkage k: QB ~10 games, RB ~100, WR ~340,
TE none at all). Players this rule flags mostly stop missing: flagged below
had missed by 2.8 a game and missed by 0.2 the next week on average (7
seasons, -1.2 to +0.2); flagged above, +3.8 then +0.7. The tooltip says so.
The structural fixes are the other two: **every** viable free agent at a slot
is now ranked (Streamers with a position chip, and Compare, are no longer
capped), and the popover's note sends a close call to gridiron's board and
Streamers rather than to the record.

### Projection accuracy

The **Proj** arrangement puts Sleeper's pre-game projection for each
player-week beside the points he actually scored, both under the league's own
rules: bias (actual minus projected, so + means Sleeper projected too low),
mean absolute error and the share who beat the projection, by position and by
player (at least *Min games* weeks). With a league connected it defaults to
**league starters** - every roster's actual lineup each week, from the
matchups endpoint - and says what share of them, and of yours, beat their
projection. Without one it shows **everyone projected at least 1 point**
(`MIN_PROJ`), because Sleeper projects a long tail of 0.1-point depth players
whose pairs would pull every error towards zero. Pure logic in
`js/projacc.js` (tested offline by `tools/projacc-test.mjs`), drawing in
`js/projacc-view.js`.

Actuals are the season table's own weekly maps, the numbers already checked
1390/1390 against Sleeper. Projections are scored by `winprob.projectedPoints`,
so they get the same `fgm_50p` / `fgmiss` aliases the live forecast uses. Only
**finished weeks** count - those before Sleeper's transaction `week`, which
flips the Tuesday after Monday night. `display_week` is not enough: on a
Sunday it is the week in progress, and every Monday-night player would read as
scoring zero.

**Does a finished week still serve the pre-game projection?** Measured
2026-11-30 on `api.sleeper.app/projections/nfl/2026/<week>`:

- The timestamps cannot say. Every row of a finished week carries the same
  `updated_at`, about 05:00 UTC on the Tuesday after Monday night (week 9:
  2026-11-10T05:00:48-49Z, all 3,305 rows, including the Thursday game's).
  Week 12's rows were all rewritten at 08:50 UTC on the Monday, Thursday and
  Sunday games included, and were byte-identical on a refetch ten minutes
  later.
- The numbers can, and they have not seen the game. Over players projected
  at least 5 PPR points:

  | Week | Pairs | Bias | MAE | Correlation |
  |---|---|---|---|---|
  | 9 | 237 | -0.46 | 5.09 | 0.51 |
  | 10 | 239 | +0.16 | 5.50 | 0.61 |
  | 11 | 211 | -0.43 | 4.72 | 0.60 |

  Christian McCaffrey was projected 22.55 and scored 46.3; Josh Jacobs played
  ten snaps (projected 15.03, scored 0.5) and J.K. Dobbins one (8.33, 0.0),
  and both still carry the full projection. A revised row would not.

That rules out revision by outcome, not every tweak between kickoff and
Tuesday. So the view keeps a guard: a week whose projections land within
**1 point of the results on average** (`REVISED_MAE`, over at least 50
players) is withheld and named rather than shown, because a revised
projection would read as a superb forecaster. Weeks 1-11 all pass. The
direct proof is a diff: save a week's projections before its first kickoff and
compare them with the same week once it is final. A week-13 snapshot was taken
on 2026-11-30 for that, outside the repo; the diff is still to be run.

What it showed on 2026-11-30, weeks 1-11, everyone projected at least 1
point, full-PPR defaults (no league connected):

| Pos | Pairs | Bias | MAE | Beat |
|---|---|---|---|---|
| QB | 324 | 0.0 | 5.9 | 46% |
| RB | 773 | -0.3 | 4.7 | 39% |
| WR | 1268 | 0.0 | 4.7 | 40% |
| TE | 763 | -0.2 | 3.8 | 37% |
| K | 324 | +0.9 | 3.8 | 54% |
| DEF | 326 | -0.1 | 3.9 | 44% |

Nearly unbiased on average, yet fewer than half beat their projection at
every skill position: the points are skewed, so the median player falls short
and a few big games carry the mean. Kickers are the one position projected
consistently low.

Three things it does on purpose:

- **A projected player with a game and no points scored nothing**, and that
  counts as a miss: the league paid him zero. Rows with no `game_id` are the
  filler Sleeper serves for byes (2,886 of week 9's 3,305 rows, all projected
  at nothing) and are dropped, so a bye is never a projection of zero that
  came true.
- **The row's `injury_status` is ignored.** It is the player's status today,
  not on game day.
- **Keys the league scores and no projection carries are named, not
  absorbed.** Week 9's 419 projection rows with a game carry no `st_ff`,
  `st_fum_rec`, `def_st_td`, `def_st_ff`, `def_st_fum_rec` or `fum_rec_td`,
  so a position that earns them reads low by construction. A defence is
  projected into the single points-allowed band its expected score falls in,
  so `pts_allow_*` is treated as one family.

Cost: one projections file per finished week, ~236 KB gzipped each, fetched
only when the mode is opened and stored scored (~13 KB a week) under a key
that carries the rules fingerprint, like the weekly stats. One small
`/league/{id}/matchups/{week}` call per week for the starters, held in memory.

## Layout

```
js/config.js    endpoints, intervals, team-abbreviation aliases
js/teams.js     the 32 franchises, baked in (see note below)
js/store.js     localStorage with TTL, failure-tolerant
js/state.js     one state object plus a minimal pub/sub
js/espn.js      scoreboard, play tail paging, team rosters, win probability, drives
js/sleeper.js   league, rosters, live matchup, slim player cache
js/bridge.js    ESPN athlete id  ->  Sleeper player id
js/poller.js    interval scheduler with exponential backoff
js/feed.js      cross-game merge, dedupe, filters, player follow, rendering
js/boxscore.js  slate-wide player stat table and leader ranking
js/scoring.js   fantasy points from stat lines, under league settings
js/season.js    Sleeper's weekly stat files, scored under the league's settings
js/players.js   the full-window season player table and the lineup-vs-free-agents compare
js/projacc.js   projection accuracy: pre-game projection against points scored, pure
js/projacc-view.js  its Proj mode in the player view: fetch, cache, draw
js/winprob.js   live win probability: the model, pure and testable
js/winprob-consts.js  its fitted constants, copied from the gridiron study
js/projections.js  Sleeper's weekly projections and injury tags, for the forecast
js/mix.js          our own projections for this week, mixed with Sleeper's (mix-ui.js loads them)
js/panel.js     the stats panel: My Team, leaders board, per-game box score + drives
js/rail.js      the game rail, with per-game starter counts
js/matchup.js   the header score strip
js/alerts.js    WebAudio chimes, flash, desktop notifications
js/main.js      boot and wiring
```

### Wide screens

The three columns did not grow together. The rail and the panel are fixed
widths and `.feed-list` is capped at 940px, so past about 1500px every extra
pixel landed as dead space on one side of the plays. Measured at 1920: a
1360px feed column holding a 940px list, with 80-character play text on a
**124-character measure** — roughly double a comfortable one.

Above 1600px the rail and panel take the extra width, the list is centred
rather than left-hugged, and the play text gets a measure instead of filling
whatever is there:

| at 1920px | before | after |
|---|---|---|
| rail / panel | 220 / 340 | 272 / 408 |
| dead space | 420px, all on the right | 145 left, 155 right |
| text measure | 124 characters | **85** |
| median play fills | 65% of a line | **94%** |

`76ch` produces that 85. A proportional font's average glyph is narrower than
its `0`, so `ch` units read about 12% wide for prose.

`js/teams.js` is generated rather than fetched because
`site.api.espn.com/.../teams` is the one ESPN path tested that omits
`Access-Control-Allow-Origin`, so a browser cannot read it. Every other
endpoint used here sends `*`.

## Stats and scoring

Clicking a game swings the right-hand panel to that game's box score, with every
skill-position and kicking line scored into fantasy points. The Leaders tab
ranks the whole slate across nine categories — fantasy points, passing, rushing
and receiving yards, receptions, targets, touchdowns, completions and kicking —
and cuts any of them by fantasy position: **All · QB · RB · WR · TE · FLEX · K · DEF**.

The position had to come from somewhere other than the obvious place. ESPN's
box-score summaries carry **no athlete position at all**: measured on a full
Week 8 slate, 0 of 892 stat rows had one, so the `pos` field the aggregator had
always written was always the empty string. The team rosters the bridge already
fetches do carry it, and on the same slate they resolve **891 of 892 stat rows,
and 266 of 266 players with fantasy points** — nobody falls through. They are
normalised with the bridge's own `normPos`, so the board and the bridge group
players identically rather than each holding an opinion (ESPN says `PK` and
`FB`; fantasy says `K` and `RB`).

Because of that the rosters now load *before* the Sleeper player dictionary:
positions are useful with no league connected, and the old order left them
blank whenever Sleeper was slow or unreachable.

### Two-point conversions

A two-point conversion appears in **no stat line at all**. A quarterback who
runs one in gains no rushing yard and no touchdown the box score will admit to,
so he scores two points the stat sheet cannot see. Diagnostics found it rather
than a hunch did: a finished slate read 132 of 134 exact, and both misses were
exactly 2.00 low — Jordan Love 34.18 against Sleeper's 36.18, Baker Mayfield
7.72 against 9.72. Both had run a conversion.

They live in the scoring play's parenthetical, the same complete whole-game
source field-goal distances come from. Scanning **104 games across weeks 3–9**
turns up exactly four forms and no others:

| Form | Seen |
|---|---|
| `<Passer> Pass to <Receiver> for Two-Point Conversion` | 22 |
| `<Rusher> Run for Two-Point Conversion` | 10 |
| `Two-Point Pass Conversion Failed` | 25 |
| `Two-Point Run Conversion Failed` | 2 |

A failure never carries a name and a success always does, so **requiring the
name is what separates them** — no "Failed" test is needed, and a fifth form
would be ignored rather than mis-scored. Sleeper pays the passer, the receiver
and the rusher separately, so all three are credited.

Like field goals the entry gives names and no athlete ids, so they are matched
back onto that team's own box-score rows by normalised name — scoped to one
roster, which is what makes the match safe. A conversion that finds no row is
two points nobody gets, so it logs a warning instead of reading quietly low.
On the slate above, none did.

### Team defences

A D/ST is not an athlete and has no stat line, so it has to be assembled. There
is no one place in the payload that holds it, and **every obvious shortcut is
wrong**. Each of these was measured on the **348 team-sides of Weeks 1-12 of
2026 that had settled at the time** before being accepted or rejected, with every scoring play of the same
window surveyed for the vocabulary. The sample size is the point, and this
repo has now been caught by it three times: a first pass used only the 10
defences someone in the league had started in Week 8, and three sources
survived it by luck; a second used 64 team-sides from Weeks 8, 11 and 12 and
still missed five cases; a third pair of rules read **576/576 on Weeks 12, 11
and 8** and then failed **17 checks** the moment Weeks 1-11 were added, with
every trap it had missed sitting in Weeks 1, 3, 5, 6 and 10. Measure on the
whole season.

| Count | Source | What was wrong with the obvious one |
|---|---|---|
| Sacks | the **opponent's** team-stat `sacksYardsLost`, whose first number is the count (`3-37` -> 3) | measured head to head over the season, the team line is right on **347 of 348** team-sides and the summed player rows on **342**. T.J. Watt's Week 12 strip-sack is the clean case: his own row reads `sacks: 0` while Denver's team line reads `3-37`, and Sleeper credited Pittsburgh with 3. The player sum agreed on all 10 of the Week 8 starters, which is why it shipped. The one case the team line loses is ESPN contradicting itself — see the gaps below |
| Interceptions | the `interceptions` group, summed | - |
| Fumble recoveries | **walk the play's own text**, tracking which side holds the ball, and credit a recovery only when the recovering side is not the side that fumbled | **347 of 348**, and nothing cheaper survives the season. The opponent's team-stat `fumblesLost`, which this replaces, reads **323**: it counts fumbles recovered on special teams, which Sleeper books as the separate `def_st_fum_rec`. Summing the team's own `fumblesRecovered` counts a player falling on his own team's fumble, which is most fumbles. ESPN's `type.text` reads **342** and "possession changed" reads **343** — see [Why a fumble recovery has to be read as a sentence](#why-a-fumble-recovery-has-to-be-read-as-a-sentence) |
| Blocked kicks | the play **type**, credited to the side that did not have the ball — **plus** the blocked conversion, which ESPN gives no play of its own | **348 of 348**. `Blocked Field Goal`, `Blocked Punt` and `Blocked Punt Touchdown` are typed plays, but a blocked **extra point** is written into the *text of the touchdown play before it*, typed `Passing Touchdown` or `Rushing Touchdown`, in two wordings: `extra point is Blocked (D.Odeyingbo)` and, once, `(Ryan Fitzgerald PAT blocked)`. Four of the 17 blocks in Weeks 1-12 are these, so the play type alone reads **344** and is 2 points low on each. `Illegal Block Above the Waist`, `Chop Block` and `Low Block` are penalties, and far more common than real blocks |
| Forced fumbles (`ff`) | the name ESPN puts after the word: `FUMBLES (B.Okereke)`, credited to the side without the ball | **439 of 448** team-sides of Weeks 1-15. `(Aborted)` is a bad snap, not a name. When the offence strips the man who just intercepted it, Sleeper books `ff_misc` and not the defence's `ff`: counting those was wrong 7 times. The nine left all read one low, because ESPN's text names no forcer - see [the misses no rule can fix](#the-misses-no-rule-can-fix) |
| Special teams (`def_st_ff`, `def_st_fum_rec`, `def_st_td`) | the same walk on kicks and punts; touchdowns from `scoringPlays` typed as a kickoff or punt return, or a blocked kick | **446, 447 and 448 of 448**. Scored only by a league that sets the keys |
| Defensive TDs | the **intersection** of a closed type list and the per-player `defensiveTouchdowns` column — `min(list, column)` | every single source fails on its own. The team-stat `defensiveTouchdowns`: **LV reads 2 having scored none**, its only non-offensive score a 95-yard kickoff return. The player column: it counts that same kickoff return, and PHI's blocked punt in Week 12, as defensive. The play's descriptions: they count a Dallas **tight end** recovering his own offence's fumble in the end zone in Week 8, typed `Fumble Return Touchdown`, which Sleeper scores for nobody's defence. The list knows what kind of score it was; the column knows a defender scored it. **Subtracting** returns from the column instead — which this repo shipped briefly — is not a 1:1 pairing: 3 of the 7 return touchdowns in Weeks 1-12 were scored by a pure returner who is in **no defensive group at all**, so the column never counted them, and a team with such a return *and* a real defensive touchdown would have had the real one silently cancelled |
| Safeties | `scoringPlays`, by type `SF` **or** a play text ending "Safety" | they are in no stat group at all - the same reason field-goal distance comes from here. The text matters: a Week 2 safety was typed `Pass Incompletion` with no abbreviation, its play text reading simply "Team Safety". Missing it also overcharged the opponent by 2 |
| Points allowed | the opponent's score, **minus 6 per defensive touchdown and 2 per safety, and nothing else** | the raw score disagreed on 5 of the first 64 team-sides measured. The subtraction is narrower than it looks: the conversion kick after a defensive touchdown still counts against the defence, so Denver read 15 against Pittsburgh's 27 rather than 13, and a special-teams return touchdown is charged in full - the Jets ate all 38 of Las Vegas's Week 8 points, Dylan Laube's 95-yard kickoff return among them. If the deductions ever exceed the score the code **warns and charges the raw score**: clamping to 0 would hand out `pts_allow_0`, worth +10 and the largest single item on the board |
| Yards allowed | the opponent's `totalYards` | only scored by leagues that set the `yds_allow_*` keys; an absent key contributes nothing rather than falling back to a guess |

### Both descriptions of a scoring play, because ESPN mislabels each

A scoring play carries a `type` (an abbreviation and a text) and its own `text`
sentence. Surveyed over every scoring play of Weeks 1-12, **each of the type
fields is wrong somewhere, and differently**:

| Field | How it lies | Evidence |
|---|---|---|
| `type.abbreviation` | not a touchdown test | a genuine defensive touchdown can be `SFOP` (`Sack Opp Fumble Recovery`, 5 of them), and on **three plays it is absent entirely** |
| `type.text` | sometimes simply false | `Fumble Recovery (Own)` appeared twice and meant two different things — a plain **passing** touchdown in Week 3 ("Eric Saubert 13 Yd pass from Sam Darnold") and an **interception return** touchdown in Week 9 ("Jaden Dugger 35 Yd Interception Return"). A Week 2 safety was typed `Pass Incompletion` |
| `text` | right every time one of the others was wrong | which is why it is matched **as well**, never instead |
| `awayScore` / `homeScore` | cannot be mislabelled | so a play's point value is derived from the running score, and that is what decides "was this a touchdown" |

With all of that, **every count a defence has agrees with Sleeper across Weeks
1-12** - **3,128 of 3,132 checks exact over the 348 team-sides settled when
the rules were fitted, and 3,218 of 3,222 when re-run on 2026-12-03 over the
358 settled by then**. The denominator grows as games settle, so the number to
hold the rules to is the four misses, not the ratio. The four misses
are two team-sides, and both are upstream rather than a count in the table:
Sleeper booking one muffed punt twice, and ESPN contradicting its own sack
numbers. See [the two that are left](#the-two-that-are-left). Defensive
touchdowns, safeties, points allowed and blocked kicks are **348/348**.

The 26 games that carry every trap are frozen as fixtures in
`tools/defence-fixtures.mjs`, each paired with the counts Sleeper's own weekly
stats file awarded, and asserted by `tools/defence-test.mjs` in CI (568
checks). Every source was mutation-tested: 18 mutations, 16 of which the suite
catches. The two it does not are provably equivalent — they reset bookkeeping
whose only observable effect needs a play carrying one fumble and two
recoveries, which cannot happen. Four of the traps no real game in Weeks 1-12
discriminates (a fumble after a blocked kick, the `ARZ` and `CLV` gamebook
codes, an unknown code, and a payload with no abbreviations) are asserted
against synthetic payloads built from the exact wording ESPN uses.

### Why a fumble recovery has to be read as a sentence

Every cheaper source fails, and each fails in a way that reads perfectly fine
on screen. The one that forces the whole approach: **a play can carry more than
one fumble, and ESPN types the whole play from the last of them.** Houston in
Week 3 took the ball off a sacked Daniel Jones and then fumbled it straight
back to itself; the play is typed `Fumble Recovery (Own)` and the recovery
Sleeper credits is the one in the middle of the text. So trusting the type
loses a real takeaway, and vetoing the type loses it too.

Possession is no better. It changes on a punt and after an interception **by
design**, so Detroit recovering its own punt-return fumble in Week 5 looked
like a Detroit takeaway, and Las Vegas recovering its own interceptor's fumble
in Week 3 added a fourth recovery to its three. And `end.team.id` is sometimes
simply wrong: in Week 10 it says the Rams on a fumble whose own text reads
`recovered by ARZ-T.McBride`, Arizona recovering its own ball.

Three things the walk has to honour or it counts plays that never happened:

- **`- No Play`.** A penalty enforced that way wipes the play out, recovery
  included. Denver in Week 2 and Dallas in Week 7 each had one; Sleeper credits
  neither.
- **`the play was REVERSED.`** Text after the marker replaces everything before
  it. The slice has to land **past** the marker, not on it — landing on it
  leaves the sentence starting "was REVERSED.J.Scott punts", so a reversed punt
  return stops looking like a punt and gets counted as a defensive takeaway.
- **A play whose text opens with a kick is special teams** whatever ESPN typed
  it, because Sleeper books those as `def_st_fum_rec`.

And the recovering team is named in the text with the **gamebook's** own codes,
which are a third vocabulary: six of them match no ESPN abbreviation — `CLV`,
`ARZ`, `BLT`, `HST`, `WAS`, and **`LA`** for the Rams. `LA` alone was worth two
team-sides. Without both sides' codes resolvable the count reads `null`, never
0, because a silent 0 is an ordinary-looking number nobody would question.

`tools/defence-fixtures-gen.mjs` rebuilds that file from the live endpoints, so
the only frozen real data in the repo has a way back. It reproduces the
committed fixtures exactly - every payload byte-identical, every Sleeper count
unchanged - which is the test of a generator worth having. It deliberately
emits more than today's `teamDefence()` reads: all eight keys a defence scores
on, and with `--drives` the play-by-play reduced to `type.text`,
`start.team.id`, `end.team.id` and the play's own text. Two fixture files each
reduced to the fields their own version of the code happened to read cannot be
merged, only regenerated, which is a cost paid once already.

Only settled weeks mean anything. Sleeper was still correcting a Week 12 sack
number between two audit runs minutes apart, which is why the headline
measurement stops at Week 11.

The bug that prompted the re-measurement: Game Zone showed **21** for the
Pittsburgh defence in Week 12 where Sleeper showed **28**. There were three
independent causes, two of which happened to sum to the seven points reported -
a sack missing (-1), a defensive touchdown missing (-6), and points allowed
reading 5 instead of 3, which cost nothing only because both fall in the same
1-6 tier.

The rows are keyed by team abbreviation, which is not a convenience: that is
already Sleeper's own player id for a D/ST, so a defence needs no bridge entry
and Diagnostics checks it against Sleeper exactly the way it checks a receiver.
Every leaders category other than fantasy points and touchdowns reads a
skill-position stat line, so a defence scores 0 there and drops off those boards
on its own.

### The two that are left

The blocked-kick and fumble-recovery gaps that used to be here are closed, and
both counts are now asserted against Sleeper rather than excluded. Two
disagreements remain over Weeks 1-12, and **neither is a missing source** -
both are upstream, and together they are the audit's 4 failures.

- **One fumble recovery Sleeper itself counted twice.** Chicago's only Week 1
  recovery was a muffed punt - `Ji.Horn MUFFS catch, RECOVERED by CHI-K.Davis`
  - and Sleeper booked that single event under **both** `fum_rec` and
  `def_st_fum_rec`. Every other team-side in Weeks 1-12 keeps special-teams
  recoveries out of `fum_rec`: a dozen of them read `def_st_fum_rec` 1 with
  `fum_rec` 0. Counting the muff would break all of those to fix this one, so
  it is left alone deliberately - 1 low for Chicago in Week 1 and nowhere else.
  `defence-test.mjs` asserts it **both ways round**, so if Sleeper ever
  corrects the row the test fails and says so rather than quietly agreeing.
- **One sack disagreement that is ESPN contradicting itself.** In Week 2 its
  Atlanta team line read `3-16` while its own Atlanta player rows summed to 2,
  and Sleeper credited Carolina with 2. Nothing in either field distinguishes
  this from the Watt case, where the team line was the right one. The team line
  stays, on the 347-of-348 evidence above.

#### The misses no rule can fix

A league can also score forced fumbles and special teams, which the full-PPR
defaults do not. Until 2026-12-25 the Leaders board left all four keys out, so
in a league scoring `ff` a defence read a point low per forced fumble. They
are counted now, and 12 of 1,792 checks over the 448 team-sides of Weeks 1-15
still miss, **every one of them low**: nine `ff`, two `def_st_ff` and one
`def_st_fum_rec`. In each, Sleeper credits a fumble whose ESPN text names no
forcer, or that the play-by-play does not describe at all. For a league that
scores `ff`, the DEF board says so in a note.

`tools/forced-fumbles-test.mjs` holds every one of those team-sides offline and
pins the misses by name, so a rule that adds one or fixes one fails the test.
`tools/forced-fumbles-fixtures-gen.mjs` rebuilds the data. The live audit
prints the four as rates and fails under 95%. `blk_kick_ret_td` is still not
counted: no Sleeper defence row carried it in Weeks 1-15.

Cosmetic and known: `yds_allow` can differ from Sleeper's by a single yard (2
team-sides in Week 12). This league sets no `yds_allow_*` key, so it scores
nothing.

**Return touchdowns, by contrast, are now settled.** A kick-, punt- or
blocked-punt-return touchdown is *not* credited to the D/ST as a defensive
score, and the opposing defence *is* charged its full seven points - measured on
all seven of the season's return touchdowns and asserted in both directions.
The one case still unsettled is a fumble on a kick or punt **recovered in the
end zone**: it is typed `Fumble Return Touchdown` with no special-teams word
and the recoverer is normally a defender, so both sources agree and both would
be wrong against Sleeper's `def_st_td`. None has occurred in Weeks 1-12.

Points come from **box-score aggregates, not play text**. A box score is already
reconciled: yards, receptions and touchdowns are single numbers, so mapping them
to scoring settings is arithmetic. Parsing the same information out of play
narrative means re-deriving totals that ESPN has already totalled, and getting
stat corrections wrong.

**Field-goal distance is the one thing a box score cannot give.** It reports
makes and attempts; most leagues, including this one, pay 3 points for a 25-yard
kick and 5 for a 52-yard one. The first implementation read distances out of the
play feed, where kicks read `N.Folk 31 yard field goal is GOOD` and carry a
participant tagged `kicker`. That was wrong, and the validation check caught it:
Evan McPherson scored 4 against Sleeper's 13. The feed only held a rolling tail
of each game, so any kick made before the page loaded was simply not in it.

The feed now pulls each game whole (see [The day's plays](#the-days-plays)), but
the fix stands on its own terms: distances come from `summary.scoringPlays`,
which covers the whole game, arrives in a payload already being fetched for box
scores, and does not depend on the play log being complete. Its field-goal entries carry
no athlete ID, so the kicker is matched by name against the team's kicking rows.
Misses need no distance at all, since `fgmiss` is flat: attempts minus makes is
exact.

**The scoring is checked, not assumed.** Settings → Diagnostics compares every
computed total against Sleeper's own number for that player, split by game
state:

```
scoring check vs Sleeper
  final games: 17/17 exact
  live games: 49/57 exact
```

Finished games are the real test, and they are what caught the last scoring
bug: on a finished slate the board read **132 of 134**, with both misses exactly
2.00 low and both quarterbacks. See [Two-point conversions](#two-point-conversions).
It now reads **134 of 134**.

In a live game the two sources are sampled seconds apart, so a player who just
gained yards reads higher here until Sleeper catches up.

A live gap is one play wide, which is not the same as small: a 60-yard catch
is seven points in PPR. Caught in the act during Week 9 — Denzel Boston read
10.1 here against Sleeper's 3.1, a 60-yard reception Sleeper had not credited
yet, and twenty seconds later Sleeper read 10.0. That is what sampling lag
looks like. A scoring bug would be a consistent offset that survived the
whistle, and none does.

Where no league is connected the board falls back to full-PPR defaults, so it
still shows something sensible.

## The fantasy layer

The app pulls a lot of fantasy data. For a long time it showed almost none of
it: 173 league players' live points and both full lineups sat in memory behind
two totals in the header.

**My Team** is the panel's default tab once a league is connected. It lists your
starters in Sleeper's own lineup order, each with live points and the state of
the game they are in — `Q3 9:51`, `Final`, or a kickoff time — plus the count
that matters most on a Sunday afternoon:

```
KEAGS POWDER PLAYBOOK                          75.2
2 yet to play
QB    Josh Allen        BUF @ MIN · 8:15 PM      0.0
RB    Devin Singletary  NYG @ PHI · Q3 10:47     3.2
WR    Ja'Marr Chase     CIN @ ATL · Final       31.5
...
```

Your opponent's lineup is listed underneath, which is the half of the matchup
the header never showed. Team defences resolve too: a Sleeper `DEF` slot is a
team abbreviation rather than a player, so it is matched to a game directly.

**Following a player** narrows the feed to one athlete across every game. Click
any row — a lineup slot, a leaders entry, a box-score line — and the feed shows
only their plays, matched on ESPN's `participants` rather than by searching the
text. A chip names who is being followed and clears it; a filter that silently
empties the feed with no visible cause is indistinguishable from a broken app.

**The game rail carries fantasy markers**: `★ 2` for your starters in a game,
`◆ 3` for your opponent's. The rail is the surface you scan to decide where to
look, and without these it said nothing about your team.

### gridiron's moves on the header button

The header's gridiron button opens gridiron's decision board. With Settings ->
"gridiron's board" on, it also reads gridiron's small public feed
(`kejjeh.github.io/gridiron/gamezone.json`, same origin as this page, every
15 minutes) and carries a badge: how many moves the board marks as needed this
week, or `IR` when a player in the IR slot will freeze the lineup (gridiron
ADR-0002). Hover or long-press for the titles.

What it counts is gridiron's own verdict, never recomputed here: an
`ACTIONABLE` move whose urgency is `NOW`, `TODAY`, `THIS WEEK` or `UNKNOWN`
(an empty slot). Optional swaps (`INFO`), claims that depend on a player still
being free (`CONDITIONAL`) are left off the count and named as "N more on the
board". Moves gridiron is holding back because its inputs are too old are never
counted either, but the tooltip says so, and with nothing else to count the
badge is a grey "?": an empty button would read as "no moves".

It is off by default because the feed carries no league id: the page cannot
tell whether the board is for the league connected here. It also fails loud:
- a board built for another week than the one shown carries no count;
- a board older than 12 hours (`STALE_HOURS`, the owner's call) is greyed and
  the tooltip says how old it is;
- a feed with an unknown schema or a missing list shows no badge, and the
  tooltip says it could not be read, never that there is nothing to do.

**Its alerts reach the phone too.** With phone alerts on, Settings ->
"gridiron alerts" sends each new alert gridiron logs on its public Alerts
issue to this phone as a push, within about five minutes. The issue stays
the record of what was sent: the Worker pushes a comment once, only one
written by gridiron's own job, and never replays the history.
`worker/README.md`, "gridiron's alerts on this push".

`tools/gridiron-feed-test.mjs` pins all of that offline;
`tools/upstream-check.mjs` reads the live feed so a schema change on
gridiron's side turns the daily drift check red.

## League history

A **History** tab sits in the stats panel once a league is connected. It walks
Sleeper's `previous_league_id` chain back through every past season of the
league and shows three views:

- **Records**: seasons, W-L(-T), win percentage, regular-season points for and
  titles per manager, all time.
- **Head-to-head**: a grid of every manager against every other, from every
  regular-season game and every winners-bracket game. A cell is the row's
  record against the column; on a desktop, hovering it shows the points each
  way and how many of the games were playoff games.
- **Champions**: each season's champion and runner-up.

Only finished seasons are counted. The season in progress has its own tabs.
Once it ends, the connected league counts as the newest finished season
straight away, without waiting for the league to renew.
The logic is `js/history.js` and the tab is `js/history-ui.js`.

### A manager is a Sleeper account, not a team or a roster

Measured on 2026-11-30 across 20 finished seasons in 8 public league chains
(never this league):

| Candidate key | What happened between consecutive seasons |
|---|---|
| team name | changed for **129 of 229** returning managers |
| `roster_id` | moved for the same manager in **2 of 229** pairs, and was held by a **different** owner in **14 of 241** |
| `user_id` | the identity itself. Every roster owner was in its league's user list (0 missing) |

A `roster_id` join fails both ways: it splits one manager in two, and it hands
one person's seasons to someone else. So results are filed under the roster's
`owner_id`. A roster with no owner (1 in 28 seasons) gets a key made from its
league and roster number, which no person can share. It shows as "Unowned
roster N (year)" with a *no owner* tag. A manager who is not in the current
league is still listed, with a *left* tag. Neither is ever merged into someone
else.

### Where each number comes from

- **Wins, losses, ties and points for** are the roster's own `settings`, that
  is, Sleeper's final standings. Rebuilt from the regular-season matchups they
  agree on W/L/T for **244 of 244** team-seasons, median leagues included.
  Points for agree on 242 of 244, so Sleeper's own figure is used.
  `tools/history-audit.mjs` repeats the W/L check live.
- **Champion and runner-up** are the winner and loser of the winners-bracket
  game with `p === 1`. That agreed with the league's own
  `metadata.latest_league_winner_roster_id` on **20 of 20** seasons. If they
  ever disagree, the tab says so.
- **Head-to-head** pairs the regular season by `matchup_id`. For the playoffs
  the bracket says who met whom, and the weeks' matchups give the score. Round
  `r` is played in week `playoff_week_start + r - 1`. With
  `playoff_round_type: 1` the final spans that week and the next, and the two
  are summed. All 154 bracket games measured paired up this way. The
  bracket's winner decides a playoff game, so a tie on points goes to the team
  Sleeper advanced (the higher seed). A tied regular-season game is a tie. Round type 2
  (every round two weeks) was not seen, so those playoff games are left out
  with a note instead of guessed. Losers-bracket games are not counted.
- A median league's extra game each week is against no manager, so it is in
  the standings and not in the grid.

Anything that cannot be paired, such as a matchup with three rosters, a score
that is not a number, or a missing week, is left out and counted in a note
under the tab. A user who owns two rosters in one season, or a roster with no
wins or losses, stops that season with an error. A season that fails to load
stops the walk, because the link to the season before it lives in the one that
failed. Nothing that failed is cached, and neither is a season that loaded
with a note: an empty week may be a transient fault, and a year is too long to
keep one. A **Retry** button appears after a failure.

### What it costs

About **21 calls and 44 KB gzipped per finished season** (138 KB raw):
`/league/{id}`, `/rosters`, `/users`, `/winners_bracket`, and `/matchups/{w}`
for every regular and playoff week. Measured over the same 20 seasons: 428
calls, 883 KB gzipped. A five-season league costs about 220 KB the first time
the tab opens. It loads only then, never at boot.

A finished season never changes, so each one is reduced to about **11 KB**
(teams, games, champion, notes) and kept in `localStorage` for a year under
`hist:v1:<league_id>`. Every later open costs no request. The raw payloads are
never stored.

### Known limits

- A roster whose ownership changed mid-season is credited entirely to its
  owner at the season's end. Sleeper keeps only the final `owner_id`.
- Co-owners are not credited. The roster's results go to its primary owner.
  A manager who is now a co-owner in the league is not tagged *left*.
- A manager is named by their current display name if they are still in the
  league, and otherwise by the name in their most recent season.

## Weekly recap

The **Recap** mode of the player view (`t`, then Recap) writes up one finished
week of the connected league the way a commissioner would post it: top and
low score, the biggest blowout and the closest game, the luckiest win and the
unluckiest loss against the week's median, the worst bench call, the starter
who beat his projection by the most and the one who fell furthest short, every
result with a line of series history where there is one ("4th straight win
over...", "first win over... since 2024"), and the playoff picture.
**Copy as text** puts a plain-text version on the clipboard for a group chat;
**Copy link** gives `?recap=<week>`, which opens the recap directly for anyone
with the league connected. A week that is not finished yet says so and shows
the newest one that is.

Nothing in it is a new number. Scores, margins and the median are Sleeper's
matchup `points`. The bench call is the Bench tool's own `benchWeek()`, the
projection items are the Proj mode's `projacc.pairs()` over that week's
starters, the series notes read the History tab's games (managers matched by
`user_id`), and the playoff line is the Playoffs tab's simulation, unchanged.
The view fetches nothing of its own; it reads what those views load and says
which item is still waiting.

### The recap push

Opt-in in Settings (**Weekly recap**, once phone alerts are on): one push on
Tuesday or Wednesday after Sleeper books the week - your result and the top
score, from Sleeper's matchup points - and a tap opens this view on that
week. The Worker looks every 30 minutes on those two days only; the week is
the newest `last_scored_leg`, the same booked-week rule the playoff line uses.
Both rules live in `js/recapweek.js`, which the page and the Worker share.
Details and costs: `worker/README.md`, "Weekly recap push".

### Edges, each decided and tested (`tools/recap-test.mjs`)

| Case | What the recap does |
|---|---|
| A team has no score yet | The whole week is skipped, naming the team, as Luck does |
| Two teams on the same score, margin or gap | Both named, never broken |
| A tied game | No winner; it can be the closest game (margin 0), never a lucky win or unlucky loss, and it breaks a series streak |
| A bye (no `matchup_id`: playoff weeks, odd leagues) | Listed; not ranked for top or low score |
| A score exactly on the median | Neither lucky nor unlucky - strictly below or above only |
| A median league (`league_average_match`) | Names who went 2-0 and 0-2, and marks a lucky win or unlucky loss as 1-1 (regular season only; the median can be a half cent and is never rounded) |
| A roster `benchWeek()` flags (stats vs Sleeper's points) | Left out of the bench call and named |
| Everyone started their best lineup | Says so, rather than crowning a 0.00 |
| A starter with no projection row | Counted and not judged |
| An older week | No playoff line: the odds are built from today's record, so only the newest booked week gets one |

The median is the midpoint of the two middle scores, the rule Sleeper books
the median game with (`playoffs.medianOf`). On a public median league's week
12 the recap's 2-0 and 0-2 lists matched the wins Sleeper booked, 5 and 5
teams exactly. On a public 12-team league with eight finished seasons, the
live view and the offline fixture built from the same week read the same,
item for item, and two series notes were checked by hand against the raw
meetings.

## The day's plays

Each game's play log is pulled **whole once, then tailed**. The tail alone is a
rolling window, so a game that kicked off before the page loaded contributed
only its last few plays: scrolling back through the day found nothing, and
anything derived from play text silently lost its history.

Measured on the Week 9 slate: the tail-only feed held **260 plays**, the full
pull holds **1,157**. Steady-state cost is unchanged — over 25 seconds of
polling, 14 tail requests and zero full pulls, since a game is only ever pulled
whole once. The one-time cost is about 37 KB gzipped per game.

Finished games are pulled too, so the morning slate is still in the feed when
you open the page in the evening.

### Which plays mattered

A play is tiered `score`, `key`, `note` or `log`, and the tier drives the
card's colour and weight. The first four rules are obvious — scoring plays,
turnovers, your starters, admin lines — and between them they cannot see a
fourth-down stop, a missed field goal, or a sack on third and goal. Those
decide games and look like nothing in a box score.

**Win probability is the fifth rule.** The `summary` payload the box-score
poll already fetches carries a `winprobability` array, one entry per play, and
its `playId` joins straight onto the play feed's own ids — measured **2,604 of
2,604** across a full Week 8 slate, which is the opposite of the `espn_id`
story below. A play that moves win probability by five points or more is
promoted to `key` and tagged with the number.

Measured over those 2,604 plays:

| | count | share |
|---|---|---|
| scoring plays | 120 | 5% |
| turnovers | 40 | 2% |
| **leverage only** (neither of the above) | **148** | **6%** |

So the rule roughly doubles the set of genuinely significant plays, entirely
from plays nothing else in `tierOf()` could reach. By type, the 148 are 64
receptions, 38 runs, 16 incompletions, 10 penalties, 10 sacks and **5 missed
field goals** — a missed kick being exactly the play a box score cannot see.

**Kickoffs are excluded,** which is why 148 and not 160. ESPN's entry for a
scoring play carries the number from *before* the score, so the jump lands on
whatever comes next, and what comes next is the kickoff: 12 of the first 160
were kickoffs, one a touchback wearing a 46% tag. The test is anchored
(`/^kickoff$/i`), so a *Kickoff Return Touchdown* still qualifies — one in
this slate swung 17%. Punts keep the rule too.

The **Big plays** filter shows `score` and `key`. The first cut was "anything
that is not the log tier", which measured 1,233 of 2,604 — 47%, which is not a
filter. The `note` tier is broad on purpose (every red-zone snap, every 20-yard
gain, every flag) and belongs in the feed's colour rather than behind a chip.
Score plus key is 496, or 19% of the slate; on a single game it is **18 plays
out of 172**, against 8 for Scoring alone.

### What a play did to your matchup

A card a starter of either side is on can carry a second tag, **+11% to win**
or **−9% to win**: how far your *fantasy* matchup's win chance moved because
of it. The `14% SWING` tag beside it is ESPN's number for the NFL game; this
one is yours. The **Turning points** chip (`6`) keeps the cards that moved it
5 points or more, either way. Five is the same bar as an ESPN game swing, and
it is the owner's call rather than a fitted number (`TURNING_MIN` in
`js/playswing.js`).

Nothing here computes a fantasy point or parses play text. The header already
recomputes P(win) on every Sleeper matchups poll (every 25 seconds while
games are live), so each pair of consecutive polls is a **window**:

- **Only the points count.** P also moves with nothing scored, because a lead
  is worth more with less time left, and when projections are refetched. Each
  poll also recomputes P with the *previous* totals under the *current* clock
  and projections; the difference between the two is what the points did, and
  only that goes on a play.
- **It goes to the plays of the starters whose own Sleeper points moved**, with
  an ESPN wallclock inside the window. A starter whose number did not move (an
  incompletion, a no-gain run) gets nothing. If a mover has no play inside the
  window, Sleeper counted it a poll late, and his unclaimed plays in the two
  minutes before are used. Each play is claimed once.
- **A play one poll back shares.** A mover's play from the previous window
  that no window claimed is either one that scored nothing or one Sleeper
  counted late; the numbers cannot tell which, so it shares the window with
  his newer play rather than losing to it.
- **A mover with no play makes the window shared too.** A defence's points
  move on a sack or a points-allowed band with no play of its own, so the
  play beside it is not the whole story and reads *(shared)*.
- **A window is never split.** When two plays share one, each card carries
  the whole change, tagged *(shared)*, and the tooltip says how many. Sleeper's
  totals cannot tell them apart, and splitting by yards would be parsing play
  text for points.
- **Fail loud.** If the movers' points do not add up to the change in
  Sleeper's totals, the window labels nothing and the console says so.
  Pre-game readings, a lineup change between polls and a gap over three
  minutes (a sleeping tab) make no window at all.

How often a window holds exactly one play, measured on the whole of week 12
of 2026 (16 games, 2,955 plays) against the starters of two public 10-team
leagues, ten matchups, polls replayed at every phase:

| Poll | Windows with a starter's play | Exactly one play | One starter |
|---|---|---|---|
| 25 s (live) | 2,680 | **96.7%** | 93.9% |
| 60 s (idle, or a throttled tab) | 2,296 | **81.2%** | 88.6% |

With the one-window lookback, counting a mover as a starter with any play
other than an incompletion or a penalty (an approximation, for the
measurement only), the windows with a mover that have exactly one candidate
play are **95.9%** at 25 seconds (97.6% without the lookback) and **75.4%**
at 60 seconds (81.0%). How often a defence moves with no play beside another
starter's play was not measured.

That assumes Sleeper moves a player's number once per play. If it batches its
updates, windows are coarser and more of them read *(shared)*; that has not
been measured, because no game was live when this was built. Windows exist only
for polls the page saw, so a play from before the page was opened, or from a
finished week, carries no tag. They are kept per league, roster and week under
`wpSwing:...` for ten days, so a reload keeps the labels already earned; the
first poll after a load is a baseline.

### What you missed

Leaving the tab is the signal that you stopped watching. Coming back draws a
rule across the feed at the last play you saw, with a sticky chip that jumps
to it.

The count comes from the rendered list, not from `state.plays`. Those are
different numbers — one holds every play of every game, the other only what
the filters let through — and the first version said "30 plays" above 21
cards, which reads as a bug. Counting the cards above the line cannot disagree
with the line, whatever the filters are doing.

### Drives

The same `summary` payload carries `drives`, which is how the game actually
went in 25 lines rather than 197. The panel's game tab lists them newest
first, scoring drives highlighted. ESPN writes the `8 plays, 56 yards, 3:33`
description itself, so it is printed rather than rebuilt from parts that could
disagree with it.

### Keyboard

The filter chips are numbered left to right, so the order on screen is the
order on the keyboard and there is nothing to learn.

| Key | |
|---|---|
| `1`–`6` | All · Big plays · Scoring · Red zone · Mine · Turning points |
| `j` / `k` | next / previous game in the rail |
| `g` | back to the whole slate |
| `p` | show or hide the stats panel |
| `t` | the season player table, and back |
| `[` / `]` | previous / next week |
| `Esc` | dismiss the panel while it overlays the feed |

Nothing fires while a field has focus or a dialog is open. `t`, `[` and `]`
work from either view; everything else steers the feed, which the table is not.

## Phones

The desktop layout is three columns. A phone gets one at a time, switched from
a bottom bar within thumb reach rather than a menu at the top of a tall screen:
**Games · Feed · Stats**. Tapping a game in Games filters the feed and moves
there, because that is what you tapped it for.

What the phone layout had to fix:

- **The breakpoint never applied.** `body.panel-closed main` is a desktop rule
  outside any media query, and it outranks a bare `main` inside one. Below
  820px the phone kept a 220px rail and a **155px feed**, which is why play
  text wrapped seven lines deep. Specificity, not the breakpoint, was the bug.
- **Chrome ate the screen.** Header plus the wrapped chip block came to 251px
  of 812 — 31% before a single play. Now 84px and one scrolling chip row; the
  feed gets 74% of the screen.
- **Held sideways**, a phone has 375px of height and the stacked header plus
  bottom bar took 40% of it. A short-viewport rule drops the brand, puts the
  score inline and shrinks the bar to recover it.
- The segmented filter is **moved** into the chip row rather than hidden.
  Dropping Scoring / Red zone / Mine on the device with the least screen would
  remove the feed's most useful controls exactly where they matter most.
- Phones keep **150 feed cards** rather than 400. The whole day stays in memory
  for filtering and stats; it is the DOM that is capped.

Between the phone breakpoint and 1180px the three columns stop fitting, so the
stats panel becomes an overlay and starts closed. That default was read as the
panel *vanishing*, for two reasons worth recording: the open state was never
persisted, so every reload shut it again whatever you had chosen, and the
header toggle carried no pressed state, which left a closed panel
indistinguishable from an app with no stats panel. The choice is now stored
(`gamezone:panelOpen`) and only the first visit gets the width default; the
button lights the same way a pressed chip does; and Escape dismisses the panel
while it is overlaying something. That Escape handler runs in the **capture**
phase on purpose — `main.js` also listens on `document` to dismiss its dialogs,
and in the bubble phase one Escape closed the settings dialog *and* the panel,
because the dialog was already hidden by the time the panel's check ran.

A phone is identified by shape, not width alone:

```css
@media (max-width: 700px), (max-height: 500px) and (max-width: 900px)
```

A narrow screen, or a short one that is not a desktop — which is how a phone
held sideways (812×375) reads. An iPad portrait (768×1024) is neither, so it
keeps the rail beside the feed with the stats panel overlaying. The same query
string lives in `main.js`; the two must stay identical.

Also handled: `env(safe-area-inset-*)` around the notch and home indicator,
16px on the one text input so Safari does not zoom the page and never zoom
back, `-webkit-text-size-adjust` so landscape does not inflate type, 38px
minimum on anything tappable, and dialogs that fill the screen instead of
floating in it.

## Bets

A bet tracker that reads the same box scores the leaders board does, so a leg
is scored off the actual stat line rather than off text in the feed. Paste a
slip, or type one in; each leg shows what it needs and how close it is.

```
2-leg parlay · FanDuel · +310                       ALL HIT
$20.00 → $82.00   2/2 legs
  ✓ CeeDee Lamb over 120.5 receiving yards   195 / 120.5 yds
  ✓ Chris Olave 5+ receptions                      6 / 5 rec
```

### Syncing from FanDuel and DraftKings is not possible

Neither book exposes a user's bets. There is no public API, no developer
programme, and no OAuth for account data — what the odds vendors sell is lines,
not anybody's bet history. The only route to a real sync would be driving the
books' internal endpoints with your login, which means handling sportsbook
credentials and breaking their terms, so this does not do that.

What it does instead is read a **pasted slip**. No credentials, nothing to
breach, and once the parser knows the shape it is about as quick. Every parsed
leg is shown for review before anything is saved, and anything it could not
read is listed rather than silently dropped.

The parser handles what both books write: `Over 39.5 Receiving Yards`, the
`40+` alt-line form, `Anytime Touchdown Scorer`, combined markets like
`Rushing + Receiving Yards`, `Tackles + Assists`, totals, and a bare
`Bengals -3.5`. Clipboard formats differ by app version, so if a slip of yours
does not parse, the fix is to paste it into an issue — the patterns live in one
table in `bets-core.js`.

### What it can track

Everything ESPN's box score carries, which is more than it sounds:

| | |
|---|---|
| Passing | yards, TDs, completions, attempts, interceptions, sacks taken |
| Rushing | yards, carries, TDs, longest rush |
| Receiving | yards, receptions, TDs, longest reception, targets |
| Combined | rush + rec yards, pass + rush yards |
| Scoring | anytime touchdown |
| Defence | tackles, solo tackles, sacks, TFL, passes defended, interceptions |
| Kicking | kicking points, field goals made, longest field goal |
| Returns | return yards |
| Game | spread, moneyline, game total, team total |

Two details that are easy to get wrong and are tested:

- **`40+` and `over 39.5` are not the same comparison.** The first means *at
  least* 40, the second means *more than* 39.5. They agree on integers and
  disagree on a whole-number line, so which one was meant is stored per leg.
- **An over can settle live; an under cannot.** Yards only go up, so clearing
  the line is decisive the moment it happens, while staying under is only known
  at the whistle. An under that has already been passed is marked dead rather
  than "at risk" — it is not coming back.

A parlay is alive only while every leg is, which is the whole reason to track
one: a dead leg kills it however well the rest are doing.

### A decided bet stops being recomputed

Settlement used to be derived fresh on every render, from the **current**
scoreboard. That quietly destroyed the history. A leg resolves through
`gameFor`, which looks the event up in `state.games`; once the week rolls over
the event is no longer there, so the leg reads `unknown` — a state that is
neither "dead" nor "done" — and the bet falls through to **open**. A bet won in
Week 8 read as still running in Week 10, forever, and the money summary went
with it: the stake went back to counting as live exposure instead of a
settled return.

So the moment a bet is decided *and* the games it depends on are over, the
settlement is written onto the record and read back from there. The rules:

- **Final means final.** An under already past its line is arithmetically dead
  and the books would settle it, but ESPN revises stat lines during a game and
  a wrong freeze is permanent — so it waits for the whistle.
- **One dead leg in a finished game freezes the whole bet**, whatever the other
  legs say, because a parlay cannot recover. A *win* needs every game home.
- **An unmatched leg never freezes.** With no player or no game there is
  nothing to be sure about. That holds when the slip's team hint finds a game:
  the leg used to read the unmatched name as 0 and freeze as a loss.
- **A player leg waits for the final box score, not just the whistle.** The
  scoreboard is read every 6 s and the box score every 30, so for up to half a
  minute a finished game sits beside its last live numbers, and a render in
  that gap froze a last-drive catch out of the bet for good. A leg is final
  only when its box score was asked for after the game ended (`box.final`);
  until then it reads as still open, and the page keeps asking until one read
  succeeds.
- A frozen bet is dropped from the athletes the poller watches: it has nothing
  left to learn.

It is a snapshot of the progress the card already draws, not a second source of
truth — the legs themselves are untouched. The logic lives in `bets-core.js`
with the rest of the settlement maths, so the push Worker and the page can
never disagree about it, and 25 of the suite's cases cover it.

### Alerts

Bet alerts ride the box-score poll, since that is where the numbers move. A leg
hitting or busting chimes and notifies; a leg crossing 90% of its line notifies
once, not on every carry. A six-leg parlay ticking at once is one buzz, not six.

**A box score that was not read is never a 0.** The Worker reads summaries only
for the games it needs, so when a game ended while others were live, its
players had no stats, read as 0, and a leg that had already hit was pushed as
"Bet leg busted · 0 / 49.5 yds". A summary that failed for one minute did the
same more quietly: the leg fell to 0, then "hit" again. Now a leg with no box
score behind it keeps its last number and says nothing, and each finished game
a player leg depends on is read once more after the whistle, so a line cleared
on the last drive is still announced. One gap is left as it was: a tick with no
game live reads nothing, so the last game of a slate gets its final read on
the next live tick. `tools/bets-final-test.mjs` pins all of this, on the page's
code and the Worker's.

Adding a bet mid-game never announces the yards that player already had — the
baseline is taken when the bet appears, not from zero.

## Phone alerts, and what iOS actually allows

The app is installable: `manifest.json`, a service worker, and an
`apple-touch-icon`, so Share → Add to Home Screen gives a real icon and a
full-screen app with an offline shell.

Notifications are the harder half, and the constraint is worth stating plainly:

- iOS delivers web push **only to a Home Screen web app**, from iOS 16.4. A
  Safari tab gets nothing.
- Web Push is **server-initiated by definition** — something must hold a VAPID
  private key and send to `*.push.apple.com`. A static host cannot.
- iOS supports **neither Background Sync nor Periodic Background Sync**, so an
  installed web app cannot wake itself to check either.

So GitHub Pages alone can never push. `worker/` is the answer: a Cloudflare
Worker on a one-minute cron that polls ESPN, evaluates bets with the same
`bets-core.js`, and sends. Free plan, about 16 subrequests a run against a
ceiling of 50. Setup is in [`worker/README.md`](worker/README.md). Until it is
deployed, the toggle stays off and says why rather than pretending.

The push carries **no payload**: encrypting one needs ECDH, HKDF and AES-GCM in
the sender, and gets silently dropped when wrong. An empty push needs only the
VAPID signature, and `sw.js` fetches the message. The signature is generated and
verified against its own public key in `tools/worker-live.mjs`.

The service worker is **network-first for same-origin**. A cache-first shell
would load faster, but this project lost time twice to a browser serving a stale
ES module while the file on disk was correct, so the cache is a fallback for
being offline rather than a shortcut when online.

## The iPhone lock screen

`ios/gamezone-widget.js` is a [Scriptable](https://scriptable.app) script that
puts the matchup on the lock or home screen. Scriptable runs JavaScript as a
real WidgetKit widget, so this needs no Mac, no Xcode and no Apple Developer
account. Setup is in [`ios/README.md`](ios/README.md).

It is deliberately **not** a play feed. Apple's WidgetKit documentation gives a
frequently viewed widget 40 to 70 refreshes a day — roughly every 15 to 60
minutes — and requires timeline entries about five minutes apart. The budget is
the system's. A widget showing "the latest play" would be showing a play from
somewhere in the last hour while looking current, which is worse than showing
nothing. So it shows what survives that cadence: your matchup total, how many
starters have not kicked off, live scores, and the newest play from each live
game as context. Tapping it opens this site, which is the real feed.

Two things shaped the code more than the layout did:

- **Memory.** The widget needs player names and teams, and Sleeper's
  `players/nfl` is **14.0 MB**. Fetched one position at a time it is 5.00 MB
  across six requests and, the number that matters, peaks at **2.1 MB** for a
  single parse. Even so a widget extension gets a fraction of an app's memory,
  so the widget prefers a stale map over rebuilding one and only builds from
  cold if there is nothing cached at all. Running the script once inside
  Scriptable after install does the build where there is room for it.
- **Text length.** A lock-screen line is about 34 characters; ESPN play text is
  routinely 120, and spends a third of that on things nobody glances at a phone
  to read. `compressPlay` strips the formation, the tackler in brackets or
  trailing parentheses, the penalty clause bolted on the end, and the long
  snapper — `"C.Smyth 48 yard field goal is GOOD, Center-Z.Wood,
  Holder-R.Wright"` is 66 characters and becomes 34. It also never compresses a
  play to nothing, which a text that is entirely a parenthetical
  (`"(Brandon Aubrey Kick)"`) otherwise did, leaving a bare `DAL-IND`.

Scriptable only exists on iOS, so `tools/widget-preview.mjs` and
`tools/widget-scenarios.mjs` stub its globals and run the real script file from
Node against the live APIs — the first printing every size as text and flagging
any line over its budget, the second forcing the four states a live Sunday never
reaches. That covers the data and every rendered string. It does not cover
layout; only the device answers that.

## Design notes

The feed pushes well over a thousand plays through on a Sunday and almost all
of them are a 4-yard run. The design problem is not making plays look good, it
is making the handful that matter findable among the ones that do not.

**Plays are tiered, not uniform.** Four levels, in `tierOf()`:

| Tier | What | Treatment |
|---|---|---|
| `log` | routine play | inline one-liner, no chrome, recessive text |
| `note` | red zone, penalty, 20+ yard gain | gains a surface |
| `key` | turnover, or one of your players | surface, accent rule, full-contrast text |
| `score` | touchdown, field goal | team-colour wash, larger text, score shown |

**Timeouts are dropped.** Measured over a full game, 26 of 174 plays are
`Official Timeout`, `Timeout` or `Coin Toss` — 15% of the feed, and
"Official Timeout at 11:12" tells a viewer nothing. Clock markers like
`END QUARTER 1` are kept but forced to `log`, since field position should not
promote them.

**Punts and kickoffs are exempt from the big-gain rule**, because they travel
40–60 yards by definition and would otherwise all be promoted.

**The running score is hidden on routine plays.** It appears on every line
otherwise, which is pure repetition — the rail already shows it.

**Team colour instead of logos.** ESPN's logo assets are ~130 KB each and the
CDN ignores resize parameters, so 32 of them would be about 4 MB. A colour bar
in the rail and a coloured abbreviation on each play give the same at-a-glance
orientation for nothing. Many NFL primaries are near-black (`CHI #0b1c3a`,
`BAL #241773`) and invisible on a dark surface, so `js/teams.js` lifts
lightness in HLS space while preserving hue. Mixing toward white instead
destroys identity — a first pass turned Buffalo pink.

**Contrast is measured, not eyeballed.** All three text steps clear WCAG AA on
both background and surface (15.6:1, 7.1:1, 4.9:1). An earlier `--fg-3` of
`#626b7b` came in at 3.4:1, which fails for body text — and routine play text
is body text.

Motion respects `prefers-reduced-motion`. Filters and game rows are real
buttons carrying `aria-pressed`; the feed is an `aria-live="polite"` region so
new plays are announced without stealing focus.

## Upstream drift check

ESPN's endpoints are undocumented and Sleeper's change without notice, and
this site is built to degrade quietly when a field goes missing: a box score
without `scoringPlays` still renders, it just scores a kicker with two or more
makes as if every one were a 30-39 yarder. That is the right behaviour for a page and
the wrong one for finding out. So once a day,
`.github/workflows/upstream-drift.yml` runs the live checks that the PR
workflow cannot (they need the network and move with the slate):

| Step | Passes when |
|---|---|
| syntax check of `js/*.js` | every file parses |
| `tools/upstream-check.mjs` | every field the code reads is still on the live endpoint, on the rows it is read from (162 checks, ~1-2 s, ~20 MB raw, 14 MB of it the player dictionary) |
| `tools/worker-live.mjs` | 0 failed, bar the one assertion that needs a receiver over 25 yards in the finished game it reads. The bet-alert check plays that game back as live, so it runs at any hour, game on or not |
| `tools/defence-audit.mjs` over every settled week | exactly the two named team-sides fail (CHI week 1 `fum_rec`, CAR week 2 `sack`), each on its count and its total, and nothing else bar a lone `yds_allow` one yard off (cosmetic, scores nothing; noted). ~15 s for weeks 1-12 |
| `tools/history-audit.mjs` | 0 failed; only runs if the `GZ_HISTORY_LEAGUE_IDS` secret is set |

What `upstream-check.mjs` asserts, read off the code rather than guessed:
the ESPN scoreboard's competitors, ids, abbreviations and scores; a finished
game's summary (box-score categories and the exact stat keys `scoring.js`
reads, the team lines for sacks and yards, `scoringPlays` with a field-goal
text the distance regex still reads, `winprobability[].playId`, the drives'
play-by-play the fumble walk needs); the core play feed (participants'
athlete `$ref`, tail paging with `limit` and `page`, and the win-probability
join onto its ids); a team roster; and on Sleeper the state, the projections
(`injury_status` on every row; `team`, `game_id` and `opponent` on every row
projected above zero - 416 of 3,303 rows in week 13, the rest are filler),
both weekly stats forms (v1 vocabulary; non-v1 `team`/`opponent` matching
the schedule on every row), the schedule, trending adds through the page's
own `parseTrending()`, and the player dictionary; and on GitHub, that
gridiron's `data/reference/live_pwin_v1.json` on `main` still equals the copy
at `docs/live_pwin_v1.json` (version, `a`, `b`, `g`, `k`, exactly), so a refit
there that never reached this repo turns red. It also runs
`espn.fetchSummary()` on the same game, so the production parser is checked,
not only the raw fields. Every failure names the endpoint and the field.

**Settled weeks.** Sleeper corrects stat lines for days after a game, so the
defence audit takes every week before Sleeper's transaction week and drops
the newest one unless ESPN reads all its games final and the last kickoff is
at least 77 hours old (5 for the game, 72 to settle). In the postseason and
offseason it audits all 18, week 18 under the same rule. `settledWeeks()` in `tools/drift-lib.mjs`.

**The issue.** Red with no open issue: it opens one titled *Upstream drift:
live checks failing*, labelled `upstream-drift` (creating the label the first
time), listing the failing lines. Red again: it comments, unless the failing
lines are the same as the last report on the issue (compared without the
counts after the dash, which move daily), so a week of one breakage is one
issue and not seven comments. Green with the issue open: it
says so and closes it. A live step that fails is run once more a minute later
and only the second result counts, so one 503 from ESPN opens nothing. The
workflow uses only `GITHUB_TOKEN` with `issues: write`. A manual run defaults
to `dry_run`, which prints the requests instead of sending them.

**Optional secrets.** `GZ_LEAGUE_ID` adds the league, rosters and matchups
endpoints to `upstream-check.mjs`; `GZ_HISTORY_LEAGUE_IDS` (space-separated)
turns on the history audit. Each id is masked in the log one by one (GitHub
masks only a secret's whole value) and replaced by `<league>` in every line
the report, job summary or issue carries; none belongs in the repository.

## Known limitations

- **About 30 seconds behind the broadcast.** Measured against play `wallclock`.
  ESPN's public feed is not a low-latency wire. Sleeper will feel similar.
- **Undocumented endpoints.** ESPN publishes no public API and offers no SLA.
  These paths can change without notice; parsing here is defensive throughout.
- **Sleeper's API is free for non-commercial use only.** Personal dashboard is
  fine. Do not ship this as a product.
- **Desktop notifications need the tab open**, and the browser's permission.
  A static host cannot push. If the browser has blocked notifications for the
  site, the toggle refuses to turn on and says so; the grant has to be made in
  the browser's own site settings.
- **Audio needs one click first.** Browsers block WebAudio until a user gesture.
- **Two team defence counts in Weeks 1-12 disagree with Sleeper, and both are
  upstream.** Everything else matches - 3,218 of 3,222 checks over 358
  team-sides, re-measured 2026-12-03 - and the two are Sleeper booking one Week 1 muffed punt under
  both `fum_rec` and `def_st_fum_rec`, and ESPN contradicting its own Week 2
  sack numbers. Neither is a missing source. See
  [Team defences](#team-defences).
- **Live fantasy points run slightly ahead of Sleeper's.** The box score updates
  before Sleeper's tally does. The two agree exactly once a game is final.
- **The season table shows the top 400 rows of any sort.** 835 players at eight
  cells each is twice what the capped play feed holds, and the useful part of a
  sort is its top. The count says so, and search and the chips reach past it.
- **A week that has not been played is absent from the season table.** Week 10
  returned zero stat records on the Monday before it began, so the table stops
  at `display_week`. Whether a weekly file fills in *during* a Sunday has not
  been measured — the live feed and the stats panel are what cover an afternoon
  in progress, and they come from ESPN rather than from these files.

## Privacy

Your Sleeper username, your settings and your bets live in this browser's
`localStorage`. They are never committed, and nothing goes anywhere except
Sleeper's and ESPN's own public APIs. The History tab keeps past seasons'
scores and your leaguemates' display names there too, in the same browser.

Two things to know if you switch on phone alerts:

- Turning them on sends your **bets** and your push subscription to the Worker
  you deployed, because it has to evaluate them to know when to buzz. That is
  your own Cloudflare account, not a third party, and it holds nothing else —
  no Sleeper account, no league, no play history.
- Everything else stays local. With phone alerts off, nothing leaves the
  browser at all.

Your sportsbook credentials are never involved, because nothing here logs in to
a sportsbook. Pasted slips are parsed in the browser.

The VAPID private key is written to a gitignored file by the key generator,
goes straight into a Cloudflare secret, and is never printed or committed. Only
the public key is in the repository, which is what it is for.
