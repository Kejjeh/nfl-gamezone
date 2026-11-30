// Real Sleeper rows from week 9 of 2026, captured 2026-11-30 for tools/projacc-test.mjs.
//
// PROJ: five rows of api.sleeper.app/projections/nfl/2026/9 (position-filtered,
// trimmed to the fields js/projacc.js reads). Chosen for what each one tests:
//   11635 Ladd McConkey   projected 13.07 PPR; his stats row has no snaps and no points
//   5850  Josh Jacobs     projected 15.03, left after ten snaps, scored 0.5
//   11533 Brandon Aubrey  a kicker whose projection carries fgm_50p and fgmiss_<band>
//   LAC                   a team defence, keyed by team abbreviation
//   2801                  the filler row Sleeper serves for a player with no game
// STATS: the same players' rows from api.sleeper.app/stats/nfl/2026/9 (null =
// no row). PROJ_KEYS: every stat key on any week-9 projection row with a game
// (419 rows), the vocabulary unprojectedKeys() is judged against.
export const PROJ = [
 {
  "player_id": "11635",
  "game_id": "202610929",
  "team": "LAC",
  "player": {
   "first_name": "Ladd",
   "last_name": "McConkey",
   "position": "WR",
   "injury_status": null
  },
  "stats": {
   "adp_dd_ppr": 41,
   "bonus_rec_wr": 4.52,
   "def_fum_td": 0,
   "def_kr_yd": 1.59,
   "fum": 0.04,
   "fum_lost": 0.02,
   "gp": 1,
   "pos_adp_dd_ppr": 22,
   "pr": 0.23,
   "pr_yd": 2.5,
   "pts_half_ppr": 10.81,
   "pts_ppr": 13.07,
   "pts_std": 8.55,
   "rec": 4.52,
   "rec_0_4": 0.9,
   "rec_10_19": 1.36,
   "rec_20_29": 0.9,
   "rec_2pt": 0.02,
   "rec_30_39": 0.45,
   "rec_40p": 0.45,
   "rec_5_9": 0.9,
   "rec_fd": 6.66,
   "rec_td": 0.3,
   "rec_tgt": 7.05,
   "rec_yd": 66.6,
   "rush_2pt": 0,
   "rush_40p": 0,
   "rush_att": 0.1,
   "rush_fd": 0.04,
   "rush_td": 0,
   "rush_yd": 0.38
  }
 },
 {
  "player_id": "5850",
  "game_id": "202610921",
  "team": "GB",
  "player": {
   "first_name": "Josh",
   "last_name": "Jacobs",
   "position": "RB",
   "injury_status": "Out"
  },
  "stats": {
   "adp_dd_ppr": 36,
   "bonus_rec_rb": 3.32,
   "def_fum_td": 0,
   "fum": 0.18,
   "fum_lost": 0.08,
   "gp": 1,
   "pos_adp_dd_ppr": 13,
   "pts_half_ppr": 13.37,
   "pts_ppr": 15.03,
   "pts_std": 11.71,
   "rec": 3.32,
   "rec_0_4": 0.66,
   "rec_10_19": 0.99,
   "rec_20_29": 0.66,
   "rec_2pt": 0.01,
   "rec_30_39": 0.33,
   "rec_40p": 0.33,
   "rec_5_9": 0.66,
   "rec_fd": 2.21,
   "rec_td": 0.18,
   "rec_tgt": 4.12,
   "rec_yd": 22.11,
   "rush_2pt": 0.03,
   "rush_40p": 0.17,
   "rush_att": 17.35,
   "rush_fd": 5.68,
   "rush_td": 0.47,
   "rush_yd": 56.84
  }
 },
 {
  "player_id": "11533",
  "game_id": "202610914",
  "team": "DAL",
  "player": {
   "first_name": "Brandon",
   "last_name": "Aubrey",
   "position": "K",
   "injury_status": null
  },
  "stats": {
   "adp_dd_ppr": 999,
   "fga": 2.7,
   "fgm": 2.34,
   "fgm_20_29": 0.4,
   "fgm_30_39": 0.51,
   "fgm_40_49": 0.51,
   "fgm_50p": 0.46,
   "fgm_yds": 79.72,
   "fgmiss_30_39": 0.04,
   "fgmiss_40_49": 0.04,
   "fgmiss_50p": 0.13,
   "gp": 1,
   "pos_adp_dd_ppr": 999,
   "pts_half_ppr": 9.93,
   "pts_ppr": 9.93,
   "pts_std": 9.93,
   "xpa": 3.12,
   "xpm": 2.98,
   "xpmiss": 0.14
  }
 },
 {
  "player_id": "LAC",
  "game_id": "202610929",
  "team": "LAC",
  "player": {
   "first_name": "Los Angeles",
   "last_name": "Chargers",
   "position": "DEF",
   "injury_status": null
  },
  "stats": {
   "adp_dd_ppr": 999,
   "blk_kick": 0.05,
   "def_fum_td": 0.05,
   "def_kr_yd": 88.5,
   "def_pr_yd": 102.99,
   "def_td": 0.11,
   "ff": 0.11,
   "fum_rec": 0.49,
   "gp": 1,
   "int": 0.65,
   "pass_int_td": 0.05,
   "pos_adp_dd_ppr": 999,
   "pr_yd": 14.49,
   "pts_allow": 23,
   "pts_allow_21_27": 1,
   "pts_half_ppr": 5.45,
   "pts_ppr": 5.45,
   "pts_std": 5.45,
   "sack": 2.29,
   "tkl_loss": 4.25,
   "yds_allow": 363.66,
   "yds_allow_350_399": 1
  }
 },
 {
  "player_id": "2801",
  "game_id": null,
  "team": null,
  "player": {
   "first_name": "DeAndrew",
   "last_name": "White",
   "position": "WR",
   "injury_status": null
  },
  "stats": {
   "adp_dd_ppr": 1000
  }
 }
];

