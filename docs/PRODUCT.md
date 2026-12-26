# Product principles

What GameZone is for and how to choose when two good options conflict. `README.md` has the measurements behind each point; `GLOSSARY.md` has the words.

Lines marked **(inferred)** were read from the code and history, not from anything the owner wrote. Owner: correct or delete them.

## Who it is for

One fantasy manager on an NFL Sunday, on a desktop or a phone. The page answers three questions:

1. What just happened, in any game?
2. Did it involve my players, and am I winning?
3. Is there anything I should change before the next kickoff?

It is a personal page, and has to stay non-commercial: Sleeper's API is free only for that.

## Principles

1. **The numbers match Sleeper.** The matchup total is Sleeper's own, never computed here. Where the page has to compute points, Diagnostics compares them with Sleeper and finished games must read exact.
2. **Unknown is not zero.** A missing score, projection or position shows as missing and says why. A plausible wrong number is the worst thing this page can do.
3. **The few plays that matter stand out.** Most plays are a four-yard run. Routine plays stay quiet, and new features must not add to the noise.
4. **It works with no account.** The feed, scores and box scores need no league. Connecting Sleeper adds the fantasy layer.
5. **Context is not advice.** Weather, betting lines, trending adds and a player's record against projection are shown beside a ranking and never change it.
6. **gridiron decides moves, GameZone watches games.** Forecast research and new models go to the gridiron repo. GameZone may show its results.
7. **It costs nothing to run.** No paid API, no server beyond the free alert Worker, no build step.
8. **Quiet when there is nothing to say.** No alert for a clean lineup and no repeat of one already sent. **(inferred)**

## The owner's calls

Change these only when the owner says so. Each has a settled value in the code.

- What counts as an easy or hard matchup (`RATING_CUTS`), a spike in usage, a chronic projection miss and a player worth picking up next.
- The playoff-odds model choices (issue 9).
- Alert thresholds and lead times (`worker/wrangler.toml`).
- Deploying the alert Worker.
- Turning waiver-bid data into a suggested bid.

## Out of scope

- Signing in to a sportsbook or to Sleeper.
- Making a lineup, waiver or trade move for anyone.
- Serving other people as a product.
- Sports other than the NFL. **(inferred)**
