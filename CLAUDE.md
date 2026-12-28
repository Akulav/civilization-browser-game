# Tesserae: notes for whoever continues this

Multiplayer browser 4X. Rust workspace (`crates/sim_core`, `ai_bots`, `server`) plus `web/`
(Vite, TypeScript, Preact signals, Three.js, WebAudio). Content lives in `data/*.toml`.
`README.md` has the run and test commands, `docs/ARCHITECTURE.md` the design.
Public at https://github.com/Akulav/civilization-browser-game (`main`). Do not commit or push unless asked. Commit with the
GitHub no-reply address, never a private one. `tools/dev-account.json` and the databases stay out of git.

## What the owner wants (still applies)

- Private game: friends, friends and bots against bots, teams. No global ranks or matchmaking.
- Bots play by the same rules as people. Never give them hidden yields, sight or units.
- Semi-realistic, slightly cartoony 3D with very high detail. "Turn it to 11": heavy graphics are
  fine on a good PC as long as the server does not pay for them. Performance still matters.
- Reference: a dense, sunlit tropical beach render. The owner likes the parchment atlas, the
  burn-back edges and the water. Their last verdict on land, trees, cities and units was
  "still needs much work"; those were reworked since and they have not judged the result yet.
- Big events must feel big. It must always be clear what is happening and what is being researched.
- UI inspired by Civ 6 but original and cleaner. Epic sound and music.
- Free assets are welcome (their words, 2026-12-28: "dont ask for my input just do it"; the game is for
  friends, open source, non-commercial). Use licences that allow sharing, CC0 first, and list each work in
  `CREDITS.md`. This does not cover commits, pushes or publishing.
- "Dont stop improving". Graphics "total bonkers", like an Nvidia demo or Sandcastle on Steam, but little clutter.
- Slower pace, little power creep, wars that need a reason, hard permanent choices (Frostpunk).
- The server must run two people and three bots on four cores and 8 GB.
- Data-driven rules, capability tags instead of tech ids, no hidden information sent to clients.

## State on 2026-12-28, evening (not yet published)

The owner's list of 13 points and two more difficulties are in the working tree; they have not judged them yet. Also see `docs/ARCHITECTURE.md`.

- Rules: building lots, tear down, city purposes, groundwork for technologies, guards that add up and catch agents, mild, hard and cruel winters
  (24 turns, foretold), 56 crises that mostly answer to the world, five difficulties. Tests in `crates/sim_core/tests/pressures.rs`.
- `site.ts` is the one ground plan for roads, bridges and towns: change where things stand there, never by nudging a model.
- `wild.ts`: herds with moods and steering. Measured over 45 seconds for 20 herds: no overlaps, no feet in the water.
- Bots pick an `ambition` (science, culture or gold) from 45% of the way through a match, so late victories happen.
- `World.prime` builds all shaders side by side before the first picture (cold start 15 s before, 7.5 s now; 4 s once cached).
- Not measured since these changes: time per frame late in a game. Merciless scores only about 10% above Ruthless.
- `atmosphere`, `gust` (wind and wolves) and the crisis scenes in `ui/theatre.tsx` were checked in pictures and in code, not by ear.

## State before that

All Rust suites, `npm test` and the type check pass. The owner has not judged any of this yet. Newest first:

- Long moves by a plain click (`routeLine` in `world.ts` draws the rest), Fortify and the like keep the unit selected (`settled` in `hud.tsx`), Heal until fit (E),
  sleepers wake for an enemy. Found with the `DESIGN=1` probe and fixed: more than half of all crises were repeats, civics ran out by turn 240,
  bots left a third of the land empty, and size had no price (`city_cost_pct` in `rules.toml`).
- Interface: yields on the map (`ui/land.ts`, for the open city, a settler or a worker; Y shows all), our own quick tooltips for
  every `title` (`ui/tips.tsx`), yields and shelter on the tile card, `[` and `]` step through cities, the browser tab says whose move it is.
- Photographed materials on everything built (`skins.ts`, `wear()` in `shade.ts`), reflections in water, contact shadows, sharpening.
- Mega projects: `works.rs`, `data/projects.toml`, `ui/mega.tsx`, `colossi.ts`. Nine kinds, each once per empire except bridge and tunnel (twice).
- Runs on a host with cargo alone: the root package builds `target/release/tesserae`, `web/dist` is in git, the database goes to `DATA_DIR`.
  The owner deploys `main` with their own AutoNode (github.com/Akulav/auto-node): it reads the program's name from the root `Cargo.toml`.
- 18 civilizations, 110 technologies against 22 civics, slower eras, permanent laws, crises, long seasons, weather, casus belli, infamy.

Open, or only partly known:

- **Balance:** see the numbers under "Balance" below.
- **Sound was measured, not heard.** `SWELL` in `web/src/audio/audio.ts` sets how loud the music is.
- **Real devices:** phone width was checked in an emulated window, not on a phone. Late game at 2560x1440 on ultra takes the owner's
  card 7 to 10 ms a frame. Time it with `EXT_disjoint_timer_query_webgl2` and several draws per frame: the screen may be held at 30 Hz
  and the card clocked down, which hides the true cost.
