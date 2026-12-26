# Design principles

How GameZone should look and behave. The reasons and measurements are in `README.md` ("Design notes", "Phones", "Wide screens").

Lines marked **(inferred)** were read from the code, not from anything the owner wrote. Owner: correct or delete them.

## Principles

1. **Glance first.** The matchup, the live games and the newest plays are visible without a click. Everything else is one click away. **(inferred)**
2. **Weight follows importance.** A play is `log`, `note`, `key` or `score`. Only a score gets the team-colour wash and large text. Do not add a fifth level.
3. **Lime is yours, orange is theirs.** Those two colours mean the fantasy matchup and nothing else.
4. **Team colour instead of logos.** Logos would be about 4 MB. The colours in `js/teams.js` are lifted so they read on a dark background.
5. **Words over codes.** Say "Forecast waits for the player list", not a dash or 50%.
6. **An empty view explains itself.** It says what is missing and what will fill it.
7. **A filter you can't see is a bug.** Any narrowing of the feed shows on screen, with a way to clear it.

## Phones

- One pane at a time, from the bottom bar: Games, Feed, Stats.
- Move a control for the small screen; never drop it.
- Chips, filter buttons and tabs are at least 38 px high; aim for that in anything new. The week picker and its arrows are 30 px to fit the header. Text inputs are 16 px so Safari doesn't zoom.
- The phone breakpoint is written twice in `app.css` and once in `js/main.js`; keep all three identical. `app-v2.css` holds its exact opposite for the desktop layout and its upright half for the phone, so change those with it.

## Always

- Body text meets WCAG AA contrast (4.5:1) on every surface. Measure it.
- Buttons are real buttons with `aria-pressed`. New plays are announced without moving focus.
- Motion respects `prefers-reduced-motion`.
- The new look lives in `app-v2.css` under `html.ui-v2`. The classic look must keep working without it.
- No framework, no build step, no web dependency. A new page-only feature is a pure module with a test, plus a thin `-ui.js`.
