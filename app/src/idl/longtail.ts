/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/longtail.json`.
 */
export type Longtail = {
  "address": "CShwrxef7YhBNt9fnxPFXSuqFwFcSawjgEoC3NA4GBLj",
  "metadata": {
    "name": "longtail",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Experimental fully collateralized P2P long/short derivative for long-tail Solana tokens"
  },
  "instructions": [
    {
      "name": "cancelExit",
      "docs": [
        "Seller withdraws a listing (also works after the position was settled)."
      ],
      "discriminator": [
        32,
        59,
        254,
        50,
        60,
        16,
        49,
        75
      ],
      "accounts": [
        {
          "name": "seller",
          "writable": true,
          "signer": true,
          "relations": [
            "listing"
          ]
        },
        {
          "name": "listing",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "cancelOrder",
      "docs": [
        "Maker cancels (or closes a fully filled order); remaining locked collateral returns to free."
      ],
      "discriminator": [
        95,
        129,
        237,
        240,
        8,
        49,
        223,
        132
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true,
          "relations": [
            "user",
            "order"
          ]
        },
        {
          "name": "market",
          "relations": [
            "user",
            "order"
          ]
        },
        {
          "name": "user",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "order",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "commitLock",
      "docs": [
        "Voluntary commitment: the long holder gives up the right to close or transfer the",
        "long before `until`. Can only be extended. Not a guarantee against token manipulation."
      ],
      "discriminator": [
        153,
        216,
        159,
        85,
        15,
        17,
        25,
        179
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "position",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "until",
          "type": "i64"
        }
      ]
    },
    {
      "name": "deposit",
      "discriminator": [
        242,
        35,
        198,
        137,
        82,
        225,
        242,
        182
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "market"
        },
        {
          "name": "user",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "ownerToken",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "relations": [
            "market"
          ]
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "fillOrder",
      "docs": [
        "Taker takes the opposite side of `amount` of a resting order at the current",
        "fresh oracle price. Creates a matched position with equal collateral per side."
      ],
      "discriminator": [
        232,
        122,
        115,
        25,
        199,
        143,
        136,
        162
      ],
      "accounts": [
        {
          "name": "taker",
          "writable": true,
          "signer": true
        },
        {
          "name": "market",
          "writable": true,
          "relations": [
            "order",
            "makerUser",
            "takerUser"
          ]
        },
        {
          "name": "order",
          "writable": true
        },
        {
          "name": "makerUser",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "order.owner",
                "account": "order"
              }
            ]
          }
        },
        {
          "name": "takerUser",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "taker"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  115,
                  105,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "market.positionCount",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "initializeConfig",
      "docs": [
        "One-time protocol config, callable only by the program upgrade authority.",
        "Fixes the collateral mint for every market and names the market creator."
      ],
      "discriminator": [
        208,
        127,
        21,
        1,
        194,
        190,
        196,
        70
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "collateralMint"
        },
        {
          "name": "program",
          "docs": [
            "Only the program upgrade authority can create the config (prevents squatting)."
          ],
          "address": "CShwrxef7YhBNt9fnxPFXSuqFwFcSawjgEoC3NA4GBLj"
        },
        {
          "name": "programData"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "marketCreator",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "initializeMarket",
      "docs": [
        "Market creation: signer must be the config admin or the delegated market creator",
        "(an automated, eligibility-checking service). The market is always administered by",
        "the config admin, never by the creator, so a creator key cannot later alter markets.",
        "Collateral mint is fixed by config; PDA seeds make one canonical market per token.",
        "`initial_restricted`: identified developer wallets from the creator's assessment. After",
        "creation only the admin can change the list (set_restricted), so a creator key can",
        "never later remove a developer."
      ],
      "discriminator": [
        35,
        35,
        189,
        193,
        155,
        48,
        170,
        203
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "arg",
                "path": "p.tokenMint"
              },
              {
                "kind": "account",
                "path": "collateralMint"
              }
            ]
          }
        },
        {
          "name": "collateralMint",
          "relations": [
            "config"
          ]
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market"
              }
            ]
          }
        },
        {
          "name": "config",
          "docs": [
            "Creator authorization + fixed collateral mint come from config (see initialize_market)."
          ],
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "p",
          "type": {
            "defined": {
              "name": "marketParams"
            }
          }
        },
        {
          "name": "initialRestricted",
          "type": {
            "vec": "pubkey"
          }
        }
      ]
    },
    {
      "name": "listExit",
      "docs": [
        "List one side of a position for transfer at the oracle mark. `min_proceeds` (0 = any)",
        "protects the seller. The listing never moves funds by itself."
      ],
      "discriminator": [
        188,
        63,
        244,
        76,
        159,
        185,
        154,
        48
      ],
      "accounts": [
        {
          "name": "seller",
          "writable": true,
          "signer": true
        },
        {
          "name": "position"
        },
        {
          "name": "listing",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  120,
                  105,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "position"
              },
              {
                "kind": "arg",
                "path": "side"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "side",
          "type": {
            "defined": {
              "name": "side"
            }
          }
        },
        {
          "name": "minProceeds",
          "type": "u64"
        }
      ]
    },
    {
      "name": "placeOrder",
      "docs": [
        "Place a resting order; its collateral moves free -> locked immediately.",
        "limit_price: long fills only if oracle <= limit; short only if oracle >= limit; 0 = any."
      ],
      "discriminator": [
        51,
        194,
        155,
        175,
        109,
        130,
        96,
        106
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true,
          "relations": [
            "user"
          ]
        },
        {
          "name": "market",
          "relations": [
            "user"
          ]
        },
        {
          "name": "user",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "order",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  111,
                  114,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "owner"
              },
              {
                "kind": "arg",
                "path": "nonce"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "nonce",
          "type": "u64"
        },
        {
          "name": "side",
          "type": {
            "defined": {
              "name": "side"
            }
          }
        },
        {
          "name": "collateral",
          "type": "u64"
        },
        {
          "name": "limitPrice",
          "type": "u64"
        }
      ]
    },
    {
      "name": "refundStalePosition",
      "docs": [
        "Escape hatch: if the oracle has been silent, or the market has been paused, for",
        "`refund_after_secs`, anyone may unwind a position returning each side its",
        "original collateral (no P&L). The authority therefore cannot freeze funds forever."
      ],
      "discriminator": [
        104,
        67,
        167,
        203,
        97,
        173,
        200,
        5
      ],
      "accounts": [
        {
          "name": "caller",
          "writable": true,
          "signer": true
        },
        {
          "name": "market",
          "writable": true,
          "relations": [
            "position",
            "longUser",
            "shortUser"
          ]
        },
        {
          "name": "position",
          "docs": [
            "Closed on settlement; rent returns to whoever paid it (the taker)."
          ],
          "writable": true
        },
        {
          "name": "longUser",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "position.longOwner",
                "account": "position"
              }
            ]
          }
        },
        {
          "name": "shortUser",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "position.shortOwner",
                "account": "position"
              }
            ]
          }
        },
        {
          "name": "rentReceiver",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "setMarketCreator",
      "discriminator": [
        39,
        2,
        150,
        132,
        27,
        188,
        72,
        48
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "marketCreator",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "setPaused",
      "discriminator": [
        91,
        60,
        125,
        192,
        176,
        225,
        166,
        218
      ],
      "accounts": [
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "market"
          ]
        },
        {
          "name": "market",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "paused",
          "type": "bool"
        }
      ]
    },
    {
      "name": "setRestricted",
      "docs": [
        "Replace the market's list of identified developer wallets."
      ],
      "discriminator": [
        120,
        124,
        243,
        15,
        149,
        228,
        87,
        218
      ],
      "accounts": [
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "market"
          ]
        },
        {
          "name": "market",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "wallets",
          "type": {
            "vec": "pubkey"
          }
        }
      ]
    },
    {
      "name": "settlePosition",
      "docs": [
        "Settle a matched position at the current fresh, unpaused oracle price.",
        "Callable by either counterparty at any time, or by anyone once one side's",
        "equity is exhausted (bounded-loss liquidation). Both sides settle together,",
        "so closing never leaves unbacked exposure."
      ],
      "discriminator": [
        33,
        156,
        74,
        218,
        215,
        42,
        112,
        175
      ],
      "accounts": [
        {
          "name": "caller",
          "writable": true,
          "signer": true
        },
        {
          "name": "market",
          "writable": true,
          "relations": [
            "position",
            "longUser",
            "shortUser"
          ]
        },
        {
          "name": "position",
          "docs": [
            "Closed on settlement; rent returns to whoever paid it (the taker)."
          ],
          "writable": true
        },
        {
          "name": "longUser",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "position.longOwner",
                "account": "position"
              }
            ]
          }
        },
        {
          "name": "shortUser",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "position.shortOwner",
                "account": "position"
              }
            ]
          }
        },
        {
          "name": "rentReceiver",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "splitPosition",
      "docs": [
        "Split `amount` per side off a position into a new position with identical terms and",
        "owners (either owner may call). Economically neutral up to 1 micro-unit of rounding;",
        "enables partial exits (split, then list the new part). Ledger totals are unchanged."
      ],
      "discriminator": [
        172,
        241,
        221,
        138,
        161,
        29,
        253,
        42
      ],
      "accounts": [
        {
          "name": "caller",
          "writable": true,
          "signer": true
        },
        {
          "name": "market",
          "writable": true,
          "relations": [
            "position",
            "longUser",
            "shortUser"
          ]
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "newPosition",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  115,
                  105,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "market.positionCount",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "longUser",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "position.longOwner",
                "account": "position"
              }
            ]
          }
        },
        {
          "name": "shortUser",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "position.shortOwner",
                "account": "position"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "takeExit",
      "docs": [
        "Buyer takes over a listed side, paying the side's current equity E (at a fresh,",
        "unpaused oracle price) to the seller. The pair's escrow and the counterparty's",
        "terms are untouched: buyer.free -= E; buyer.locked += C; seller.locked -= C; seller.free += E."
      ],
      "discriminator": [
        182,
        232,
        208,
        186,
        94,
        186,
        248,
        253
      ],
      "accounts": [
        {
          "name": "buyer",
          "signer": true
        },
        {
          "name": "market",
          "relations": [
            "position",
            "listing",
            "sellerUser",
            "buyerUser"
          ]
        },
        {
          "name": "position",
          "writable": true,
          "relations": [
            "listing"
          ]
        },
        {
          "name": "listing",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  120,
                  105,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "position"
              },
              {
                "kind": "account",
                "path": "listing.side",
                "account": "exitListing"
              }
            ]
          }
        },
        {
          "name": "sellerWallet",
          "writable": true
        },
        {
          "name": "sellerUser",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "listing.seller",
                "account": "exitListing"
              }
            ]
          }
        },
        {
          "name": "buyerUser",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "buyer"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "maxCost",
          "type": "u64"
        }
      ]
    },
    {
      "name": "updateMarketParams",
      "discriminator": [
        70,
        117,
        202,
        191,
        205,
        174,
        92,
        82
      ],
      "accounts": [
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "market"
          ]
        },
        {
          "name": "market",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "p",
          "type": {
            "defined": {
              "name": "marketParams"
            }
          }
        }
      ]
    },
    {
      "name": "updatePrice",
      "docs": [
        "Trusted, disclosed price updater. A jump larger than `max_price_move_bps`",
        "is recorded but pauses the market (no new exposure, no ordinary settlement)",
        "until the authority reviews it.",
        "`conf_bps`: max divergence among the aggregated pools; `sources`: independent pools used.",
        "Both are recorded for transparency (they come from the same trusted keeper)."
      ],
      "discriminator": [
        61,
        34,
        117,
        155,
        75,
        34,
        123,
        208
      ],
      "accounts": [
        {
          "name": "oracleAuthority",
          "signer": true,
          "relations": [
            "market"
          ]
        },
        {
          "name": "market",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "price",
          "type": "u64"
        },
        {
          "name": "confBps",
          "type": "u16"
        },
        {
          "name": "sources",
          "type": "u8"
        }
      ]
    },
    {
      "name": "withdraw",
      "discriminator": [
        183,
        18,
        70,
        156,
        148,
        109,
        161,
        34
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true,
          "relations": [
            "user"
          ]
        },
        {
          "name": "market",
          "relations": [
            "user"
          ]
        },
        {
          "name": "user",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "ownerToken",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "relations": [
            "market"
          ]
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "config",
      "discriminator": [
        155,
        12,
        170,
        224,
        30,
        250,
        204,
        130
      ]
    },
    {
      "name": "exitListing",
      "discriminator": [
        101,
        25,
        102,
        10,
        104,
        130,
        134,
        56
      ]
    },
    {
      "name": "market",
      "discriminator": [
        219,
        190,
        213,
        55,
        0,
        227,
        198,
        154
      ]
    },
    {
      "name": "order",
      "discriminator": [
        134,
        173,
        223,
        185,
        77,
        86,
        28,
        51
      ]
    },
    {
      "name": "position",
      "discriminator": [
        170,
        188,
        143,
        228,
        122,
        64,
        247,
        208
      ]
    },
    {
      "name": "userAccount",
      "discriminator": [
        211,
        33,
        136,
        16,
        186,
        110,
        242,
        127
      ]
    }
  ],
  "events": [
    {
      "name": "exitListed",
      "discriminator": [
        232,
        47,
        139,
        180,
        144,
        27,
        94,
        39
      ]
    },
    {
      "name": "exitTaken",
      "discriminator": [
        145,
        41,
        213,
        218,
        37,
        255,
        194,
        121
      ]
    },
    {
      "name": "lockCommitted",
      "discriminator": [
        171,
        182,
        146,
        140,
        167,
        194,
        136,
        35
      ]
    },
    {
      "name": "marketCreated",
      "discriminator": [
        88,
        184,
        130,
        231,
        226,
        84,
        6,
        58
      ]
    },
    {
      "name": "orderCancelled",
      "discriminator": [
        108,
        56,
        128,
        68,
        168,
        113,
        168,
        239
      ]
    },
    {
      "name": "orderPlaced",
      "discriminator": [
        96,
        130,
        204,
        234,
        169,
        219,
        216,
        227
      ]
    },
    {
      "name": "pauseChanged",
      "discriminator": [
        238,
        188,
        213,
        78,
        134,
        209,
        178,
        218
      ]
    },
    {
      "name": "positionOpened",
      "discriminator": [
        237,
        175,
        243,
        230,
        147,
        117,
        101,
        121
      ]
    },
    {
      "name": "positionSettled",
      "discriminator": [
        75,
        100,
        92,
        189,
        245,
        116,
        252,
        221
      ]
    },
    {
      "name": "positionSplit",
      "discriminator": [
        5,
        144,
        121,
        43,
        146,
        210,
        116,
        5
      ]
    },
    {
      "name": "priceUpdated",
      "discriminator": [
        154,
        72,
        87,
        150,
        246,
        230,
        23,
        217
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "invalidParams",
      "msg": "Invalid market parameters"
    },
    {
      "code": 6001,
      "name": "unauthorized",
      "msg": "Unauthorized"
    },
    {
      "code": 6002,
      "name": "invalidAmount",
      "msg": "Invalid amount"
    },
    {
      "code": 6003,
      "name": "invalidPrice",
      "msg": "Invalid price"
    },
    {
      "code": 6004,
      "name": "stalePrice",
      "msg": "Oracle price is stale"
    },
    {
      "code": 6005,
      "name": "marketPaused",
      "msg": "Market is paused"
    },
    {
      "code": 6006,
      "name": "insufficientFreeCollateral",
      "msg": "Insufficient free collateral"
    },
    {
      "code": 6007,
      "name": "belowMinimum",
      "msg": "Below minimum order size"
    },
    {
      "code": 6008,
      "name": "aboveMaximum",
      "msg": "Above maximum order size"
    },
    {
      "code": 6009,
      "name": "developerShortForbidden",
      "msg": "Identified developer wallets cannot take short exposure on their own token"
    },
    {
      "code": 6010,
      "name": "orderOverfill",
      "msg": "Fill exceeds remaining order size"
    },
    {
      "code": 6011,
      "name": "selfMatch",
      "msg": "Cannot fill your own order"
    },
    {
      "code": 6012,
      "name": "limitPriceNotMet",
      "msg": "Limit price not met"
    },
    {
      "code": 6013,
      "name": "openInterestCap",
      "msg": "Open interest cap reached"
    },
    {
      "code": 6014,
      "name": "notAuthorizedToSettle",
      "msg": "Only a counterparty may settle a position that is not exhausted"
    },
    {
      "code": 6015,
      "name": "oracleNotAbandoned",
      "msg": "Oracle silent / market paused not long enough for a refund"
    },
    {
      "code": 6016,
      "name": "tooManyRestricted",
      "msg": "Too many restricted wallets"
    },
    {
      "code": 6017,
      "name": "mathOverflow",
      "msg": "Math overflow"
    },
    {
      "code": 6018,
      "name": "accountingViolation",
      "msg": "Accounting invariant violated"
    },
    {
      "code": 6019,
      "name": "notSideOwner",
      "msg": "Signer does not hold that side of the position"
    },
    {
      "code": 6020,
      "name": "lockActive",
      "msg": "Long is under a voluntary commitment lock"
    },
    {
      "code": 6021,
      "name": "equityTooLow",
      "msg": "Side equity below the transfer minimum (25% of collateral)"
    },
    {
      "code": 6022,
      "name": "proceedsBelowMinimum",
      "msg": "Exit proceeds below the seller's minimum"
    },
    {
      "code": 6023,
      "name": "costAboveMaximum",
      "msg": "Exit cost above the buyer's maximum"
    },
    {
      "code": 6024,
      "name": "invalidLock",
      "msg": "Invalid lock time"
    }
  ],
  "types": [
    {
      "name": "config",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "marketCreator",
            "type": "pubkey"
          },
          {
            "name": "collateralMint",
            "type": "pubkey"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "exitListed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "position",
            "type": "pubkey"
          },
          {
            "name": "side",
            "type": {
              "defined": {
                "name": "side"
              }
            }
          },
          {
            "name": "seller",
            "type": "pubkey"
          },
          {
            "name": "minProceeds",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "exitListing",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "position",
            "type": "pubkey"
          },
          {
            "name": "side",
            "type": {
              "defined": {
                "name": "side"
              }
            }
          },
          {
            "name": "seller",
            "type": "pubkey"
          },
          {
            "name": "minProceeds",
            "type": "u64"
          },
          {
            "name": "createdTs",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "exitTaken",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "position",
            "type": "pubkey"
          },
          {
            "name": "side",
            "type": {
              "defined": {
                "name": "side"
              }
            }
          },
          {
            "name": "seller",
            "type": "pubkey"
          },
          {
            "name": "buyer",
            "type": "pubkey"
          },
          {
            "name": "price",
            "type": "u64"
          },
          {
            "name": "proceeds",
            "type": "u64"
          },
          {
            "name": "collateral",
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "lockCommitted",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "position",
            "type": "pubkey"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "collateral",
            "type": "u64"
          },
          {
            "name": "until",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "market",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "authority",
            "type": "pubkey"
          },
          {
            "name": "tokenMint",
            "type": "pubkey"
          },
          {
            "name": "collateralMint",
            "type": "pubkey"
          },
          {
            "name": "vault",
            "type": "pubkey"
          },
          {
            "name": "oracleAuthority",
            "type": "pubkey"
          },
          {
            "name": "leverageBps",
            "type": "u16"
          },
          {
            "name": "minCollateral",
            "type": "u64"
          },
          {
            "name": "maxOrderCollateral",
            "type": "u64"
          },
          {
            "name": "maxOpenInterest",
            "type": "u64"
          },
          {
            "name": "maxStalenessSecs",
            "type": "i64"
          },
          {
            "name": "maxPriceMoveBps",
            "type": "u16"
          },
          {
            "name": "refundAfterSecs",
            "type": "i64"
          },
          {
            "name": "paused",
            "type": "bool"
          },
          {
            "name": "pausedAt",
            "type": "i64"
          },
          {
            "name": "price",
            "type": "u64"
          },
          {
            "name": "lastPriceTs",
            "type": "i64"
          },
          {
            "name": "longOpenInterest",
            "type": "u64"
          },
          {
            "name": "shortOpenInterest",
            "type": "u64"
          },
          {
            "name": "positionCount",
            "type": "u64"
          },
          {
            "name": "restricted",
            "type": {
              "array": [
                "pubkey",
                8
              ]
            }
          },
          {
            "name": "restrictedCount",
            "type": "u8"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "vaultBump",
            "type": "u8"
          },
          {
            "name": "pauseReason",
            "type": "u8"
          },
          {
            "name": "lastConfBps",
            "type": "u16"
          },
          {
            "name": "lastSources",
            "type": "u8"
          },
          {
            "name": "matchedVolume",
            "type": "u64"
          },
          {
            "name": "createdBy",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "marketCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "tokenMint",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "marketParams",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "tokenMint",
            "type": "pubkey"
          },
          {
            "name": "oracleAuthority",
            "type": "pubkey"
          },
          {
            "name": "leverageBps",
            "type": "u16"
          },
          {
            "name": "minCollateral",
            "type": "u64"
          },
          {
            "name": "maxOrderCollateral",
            "type": "u64"
          },
          {
            "name": "maxOpenInterest",
            "type": "u64"
          },
          {
            "name": "maxStalenessSecs",
            "type": "i64"
          },
          {
            "name": "maxPriceMoveBps",
            "type": "u16"
          },
          {
            "name": "refundAfterSecs",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "order",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "nonce",
            "type": "u64"
          },
          {
            "name": "side",
            "type": {
              "defined": {
                "name": "side"
              }
            }
          },
          {
            "name": "collateral",
            "type": "u64"
          },
          {
            "name": "remaining",
            "type": "u64"
          },
          {
            "name": "limitPrice",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "orderCancelled",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "order",
            "type": "pubkey"
          },
          {
            "name": "refunded",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "orderPlaced",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "order",
            "type": "pubkey"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "side",
            "type": {
              "defined": {
                "name": "side"
              }
            }
          },
          {
            "name": "collateral",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "pauseChanged",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "paused",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "position",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "id",
            "type": "u64"
          },
          {
            "name": "longOwner",
            "type": "pubkey"
          },
          {
            "name": "shortOwner",
            "type": "pubkey"
          },
          {
            "name": "collateralPerSide",
            "type": "u64"
          },
          {
            "name": "entryPrice",
            "type": "u64"
          },
          {
            "name": "leverageBps",
            "type": "u16"
          },
          {
            "name": "openedTs",
            "type": "i64"
          },
          {
            "name": "rentPayer",
            "type": "pubkey"
          },
          {
            "name": "lockUntil",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "positionOpened",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "position",
            "type": "pubkey"
          },
          {
            "name": "id",
            "type": "u64"
          },
          {
            "name": "longOwner",
            "type": "pubkey"
          },
          {
            "name": "shortOwner",
            "type": "pubkey"
          },
          {
            "name": "collateralPerSide",
            "type": "u64"
          },
          {
            "name": "entryPrice",
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "positionSettled",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "position",
            "type": "pubkey"
          },
          {
            "name": "id",
            "type": "u64"
          },
          {
            "name": "price",
            "type": "u64"
          },
          {
            "name": "longPayout",
            "type": "u64"
          },
          {
            "name": "shortPayout",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "positionSplit",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "position",
            "type": "pubkey"
          },
          {
            "name": "newPosition",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "priceUpdated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "price",
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
          },
          {
            "name": "confBps",
            "type": "u16"
          },
          {
            "name": "sources",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "side",
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "long"
          },
          {
            "name": "short"
          }
        ]
      }
    },
    {
      "name": "userAccount",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "free",
            "type": "u64"
          },
          {
            "name": "locked",
            "type": "u64"
          },
          {
            "name": "openOrders",
            "type": "u32"
          },
          {
            "name": "openPositions",
            "type": "u32"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    }
  ]
};