- **Fortress:** bots ignoring it was read in the code, not watched.
- Ideas to offer later: raiders (barbarians); marching up to an enemy who is several turns away (today there is no route to an occupied tile).

## Balance

`BALANCE=1 BALANCE_GAMES=108` with the `balance` probe (about 2.5 minutes). Even odds are 6 wins and a share of
1.00 for each civ; chance alone moves the wins by about 2. Last run, 108 games, with the data as it is now: Abbasids 11, Egypt and Greece 10,
Japan 9, China and Mongolia 8, England 7, Norse and Venice 6, Inca 5, France, Hungary, Mali, Poland and Rome 4, Armenia and Ottomans 3, Dacia 2.
Shares run from 0.89 (Ottomans) to 1.10 (Japan). Games end near turn 299: 43 by score, 25 diplomatic, 15 economic, 14 science, 9 cultural,
2 ideological, none by conquest. The probe also prints a `near` line per game: how close the best player came to each kind of victory.
The economic bar (170,000 earned, 14,000 held) was set with the `FORTUNE=1` probe; at the old 30,000 a player who simply saved could win by
turn 180. Test a victory with a bot that tries for it.

## Working notes

- `DESIGN=1`, `OPENING=1` and `FORTUNE=1` with the probes `design`, `opening` and `fortune` in `crates/ai_bots/tests/bots.rs` show wars, captures, free land, repeated crises and quiet turns.
  Few cities more or less move the kind of victory a lot: with no price for size, 11 of 12 games ended in science.
- Workers have no `charges` any more (0 means tireless); matches on an older ruleset keep theirs.
  `roads.rs` plans roads, `Order::Road` lays one tile by tile, `automate.rs` weighs it against other jobs.
- World code by job: `stage.ts` units, marching and battles; `wild.ts` + `fauna.ts` animals and birds;
  `works.ts` improvements and bridges (its layout must match the field shader in `shade.ts`); `marvels.ts`
  natural wonders, springs, atolls and ores; `colors.ts` keeps rivals' colours apart; `ui/art.ts` icons.
- `tools/shot.mjs steps.json out-folder [port]` takes screenshots in a headless browser without touching
  the owner's windows. Steps: `{go}`, `{wait}`, `{js}`, `{shot}`, `{size:[w,h,mobile]}`. In a page's `js`:
  `await last()` jumps a replay to its last turn, `world.lookAt(tile, true, distance)` moves the camera,
  `world.to.d` is the zoom (minimum 7), `world.post.view.triangles` and `world.slow` measure the cost.
- `SHOT_SIDE=1`, `2`... lets several `shot.mjs` run at once, each with its own browser.
- `tools/autoplay.mjs` plays a match over the network. Test sign-in is in `tools/dev-account.json`; use it
  only against localhost and never print it.
- Old matches keep the ruleset they started with, so new state and data fields need `#[serde(default)]`.
  Stored states are checked by `replay::genuine`, which leaves out fields a state was written without. Before
  putting a new server up, open a copy of `civ.db` with it: `SAVED=copy.db cargo test --release -p server --test saved`.
- Speed work must not change the world fingerprints that the `SPEED=1` probe prints (data edits do change them).
- `data/civs/*.toml` are edited by hand.
- `daylight.ts` holds the slow day (16 minutes, by the wall clock, so friends share one sky; a setting turns it off).
  `world.storms.hour = 0.87` holds the clock for pictures: 0 sunrise, 0.35 noon, 0.68 golden, 0.73 sunset, 0.87 night.
  After dark `World.lamps` hands up to 20 lights (towns, campfires, headlamps, gunfire) to `lampAt` in `shade.ts`.
- `ui/pictures.ts` holds a picture for every technology and civic (`t_`), unit (`u_`), building (`b_`) and bonus (`s_`),
  built from the pieces in `ui/art.ts`; `npm test` fails if one is missing. Badge colours follow the tree's lanes
  (`HUES` in `ui/tree.tsx`), unlock tiles follow the kind (`.g-unit`, `.g-building`...). Never style a bare `path` in CSS.
- `Guard` in `ui/bits.tsx` keeps a fault in one panel from taking the whole screen down.
- Rails run only along real lines between towns (`trains.ts` finds them, `works.ts` lays them); every tile has one
  curve, shared by `shade.ts`, the rails and the trains. `trail.ts` holds footprints, tracks and wakes.
- `web/dist` is what the server hands out: `npm run build` in `web/` (commit it with the change: hosts have no npm), then restart the server.
- Never use a `flat` varying on the big meshes: on Windows it goes through an emulated geometry shader and doubled the time per frame.
- Shader code sits in template strings: no backticks in its comments, and no `?:` on structs.
- `Builder` picks simpler shapes for small parts (`web/src/world/kit.ts`). Without that, a close-up
  once reached 80 million triangles and went blank. 28 to 61 million is normal at ultra late in a game.
