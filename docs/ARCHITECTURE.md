# Architecture

## The shape of it

```
browser ──orders──▶ server ──Command──▶ sim_core ──events──▶ server ──redacted view──▶ browser
                      ▲                    ▲
                      └── ai_bots ─────────┘   (bots issue the same Commands)
```

- **`sim_core`** is a pure state machine: `Game::apply(player, command)` changes the state and emits events. It has no clock, network or database, and all its numbers are integers in hundredths, so the same orders give the same state on every machine.
- **`ai_bots`** reads the game through what its seat knows and answers with ordinary commands. Bot turns are therefore logged, replayed and audited like human ones.
- **`server`** runs one task per match. The task owns the `Game`, applies commands one at a time, writes them to the database, then tells the players.
- **`web`** contains no rules. Movement ranges, combat odds and city yields are all asked of the server.

## Content

`data/*.toml` and `data/civs/*.toml` are read at startup, checked, merged, and hashed.

- **Capabilities.** Technologies grant tags such as `unlocks_trade_routes`; everything else requires tags. No rule names a technology.
- **Modifiers.** Traits, buildings, promotions, policies, city-state bonuses and Congress resolutions are all lists of `{ stat, add, pct, when }`, evaluated by one pipeline.
- **Effects and victories** are looked up by name in a registry of trait implementations.
- **Laws and crises.** `data/decisions.toml` and `statecraft.rs`. A law is a permanent modifier that rules out its alternative; a crisis must be answered in a few turns, and some answers are promises that are checked later. Most crises have a `test` of the state of the world (cold, starving, besieged, losing, a disaster just past); those marked `urgent` go first and may come sooner after the last one. Each knows the city and the rival it is about, and names a `scene` and a `gravity` for the screen.
- **Climate.** `data/environment.toml` and `climate.rs`: seasons, weather, disasters and the rare signs in the sky. Every winter is mild, hard or cruel (`[[season.hardship]]`), drawn from the seed and the year, and foretold nine turns ahead.
- **War and infamy.** `data/diplomacy.toml`. Each reason for war has a price in infamy, and infamy moves a player through standings that carry sanctions. Bots weigh the same prices.
- **Merged trees.** Each civilization's flavour, replacements and branches are layered on the shared tree, which is then checked for cycles, orphans, unknown prerequisites and lost capabilities.

**Pinning.** A match stores `ruleset_hash`, and the full ruleset is archived under that hash. Editing a TOML file never touches a match in progress, so any field added later needs a serde default: old rulesets and states must still load. The simulation's source code is fingerprinted at build time too (`matches.engine`), because a rule can also change in Rust.

## Turns

| Phase | Who |
|---|---|
| `PeaceSimultaneous` | Everyone not in a war between people. All act at once. |
| `WarActive` | The member of a war group whose move it is. |
| `WarWaiting` | The other members of that group. |

People at war with each other, directly or through a chain, form a war group and take turns inside it. Everyone else carries on, and the world turn ends when every seat is ready. Wars against bots stay simultaneous unless `sequential_wars_include_bots` is set.

**No double moves.** Declaring war locks the declarer's military orders until the next turn. Groups form only at the turn boundary, and the side that was attacked moves first.

When a turn ends, seven phases run in this order:

1. **Diplomacy and trade.** Reserved goods change hands; treaties tick.
2. **Espionage.** Missions resolve in spy order.
3. **Cities.** Trade income, faith, yields, growth, loyalty.
4. **Research.** Technology, civics, great people, city-states.
5. **Production and upkeep.**
6. **Movement and combat.** Queued moves run in a seat order that rotates each turn, then by unit. The first to arrive keeps the tile.
7. **World.** Borders, disasters, visibility, elimination, victory.

**Long marches.** A move to a tile beyond this turn's reach becomes a standing order (`Order::Goto`). For people at peace it goes on as the new turn opens; in a war between people it goes on in phase 6, because moving first is what the war order decides. Bots plan each march afresh. A march stops with a `halt` event when an enemy comes into view, sleepers wake for the same reason (`alarmed` remembers what they already knew), and `Order::Heal` ends when the wounds have closed.

**Size has a price.** Each city beyond `city_cost_free` adds `city_cost_pct` to every research and civic cost (`Game::sprawl`), so settling on is a choice and not simply better.

**Building has a price.** A city has building lots (`room_base`, and one more for every `room_per_pop` citizens). A line of buildings shares one lot, walls and wonders take none, and a building can be torn down. A city with an empty queue lives for its `[[purpose]]`, so nobody has to queue projects for ever.

**Knowledge wants practice.** A technology with a `[[practice]]` entry costs `unpractised_pct` more until the empire has done the thing it is about. `Game::tally` counts what an empire has to show; what was once practised is never forgotten.

**Agents and guards.** Every turn an agent spends in a guarded city may be its last (`catch_chance`). Guards add up, each further one for half as much, and a city that was tricked stays on its guard against that trick.

Goods offered in a deal are reserved when it is accepted, so nothing can be promised twice.

## Randomness and bots

