// A made-up Sunday for verify.mjs: three games, one four-team league, and every
// ESPN and Sleeper answer the page asks for. Every person, id and score is
// invented; only the 32 NFL team codes are real. No request leaves the machine.
//
// EXPECTED holds the answers, worked out by hand from the stat lines below under
// this league's half-PPR rules. Do not paste in what the page printed: the point
// is that two independent readings agree. If you change a stat line, redo its sum.

const WEEK = 3;
export const USER = 'verify_user';
const LEAGUE = 'L-made-up';

// Markup that must reach the screen as text. Names come from other people (docs/SECURITY.md).
const HOSTILE = '<i class="planted">x</i>';

const RULES = {
  pass_yd: 0.04, pass_td: 4, pass_int: -1, pass_2pt: 2,
  rush_yd: 0.1, rush_td: 6, rush_2pt: 2,
  rec: 0.5, rec_yd: 0.1, rec_td: 6, rec_2pt: 2, fum_lost: -2,
  fgm_0_19: 3, fgm_20_29: 3, fgm_30_39: 3, fgm_40_49: 4, fgm_50_59: 5, fgm_60p: 6,
  fgmiss: -1, xpm: 1, xpmiss: -1,
  sack: 1, int: 2, fum_rec: 2, def_td: 6, safe: 2, blk_kick: 2,
  pts_allow_0: 10, pts_allow_1_6: 7, pts_allow_7_13: 4, pts_allow_14_20: 1,
  pts_allow_21_27: 0, pts_allow_28_34: -1, pts_allow_35p: -4,
};

// [espn id, sleeper id, name, position, team, depth order]
const PEOPLE = [
  ['9001', '5001', 'Abel Quill', 'QB', 'PHI', 1],
  ['9002', '5002', 'Bram Ostrow', 'RB', 'PHI', 1],
  ['9003', '5003', 'Cato Wynn Jr.', 'WR', 'PHI', 1],
  ['9004', '5004', 'Dov Marsh', 'K', 'PHI', 1],
  ['9005', '5005', 'Emil Tarn', 'RB', 'PHI', 2],
  ['9011', '5011', 'Edric Vane', 'QB', 'DAL', 1],
  ['9012', '5012', 'Falk Noonan', 'RB', 'DAL', 1],
  ['9013', '5013', "Gil O'Tasker", 'WR', 'DAL', 1],
  ['9014', '5014', 'Hal Ridder', 'TE', 'DAL', 1],
  ['9021', '5021', 'Ivo Strand', 'QB', 'BUF', 1],
  ['9022', '5022', 'Jory Pike', 'WR', 'BUF', 1],
  ['9023', '5023', 'Kip Lauder', 'RB', 'BUF', 1],
  ['9031', '5031', 'Lorne Achter', 'QB', 'NYJ', 1],
  ['9032', '5032', 'Milo Dray', 'WR', 'NYJ', 1],
  ['9033', '5033', 'Nils Obrey', 'TE', 'NYJ', 1],
  ['9034', '5034', 'Soren Vail', 'RB', 'NYJ', 1],
  ['9041', '5041', 'Otto Penn', 'RB', 'KC', 1],
  ['9042', '5042', 'Ulf Brand', 'K', 'KC', 1],
  ['9051', '5051', 'Paz Quarles', 'WR', 'DEN', 1],
];
const TEAM_ID = { PHI: '21', DAL: '6', BUF: '2', NYJ: '20', KC: '12', DEN: '7' };
const NICK = { PHI: 'Eagles', DAL: 'Cowboys', BUF: 'Bills', NYJ: 'Jets', KC: 'Chiefs', DEN: 'Broncos' };

