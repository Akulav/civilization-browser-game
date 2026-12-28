# Tesserae

[![License: MIT](https://img.shields.io/badge/code-MIT-blue.svg)](LICENSE)

A multiplayer 4X strategy game for the browser. The rules run on a Rust server that decides everything; the browser draws a 3D world and sends orders.

Eighteen civilizations, 110 technologies and 22 civics (plus each civilization's own), 56 units and 69 buildings before the unique ones, 63 promotions, permanent laws and hard choices, 13 reasons to go to war, nine kinds of mega project, seven ways to win, 33 achievements, and bots that play by the same rules you do.

It is made for a private table: you against bots, friends together against bots, friends against each other, or teams. There are no ranks and no matchmaking.

The game is free, open source and still being worked on.

![A cruel winter: pack ice closes the coast around a snowed-in Roman town](docs/pictures/map.jpg)

| | |
|---|---|
| ![A town on a river with its streets, bridges and herds](docs/pictures/town.jpg) | ![War is declared: two armies under a low sun](docs/pictures/war.jpg) |
| ![A great stone bridge over a strait, with soldiers crossing and a galley below](docs/pictures/bridge.jpg) | ![A grand haven with breakwaters and a lighthouse](docs/pictures/haven.jpg) |

## Play

You need [Rust](https://rustup.rs) (stable). On Windows, Rust also needs the Visual Studio C++ build tools, which its installer offers.

```powershell
git clone https://github.com/Akulav/civilization-browser-game.git
```
```powershell
cd civilization-browser-game
```

Then, from the project folder:

```powershell
cargo run --release
```

Open <http://localhost:8080>, make an account, and pick **Play solo**.

Only this computer can connect by default. To let others on your network in, start the server like this and give them your computer's address:

```powershell
$env:CIV_HOST='0.0.0.0'; cargo run --release
```

### On a server

`cargo build --release` at the top of the project makes one program, `./target/release/tesserae`. Start it from the project folder, where it finds `data` and `web`. Nothing else has to be installed: the built client is in the repository. It listens on `127.0.0.1` and the port in `PORT`.

Put it behind a reverse proxy that provides HTTPS and passes WebSockets on (`/ws`), and set `CIV_TRUST_PROXY=1` so that player addresses are read correctly. Accounts and matches are in `civ.db`, in the folder named by `DATA_DIR` if there is one: back it up, and keep it when you update. A `civ.db` that was started beside the program is copied into `DATA_DIR` the first time.

### Setting up a table

- **Teams.** Seats with the same team share sight and win or lose together.
- **Land.** Continents, one land, archipelago, inland sea, highlands, great lakes and more, or a surprise.
- **Uncharted places.** Rarely, something old stands on an island far from everyone. The table can ask for it, forbid it, or leave it to chance.
- **If someone drops out,** a steward plays it safe for them, the game pauses, or everyone waits.

### While you play

- Click any tile, however far, and the selected unit walks there over as many turns as it takes. It stops if an enemy comes into view. A right click does the same for a unit that is dug in or asleep.
- `F` digs a unit in, and `E` lets it rest until it is fully healed. It stays selected, but a left click on the map no longer moves it.
- Press `A`, or the button on a builder, and it looks after your land by itself until you give it another order. Workers never wear out.
- Press `L`, or "Road to…", and pick a tile: the worker paves the whole way there. Where a road meets a river it builds a bridge, in timber first and in stone once you know how.
- **Laws last forever.** Now and then you write one into your charter, and every choice closes another. Crises ask for an answer within a few turns, mostly about what is happening to you right now, and people remember what you promised.
- **Winters are long, and some are cruel.** The signs show nine turns ahead. Fill the stores, build granaries, and bring the army home: units freeze outside your borders, and fields give half or less.
- **A city has only so much ground.** Buildings take lots, and more citizens make more lots. Tear one down to make room for another. When there is nothing to build, tell the city what to live for and it carries on by itself.
- **Practice makes knowledge cheap.** The tree shows what to do first (work a mine, win a fight, reach the sea); without it a technology costs half as much again.
- **Spies.** Agents set to Counter-Intelligence hunt foreign spies in their city every turn, and several together are far better than one.
- **Five difficulties,** from Gentle to Merciless. Bots never get extra yields or sight. A harder bot thinks further ahead and makes fewer mistakes.
- **War needs a reason.** Attacking without one earns infamy: first distrust, then international sanctions, then a world that may punish you freely. The diplomacy panel shows each reason and its price before you choose.
- **Mega projects.** When your land and your knowledge allow it, the game offers something enormous: a bridge over a strait, a tunnel through a range, a ship canal, a ring of bastions round a city, a king carved into a mountain. You choose which to begin, and how much of your cities' production each one takes, and you can change that at any time. They rise on the map in stages, and enemies can wreck them.
- Seasons are long, storms and droughts pass through, and very rarely the sky does something strange.
- An advisor explains things the first time they matter. Turn the tips off in Settings.
- **Graphics** has four levels, and the first choice is guessed from your graphics card. Ultra wants a strong one; Low suits old laptops and phones.
- Every match can be watched again, turn by turn and through anyone's eyes once it is over.

### Settings

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8080` | Port to listen on |
| `CIV_HOST` | `127.0.0.1` | Address to listen on |
| `DATA_DIR` | empty | Folder for what the game must remember. Hosts such as AutoNode set it; the database is then `civ.db` in it |
| `CIV_DB` | `civ.db` | SQLite database: accounts, matches, replays. Set it to put the database anywhere, `DATA_DIR` or not |
| `CIV_DATA` | `data` | Folder with the rules and content |
| `CIV_WEB` | `web/dist` | Folder with the built client |
| `CIV_ADMINS` | empty | Comma-separated account names that may read the integrity overview |
| `CIV_TRUST_PROXY` | `0` | `1` reads the client address from `X-Forwarded-For`. Only behind a proxy you control |

## Develop

The client needs [Node.js](https://nodejs.org) 22 or newer:

```powershell
npm --prefix web install
```

Run the server, and beside it the client with hot reload on <http://localhost:5173>:

```powershell
npm --prefix web run dev
```

After changing the client, build it and commit `web/dist` with your change:

```powershell
npm --prefix web run build
```

`CIV_SERVER` points the dev client at another server (default `http://localhost:8080`).

### Tests

Everything on the Rust side:

```powershell
cargo test --workspace
```

The same tests built once and run side by side, which is quicker (Git Bash):

```bash
tools/test-rust.sh
```

The client's type check and unit tests:

```powershell
npm --prefix web run check
```
```powershell
npm --prefix web test
```

`tools/autoplay.mjs` plays a simple game through the real API, which is handy for reaching a late turn quickly. It makes up a throwaway account and keeps it in `tools/dev-account.json`, outside git; use it on your own machine only.

```powershell
node tools/autoplay.mjs new:rome 100 http://localhost:8080
```

`tools/shot.mjs` takes pictures of the running game in a headless browser. It needs Chrome, a list of steps, a folder and a port; the steps are explained at the top of the file.

```powershell
node tools/shot.mjs steps.json shots 5173
```

The balance probe lets bots play 30 full games in changing company and prints how each civilization fared. `BALANCE_GAMES` sets how many; about a hundred are needed before the differences mean much, and that takes two to three minutes on a fast machine:

```powershell
$env:BALANCE='1'; cargo test --release -p ai_bots --test bots balance -- --nocapture
```

Three more probes work the same way: `PACE=1` with `pace` shows how fast the eras go by, `SPEED=1` with `speed` times the server's turns and prints a fingerprint of the final world, and `SKILL=1` with `skill` compares bot difficulties. Add `SKILL=prince,emperor` to pick the pair, `SKILL_TURNS=400` for whole matches and `SKILL_SEEDS=24` for a surer answer.

### Where things are

```
data/              every rule, number, unit, technology and civilization (TOML)
crates/sim_core    the game itself: pure, deterministic, no network or files at run time
crates/ai_bots     bots, behind the BotPolicy trait
crates/server      HTTP + WebSocket, accounts, lobbies, matches, replays, anti-cheat
web/src/world      Three.js map: terrain, water, cities, figures, effects
web/src/ui         interface (Preact)
web/src/audio      sound effects and music: made in the browser, with recordings over them
web/public         recordings, ground textures and the sky (see CREDITS.md)
docs/              architecture, protocol, and the example civilization
```

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the parts work and where the design departs from the original brief.

## Change the balance

Edit any file in `data/` and restart the server. It checks everything at startup and refuses to run on a mistake, naming the file or item at fault. Matches already under way keep the rules they started with, because each one is tied to an archived copy of its ruleset.

A bonus is written the same way everywhere:

```toml
modifiers = [{ stat = "combat", add = 3, when = ["class:cavalry", "attacking"] }]
```

`stat`, plain conditions and `key:value` conditions are listed in [crates/sim_core/src/modifiers.rs](crates/sim_core/src/modifiers.rs).

## How to add a civilization

It takes one file and no code. [docs/example-civ/solvane.toml](docs/example-civ/solvane.toml) is a complete, commented example, and a test keeps it working.

1. **Copy it** into the game:

   ```powershell
   Copy-Item docs/example-civ/solvane.toml data/civs/
   ```

   To make your own, rename the file and set `id` to the same name.

2. **Fill in who they are:** `name`, `adjective`, `leader`, `trait_name`, `trait_desc`, two colours, a `motif`, and at least 8 city names. `trait_desc` is only text; the trait itself is `modifiers`, so keep the two in step.

3. **Give them a face and a voice.** All of these are optional.

   | Field | What it does |
   |---|---|
   | `title` | What rulers are called: "Imperator" makes a player "Imperator Ana" |
   | `temper` | One line about the leader, shown in the lobby and in diplomacy |
   | `flag` | A small SVG, 30 by 20, written into the file |
   | `style` | How cities look: `roman`, `ottoman`, `conical`, `timber`, `gabled`, `lagoon`, `slate`, `cubes`, `pagoda`, `adobe`, `hellenic`, `longhall`, `yurt`, `imperial`, `terrace`, `sahel` or `mansard` |
   | `roof` | The colour of the roofs |
   | `[voice]` | What the leader says: `hello`, `war`, `peace`, `fall`, `triumph` |
   | `[music]` | `scale`, `root`, `beat`, `pulse`, `theme`, `drone`, and a `lead`: `lute`, `harp`, `koto`, `horn`, `pipe`, `reed`, `duduk` or `strings` |
   | `look`, in a `[[unit]]` | Dress or model for a unique unit, such as `legion` or `samurai`. The names are in `model()` in [web/src/world/figures.ts](web/src/world/figures.ts) |

4. **Say where they like to start** in `[bias]`, and how bots should play them in `[personality]` (0 to 100 each). `army` in the same section makes them favour some unit classes.

5. **Shape their technology.** All three kinds sit on top of the shared tree in `data/tech_base.toml`:
   - `[flavor.<tech>]` renames a base technology and changes nothing else.
   - `[[replace]]` swaps one out. Set `base` to the tech it replaces, and keep every capability that one had in `grants`.
   - `[[branch]]` adds a technology only they have. It needs at least one prerequisite.

   Replacements and branches together must number 2 to 4.

6. **Give them a unique unit and a unique building,** at least one `[[unit]]` and one `[[building]]`. `replaces` names the ordinary version they get instead.

7. **Gate things by capability, never by technology.** Write `requires = ["trains_horsemen"]`, not the name of a tech. To invent a capability, put a new word in some technology's `grants` and the same word in `requires`.

8. **Restart the server.** If something is wrong it says what, for example:

   ```
   cannot start: invalid ruleset:
     - civ `solvane` techs: `sun_liturgy` replaces `philosophy` but drops capability `builds_temples`
   ```

9. **Run the rules tests:**

   ```powershell
   cargo test -p sim_core --test ruleset
   ```

The new civilization is now in the lobby, the handbook, the tech tree and the bots' line-up.

**New looks.** The fields above choose among what exists. To draw something new:

- City architecture: add an entry to `LOOKS` in [web/src/world/cities.ts](web/src/world/cities.ts).
- A new solo instrument: add a case to `solo` in [web/src/audio/audio.ts](web/src/audio/audio.ts).
- A new border pattern: add an SVG path to `MOTIFS` in [web/src/ui/menu.tsx](web/src/ui/menu.tsx).

## License and credits

The code is under the [MIT licence](LICENSE). The borrowed music, sounds, ground textures and sky are not: each keeps its own.

Music by Kevin MacLeod (incompetech.com, CC BY 4.0). It and every other borrowed work is listed with its author and licence in [CREDITS.md](CREDITS.md); keep that file with any copy of the game.

## When data is not enough

These are small Rust traits with a registry. Add an implementation, register its name, and TOML can use it.

| To add a new kind of | Implement | In |
|---|---|---|
| One-off effect (ability, mission, building completion, ruin) | `Effect` | `crates/sim_core/src/effects.rs` |
| Victory | `VictoryCondition` | `crates/sim_core/src/victory.rs` |
| Passive bonus or condition | a `Stat` or `Cond` | `crates/sim_core/src/modifiers.rs` |
| Bot | `BotPolicy` | `crates/ai_bots/src/lib.rs` |