One seeded generator per match serves the map, combat, disasters, spies and bots. Each bot has a budget of path-search nodes per turn (`data/rules.toml`, scaled by difficulty). Threat and occupancy maps are computed once and reused; when the budget runs out, a bot falls back to moves that need no search.

If someone disconnects, the table's setting decides: a **steward** takes over after a grace period, the match **pauses**, or everyone **waits**. A steward keeps the empire running but never declares war, signs treaties or empties the treasury. Every bot order is stored with its reason (`bot_actions`).

**Fairness.** Bots issue the same commands, see the same redacted world and pay the same prices as people. Difficulty changes only how well they think: search budget, foresight, how often they slip, and when they dare to start a war. A test (`bots_get_no_favours`) keeps it that way.

**Automation.** A builder told to look after itself (`automate.rs`) uses the bots' own judgement of the best job, avoids tiles that are taken or unsafe, joins your cities by road (`roads.rs`), and runs inside the turn so replays stay exact.

**Teams.** Seats that share a team number see what the others see and win or lose together.

## Speed

The target is two people and three bots on four cores and 8 GB. `memo.rs` keeps each empire's summed modifiers under a key made from everything they depend on, so a change to the empire changes the key and nothing needs to be cleared by hand. Path searches use arrays, and sets of tiles are bitsets (`bits.rs`). Any such change must leave the fingerprints printed by the `speed` probe untouched.

## The fortress

`stronghold.rs` and `[stronghold]` in `data/rules.toml`. On some maps an ancient city stands on its own island, held by a player of kind `Ancient` that takes no turns. It ignores neutrals and answers only those who declare war on it. Nobody meets it by contact: a player finds it by seeing the city itself, and until then the view reports that seat as an ordinary unmet city-state, so its existence does not leak. Whoever takes it gets a prize and an engine that cannot be built. When a table insists on one, map generation tries further seeds until it finds room.

## Mega projects

`works.rs` and `data/projects.toml`. Each turn the game looks over the land a player has seen for places that suit a kind of work (a strait, a range, an isthmus, the ring round a city and so on) and offers it once the capabilities are there. The ruler sets how much of all production goes into it and may change that at any turn. A work rises in thirds. Bridges, tunnels, canals and bastions change how tiles are crossed (`span` on a tile); path searches and combat ask `span`, never the kind of work. An offer is made only from what the player knows, and other players see a work only where they see its tiles. On the map, `colossi.ts` builds the models.

## Drawing the world

Models, icons and animation are made in code. The ground photographs, the sky and the recordings in `web/public` are borrowed and listed in `CREDITS.md`.

- **Shapes and models.** `shapes.ts` holds templates at three levels of detail, `kit.ts` bakes them into one buffer per map chunk, and `models.ts` holds things repeated by the hundred, drawn as instances. The camera distance and the quality level pick the detail, and small parts fall back to simpler shapes.
- **Ground.** `textures.ts` loads and mixes the ground materials when the map opens. `shade.ts` blends them by height and slope and adds snow, roads, borders and highlights. `water.ts` draws waves, foam and the sea bed.
- **Materials.** `skins.ts` gives every built piece one of fifteen photographed materials by its shape, size and colour; `kit.ts` stores the piece's own coordinates and the material's number in each corner, and `wear()` in `shade.ts` lays the picture and its relief on it, adds rain streaks and moss, and makes it wet. The number must stay an ordinary varying: as a `flat` one it doubled the time per frame on Windows.
- **Light and weather.** `fx.ts` holds the chain after drawing (shade in corners, fine contact shadows, reflections in the water, light shafts, glow, haze, colour, sharpening). `daylight.ts` turns day into night, `storm.ts` and `ui/sky.tsx` hold weather and the rare events.
- **Movement.** `stage.ts` steers every soldier separately, and the graphics card only bends the joints. `trail.ts` stamps footprints, hoofprints, tank tracks and wakes into a texture that follows the camera.
- **Railways.** `trains.ts` finds real lines between towns; `works.ts` lays rails along those only, and the trains use the same curves.
- **The ground plan.** `site.ts` decides once how everything built meets the land, and all others ask it. A `Way` grades a road along its length and up to its bridges, a `Town` lays out a square, streets towards the roads outside, lots that face them, gardens, gates and quays. The terrain is shaped by it (`Terrain.grade`), the ground shader paints it (a page per town in `TownMaps`), and `works.ts` and `cities.ts` place their models by it, so earth, paint and buildings cannot disagree. After a change on the map, `World.settle` works out the tiles around it again.
- **Animals.** `wild.ts` gives each herd moods and lets every animal steer round the others, trees and people; `crowd.ts` holds their outlines. `limb` in `shade.ts` moves the joints, and the stride there and in `wild.ts` must stay the same sum, or feet slide.
- **Winter.** `uSnow` is how much lies, `uFrost` how cruel the winter is: squalls, pack ice along the coasts, wind and wolves.
- **Great moments.** `ui/theatre.tsx` draws nineteen moving scenes for crises, laws and wars, and `atmosphere` in `audio.ts` gives each its sound.
- **Cities.** `cities.ts` has seventeen styles. A civilization names one in its file.
- **The atlas.** Unknown land is parchment with drawings (`atlas.ts`) chosen by position alone, so they never hint at what is there. New land burns the page away, starting nearest to the units that saw it.
- **Quality.** Four presets in `world.ts`. If frames stay slow, the resolution drops in steps, and comes back when that did not help.

