# @datacenter-tycoon/cli

Terminal client for Datacenter Tycoon.

It provides two modes:
- one-shot commands like `dct status`, `dct ls contracts`, `dct dc build ...`, and `dct racks add ...`
- an interactive terminal UI launched with just `dct`

## Architecture

The CLI is split into:
- a local daemon that owns `GameState`, runs ticks, and autosaves
- a client that talks to the daemon over a local JSON-RPC socket

This keeps commands fast and lets the TUI receive live updates.

## Common commands

```bash
dct                          # open the TUI
dct status                   # short status line
dct status --json            # machine-readable status
dct new --yes                # start over
dct save [path]              # force-save, optionally export a copy
dct load <path>              # import a savefile
dct quit                     # stop the daemon

dct ls saves
dct ls contracts
dct ls contracts --json
dct ls datacenters
dct ls racks <dcId>
dct ls catalog

dct dc build garage --region us_west
dct dc build garage --region us_west --lot 3,4            # pick a lot by col,row
dct dc build garage --lot us_west:3:4                      # or by full lot id (implies the region)
dct region lots                                            # free-lot counts for every region
dct region lots us_west                                    # site plan of a region (--ascii, --json)
dct region upgrade                                         # upgrade levels and power price of every region
dct region upgrade us_west                                 # tracks, next level, price and effect
dct region upgrade apply us_west powerTariff               # buy the next level (gridCapacity | powerTariff | carrierPeering)
dct region upgrade apply us_west powerTariff 2             # same, but only if level 2 is the next one
dct racks add dc-123 0 0 C0
dct racks decom dc-123 rp-123
dct racks move dc-123 rp-123 dc-456 0 1

dct contract accept offer-1 dc-123
dct contract cancel offer-1
dct contract details offer-1

dct tick 10
dct pause
dct resume
dct speed 4

dct online login --username "Acme Cloud" --server http://localhost:3000
dct online status
dct online submit
dct online logout
```

## Contract and layout UX notes

- `dct ls contracts` shows the assigned datacenter for active contracts.
- Accepted contracts are split into two buckets — **live** and **history**:
  - **Live** (`active` + `breached`): contracts that still commit capacity and can pay revenue or levy penalties. Shown in the "Active Contracts" section of `dct ls contracts` and counted in `dct status` (`active=N`).
  - **History** (`expired` + `cancelled`): contracts whose term has ended or were cancelled. No longer commit capacity. Shown in a separate "Contract History" section in `dct ls contracts` and not counted as active.
- `dct contract details <id>` resolves both live and historical contracts. Historical contracts are clearly labeled `HISTORICAL — no longer live, capacity already released`.
- Contract lifecycle labels:
  - `serving` — live, capacity committed, currently fulfilling SLA checks
  - `breached` — live, capacity committed, currently failing SLA checks
  - `cancelled` — historical, player cancelled it; capacity already released
  - `completed` — historical, term ended successfully; capacity already released
  - `market_expired` — historical, offer expired before acceptance
- `GameState.contracts` is the canonical contract collection. `contractMarket` and `activeContracts` are deprecated compatibility views; use lifecycle helpers from `@datacenter-tycoon/game-logic` for new code.
- Every region is a grid of lots. `dct region lots <regionId>` draws it: roads are the box-drawing lines, `P` power station, `N` network switch, `S` substation, `C` cooling plant, `·` a free lot, and occupied lots show the datacenter's short id (or `■`). Column/row numbers on the axes are what `--lot col,row` takes. `--json` returns game-logic's `regionLotViews` plus `regionLotCounts`.
- `dct dc build` without `--lot` lets game-logic auto-pick the lot (the action carries no `lotId`); the result reports the lot it landed on. Lot errors (`lot_not_found`, `lot_not_buildable`, `lot_occupied`, `region_full`) come back as friendly messages and keep their `code` in `--json` output.
- Region upgrades are bought per region and apply to every datacenter you run there: `gridCapacity` adds kW to the region's power pool, `powerTariff` lowers its $/kWh, `carrierPeering` cuts bandwidth bills. Regions can be named by id, code or city. Refused purchases change nothing and keep a `code` in `--json` output (`unknown_region`, `unknown_track`, `max_level`, `invalid_level`, `insufficient_funds`). Pass the level in scripts that may retry, so that a retry cannot buy the level above.
- `dct ls datacenters` lists the upgrades owned in each datacenter's region.
- `dct ls datacenters` and the TUI datacenters tab show each datacenter's lot; the TUI catalog tab shows `lots free x/y` per region.
- `dct ls catalog` shows datacenter geometry as `rows × cols (slots)`.
- The rack catalog now spans tiers `0–3`; tier 0 is the starter line, and only tier 3 requires liquid cooling.
- `dct ls datacenters` shows both the layout summary and valid row/column bounds for rack placement.

## Global flags

- `--json` — print `{ ok, data }` / `{ ok, error }` envelopes for every one-shot command
- `--server <url>` — override the online leaderboard API target for this process (`dct online ...`, auto-sync after mutations, and TUI palette commands)
- `--save <path>` — override savefile path (wins over `--game-id`)
- `--game-id <id>` — use `<id>.json` in the data directory instead of `save.json`
- `--socket <path>` — override local socket path
- `--no-daemon` — fail instead of auto-spawning the daemon
- `--quiet` — suppress non-JSON success text output