// What Sleeper would award. The page must reach the same numbers on its own from
// the ESPN lines further down.
const POINTS = {
  5001: 20.44, // 251 yd 10.04 + 2 TD 8 - 1 INT 1 + 14 rush yd 1.4 + 2-pt pass 2
  5002: 17.2,  // 96 rush yd 9.6 + 3 rec 1.5 + 21 yd 2.1 + TD 6 - fumble 2
  5003: 23.7,  // 8 rec 4 + 117 yd 11.7 + TD 6 + 2-pt catch 2
  5004: 15,    // FG 22 (3), 31 (3), 48 (4), 52 (5) - miss 1 + XP 1
  5011: 10.96, // 224 yd 8.96 + TD 4 - 2 INT 2
  5012: 13.1,  // 52 rush yd 5.2 + TD 6 + 2 rec 1 + 9 yd 0.9
  5013: 17.8,  // 6 rec 3 + 88 yd 8.8 + TD 6
  5014: 5.7,   // 4 rec 2 + 37 yd 3.7
  PHI: 10,     // 3 sacks 3 + 2 INT 4 + fumble recovery 2 + 20 allowed 1
  DAL: 5,      // 1 sack 1 + 1 INT 2 + fumble recovery 2 + 27 allowed 0
  5021: 20.62, // 188 yd 7.52 + TD 4 + 31 rush yd 3.1 + TD 6
  5022: 15.9,  // 5 rec 2.5 + 74 yd 7.4 + TD 6
  5023: 5.2,   // 43 rush yd 4.3 + 1 rec 0.5 + 4 yd 0.4
  5031: 9.04,  // 151 yd 6.04 + TD 4 - INT 1
  5032: 17.2,  // 6 rec 3 + 82 yd 8.2 + TD 6
  5033: 2.5,   // 2 rec 1 + 15 yd 1.5
  5041: 0, 5042: 0,
};

const LINEUPS = [
  { id: 1, owner: 'u1', name: 'Verify FC', match: 1, starters: ['5021', '5002', '5032', '5014', '5004', 'PHI'], bench: ['5051'] },
  { id: 2, owner: 'u2', name: `Paper Tigers ${HOSTILE}`, match: 1, starters: ['5001', '5041', '5003', '5033', '5042', 'DAL'], bench: [] },
  { id: 3, owner: 'u3', name: 'Third Rail', match: 2, starters: ['5011', '5012', '5013', '0', '0', '0'], bench: [] },
  { id: 4, owner: 'u4', name: 'Fourth Down', match: 2, starters: ['5031', '5023', '5022', '0', '0', '0'], bench: [] },
];
const sum = (ids) => Math.round(ids.reduce((a, p) => a + (POINTS[p] || 0), 0) * 100) / 100;

export const EXPECTED = {
  mine: '85.7',       // 20.62 + 17.2 + 17.2 + 5.7 + 15 + 10 = 85.72
  theirs: '51.6',     // 20.44 + 0 + 23.7 + 2.5 + 0 + 5 = 51.64
  finalPlayers: 10,   // everyone rostered who played in the finished game
  livePlayers: 6,     // and in the live one
  wynnPoints: '23.7',
  cards: 14,          // 15 plays, less one timeout
  scoring: 6,         // four in the finished game, two in the live one
  mineCards: 7,       // d1 d2 d5 l1 l4 l6 name a Verify FC starter; d3 is a touchdown against its PHI defence
};

/* ---------- ESPN ---------- */

const KICK = '2026-09-27T';
const athlete = (id) => ({ $ref: `http://sports.core.api.espn.com/v2/athletes/${id}?lang=en` });
const teamRef = (abbr) => ({ $ref: `http://sports.core.api.espn.com/v2/teams/${TEAM_ID[abbr]}?lang=en` });

function play(id, seq, at, abbr, type, text, o = {}) {
  return {
    id, sequenceNumber: String(seq), text, type: { text: type }, team: teamRef(abbr),
    participants: (o.who || []).map(([a, role]) => ({ athlete: athlete(a), type: role })),
    scoringPlay: !!o.value, scoreValue: o.value || 0, isTurnover: !!o.turnover,
    period: { number: o.q || 1 }, clock: { displayValue: o.clock || '10:00' },
    awayScore: o.score?.[0] || 0, homeScore: o.score?.[1] || 0,
    start: { yardsToEndzone: o.from ?? 60, shortDownDistanceText: '1st & 10', team: { id: TEAM_ID[abbr] } },
    end: { yardsToEndzone: o.to ?? 55 }, statYardage: o.yds || 0, wallclock: `${KICK}${at}Z`,
  };
}