export const STATS = {
 "2801": null,
 "5850": {
  "fum": 1,
  "gms_active": 1,
  "gp": 1,
  "gs": 1,
  "h1_rush_yd": 5,
  "off_snp": 10,
  "pass_rush_yd": 5,
  "pos_rank_half_ppr": 67,
  "pos_rank_ppr": 67,
  "pos_rank_std": 65,
  "pts_half_ppr": 0.5,
  "pts_ppr": 0.5,
  "pts_std": 0.5,
  "q1_rush_yd": 5,
  "rush_att": 4,
  "rush_lng": 3,
  "rush_rec_yd": 5,
  "rush_rz_att": 3,
  "rush_tkl_loss": 1,
  "rush_tkl_loss_yd": -2,
  "rush_yac": 4,
  "rush_yd": 5,
  "rush_ypa": 1.25,
  "tm_def_snp": 63,
  "tm_off_snp": 66,
  "tm_st_snp": 33
 },
 "11533": {
  "fga": 3,
  "fgm": 2,
  "fgm_20_29": 1,
  "fgm_40_49": 1,
  "fgm_lng": 45,
  "fgm_pct": 66.67,
  "fgm_yds": 73,
  "fgm_yds_over_30": 15,
  "fgmiss": 1,
  "fgmiss_50_59": 1,
  "fgmiss_50p": 1,
  "gms_active": 1,
  "gp": 1,
  "kick_pts": 9,
  "penalty": 1,
  "pos_rank_half_ppr": 999,
  "pos_rank_ppr": 999,
  "pos_rank_std": 999,
  "pts_half_ppr": 9,
  "pts_ppr": 9,
  "pts_std": 9,
  "st_snp": 12,
  "tm_def_snp": 64,
  "tm_off_snp": 79,
  "tm_st_snp": 34,
  "xpa": 3,
  "xpm": 3
 },
 "11635": {
  "gms_active": 1,
  "pos_rank_half_ppr": 999,
  "pos_rank_ppr": 999,
  "pos_rank_std": 999,
  "tm_def_snp": 70,
  "tm_off_snp": 72,
  "tm_st_snp": 34
 },
 "LAC": {
  "sack": 1,
  "qb_hit": 7,
  "def_forced_punts": 3,
  "pos_rank_std": 999,
  "gp": 1,
  "yds_allow_450_499": 1,
  "penalty": 9,
  "sack_yd": 10,
  "tkl_ast": 30,
  "pos_rank_half_ppr": 999,
  "def_kr_yd": 150,
  "pts_allow": 44,
  "fan_pts_allow_k": 17,
  "def_st_tkl_solo": 7,
  "pts_std": -1,
  "int_ret_yd": 18,
  "def_kr_ypa": 25,
  "int": 1,
  "tkl_solo_misc": 1,
  "yds_allow": 485,
  "fan_pts_allow_def": 13,
  "def_kr": 6,
  "pos_rank_ppr": 999,
  "def_kr_lng": 28,
  "penalty_yd": 79,
  "def_3_and_out": 2,
  "fan_pts_allow_qb": 36.44,
  "fan_pts_allow_wr": 80.4,
  "tkl_loss": 5,
  "pts_half_ppr": -1,
  "def_pass_def": 4,
  "fan_pts_allow_te": 6.2,
  "tkl": 57,
  "tkl_solo": 27,
  "fan_pts_allow": 153.14,
  "td": 2,
  "pts_ppr": -1,
  "pts_allow_35p": 1,
  "fan_pts_allow_rb": 13.1
 }
};

export const PROJ_KEYS = ["adp_dd_ppr","blk_kick","bonus_rec_rb","bonus_rec_te","bonus_rec_wr","bonus_rush_td_qb","cmp_pct","def_fum_td","def_kr_td","def_kr_yd","def_pr_td","def_pr_yd","def_td","ff","fga","fgm","fgm_0_19","fgm_20_29","fgm_30_39","fgm_40_49","fgm_50p","fgm_yds","fgmiss_30_39","fgmiss_40_49","fgmiss_50p","fum","fum_lost","fum_rec","gp","idp_fum_rec","idp_int","idp_int_ret_yd","idp_pass_def","idp_tkl","idp_tkl_ast","idp_tkl_solo","int","pass_2pt","pass_att","pass_cmp","pass_cmp_40p","pass_fd","pass_inc","pass_int","pass_int_td","pass_sack","pass_td","pass_yd","pos_adp_dd_ppr","pr","pr_td","pr_yd","pts_allow","pts_allow_14_20","pts_allow_21_27","pts_allow_28_34","pts_half_ppr","pts_idp","pts_ppr","pts_std","rec","rec_0_4","rec_10_19","rec_20_29","rec_2pt","rec_30_39","rec_40p","rec_5_9","rec_fd","rec_td","rec_tgt","rec_yd","rush_2pt","rush_40p","rush_att","rush_fd","rush_td","rush_yd","sack","safe","st_td","tkl_loss","xpa","xpm","xpmiss","yds_allow","yds_allow_200_299","yds_allow_300_349","yds_allow_350_399","yds_allow_400_449"];