`--id <id>` is an alias for `--game-id`, except on `dc build` and `racks add`, where it names the new datacenter or rack placement. Use `--game-id` to pick a game on those two.

A running daemon keeps the save it started with, and one-shot commands talk to it whatever `--save` / `--game-id` say. Run `dct quit` before switching saves. (`new` and `load` restart the daemon themselves.)

## Verified leaderboard sync

A game is **ranked** only if an online profile exists at the moment it starts (`dct new`, or the daemon creating a missing save). The server replays a run from its first action, so logging in later does not upgrade a local-only game; start a new one. A save exported with `dct save <path>` keeps its sync metadata when brought back with `dct load`.

For ranked games the daemon keeps verified-run metadata inside the same savefile as the game snapshot, and is the only thing that submits it:

- gameplay-affecting actions are journaled at the daemon boundary, including the running clock and manual `tick` advancement;
- the daemon syncs on its own while the game advances (every 5 game months or 15 seconds, to the profile's server); post-command auto-sync and `dct online submit` ask it to sync immediately (`--server` applies to those only);
- submissions are replay checkpoints, not client-computed score summaries, split to fit the server's limits;
- successful acknowledgements compact the journal and persist the new head cursor atomically with the save;
- if syncing keeps failing past the allowed month gap, or the server rejects the run, it becomes **local-only** and is no longer submitted. At the default clock speed (1 month per second) the gap is about 15 seconds of running time.

This hardens the leaderboard against fabricated final states, but it still does **not** prove human play or protect a stolen bearer `playerId`.

## Savefile and runtime paths

Defaults:

- Linux save: `$XDG_DATA_HOME/dct/save.json`
- Linux online profile: `$XDG_CONFIG_HOME/dct/online-profile.json` (or `~/.config/dct/online-profile.json`)
- Linux socket: `$XDG_RUNTIME_DIR/dct/dct.sock`
- macOS save: `~/Library/Application Support/dct/save.json`
- macOS online profile: `~/Library/Application Support/dct/online-profile.json`
- macOS socket: `$TMPDIR/dct/dct.sock`
- Windows save: `%APPDATA%/dct/save.json`
- Windows online profile: `%APPDATA%/dct/online-profile.json`
- Windows socket: `\\.\pipe\dct`

## TUI save selector

With saves in the data directory, `dct` first asks which one to open (`save.json` is listed first); `n` starts a new game in its own `<uuid>.json`. Passing `--save` or `--game-id` skips the question. If a daemon is already running, the TUI shows that daemon's save and says so in the status line.

## TUI keymap

- `q` — quit the TUI
- `1` — Dashboard tab
- `2` — Datacenters tab
- `3` — Contracts tab
- `4` — Catalog tab
- `5` — Regions tab (power price, grid use and upgrade tracks of each region)
- `:` — open command palette
- `?` — toggle help overlay
- `↑` / `↓` — move selection in the Datacenters and Regions tabs
- `Tab` — autocomplete commands in the palette
- `Esc` — close the palette
- `Enter` — run the palette command

Datacenters tab shortcuts:

- `n` — pre-fill `dc build` to create a new datacenter
- `r` — pre-fill `racks add <selectedDcId>` to add a rack
- `x` — pre-fill `racks decom <selectedDcId>` to remove a rack
- `m` — pre-fill `racks move <selectedDcId>` to move a rack
- `+` — pre-fill `dc maint inc <selectedDcId>` to hire a maintenance engineer
- `-` — pre-fill `dc maint dec <selectedDcId>` to fire a maintenance engineer
- `u` — pre-fill `region upgrade apply <selectedDcRegionId>` to upgrade the datacenter's region

Regions tab shortcuts:

- `u` — pre-fill `region upgrade apply <selectedRegionId>`; type the track id and press Enter

Helpful palette commands:
- `ls contracts`
- `online status`
- `online submit`
- `dc build garage --region us_west`
- `region upgrade apply <regionId> <trackId>` — buy a region upgrade
- `dc maint <dcId>` — inspect maintenance staffing
- `dc maint inc <dcId>` — hire a maintenance engineer
- `dc maint dec <dcId>` — fire a maintenance engineer
- `dc maint set <dcId> <count>` — set absolute maintenance staff level
- `racks add <dcId> <row> <position> C0`
- `contract details <contractId>`
- `contract accept <contractId> <dcId>`
- `tick 10`

## Development

```bash
npm run dev:cli
npm run test:cli
npm run typecheck -w @datacenter-tycoon/cli

dct online login --username "Acme Cloud" --server http://localhost:3000
# ...play locally via dct commands or the TUI...
dct online status
```

## Troubleshooting

If the daemon crashes and leaves behind a stale socket or pid file, remove the runtime directory entry and retry.

Examples:

```bash
rm -f ~/.local/state/dct/dct.sock ~/.local/state/dct/dct.sock.pid
rm -f ~/.local/share/dct/save.json.tmp
```

If a command should not auto-start the daemon, add `--no-daemon`.