const FINAL_PLAYS = [
  play('d1', 1, '17:05:00', 'PHI', 'Rush', 'B.Ostrow left end to PHI 40 for 5 yards.', { who: [['9002', 'rusher']], yds: 5 }),
  play('d2', 2, '17:20:00', 'PHI', 'Passing Touchdown', 'A.Quill pass short right to B.Ostrow for 9 yards, TOUCHDOWN.', { who: [['9001', 'passer'], ['9002', 'receiver']], value: 7, from: 9, to: 0, yds: 9, score: [0, 7] }),
  play('d3', 3, '17:40:00', 'DAL', 'Rushing Touchdown', 'F.Noonan up the middle for 2 yards, TOUCHDOWN.', { who: [['9012', 'rusher']], value: 7, from: 2, to: 0, yds: 2, score: [7, 7], q: 2 }),
  play('d4', 4, '17:50:00', 'DAL', 'Official Timeout', 'Official Timeout at 02:00.', { q: 2 }),
  play('d5', 5, '18:10:00', 'PHI', 'Field Goal Good', 'D.Marsh 48 yard field goal is GOOD.', { who: [['9004', 'kicker']], value: 3, from: 30, to: 30, score: [7, 10], q: 2 }),
  play('d6', 6, '18:40:00', 'DAL', 'Rush', "F.Noonan right tackle to DAL 33 for 3 yards.", { who: [['9012', 'rusher']], yds: 3, q: 3 }),
  play('d7', 7, '19:20:00', 'PHI', 'Passing Touchdown', 'A.Quill pass deep left to C.Wynn for 31 yards, TOUCHDOWN.', { who: [['9001', 'passer'], ['9003', 'receiver']], value: 8, from: 31, to: 0, yds: 31, score: [13, 27], q: 4 }),
];

// Sleeper lineups: Verify FC starts Strand, Ostrow, Dray, Ridder, Marsh and PHI.
const LIVE_PLAYS = [
  play('l1', 1, '20:30:00', 'NYJ', 'Passing Touchdown', 'L.Achter pass to M.Dray for 12 yards, TOUCHDOWN.', { who: [['9031', 'passer'], ['9032', 'receiver']], value: 7, from: 12, to: 0, yds: 12, score: [7, 0] }),
  play('l2', 2, '20:45:00', 'NYJ', 'Rush', `S.Vail right guard to NYJ 44 for 4 yards. ${HOSTILE}`, { who: [['9034', 'rusher']], yds: 4 }),
  play('l3', 3, '21:00:00', 'BUF', 'Pass Reception', 'I.Strand pass short middle to J.Pike.', { who: [['9022', 'receiver']], yds: 11, q: 2 }),
  play('l4', 4, '21:20:00', 'BUF', 'Rushing Touchdown', 'I.Strand scrambles right end for 6 yards, TOUCHDOWN.', { who: [['9021', 'rusher']], value: 7, from: 6, to: 0, yds: 6, score: [14, 10], q: 2 }),
  play('l5', 5, '21:40:00', 'BUF', 'Rush', 'K.Lauder left guard to NYJ 48 for 2 yards.', { who: [['9023', 'rusher']], yds: 2, q: 3 }),
  play('l6', 6, '21:50:00', 'NYJ', 'Pass Reception', 'L.Achter pass to M.Dray to BUF 40 for 14 yards.', { who: [['9031', 'passer'], ['9032', 'receiver']], yds: 14, q: 3 }),
  play('l7', 7, '21:55:00', 'BUF', 'Rush', 'K.Lauder up the middle to NYJ 9 for 3 yards.', { who: [['9023', 'rusher']], yds: 3, from: 12, to: 9, q: 3 }),
  play('l8', 8, '21:56:00', 'BUF', 'Pass Incompletion', 'I.Strand pass incomplete short left.', { who: [['9022', 'receiver']], from: 9, to: 9, q: 3 }),
];
// Arrives between two polls: verify.mjs switches it on with `world.touchdown()`.
const NEW_TD = play('l9', 9, '21:58:00', 'BUF', 'Passing Touchdown', 'I.Strand pass short right to J.Pike for 9 yards, TOUCHDOWN.', { who: [['9021', 'passer'], ['9022', 'receiver']], value: 7, from: 9, to: 0, yds: 9, score: [14, 24], q: 3 });