## What is stored

SQLite, defined in [`crates/server/schema.sql`](../crates/server/schema.sql) and migrated at startup from `db.rs`.

The file is `CIV_DB` if set, else `civ.db` in the host's `DATA_DIR`, else `civ.db` in the current folder (`db::place`).

| Table | Holds |
|---|---|
| `users`, `sessions`, `friends`, `blocks` | Accounts. Passwords as Argon2id; session tokens only as hashes |
| `rulesets` | Every ruleset ever played, by hash |
| `matches`, `match_players` | Setup, seed, ruleset hash, engine, result, audit |
| `command_envelopes` | **What was asked:** each order with sequence, turn, idempotency key, time, source and signature |
| `turn_events` | **What happened:** each event by match, turn and sequence, with the seats that saw it |
| `snapshots` | Full states every 10 turns and exact differences between them, each with a state hash |
| `saves` | Manual and automatic saves |
| `bot_actions`, `chat` | Bot reasons; table talk |
| `integrity_flags`, `reports` | Anti-cheat evidence |
| `achievements`, `achievement_progress` | What each player has earned, and how far along they are |

Replays read snapshots, so jumping to any moment is exact and does not re-run the game. The orders are kept to prove the result. **Verify** replays them and compares state hashes. If the match was played on a different build of the simulation, it cannot be re-run faithfully, so signatures and stored states are checked instead and the answer says `"replayed": false`.

While a match between people is running, each may scrub only their own view. All views open when it ends.

## Protocol

REST under `/api`, with `Authorization: Bearer <token>`. Routes are listed in `crates/server/src/api.rs`.

One WebSocket at `/ws`, JSON messages tagged with `t`. The first must be `auth`, so that tokens never appear in an address or a log.

| Client sends | |
|---|---|
| `auth {token}` | First message |
| `join {match, stream?, n?}` | Enter, or resume after message `n` |
| `cmd {match, key, command}` | An order. The same `key` twice is applied once |
| `query {match, id, q}` | `reach`, `path`, `preview`, `city`, `diplomacy`, `missions`, `routes`, `land`, `advice` |
| `pause`, `resume`, `chat`, `leave`, `ping` | |

| Server sends | |
|---|---|
| `hello` / `denied` | Reply to `auth` |
| `state {stream, n, …}` | Everything this seat may know |
| `update {n, patch, events}` | What changed since `n - 1` |
| `resumed`, `ack`, `answer`, `error` | Replies |
| `room`, `chat`, `presence`, `lobby`, `invite`, `match_started`, `achievement`, `result` | Notices |

Updates are numbered per seat. The server keeps the last 64, so a client that reconnects gets what it missed; if the gap is larger, it gets a fresh `state`.

## Fair play

**Prevention**

- The server builds each player's view from what that seat can see. Hidden tiles, enemy orders, enemy spies and hidden units are never sent.
- Answers do not leak either. Paths and previews are computed from the asker's knowledge, and unit and city ids are not sequential, so they cannot be counted.
- When more than one person plays, the seed is chosen by the server and kept secret until the end.
- Orders are checked against the rules, signed, and applied once per key.

**Detection** (`integrity.rs`)

- Forged orders, probing for hidden units, inhuman speed, orders spaced as evenly as a script's, lopsided gifts, shared addresses, repeated opponents and player reports each add weight to an account for 30 days.
- Flags never punish mid-match. Admins see them at `/api/integrity`.
- Every finished match is audited before it counts. If the audit fails, the win does not count and achievements earned in it are withdrawn.
- Ratings also stay put for solo games, restored saves, games under 20 turns, players sharing an address, a fourth game between the same people in a day, and accounts under review.

**Limits.** This cannot see two friends talking on the phone, or someone copying advice from another program. Shared addresses are compared as keyed hashes; the address itself is not stored.

## Achievements

`data/achievements.toml` defines them; the server awards them from game events, per-turn figures and results. The client is only told. Most can be earned against bots, and those that need people say so.

## Departures from the brief

| Brief | Here | Why |
|---|---|---|
| `YieldModifier`, `UnitAbility`, `PromotionEffect` as separate hooks | One `Modifier` pipeline, plus the `Effect` trait | Three hooks would have done the same arithmetic three ways. One lets any bonus appear anywhere, and in TOML |
| PixiJS or Canvas | Three.js | You asked for it |
| Periodic full snapshots | Full snapshots plus exact differences each turn | Scrubbing is exact at every turn, at a fraction of the size |
| Ruleset hash pinned to a match | Ruleset hash, archived content, and simulation build | A hash alone cannot bring the old rules back, and rules live in code too |
| Matches end by victory | They also end when every human civilization has fallen | Otherwise bots would play on with nobody watching |
