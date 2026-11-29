// Real ESPN summary fragments for the five week-8 and week-12 games that
// carry every trap in team-defence counting, each paired with the counts
// Sleeper's own weekly stats file awarded for the same team-week.
//
// Generated from the live endpoints and then frozen. The pairing is the whole
// point: a fixture without its upstream truth tests nothing. Regenerate only
// against completed games, and keep the truth beside the payload.
//
// Reduced to just the fields `teamDefence()` reads - the three stat columns
// it uses, and only the player rows with a non-zero value among them, since
// the code sums and zero rows cannot change a sum. Athlete names are carried
// for readability only; nothing reads them.
export const DEFENCE_FIXTURES = [
  {
    "id": "401873083",
    "week": 12,
    "why": "PIT @ DEN 27-5: a sack-fumble recovery in the end zone (no \"return\" in its type text), a safety by the DEFENCE of the team that lost, and T.J. Watt credited 0 sacks on his own row",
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
          }
        },
        {
          "team": {
            "id": "23"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          }
        },
        {
          "team": {
            "id": "7"
          },
          "type": {
            "abbreviation": "SF",
            "text": "Safety"
          }
        },
        {
          "team": {
            "id": "7"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          }
        },
        {
          "team": {
            "id": "23"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          }
        },
        {
          "team": {
            "id": "23"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Interception Return Touchdown"
          }
        },
        {
          "team": {
            "id": "23"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          }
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
        "pts_allow": 3
      },
      "DEN": {
        "sack": 1,
        "int": 0,
        "def_td": 0,
        "safe": 1,
        "pts_allow": 15
      }
    }
  },
  {
    "id": "401873024",
    "week": 8,
    "why": "DAL @ ARI 30-33: a `Fumble Return Touchdown` scored by a Dallas TIGHT END on his own offence's fumble - a text match counts it, Sleeper does not",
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
          }
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          }
        },
        {
          "team": {
            "id": "22"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          }
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          }
        },
        {
          "team": {
            "id": "22"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          }
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          }
        },
        {
          "team": {
            "id": "22"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          }
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          }
        },
        {
          "team": {
            "id": "22"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          }
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          }
        },
        {
          "team": {
            "id": "22"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          }
        },
        {
          "team": {
            "id": "22"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          }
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
        "pts_allow": 33
      },
      "ARI": {
        "sack": 4,
        "int": 0,
        "def_td": 0,
        "safe": 0,
        "pts_allow": 30
      }
    }
  },
  {
    "id": "401873029",
    "week": 8,
    "why": "NYJ @ LV 33-38: a 95-yard kickoff return touchdown, which the player defensiveTouchdowns column wrongly counts as defensive",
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
          }
        },
        {
          "team": {
            "id": "13"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          }
        },
        {
          "team": {
            "id": "20"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          }
        },
        {
          "team": {
            "id": "20"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          }
        },
        {
          "team": {
            "id": "13"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Kickoff Return Touchdown"
          }
        },
        {
          "team": {
            "id": "20"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          }
        },
        {
          "team": {
            "id": "20"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          }
        },
        {
          "team": {
            "id": "13"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          }
        },
        {
          "team": {
            "id": "20"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          }
        },
        {
          "team": {
            "id": "13"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          }
        },
        {
          "team": {
            "id": "13"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          }
        },
        {
          "team": {
            "id": "20"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          }
        },
        {
          "team": {
            "id": "13"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          }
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
        "pts_allow": 38
      },
      "LV": {
        "sack": 2,
        "int": 1,
        "def_td": 0,
        "safe": 0,
        "pts_allow": 33
      }
    }
  },
  {
    "id": "401873080",
    "week": 12,
    "why": "DAL @ PHI 38-39: a blocked-punt return touchdown, same trap, and Sleeper books it as def_st_td",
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
          }
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          }
        },
        {
          "team": {
            "id": "21"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          }
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          }
        },
        {
          "team": {
            "id": "21"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          }
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          }
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          }
        },
        {
          "team": {
            "id": "21"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          }
        },
        {
          "team": {
            "id": "21"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Blocked Punt Touchdown"
          }
        },
        {
          "team": {
            "id": "6"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          }
        },
        {
          "team": {
            "id": "21"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          }
        },
        {
          "team": {
            "id": "21"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          }
        },
        {
          "team": {
            "id": "21"
          },
          "type": {
            "abbreviation": "FG",
            "text": "Field Goal Good"
          }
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
        "pts_allow": 39
      },
      "PHI": {
        "sack": 3,
        "int": 1,
        "def_td": 0,
        "safe": 0,
        "pts_allow": 38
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
          }
        },
        {
          "team": {
            "id": "30"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          }
        },
        {
          "team": {
            "id": "30"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          }
        },
        {
          "team": {
            "id": "30"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Interception Return Touchdown"
          }
        },
        {
          "team": {
            "id": "30"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Rushing Touchdown"
          }
        },
        {
          "team": {
            "id": "11"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          }
        },
        {
          "team": {
            "id": "30"
          },
          "type": {
            "abbreviation": "TD",
            "text": "Passing Touchdown"
          }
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
        "pts_allow": 7
      },
      "IND": {
        "sack": 3,
        "int": 0,
        "def_td": 0,
        "safe": 0,
        "pts_allow": 36
      }
    }
  }
];