const event = (id, away, home, o) => ({
  id, shortName: `${away} @ ${home}`, date: o.date,
  weather: o.weather, status: { period: o.q ?? 0, displayClock: o.clock ?? '0:00', type: { state: o.state, shortDetail: o.detail, completed: o.state === 'post' } },
  competitions: [{
    venue: { indoor: false }, situation: o.situation || null, odds: o.odds || [],
    competitors: [['home', home, o.score[1]], ['away', away, o.score[0]]].map(([homeAway, abbr, score]) => ({
      homeAway, score: String(score), records: [{ summary: '1-1' }],
      team: { id: TEAM_ID[abbr], abbreviation: abbr, shortDisplayName: NICK[abbr] },
    })),
  }],
});

const cat = (name, keys, rows) => ({ name, keys, labels: keys, athletes: rows.map(([id, ...stats]) => ({
  athlete: { id, displayName: nameOf(id), shortName: shortOf(id) }, stats: stats.map(String),
})) });
const nameOf = (espn) => PEOPLE.find((p) => p[0] === espn)?.[2] || 'Unrostered Defender';
const shortOf = (espn) => { const [a, ...b] = nameOf(espn).split(' '); return `${a[0]}. ${b.join(' ')}`; };
const PASS = ['completions/passingAttempts', 'passingYards', 'passingTouchdowns', 'interceptions'];
const RUSH = ['rushingAttempts', 'rushingYards', 'rushingTouchdowns', 'longRushing'];
const REC = ['receptions', 'receivingYards', 'receivingTouchdowns', 'receivingTargets'];
const FUM = ['fumbles', 'fumblesLost', 'fumblesRecovered'];
const KICKS = ['fieldGoalsMade/fieldGoalAttempts', 'longFieldGoalMade', 'extraPointsMade/extraPointAttempts', 'totalKickingPoints'];

const teamLine = (abbr, sacksYardsLost, totalYards) => ({
  team: { id: TEAM_ID[abbr], abbreviation: abbr },
  statistics: [{ name: 'sacksYardsLost', displayValue: sacksYardsLost }, { name: 'totalYards', displayValue: String(totalYards) }],
});
const group = (abbr, statistics) => ({ team: { id: TEAM_ID[abbr], abbreviation: abbr }, statistics });
const header = (away, home, score) => ({ competitions: [{ competitors: [[home, score[1]], [away, score[0]]].map(([abbr, s]) => ({
  score: String(s), team: { id: TEAM_ID[abbr], abbreviation: abbr } })) }] });
const drivePlay = (id, abbr, type, text) => ({ id, type: { text: type }, text, start: { team: { id: TEAM_ID[abbr] } } });
const drive = (id, abbr, description, result, plays, isScore = false) => ({
  id, team: { id: TEAM_ID[abbr], abbreviation: abbr }, description, displayResult: result, isScore, yards: 40, start: { period: { number: 1 }, text: `${abbr} 25` }, plays });
const score = (abbr, type, abbreviation, text, awayScore, homeScore) => ({
  team: { id: TEAM_ID[abbr] }, type: { text: type, abbreviation }, text, awayScore, homeScore });

