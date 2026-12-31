# NFL GameZone

A live NFL play feed joined to one manager's Sleeper fantasy league: what is
happening on the field, and what it means for their matchup and roster.

## The NFL side

**Game**:
One NFL game on ESPN's scoreboard.
_Avoid_: matchup (that is the fantasy pairing), event

**Slate**:
Every game in one NFL week.

**Play**:
One snap or kick in a game, as ESPN's play-by-play records it.

**Scoring play**:
A play that changed the score.

**Team-side**:
One team's defence in one game, the unit a team defence's counts are measured on.

**Linked player**:
An ESPN athlete matched to a Sleeper player, so a play can be tied to a fantasy roster.
_Avoid_: bridged, mapped

## The fantasy side

**League**:
The Sleeper league the manager has connected.

**Manager**:
A person in the league, the same across seasons whatever their team is called.
_Avoid_: owner (reserved for the repo owner), user, team

**Roster**:
A manager's players in one season of the league.
_Avoid_: team

**Matchup**:
Two rosters paired for one fantasy week; its score is Sleeper's.
_Avoid_: game

**Lineup**:
The starters a roster has set for the week, one per slot.

**Slot**:
One position in the lineup (QB, FLEX, K and so on), with the positions it accepts.

**Starter**:
A player in a lineup slot.
_Avoid_: active player

**Hole**:
A slot that will score nothing while it can still be fixed: empty, a starter tagged out, or a starter with no game.

**Recap push**:
The opt-in phone notification sent once a week is booked, linking to that week's recap.

**ROS value**:
A player's rest-of-season value: Sleeper's weekly projections summed from the first week not yet kicked off through the championship week, under the league rules.

**Best lineup**:
The legal lineup that scores the most: by Sleeper's projection for the week in play (the start/sit popover), by points scored for a finished week (Bench).

**IR-slot trap**:
A player in the IR slot whose tag the league no longer allows there; Sleeper blocks every lineup move until he is moved out. The page warns in start/sit (`js/lineup.js`); the lineup-lock reminder calls the same thing an **IR trap** (`worker/src/lineup.js`).

**Free agent**:
A player on no roster in the league.
_Avoid_: waiver player, FA (in prose)

**League rules**:
The league's own scoring settings, which every computed fantasy point is scored under.
_Avoid_: scoring (alone), settings

**Full-PPR defaults**:
The scoring used for the live leaders board before the league rules are known.

## Weeks

**Completed week**:
A fantasy week whose games are all final and booked by Sleeper.
_Avoid_: past week, finished week

**Transaction week**:
The week Sleeper accepts lineup and waiver moves for; it rolls over on Tuesday, before the next week's games.

**Display week**:
The week the dashboard shows results for.

## Forecasts

**Projection**:
Sleeper's pre-game expected fantasy points for a player in one week, scored under the league rules.

**Mix**:
This week's projection from our own models and Sleeper's together, each position in its tested share. Used to choose a lineup or a pickup, never for the win odds.

**Record vs projection**:
A player's average miss against his own weekly projection this season, and how often he beat it. Shown beside projections; never a correction (see README).
_Avoid_: bias (in the UI), overrated

**Win chance**:
The forecast probability that the manager wins the matchup.
_Avoid_: win probability (in prose), odds

**Pre-game**:
The stretch where over 90% of both lineups' projected points are still to come, when win chance is shown in words, never as a number.

**Swing**:
How much one starter could move the win chance, from his best case to his worst.
_Avoid_: leverage, impact

**Swing alert**:
A phone push sent when win chance crosses a line or moves a lot since the last push.

## Roster moves

**Upgrade**:
A free agent who beats the weakest starter in a slot that takes him, on season points per game.

**Waiver alert**:
An upgrade surfaced on the badge and strip.

**Block**:
Adding a free agent, or keeping a player of yours, to deny a gain to a roster you may still face. Worth only what no other free agent would give them.
_Avoid_: stash, spite claim

**Streamer**:
A free agent ranked by this week's projection against the weakest open slot that takes him.

**Minimum games**:
How many games a player needs before his points per game count; the manager sets it.

**Lineup-lock reminder**:
A phone push before a kickoff window naming every hole, and first any player in the IR slot whose tag no longer allows him there (an **IR trap**: Sleeper then blocks every lineup move).

## Bets

**Bet**:
A wager the manager tracks, made of one or more legs.

**Leg**:
One condition in a bet, such as a player clearing a yardage line.

**Settled**:
A bet whose every leg is decided; its result is kept and never recomputed.

## The project

**Owner's call**:
A threshold, method or classification the repo owner decides, never the code or an agent.
