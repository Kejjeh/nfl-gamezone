// Real ESPN summary fragments for the nine games of 2026 weeks 1-12 that
// carry every trap in team-defence counting, each paired with the counts
// Sleeper's own weekly stats file awarded for the same team-week.
//
// Generated from the live endpoints and then frozen. The pairing is the whole
// point: a fixture without its upstream truth tests nothing. Regenerate only
// against completed games, and keep the truth beside the payload.
//
// Reduced to just the fields `teamDefence()` reads - the three stat columns it
// uses, and only the player rows with a non-zero value among them, since the
// code sums and zero rows cannot change a sum. Each scoring play keeps its
// running `awayScore`/`homeScore`, because the play's point value is derived
// from those: ESPN has been caught mislabelling both `type.abbreviation` and
// `type.text`, and the score is the one number that cannot lie. Athlete names
// are carried for readability only; nothing reads them.
//
// `why` on each entry names the trap it exists for. Read it before changing
// an expectation.
export const DEFENCE_FIXTURES = [
  {
    "id": "401873083",
    "week": 12,
    "why": "PIT @ DEN 27-5: a `Sack Opp Fumble Recovery` (abbreviation SFOP, not TD, and no \"touchdown\" in its type text), a safety scored by the side that lost, and T.J. Watt credited 0 sacks on his own row while the opponent team line reads 3-37",
    "abbr": {
      "7": "DEN",
      "23": "PIT"
    },
    "payload": {
      "header": {
        "competitions": [
          {
            "competitors": [
              {
                "team": {
                  "id": "23"
                },
                "score": "27"
              },
              {
                "team": {
                  "id": "7"
                },
                "score": "5"
              }
            ]
          }
        ]
      },
      "scoringPlays": [
        {
          "team": {
            "id": "23"
          },
          "type": {
            "abbreviation": "SFOP",
            "text": "Sack Opp Fumble Recovery"
          },
          "text": "T.J. Watt Fumble Recovery in End Zone (Chris Boswell Kick)",
          "awayScore": 0,
          "homeScore": 7
        },
        {
          "team": {
            "id": "23"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "DK Metcalf 22 Yd pass from Mason Rudolph (Chris Boswell Kick)",
          "awayScore": 0,
          "homeScore": 14
        },
        {
          "team": {
            "id": "7"
          },
          "type": {
            "abbreviation": "SF",
            "text": "Safety"
          },
          "text": "Alex Singleton Safety",
          "awayScore": 2,
          "homeScore": 14
        },
        {
          "team": {
            "id": "7"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Wil Lutz 44 Yd Field Goal",
          "awayScore": 5,
          "homeScore": 14
        },
        {
          "team": {
            "id": "23"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Chris Boswell 47 Yd Field Goal ",
          "awayScore": 5,
          "homeScore": 17
        },
        {
          "team": {
            "id": "23"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Interception Return Touchdown"
          },
          "text": "Jalen Ramsey 36 Yd Interception Return (Chris Boswell Kick)",
          "awayScore": 5,
          "homeScore": 24
        },
        {
          "team": {
            "id": "23"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Chris Boswell 33 Yd Field Goal",
          "awayScore": 5,
          "homeScore": 27
        }
      ],
      "boxscore": {
        "teams": [
          {
            "team": {
              "id": "7"
            },
            "statistics": [
              {
                "name": "totalYards",
                "displayValue": "205"
              },
              {
                "name": "sacksYardsLost",
                "displayValue": "3-37"
              },
              {
                "name": "fumblesLost",
                "displayValue": "1"
              }
            ]
          },
          {
            "team": {
              "id": "23"
            },
            "statistics": [
              {
                "name": "totalYards",
                "displayValue": "247"
              },
              {
                "name": "sacksYardsLost",
                "displayValue": "1-12"
              },
              {
                "name": "fumblesLost",
                "displayValue": "1"
              }
            ]
          }
        ],
        "players": [
          {
            "team": {
              "id": "7"
            },
            "statistics": [
              {
                "name": "defensive",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Nik Bonitto",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  }
                ]
              },
              {
                "name": "interceptions",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": []
              }
            ]
          },
          {
            "team": {
              "id": "23"
            },
            "statistics": [
              {
                "name": "defensive",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Nick Herbig",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "T.J. Watt",
                    "stats": [
                      "0",
                      "0",
                      "1"
                    ]
                  },
                  {
                    "name": "Cameron Heyward",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Jalen Ramsey",
                    "stats": [
                      "0",
                      "0",
                      "1"
                    ]
                  }
                ]
              },
              {
                "name": "interceptions",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Jalen Ramsey",
                    "stats": [
                      "0",
                      "1",
                      "0"
                    ]
                  },
                  {
                    "name": "Daylen Everette",
                    "stats": [
                      "0",
                      "1",
                      "0"
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    },
    "truth": {
      "PIT": {
        "sack": 3,
        "int": 2,
        "def_td": 2,
        "safe": 0,
        "pts_allow": 3,
        "yds_allow": 205
      },
      "DEN": {
        "sack": 1,
        "int": 0,
        "def_td": 0,
        "safe": 1,
        "pts_allow": 15,
        "yds_allow": 247
      }
    }
  },
  {
    "id": "401873024",
    "week": 8,
    "why": "DAL @ ARI 30-33: a `Fumble Return Touchdown` scored by a Dallas TIGHT END recovering his own offence's fumble - the type text counts it, the player column vetoes it, and Sleeper gives the defence nothing",
    "abbr": {
      "6": "DAL",
      "22": "ARI"
    },
    "payload": {
      "header": {
        "competitions": [
          {
            "competitors": [
              {
                "team": {
                  "id": "6"
                },
                "score": "30"
              },
              {
                "team": {
                  "id": "22"
                },
                "score": "33"
              }
            ]
          }
        ]
      },
      "scoringPlays": [
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Fumble Return Touchdown"
          },
          "text": "James Mitchell 0 Yd Fumble Recovery (Brandon Aubrey Kick)",
          "awayScore": 0,
          "homeScore": 7
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Ryan Flournoy 9 Yd pass from Dak Prescott (Brandon Aubrey Kick)",
          "awayScore": 0,
          "homeScore": 14
        },
        {
          "team": {
            "id": "22"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Chad Ryland 37 Yd Field Goal",
          "awayScore": 3,
          "homeScore": 14
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Brandon Aubrey 31 Yd Field Goal",
          "awayScore": 3,
          "homeScore": 17
        },
        {
          "team": {
            "id": "22"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          },
          "text": "Tyler Allgeier 63 Yd Rush (Chad Ryland Kick)",
          "awayScore": 10,
          "homeScore": 17
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          },
          "text": "Dak Prescott 5 Yd Rush (Brandon Aubrey Kick)",
          "awayScore": 10,
          "homeScore": 24
        },
        {
          "team": {
            "id": "22"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Tyler Allgeier 5 Yd pass from Gardner Minshew II (Chad Ryland Kick)",
          "awayScore": 17,
          "homeScore": 24
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Brandon Aubrey 35 Yd Field Goal",
          "awayScore": 17,
          "homeScore": 27
        },
        {
          "team": {
            "id": "22"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Trey McBride 14 Yd pass from Gardner Minshew II (Chad Ryland Kick)",
          "awayScore": 24,
          "homeScore": 27
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Brandon Aubrey 41 Yd Field Goal",
          "awayScore": 24,
          "homeScore": 30
        },
        {
          "team": {
            "id": "22"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Michael Wilson 13 Yd pass from Gardner Minshew II (Chad Ryland PAT Failed)",
          "awayScore": 30,
          "homeScore": 30
        },
        {
          "team": {
            "id": "22"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Chad Ryland 42 Yd Field Goal ",
          "awayScore": 33,
          "homeScore": 30
        }
      ],
      "boxscore": {
        "teams": [
          {
            "team": {
              "id": "22"
            },
            "statistics": [
              {
                "name": "totalYards",
                "displayValue": "467"
              },
              {
                "name": "sacksYardsLost",
                "displayValue": "5-42"
              },
              {
                "name": "fumblesLost",
                "displayValue": "1"
              }
            ]
          },
          {
            "team": {
              "id": "6"
            },
            "statistics": [
              {
                "name": "totalYards",
                "displayValue": "261"
              },
              {
                "name": "sacksYardsLost",
                "displayValue": "4-27"
              },
              {
                "name": "fumblesLost",
                "displayValue": "0"
              }
            ]
          }
        ],
        "players": [
          {
            "team": {
              "id": "22"
            },
            "statistics": [
              {
                "name": "defensive",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Josh Sweat",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Andrew Billings",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Zaven Collins",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "L.J. Collier",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  }
                ]
              },
              {
                "name": "interceptions",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": []
              }
            ]
          },
          {
            "team": {
              "id": "6"
            },
            "statistics": [
              {
                "name": "defensive",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Quinnen Williams",
                    "stats": [
                      "2",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Donovan Ezeiruaku",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "James Houston",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Von Miller",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  }
                ]
              },
              {
                "name": "interceptions",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Shemar James",
                    "stats": [
                      "0",
                      "1",
                      "0"
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    },
    "truth": {
      "DAL": {
        "sack": 5,
        "int": 1,
        "def_td": 0,
        "safe": 0,
        "pts_allow": 33,
        "yds_allow": 467
      },
      "ARI": {
        "sack": 4,
        "int": 0,
        "def_td": 0,
        "safe": 0,
        "pts_allow": 30,
        "yds_allow": 261
      }
    }
  },
  {
    "id": "401873029",
    "week": 8,
    "why": "NYJ @ LV 33-38: a 95-yard kickoff return touchdown, scored by a man who IS in the defensive group, so the column counts it and the type list must not",
    "abbr": {
      "13": "LV",
      "20": "NYJ"
    },
    "payload": {
      "header": {
        "competitions": [
          {
            "competitors": [
              {
                "team": {
                  "id": "20"
                },
                "score": "33"
              },
              {
                "team": {
                  "id": "13"
                },
                "score": "38"
              }
            ]
          }
        ]
      },
      "scoringPlays": [
        {
          "team": {
            "id": "20"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Jason Sanders 21 Yd Field Goal",
          "awayScore": 0,
          "homeScore": 3
        },
        {
          "team": {
            "id": "13"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Brock Bowers 12 Yd pass from Kirk Cousins (Matt Gay Kick)",
          "awayScore": 7,
          "homeScore": 3
        },
        {
          "team": {
            "id": "20"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Jason Sanders 36 Yd Field Goal",
          "awayScore": 7,
          "homeScore": 6
        },
        {
          "team": {
            "id": "20"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Isaiah Williams 18 Yd pass from Geno Smith (Jason Sanders Kick)",
          "awayScore": 7,
          "homeScore": 13
        },
        {
          "team": {
            "id": "13"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Kickoff Return Touchdown"
          },
          "text": "Dylan Laube 95 Yd Kickoff Return (Matt Gay Kick)",
          "awayScore": 14,
          "homeScore": 13
        },
        {
          "team": {
            "id": "20"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Adonai Mitchell 12 Yd pass from Geno Smith (Jason Sanders Kick)",
          "awayScore": 14,
          "homeScore": 20
        },
        {
          "team": {
            "id": "20"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Jason Sanders 39 Yd Field Goal",
          "awayScore": 14,
          "homeScore": 23
        },
        {
          "team": {
            "id": "13"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Brock Bowers 2 Yd pass from Kirk Cousins (Matt Gay Kick)",
          "awayScore": 21,
          "homeScore": 23
        },
        {
          "team": {
            "id": "20"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          },
          "text": "Braelon Allen 21 Yd Rush (Jason Sanders Kick)",
          "awayScore": 21,
          "homeScore": 30
        },
        {
          "team": {
            "id": "13"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          },
          "text": "Kirk Cousins 1 Yd Rush (Matt Gay Kick)",
          "awayScore": 28,
          "homeScore": 30
        },
        {
          "team": {
            "id": "13"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Jalen Nailor 2 Yd pass from Kirk Cousins (Matt Gay Kick)",
          "awayScore": 35,
          "homeScore": 30
        },
        {
          "team": {
            "id": "20"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Jason Sanders 31 Yd Field Goal",
          "awayScore": 35,
          "homeScore": 33
        },
        {
          "team": {
            "id": "13"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Matt Gay 53 Yd Field Goal",
          "awayScore": 38,
          "homeScore": 33
        }
      ],
      "boxscore": {
        "teams": [
          {
            "team": {
              "id": "13"
            },
            "statistics": [
              {
                "name": "totalYards",
                "displayValue": "333"
              },
              {
                "name": "sacksYardsLost",
                "displayValue": "1-9"
              },
              {
                "name": "fumblesLost",
                "displayValue": "0"
              }
            ]
          },
          {
            "team": {
              "id": "20"
            },
            "statistics": [
              {
                "name": "totalYards",
                "displayValue": "439"
              },
              {
                "name": "sacksYardsLost",
                "displayValue": "2-17"
              },
              {
                "name": "fumblesLost",
                "displayValue": "0"
              }
            ]
          }
        ],
        "players": [
          {
            "team": {
              "id": "13"
            },
            "statistics": [
              {
                "name": "defensive",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Maxx Crosby",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Tim Keenan III",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Dylan Laube",
                    "stats": [
                      "0",
                      "0",
                      "1"
                    ]
                  }
                ]
              },
              {
                "name": "interceptions",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Jeremy Chinn",
                    "stats": [
                      "0",
                      "1",
                      "0"
                    ]
                  }
                ]
              }
            ]
          },
          {
            "team": {
              "id": "20"
            },
            "statistics": [
              {
                "name": "defensive",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Will McDonald IV",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  }
                ]
              },
              {
                "name": "interceptions",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": []
              }
            ]
          }
        ]
      }
    },
    "truth": {
      "NYJ": {
        "sack": 1,
        "int": 0,
        "def_td": 0,
        "safe": 0,
        "pts_allow": 38,
        "yds_allow": 333
      },
      "LV": {
        "sack": 2,
        "int": 1,
        "def_td": 0,
        "safe": 0,
        "pts_allow": 33,
        "yds_allow": 439
      }
    }
  },
  {
    "id": "401873080",
    "week": 12,
    "why": "DAL @ PHI 38-39: a blocked-punt return touchdown, same trap, scored by a defensive-group player; Sleeper books it as def_st_td",
    "abbr": {
      "6": "DAL",
      "21": "PHI"
    },
    "payload": {
      "header": {
        "competitions": [
          {
            "competitors": [
              {
                "team": {
                  "id": "6"
                },
                "score": "38"
              },
              {
                "team": {
                  "id": "21"
                },
                "score": "39"
              }
            ]
          }
        ]
      },
      "scoringPlays": [
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          },
          "text": "Javonte Williams 1 Yd Rush (Brandon Aubrey Kick)",
          "awayScore": 0,
          "homeScore": 7
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "KaVontae Turpin 31 Yd pass from Dak Prescott (Brandon Aubrey Kick)",
          "awayScore": 0,
          "homeScore": 14
        },
        {
          "team": {
            "id": "21"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Jake Elliott 48 Yd Field Goal ",
          "awayScore": 3,
          "homeScore": 14
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          },
          "text": "Javonte Williams 12 Yd Rush (Brandon Aubrey Kick)",
          "awayScore": 3,
          "homeScore": 21
        },
        {
          "team": {
            "id": "21"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "DeVonta Smith 50 Yd pass from Joe Milton (Jake Elliott Kick)",
          "awayScore": 10,
          "homeScore": 21
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Javonte Williams 12 Yd pass from Dak Prescott (Brandon Aubrey Kick)",
          "awayScore": 10,
          "homeScore": 28
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Brandon Aubrey 59 Yd Field Goal ",
          "awayScore": 10,
          "homeScore": 31
        },
        {
          "team": {
            "id": "21"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "DeVonta Smith 45 Yd pass from Joe Milton (Jake Elliott Kick)",
          "awayScore": 17,
          "homeScore": 31
        },
        {
          "team": {
            "id": "21"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Blocked Punt Touchdown"
          },
          "text": "Kenny Moore II 3 Yd return of blocked punt. (Jake Elliott Kick)",
          "awayScore": 24,
          "homeScore": 31
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          },
          "text": "Dak Prescott 14 Yd Rush (Brandon Aubrey Kick)",
          "awayScore": 24,
          "homeScore": 38
        },
        {
          "team": {
            "id": "21"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          },
          "text": "Joe Milton 15 Yd Rush (Two-Point Pass Conversion Failed)",
          "awayScore": 30,
          "homeScore": 38
        },
        {
          "team": {
            "id": "21"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Makai Lemon 24 Yd pass from Joe Milton (Two-Point Pass Conversion Failed)",
          "awayScore": 36,
          "homeScore": 38
        },
        {
          "team": {
            "id": "21"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Jake Elliott 59 Yd Field Goal",
          "awayScore": 39,
          "homeScore": 38
        }
      ],
      "boxscore": {
        "teams": [
          {
            "team": {
              "id": "21"
            },
            "statistics": [
              {
                "name": "totalYards",
                "displayValue": "369"
              },
              {
                "name": "sacksYardsLost",
                "displayValue": "5-30"
              },
              {
                "name": "fumblesLost",
                "displayValue": "0"
              }
            ]
          },
          {
            "team": {
              "id": "6"
            },
            "statistics": [
              {
                "name": "totalYards",
                "displayValue": "416"
              },
              {
                "name": "sacksYardsLost",
                "displayValue": "3-26"
              },
              {
                "name": "fumblesLost",
                "displayValue": "0"
              }
            ]
          }
        ],
        "players": [
          {
            "team": {
              "id": "21"
            },
            "statistics": [
              {
                "name": "defensive",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Jeremiah Trotter Jr.",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Ty Robinson",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Jalen Carter",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Kenny Moore II",
                    "stats": [
                      "0",
                      "0",
                      "1"
                    ]
                  }
                ]
              },
              {
                "name": "interceptions",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Andrew Mukuba",
                    "stats": [
                      "0",
                      "1",
                      "0"
                    ]
                  }
                ]
              }
            ]
          },
          {
            "team": {
              "id": "6"
            },
            "statistics": [
              {
                "name": "defensive",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Quinnen Williams",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Shemar James",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "DeMarvion Overshown",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Rashan Gary",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Donovan Ezeiruaku",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  }
                ]
              },
              {
                "name": "interceptions",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Cobie Durant",
                    "stats": [
                      "0",
                      "1",
                      "0"
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    },
    "truth": {
      "DAL": {
        "sack": 5,
        "int": 1,
        "def_td": 0,
        "safe": 0,
        "pts_allow": 39,
        "yds_allow": 369
      },
      "PHI": {
        "sack": 3,
        "int": 1,
        "def_td": 0,
        "safe": 0,
        "pts_allow": 38,
        "yds_allow": 416
      }
    }
  },
  {
    "id": "401873028",
    "week": 8,
    "why": "JAX @ IND 42-7: a plain interception return touchdown, and the points-allowed subtraction of exactly 6",
    "abbr": {
      "11": "IND",
      "30": "JAX"
    },
    "payload": {
      "header": {
        "competitions": [
          {
            "competitors": [
              {
                "team": {
                  "id": "30"
                },
                "score": "42"
              },
              {
                "team": {
                  "id": "11"
                },
                "score": "7"
              }
            ]
          }
        ]
      },
      "scoringPlays": [
        {
          "team": {
            "id": "30"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Brian Thomas Jr. 12 Yd pass from Trevor Lawrence (Cam Little Kick)",
          "awayScore": 0,
          "homeScore": 7
        },
        {
          "team": {
            "id": "30"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Nate Boerkircher 31 Yd pass from Trevor Lawrence (Cam Little Kick)",
          "awayScore": 0,
          "homeScore": 14
        },
        {
          "team": {
            "id": "30"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          },
          "text": "Bhayshul Tuten 39 Yd Rush (Cam Little Kick)",
          "awayScore": 0,
          "homeScore": 21
        },
        {
          "team": {
            "id": "30"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Interception Return Touchdown"
          },
          "text": "Rayuan Lane III 92 Yd Interception Return (Cam Little Kick)",
          "awayScore": 0,
          "homeScore": 28
        },
        {
          "team": {
            "id": "30"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          },
          "text": "Chris Rodriguez Jr. 28 Yd Rush (Cam Little Kick)",
          "awayScore": 0,
          "homeScore": 35
        },
        {
          "team": {
            "id": "11"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Josh Downs 6 Yd pass from Daniel Jones (Spencer Shrader Kick)",
          "awayScore": 7,
          "homeScore": 35
        },
        {
          "team": {
            "id": "30"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Bhayshul Tuten 25 Yd pass from Trevor Lawrence (Cam Little Kick)",
          "awayScore": 7,
          "homeScore": 42
        }
      ],
      "boxscore": {
        "teams": [
          {
            "team": {
              "id": "11"
            },
            "statistics": [
              {
                "name": "totalYards",
                "displayValue": "243"
              },
              {
                "name": "sacksYardsLost",
                "displayValue": "4-18"
              },
              {
                "name": "fumblesLost",
                "displayValue": "1"
              }
            ]
          },
          {
            "team": {
              "id": "30"
            },
            "statistics": [
              {
                "name": "totalYards",
                "displayValue": "366"
              },
              {
                "name": "sacksYardsLost",
                "displayValue": "3-35"
              },
              {
                "name": "fumblesLost",
                "displayValue": "1"
              }
            ]
          }
        ],
        "players": [
          {
            "team": {
              "id": "11"
            },
            "statistics": [
              {
                "name": "defensive",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "CJ Allen",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Jaylahn Tuimoloau",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Laiatu Latu",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  }
                ]
              },
              {
                "name": "interceptions",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": []
              }
            ]
          },
          {
            "team": {
              "id": "30"
            },
            "statistics": [
              {
                "name": "defensive",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Foyesade Oluokun",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Josh Hines-Allen",
                    "stats": [
                      "0.5",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Rayuan Lane III",
                    "stats": [
                      "0",
                      "0",
                      "1"
                    ]
                  },
                  {
                    "name": "Travon Walker",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Jalen Huskey",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Arik Armstead",
                    "stats": [
                      "0.5",
                      "0",
                      "0"
                    ]
                  }
                ]
              },
              {
                "name": "interceptions",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Rayuan Lane III",
                    "stats": [
                      "0",
                      "1",
                      "0"
                    ]
                  },
                  {
                    "name": "Branson Combs",
                    "stats": [
                      "0",
                      "1",
                      "0"
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    },
    "truth": {
      "JAX": {
        "sack": 4,
        "int": 2,
        "def_td": 1,
        "safe": 0,
        "pts_allow": 7,
        "yds_allow": 243
      },
      "IND": {
        "sack": 3,
        "int": 0,
        "def_td": 0,
        "safe": 0,
        "pts_allow": 36,
        "yds_allow": 366
      }
    }
  },
  {
    "id": "401873047",
    "week": 9,
    "why": "SF @ LV 38-17: an interception return touchdown ESPN typed `Fumble Recovery (Own)` with NO abbreviation. Only the play text says what it was. Costs SF a def_td and LV 6 points allowed if the type text is trusted alone",
    "abbr": {
      "13": "LV",
      "25": "SF"
    },
    "payload": {
      "header": {
        "competitions": [
          {
            "competitors": [
              {
                "team": {
                  "id": "25"
                },
                "score": "38"
              },
              {
                "team": {
                  "id": "13"
                },
                "score": "17"
              }
            ]
          }
        ]
      },
      "scoringPlays": [
        {
          "team": {
            "id": "25"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          },
          "text": "Christian McCaffrey 1 Yd Rush (Eddy Pineiro Kick)",
          "awayScore": 0,
          "homeScore": 7
        },
        {
          "team": {
            "id": "25"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          },
          "text": "Brock Purdy 1 Yd Rush (Eddy Pineiro Kick)",
          "awayScore": 0,
          "homeScore": 14
        },
        {
          "team": {
            "id": "13"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          },
          "text": "Kirk Cousins 2 Yd Rush (Matt Gay Kick)",
          "awayScore": 7,
          "homeScore": 14
        },
        {
          "team": {
            "id": "25"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Christian McCaffrey 12 Yd pass from Brock Purdy (Eddy Pineiro Kick)",
          "awayScore": 7,
          "homeScore": 21
        },
        {
          "team": {
            "id": "13"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Matt Gay 50 Yd Field Goal",
          "awayScore": 10,
          "homeScore": 21
        },
        {
          "team": {
            "id": "25"
          },
          "type": {
            "text": "Fumble Recovery (Own)"
          },
          "text": "Jaden Dugger 35 Yd Interception Return (Eddy Pineiro Kick)",
          "awayScore": 10,
          "homeScore": 28
        },
        {
          "team": {
            "id": "13"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Brock Bowers 21 Yd pass from Kirk Cousins (Matt Gay Kick)",
          "awayScore": 17,
          "homeScore": 28
        },
        {
          "team": {
            "id": "25"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Jordan Watkins 37 Yd pass from Brock Purdy (Eddy Pineiro Kick)",
          "awayScore": 17,
          "homeScore": 35
        },
        {
          "team": {
            "id": "25"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Eddy Pineiro 35 Yd Field Goal",
          "awayScore": 17,
          "homeScore": 38
        }
      ],
      "boxscore": {
        "teams": [
          {
            "team": {
              "id": "13"
            },
            "statistics": [
              {
                "name": "totalYards",
                "displayValue": "240"
              },
              {
                "name": "sacksYardsLost",
                "displayValue": "0-0"
              },
              {
                "name": "fumblesLost",
                "displayValue": "2"
              }
            ]
          },
          {
            "team": {
              "id": "25"
            },
            "statistics": [
              {
                "name": "totalYards",
                "displayValue": "414"
              },
              {
                "name": "sacksYardsLost",
                "displayValue": "1-8"
              },
              {
                "name": "fumblesLost",
                "displayValue": "0"
              }
            ]
          }
        ],
        "players": [
          {
            "team": {
              "id": "13"
            },
            "statistics": [
              {
                "name": "defensive",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Maxx Crosby",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  }
                ]
              },
              {
                "name": "interceptions",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Treydan Stukes",
                    "stats": [
                      "0",
                      "1",
                      "0"
                    ]
                  }
                ]
              }
            ]
          },
          {
            "team": {
              "id": "25"
            },
            "statistics": [
              {
                "name": "defensive",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Jaden Dugger",
                    "stats": [
                      "0",
                      "0",
                      "1"
                    ]
                  }
                ]
              },
              {
                "name": "interceptions",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Jaden Dugger",
                    "stats": [
                      "0",
                      "1",
                      "0"
                    ]
                  },
                  {
                    "name": "Renardo Green",
                    "stats": [
                      "0",
                      "1",
                      "0"
                    ]
                  },
                  {
                    "name": "Malik Mustapha",
                    "stats": [
                      "0",
                      "1",
                      "0"
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    },
    "truth": {
      "SF": {
        "sack": 0,
        "int": 3,
        "def_td": 1,
        "safe": 0,
        "pts_allow": 17,
        "yds_allow": 240
      },
      "LV": {
        "sack": 1,
        "int": 1,
        "def_td": 0,
        "safe": 0,
        "pts_allow": 32,
        "yds_allow": 414
      }
    }
  },
  {
    "id": "401872941",
    "week": 2,
    "why": "LAC @ LV 14-26: a safety ESPN typed `Pass Incompletion` with no abbreviation, its play text reading \"Team Safety\". Costs LV the safety and LAC 2 points allowed",
    "abbr": {
      "13": "LV",
      "24": "LAC"
    },
    "payload": {
      "header": {
        "competitions": [
          {
            "competitors": [
              {
                "team": {
                  "id": "24"
                },
                "score": "14"
              },
              {
                "team": {
                  "id": "13"
                },
                "score": "26"
              }
            ]
          }
        ]
      },
      "scoringPlays": [
        {
          "team": {
            "id": "13"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Tre Tucker 40 Yd pass from Kirk Cousins (Matt Gay Kick)",
          "awayScore": 7,
          "homeScore": 0
        },
        {
          "team": {
            "id": "24"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          },
          "text": "Omarion Hampton 1 Yd Rush (Cameron Dicker Kick)",
          "awayScore": 7,
          "homeScore": 7
        },
        {
          "team": {
            "id": "13"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Matt Gay 59 Yd Field Goal",
          "awayScore": 10,
          "homeScore": 7
        },
        {
          "team": {
            "id": "24"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Oronde Gadsden 10 Yd pass from Justin Herbert (Cameron Dicker Kick)",
          "awayScore": 10,
          "homeScore": 14
        },
        {
          "team": {
            "id": "13"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Cody White 13 Yd pass from Kirk Cousins (Matt Gay Kick)",
          "awayScore": 17,
          "homeScore": 14
        },
        {
          "team": {
            "id": "13"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Cody White 11 Yd pass from Kirk Cousins (Matt Gay Kick)",
          "awayScore": 24,
          "homeScore": 14
        },
        {
          "team": {
            "id": "13"
          },
          "type": {
            "text": "Pass Incompletion"
          },
          "text": "Team Safety",
          "awayScore": 26,
          "homeScore": 14
        }
      ],
      "boxscore": {
        "teams": [
          {
            "team": {
              "id": "13"
            },
            "statistics": [
              {
                "name": "totalYards",
                "displayValue": "305"
              },
              {
                "name": "sacksYardsLost",
                "displayValue": "2-5"
              },
              {
                "name": "fumblesLost",
                "displayValue": "0"
              }
            ]
          },
          {
            "team": {
              "id": "24"
            },
            "statistics": [
              {
                "name": "totalYards",
                "displayValue": "310"
              },
              {
                "name": "sacksYardsLost",
                "displayValue": "3-9"
              },
              {
                "name": "fumblesLost",
                "displayValue": "1"
              }
            ]
          }
        ],
        "players": [
          {
            "team": {
              "id": "13"
            },
            "statistics": [
              {
                "name": "defensive",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Nakobe Dean",
                    "stats": [
                      "0.5",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Eric Stokes",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Malcolm Koonce",
                    "stats": [
                      "1.5",
                      "0",
                      "0"
                    ]
                  }
                ]
              },
              {
                "name": "interceptions",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Hezekiah Masses",
                    "stats": [
                      "0",
                      "2",
                      "0"
                    ]
                  }
                ]
              }
            ]
          },
          {
            "team": {
              "id": "24"
            },
            "statistics": [
              {
                "name": "defensive",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Dalvin Tomlinson",
                    "stats": [
                      "0.5",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Khalil Mack",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Akheem Mesidor",
                    "stats": [
                      "0.5",
                      "0",
                      "0"
                    ]
                  }
                ]
              },
              {
                "name": "interceptions",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Cam Hart",
                    "stats": [
                      "0",
                      "1",
                      "0"
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    },
    "truth": {
      "LAC": {
        "sack": 2,
        "int": 1,
        "def_td": 0,
        "safe": 0,
        "pts_allow": 24,
        "yds_allow": 305
      },
      "LV": {
        "sack": 3,
        "int": 2,
        "def_td": 0,
        "safe": 1,
        "pts_allow": 14,
        "yds_allow": 310
      }
    }
  },
  {
    "id": "401872955",
    "week": 3,
    "why": "WSH @ SEA: a plain PASSING touchdown ESPN also typed `Fumble Recovery (Own)` - the same bogus type text as the SF game above, meaning something completely different. Must NOT count as a defensive touchdown",
    "abbr": {
      "26": "SEA",
      "28": "WSH"
    },
    "payload": {
      "header": {
        "competitions": [
          {
            "competitors": [
              {
                "team": {
                  "id": "28"
                },
                "score": "33"
              },
              {
                "team": {
                  "id": "26"
                },
                "score": "31"
              }
            ]
          }
        ]
      },
      "scoringPlays": [
        {
          "team": {
            "id": "28"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Rachaad White 6 Yd pass from Marcus Mariota (Drew Stevens Kick)",
          "awayScore": 0,
          "homeScore": 7
        },
        {
          "team": {
            "id": "26"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Jaxon Smith-Njigba 1 Yd pass from Sam Darnold (Jason Myers Kick)",
          "awayScore": 7,
          "homeScore": 7
        },
        {
          "team": {
            "id": "28"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Treylon Burks 11 Yd pass from Marcus Mariota (Drew Stevens Kick)",
          "awayScore": 7,
          "homeScore": 14
        },
        {
          "team": {
            "id": "26"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Jason Myers 57 Yd Field Goal",
          "awayScore": 10,
          "homeScore": 14
        },
        {
          "team": {
            "id": "28"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Drew Stevens 57 Yd Field Goal",
          "awayScore": 10,
          "homeScore": 17
        },
        {
          "team": {
            "id": "28"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Terry McLaurin 30 Yd pass from Marcus Mariota (Drew Stevens Kick)",
          "awayScore": 10,
          "homeScore": 24
        },
        {
          "team": {
            "id": "26"
          },
          "type": {
            "text": "Fumble Recovery (Own)"
          },
          "text": "Eric Saubert 13 Yd pass from Sam Darnold (Jason Myers Kick)",
          "awayScore": 17,
          "homeScore": 24
        },
        {
          "team": {
            "id": "26"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Jaxon Smith-Njigba 11 Yd pass from Sam Darnold (Jason Myers Kick)",
          "awayScore": 24,
          "homeScore": 24
        },
        {
          "team": {
            "id": "28"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Drew Stevens 36 Yd Field Goal",
          "awayScore": 24,
          "homeScore": 27
        },
        {
          "team": {
            "id": "28"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Interception Return Touchdown"
          },
          "text": "Kain Medrano 50 Yd Interception Return (Drew Stevens PAT Failed)",
          "awayScore": 24,
          "homeScore": 33
        },
        {
          "team": {
            "id": "26"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Cooper Kupp 7 Yd pass from Sam Darnold (Jason Myers Kick)",
          "awayScore": 31,
          "homeScore": 33
        }
      ],
      "boxscore": {
        "teams": [
          {
            "team": {
              "id": "26"
            },
            "statistics": [
              {
                "name": "totalYards",
                "displayValue": "437"
              },
              {
                "name": "sacksYardsLost",
                "displayValue": "0-0"
              },
              {
                "name": "fumblesLost",
                "displayValue": "1"
              }
            ]
          },
          {
            "team": {
              "id": "28"
            },
            "statistics": [
              {
                "name": "totalYards",
                "displayValue": "258"
              },
              {
                "name": "sacksYardsLost",
                "displayValue": "2-7"
              },
              {
                "name": "fumblesLost",
                "displayValue": "0"
              }
            ]
          }
        ],
        "players": [
          {
            "team": {
              "id": "26"
            },
            "statistics": [
              {
                "name": "defensive",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Derick Hall",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Leonard Williams",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  }
                ]
              },
              {
                "name": "interceptions",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": []
              }
            ]
          },
          {
            "team": {
              "id": "28"
            },
            "statistics": [
              {
                "name": "defensive",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Kain Medrano",
                    "stats": [
                      "0",
                      "0",
                      "1"
                    ]
                  }
                ]
              },
              {
                "name": "interceptions",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Kain Medrano",
                    "stats": [
                      "0",
                      "1",
                      "0"
                    ]
                  },
                  {
                    "name": "Sonny Styles",
                    "stats": [
                      "0",
                      "1",
                      "0"
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    },
    "truth": {
      "WSH": {
        "sack": 0,
        "int": 2,
        "def_td": 1,
        "safe": 0,
        "pts_allow": 31,
        "yds_allow": 437
      },
      "SEA": {
        "sack": 2,
        "int": 0,
        "def_td": 0,
        "safe": 0,
        "pts_allow": 27,
        "yds_allow": 258
      }
    }
  },
  {
    "id": "401872959",
    "week": 3,
    "why": "TB @ MIN: an 86-yard punt return touchdown scored by a pure returner who is in NO defensive group, so the column never counted it. Subtracting returns from the column over-subtracts here",
    "abbr": {
      "16": "MIN",
      "27": "TB"
    },
    "payload": {
      "header": {
        "competitions": [
          {
            "competitors": [
              {
                "team": {
                  "id": "27"
                },
                "score": "16"
              },
              {
                "team": {
                  "id": "16"
                },
                "score": "23"
              }
            ]
          }
        ]
      },
      "scoringPlays": [
        {
          "team": {
            "id": "16"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Will Reichard 54 Yd Field Goal",
          "awayScore": 3,
          "homeScore": 0
        },
        {
          "team": {
            "id": "16"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Punt Return Touchdown"
          },
          "text": "Myles Price 86 Yd Punt Return (Will Reichard Kick)",
          "awayScore": 10,
          "homeScore": 0
        },
        {
          "team": {
            "id": "27"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Ted Hurst III 40 Yd pass from Baker Mayfield (Chase McLaughlin Kick)",
          "awayScore": 10,
          "homeScore": 7
        },
        {
          "team": {
            "id": "27"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Chase McLaughlin 28 Yd Field Goal",
          "awayScore": 10,
          "homeScore": 10
        },
        {
          "team": {
            "id": "16"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          },
          "text": "Jordan Addison 41 Yd pass from Kyler Murray (Will Reichard Kick)",
          "awayScore": 17,
          "homeScore": 10
        },
        {
          "team": {
            "id": "27"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Chase McLaughlin 38 Yd Field Goal",
          "awayScore": 17,
          "homeScore": 13
        },
        {
          "team": {
            "id": "27"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Chase McLaughlin 54 Yd Field Goal",
          "awayScore": 17,
          "homeScore": 16
        },
        {
          "team": {
            "id": "16"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Will Reichard 56 Yd Field Goal",
          "awayScore": 20,
          "homeScore": 16
        },
        {
          "team": {
            "id": "16"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          },
          "text": "Will Reichard 43 Yd Field Goal ",
          "awayScore": 23,
          "homeScore": 16
        }
      ],
      "boxscore": {
        "teams": [
          {
            "team": {
              "id": "16"
            },
            "statistics": [
              {
                "name": "totalYards",
                "displayValue": "230"
              },
              {
                "name": "sacksYardsLost",
                "displayValue": "3-16"
              },
              {
                "name": "fumblesLost",
                "displayValue": "0"
              }
            ]
          },
          {
            "team": {
              "id": "27"
            },
            "statistics": [
              {
                "name": "totalYards",
                "displayValue": "243"
              },
              {
                "name": "sacksYardsLost",
                "displayValue": "6-31"
              },
              {
                "name": "fumblesLost",
                "displayValue": "0"
              }
            ]
          }
        ],
        "players": [
          {
            "team": {
              "id": "16"
            },
            "statistics": [
              {
                "name": "defensive",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Eric Wilson",
                    "stats": [
                      "1.5",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Joshua Metellus",
                    "stats": [
                      "0.5",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Blake Cashman",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Kyle Van Noy",
                    "stats": [
                      "1.5",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Dallas Turner",
                    "stats": [
                      "0.5",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Andrew Van Ginkel",
                    "stats": [
                      "0.5",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Ivan Pace Jr.",
                    "stats": [
                      "0.5",
                      "0",
                      "0"
                    ]
                  }
                ]
              },
              {
                "name": "interceptions",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Andrew Van Ginkel",
                    "stats": [
                      "0",
                      "1",
                      "0"
                    ]
                  },
                  {
                    "name": "Isaiah Rodgers",
                    "stats": [
                      "0",
                      "1",
                      "0"
                    ]
                  }
                ]
              }
            ]
          },
          {
            "team": {
              "id": "27"
            },
            "statistics": [
              {
                "name": "defensive",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "Alex Anzalone",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "David Walker",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  },
                  {
                    "name": "Anthony Nelson",
                    "stats": [
                      "1",
                      "0",
                      "0"
                    ]
                  }
                ]
              },
              {
                "name": "interceptions",
                "keys": [
                  "sacks",
                  "interceptions",
                  "defensiveTouchdowns"
                ],
                "athletes": [
                  {
                    "name": "A'Shawn Robinson",
                    "stats": [
                      "0",
                      "1",
                      "0"
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    },
    "truth": {
      "TB": {
        "sack": 3,
        "int": 1,
        "def_td": 0,
        "safe": 0,
        "pts_allow": 23,
        "yds_allow": 230
      },
      "MIN": {
        "sack": 6,
        "int": 2,
        "def_td": 0,
        "safe": 0,
        "pts_allow": 16,
        "yds_allow": 243
      }
    }
  }
];