function summaryFinal() {
  return {
    header: header('DAL', 'PHI', [20, 27]),
    boxscore: {
      teams: [teamLine('DAL', '3-21', 301), teamLine('PHI', '1-6', 377)],
      players: [
        group('DAL', [
          cat('passing', PASS, [['9011', '19/33', 224, 1, 2]]),
          cat('rushing', RUSH, [['9012', 14, 52, 1, 11]]),
          cat('receiving', REC, [['9013', 6, 88, 1, 9], ['9014', 4, 37, 0, 5], ['9012', 2, 9, 0, 3]]),
          cat('interceptions', ['interceptions'], [['9901', 1]]),
        ]),
        group('PHI', [
          cat('passing', PASS, [['9001', '22/31', 251, 2, 1]]),
          cat('rushing', RUSH, [['9002', 18, 96, 0, 17], ['9001', 3, 14, 0, 8]]),
          cat('receiving', REC, [['9003', 8, 117, 1, 10], ['9002', 3, 21, 1, 4]]),
          cat('fumbles', FUM, [['9002', 1, 1, 0]]),
          cat('kicking', KICKS, [['9004', '4/5', 52, '1/1', 13]]),
          cat('interceptions', ['interceptions'], [['9902', 2]]),
        ]),
      ],
    },
    scoringPlays: [
      score('PHI', 'Passing Touchdown', 'TD', 'Bram Ostrow 9 Yd pass from Abel Quill (Dov Marsh Kick)', 0, 7),
      score('DAL', 'Rushing Touchdown', 'TD', 'Falk Noonan 2 Yd Run (Kick Good)', 7, 7),
      score('PHI', 'Field Goal Good', 'FG', 'Dov Marsh 48 Yd Field Goal', 7, 10),
      score('PHI', 'Field Goal Good', 'FG', 'Dov Marsh 31 Yd Field Goal', 7, 13),
      score('PHI', 'Field Goal Good', 'FG', 'Dov Marsh 22 Yd Field Goal', 7, 16),
      score('DAL', 'Field Goal Good', 'FG', 'Unrostered Kicker 27 Yd Field Goal', 10, 16),
      score('DAL', 'Field Goal Good', 'FG', 'Unrostered Kicker 33 Yd Field Goal', 13, 16),
      score('PHI', 'Field Goal Good', 'FG', 'Dov Marsh 52 Yd Field Goal', 13, 19),
      score('PHI', 'Passing Touchdown', 'TD', 'Cato Wynn Jr. 31 Yd pass from Abel Quill (Abel Quill Pass to Cato Wynn Jr. for Two-Point Conversion)', 13, 27),
      score('DAL', 'Passing Touchdown', 'TD', "Gil O'Tasker 14 Yd pass from Edric Vane (Kick Good)", 20, 27),
    ],
    winprobability: FINAL_PLAYS.map((p, i) => ({ playId: p.id, homeWinPercentage: 0.5 + i * 0.07 })),
    drives: { previous: [
      drive('dv1', 'PHI', '8 plays, 75 yards, 4:02', 'Touchdown', [drivePlay('d2', 'PHI', 'Passing Touchdown', 'A.Quill pass short right to B.Ostrow for 9 yards, TOUCHDOWN.')], true),
      drive('dv2', 'DAL', '3 plays, 2 yards, 1:10', 'Fumble', [drivePlay('x1', 'DAL', 'Sack', 'E.Vane sacked at DAL 30 for -8 yards (Z.Zed). FUMBLES (Z.Zed), RECOVERED by PHI-Y.Yew at DAL 31.')]),
      drive('dv3', 'PHI', '4 plays, 18 yards, 2:21', 'Fumble', [drivePlay('x2', 'PHI', 'Rush', 'B.Ostrow left tackle to PHI 49 for 4 yards (X.Xu). FUMBLES (X.Xu), RECOVERED by DAL-W.Wren at PHI 49.')]),
    ] },
  };
}

function summaryLive(td) {
  return {
    header: header('NYJ', 'BUF', [14, td ? 24 : 17]),
    boxscore: {
      teams: [teamLine('NYJ', '1-7', 210), teamLine('BUF', '0-0', 262)],
      players: [
        group('NYJ', [
          cat('passing', PASS, [['9031', '14/24', 151, 1, 1]]),
          cat('rushing', RUSH, [['9034', 8, 30, 1, 9]]),
          cat('receiving', REC, [['9032', 6, 82, 1, 8], ['9033', 2, 15, 0, 3]]),
        ]),
        group('BUF', [
          cat('passing', PASS, [['9021', '15/22', 188, 1, 0]]),
          cat('rushing', RUSH, [['9023', 11, 43, 0, 8], ['9021', 5, 31, 1, 12]]),
          cat('receiving', REC, [['9022', 5, 74, 1, 7], ['9023', 1, 4, 0, 1]]),
          cat('interceptions', ['interceptions'], [['9903', 1]]),
        ]),
      ],
    },
    scoringPlays: [], winprobability: LIVE_PLAYS.map((p, i) => ({ playId: p.id, homeWinPercentage: 0.4 + i * 0.03 })),
    drives: { previous: [drive('lv1', 'NYJ', '6 plays, 70 yards, 3:15', 'Touchdown', [drivePlay('l1', 'NYJ', 'Passing Touchdown', 'L.Achter pass to M.Dray for 12 yards, TOUCHDOWN.')], true)] },
  };
}

/* ---------- Sleeper ---------- */

const league = {
  league_id: LEAGUE, name: `Made-up League ${HOSTILE}`, season: '2026', status: 'in_season', previous_league_id: null,
  scoring_settings: RULES, roster_positions: ['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'BN', 'BN'],
  settings: { playoff_week_start: 15, playoff_teams: 4, start_week: 1, last_scored_leg: WEEK - 1, leg: WEEK, playoff_round_type: 0, playoff_seed_type: 0, league_average_match: 0, num_teams: 4, waiver_type: 2, waiver_budget: 100 },
};
// Two booked weeks: 1 beats 2 and 3 beats 4 in week 1; 1 beats 3 and 2 beats 4 in week 2.
const BOOKED = { 1: { 1: 90, 2: 80, 3: 70, 4: 60 }, 2: { 1: 88, 3: 77, 2: 66, 4: 55 } };
const PAIRS = { 1: { 1: 1, 2: 1, 3: 2, 4: 2 }, 2: { 1: 1, 3: 1, 2: 2, 4: 2 } };
const RECORD = { 1: [2, 0], 2: [1, 1], 3: [1, 1], 4: [0, 2] };

const rosters = LINEUPS.map((r) => ({
  roster_id: r.id, owner_id: r.owner, league_id: LEAGUE, starters: r.starters, reserve: null, taxi: null,
  players: [...r.starters.filter((x) => x !== '0'), ...r.bench], metadata: {},
  settings: { wins: RECORD[r.id][0], losses: RECORD[r.id][1], ties: 0, fpts: BOOKED[1][r.id] + BOOKED[2][r.id], fpts_decimal: 0, waiver_budget_used: 0 },
}));

function matchups(week) {
  if (week > WEEK) {
    return LINEUPS.map((r) => ({ roster_id: r.id, matchup_id: PAIRS[(week % 2) + 1][r.id], points: 0, starters: r.starters, players: r.starters.filter((x) => x !== '0'), players_points: {} }));
  }
  return LINEUPS.map((r) => {
    const ids = [...r.starters.filter((x) => x !== '0'), ...r.bench];
    if (week === WEEK) {
      return { roster_id: r.id, matchup_id: r.match, points: sum(r.starters), starters: r.starters, players: ids, players_points: Object.fromEntries(ids.filter((p) => p in POINTS).map((p) => [p, POINTS[p]])) };
    }
    // An earlier week: the whole score sits on the first starter.
    const pts = BOOKED[week][r.id];
    return { roster_id: r.id, matchup_id: PAIRS[week][r.id], points: pts, starters: r.starters, starters_points: [pts, 0, 0, 0, 0, 0], players: ids, players_points: Object.fromEntries(ids.map((p, i) => [p, i ? 0 : pts])) };
  });
}

const DEFS = Object.keys(TEAM_ID);
const dictionary = Object.fromEntries([
  ...PEOPLE.map(([espn, pid, full_name, position, team, order]) => [pid, { full_name, position, team, active: true, espn_id: espn === '9001' ? espn : null, depth_chart_order: order, depth_chart_position: position === 'WR' ? 'LWR' : position }]),
  ...DEFS.map((t) => [t, { first_name: t, last_name: NICK[t], position: 'DEF', team: t, active: true }]),
]);

// The same list as sleeper.js keeps it between visits.
export const storedPlayers = () => ({
  sleeperPlayers: Object.fromEntries([...PEOPLE.map((p) => [p[1], [p[2], p[3], p[4]]]), ...DEFS.map((t) => [t, [`${t} ${NICK[t]}`, 'DEF', t]])]),
  sleeperTeamless: {},
  'sleeperDepth:v2': { depth: { PHI: [['5002', 1], ['5005', 2]] }, spots: {} },
});

const GAMES = { PHI: ['401', 'DAL'], DAL: ['401', 'PHI'], BUF: ['402', 'NYJ'], NYJ: ['402', 'BUF'], KC: ['403', 'DEN'], DEN: ['403', 'KC'] };
const PROJ = { QB: { pass_yd: 250, pass_td: 1.6, pass_int: 0.7, rush_yd: 15 }, RB: { rush_yd: 60, rush_td: 0.5, rec: 2, rec_yd: 15 }, WR: { rec: 5, rec_yd: 62, rec_td: 0.4 }, TE: { rec: 4, rec_yd: 40, rec_td: 0.3 }, K: { fgm: 1.7, fgm_30_39: 1.7, xpm: 2.2 }, DEF: { sack: 2.2, int: 0.8, pts_allow: 21 } };
const ACTUAL = { QB: { pass_yd: 230, pass_td: 1, pass_att: 30 }, RB: { rush_yd: 55, rush_att: 14, rec: 2, rec_yd: 11, rec_tgt: 3 }, WR: { rec: 4, rec_yd: 51, rec_tgt: 7 }, TE: { rec: 3, rec_yd: 30, rec_tgt: 4 }, K: { fgm: 2, fgm_30_39: 2, xpm: 2 }, DEF: { sack: 2, int: 1 } };
const everyone = [...PEOPLE.map((p) => ({ id: p[1], pos: p[3], team: p[4], first: p[2].split(' ')[0], last: p[2].split(' ').slice(1).join(' ') })), ...DEFS.map((t) => ({ id: t, pos: 'DEF', team: t, first: t, last: NICK[t] }))];
const rows = (table, week) => everyone.map((p) => ({
  player_id: p.id, team: p.team, opponent: GAMES[p.team][1], game_id: `${week}-${GAMES[p.team][0]}`, week, season: '2026', season_type: 'regular',
  stats: { ...table[p.pos], gp: 1 }, player: { first_name: p.first, last_name: p.last, position: p.pos, team: p.team, injury_status: null, fantasy_positions: [p.pos] },
}));
const schedule = [];
for (let week = 1; week <= 18; week += 1) {
  for (const [home, away, id] of [['PHI', 'DAL', '401'], ['BUF', 'NYJ', '402'], ['DEN', 'KC', '403']]) {
    schedule.push({ week, game_id: `${week}-${id}`, home, away, date: '2026-09-27', status: week < WEEK || (week === WEEK && id === '401') ? 'complete' : week === WEEK && id === '402' ? 'in_game' : 'pre_game' });
  }
}

/* ---------- the switchboard ---------- */

export function createWorld() {
  let td = false;
  let down = false;
  let silent = null;     // addresses that never answer, as on a dead connection
  let refuse = 0;        // Sleeper user requests still to be refused
  const asked = [];      // every upstream path, in order
  const unknown = [];    // anything this world has no answer for

  function scoreboard(week) {
    if (week && week !== WEEK) {
      return { week: { number: week }, events: [event(`45${week}`, 'KC', 'DEN', { state: week < WEEK ? 'post' : 'pre', detail: week < WEEK ? 'Final' : 'Sun 1:00 PM', date: `${KICK}17:00Z`, score: week < WEEK ? [10, 3] : [0, 0] })] };
    }
    return { week: { number: WEEK }, events: [
      event('401', 'DAL', 'PHI', { state: 'post', detail: 'Final', q: 4, date: `${KICK}17:00Z`, score: [20, 27] }),
      event('402', 'NYJ', 'BUF', { state: 'in', detail: '6:12 - 3rd', q: 3, clock: '6:12', date: `${KICK}20:25Z`, score: [14, td ? 24 : 17],
        situation: td ? null : { isRedZone: true, downDistanceText: '3rd & 6 at NYJ 9', possession: TEAM_ID.BUF } }),
      event('403', 'KC', 'DEN', { state: 'pre', detail: 'Sun 8:20 PM', date: '2026-09-28T00:20Z', score: [0, 0], odds: [{ details: 'KC -3.5', overUnder: 44.5 }], weather: { displayValue: 'Snow', temperature: 28 } }),
    ] };
  }

  function answer(url) {
    const u = new URL(url);
    const p = u.pathname;
    let m;
    if (u.host === 'site.api.espn.com') {
      if (p.endsWith('/scoreboard')) return scoreboard(Number(u.searchParams.get('week')) || null);
      if (p.endsWith('/summary')) return u.searchParams.get('event') === '401' ? summaryFinal() : u.searchParams.get('event') === '402' ? summaryLive(td) : { header: {}, boxscore: {} };
      if ((m = /\/teams\/([a-z]+)\/roster$/.exec(p))) {
        return { athletes: [{ items: PEOPLE.filter((x) => x[4] === m[1].toUpperCase()).map((x) => ({ id: x[0], fullName: x[2], position: { abbreviation: x[3] === 'K' ? 'PK' : x[3] } })) }] };
      }
    }
    if (u.host === 'sports.core.api.espn.com' && (m = /\/events\/(\d+)\/.*\/plays$/.exec(p))) {
      const items = m[1] === '401' ? FINAL_PLAYS : m[1] === '402' ? [...LIVE_PLAYS, ...(td ? [NEW_TD] : [])] : [];
      return { count: items.length, pageCount: 1, items };
    }
    if (u.host === 'api.sleeper.app') {
      if (p === '/v1/state/nfl') return { week: WEEK, display_week: WEEK, season: '2026', season_type: 'regular' };
      if (p === `/v1/user/${USER}`) return { user_id: 'u1', username: USER, display_name: USER };
      if (p.startsWith('/v1/user/') && !p.includes('/leagues')) return null;
      if (p === '/v1/user/u1/leagues/nfl/2026') return [league];
      if (p === `/v1/league/${LEAGUE}`) return league;
      if (p === `/v1/league/${LEAGUE}/rosters`) return rosters;
      if (p === `/v1/league/${LEAGUE}/users`) return LINEUPS.map((r) => ({ user_id: r.owner, display_name: r.name, metadata: { team_name: r.name } }));
      if (p === `/v1/league/${LEAGUE}/winners_bracket`) return [];
      if ((m = new RegExp(`^/v1/league/${LEAGUE}/matchups/(\\d+)$`).exec(p))) return matchups(Number(m[1]));
      if (new RegExp(`^/v1/league/${LEAGUE}/transactions/\\d+$`).test(p)) return [];
      if (p === '/v1/players/nfl') return dictionary;
      if (p.startsWith('/v1/players/nfl/trending/add')) return [{ player_id: '5005', count: 1200 }];
      if ((m = /^\/v1\/stats\/nfl\/regular\/2026\/(\d+)$/.exec(p))) return Object.fromEntries(rows(ACTUAL, Number(m[1])).map((r) => [r.player_id, r.stats]));
      if ((m = /^\/stats\/nfl\/2026\/(\d+)$/.exec(p))) return rows(ACTUAL, Number(m[1]));
      if ((m = /^\/projections\/nfl\/2026\/(\d+)$/.exec(p))) return rows(PROJ, Number(m[1]));
      if (p === '/schedule/nfl/regular/2026') return schedule;
    }
    return undefined;
  }

  return {
    asked, unknown,
    touchdown() { td = true; },
    outage(on) { down = on; },
    silence(pattern) { silent = pattern; },
    refuseUser(times) { refuse = times; },
    async fetch(url) {
      asked.push(url);
      if (silent?.test(url)) return new Promise(() => {});
      if (refuse && /\/v1\/user\//.test(url)) { refuse -= 1; return new Response('unavailable', { status: 503 }); }
      if (down) return new Response('unavailable', { status: 503 });
      const body = answer(url);
      if (body === undefined) { unknown.push(url); return new Response('not in the made-up world', { status: 404 }); }
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  };
}
