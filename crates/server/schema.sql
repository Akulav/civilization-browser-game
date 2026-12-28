-- Civ server schema. Applied idempotently at startup; `meta.schema` holds the version.
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value BLOB NOT NULL);

-- Accounts and social graph ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,                 -- argon2id
  created_ms    INTEGER NOT NULL,
  rating        INTEGER NOT NULL DEFAULT 1000, -- unused since ranks were removed
  games         INTEGER NOT NULL DEFAULT 0,
  wins          INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,                 -- public id, quoted in envelope signatures
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,             -- sha256; the token itself is never stored
  created_ms INTEGER NOT NULL,
  expires_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS friends (
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,  -- who asked
  friend_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,  -- who was asked
  accepted  INTEGER NOT NULL DEFAULT 0,
  created_ms INTEGER NOT NULL,
  PRIMARY KEY (user_id, friend_id)
);
CREATE INDEX IF NOT EXISTS friends_reverse ON friends(friend_id);
CREATE TABLE IF NOT EXISTS blocks (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, blocked_id)
);

-- Matches ------------------------------------------------------------------------------
-- Full content of every ruleset ever used, so old matches never depend on today's TOML.
CREATE TABLE IF NOT EXISTS rulesets (
  hash           TEXT PRIMARY KEY,
  schema_version INTEGER NOT NULL,
  version        TEXT NOT NULL,
  data           BLOB NOT NULL                 -- gzip JSON
);
CREATE TABLE IF NOT EXISTS matches (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  host_id        INTEGER NOT NULL REFERENCES users(id),
  status         TEXT NOT NULL,                -- active | paused | finished
  config         TEXT NOT NULL,                -- sim_core::MatchConfig
  options        TEXT NOT NULL,                -- server-side options (timer, disconnect policy)
  ruleset_hash   TEXT NOT NULL REFERENCES rulesets(hash),
  schema_version INTEGER NOT NULL,
  rng_seed       TEXT NOT NULL,
  turn           INTEGER NOT NULL,
  created_ms     INTEGER NOT NULL,
  updated_ms     INTEGER NOT NULL,
  winner_seat    INTEGER,
  victory        TEXT,
  origin         TEXT,                         -- "match:turn" when restored from a save
  audit          TEXT,                         -- NULL until re-simulated, then ok | failed
  unrated        TEXT,                         -- unused since ranks were removed
  engine         TEXT NOT NULL DEFAULT 'unknown' -- sim_core::ENGINE it was played on; "mixed" once two builds touched it
);
CREATE TABLE IF NOT EXISTS match_players (
  match_id     TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seat         INTEGER NOT NULL,
  user_id      INTEGER REFERENCES users(id),   -- NULL for bots
  name         TEXT NOT NULL,
  civ          TEXT NOT NULL,
  score        INTEGER NOT NULL DEFAULT 0,
  placement    INTEGER,
  rating_delta INTEGER,                        -- unused since ranks were removed
  address      TEXT,                           -- keyed hash of the last address, never the address
  PRIMARY KEY (match_id, seat)
);
CREATE INDEX IF NOT EXISTS match_players_user ON match_players(user_id);

-- Record 1: what was asked. Append-only, signed, gap-free per match.
CREATE TABLE IF NOT EXISTS command_envelopes (
  match_id        TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq             INTEGER NOT NULL,
  player_id       INTEGER NOT NULL,
  turn            INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  timestamp_ms    INTEGER NOT NULL,
  source          TEXT NOT NULL,               -- human | bot | timer | system
  auth            TEXT NOT NULL,               -- "<session id>:<hmac-sha256>"
  command         TEXT NOT NULL,
  PRIMARY KEY (match_id, seq),
  UNIQUE (match_id, player_id, idempotency_key)
) WITHOUT ROWID;

-- Record 2: what happened.
CREATE TABLE IF NOT EXISTS turn_events (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  turn     INTEGER NOT NULL,
  seq      INTEGER NOT NULL,
  kind     TEXT NOT NULL,
  seen_by  INTEGER NOT NULL,                   -- visibility bitmask by seat
  event    TEXT NOT NULL,
  PRIMARY KEY (match_id, turn, seq)
) WITHOUT ROWID;

-- Full keyframes every few turns, exact state deltas in between.
CREATE TABLE IF NOT EXISTS snapshots (
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  idx        INTEGER NOT NULL,
  turn       INTEGER NOT NULL,
  kind       TEXT NOT NULL,                    -- key | delta
  cmd_seq    INTEGER NOT NULL,                 -- commands applied before this frame
  state_hash TEXT NOT NULL,
  data       BLOB NOT NULL,                    -- gzip JSON
  PRIMARY KEY (match_id, idx)
);
CREATE TABLE IF NOT EXISTS saves (
  id         INTEGER PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id    INTEGER REFERENCES users(id),     -- NULL for autosaves
  name       TEXT NOT NULL,
  turn       INTEGER NOT NULL,
  created_ms INTEGER NOT NULL,
  state_hash TEXT NOT NULL,
  data       BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS saves_match ON saves(match_id);
-- Why each bot command was issued; joins command_envelopes on (match_id, seq).
CREATE TABLE IF NOT EXISTS bot_actions (
  match_id  TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq       INTEGER NOT NULL,
  player_id INTEGER NOT NULL,
  turn      INTEGER NOT NULL,
  stance    TEXT NOT NULL,                     -- full | caretaker
  reason    TEXT NOT NULL,
  PRIMARY KEY (match_id, seq)
) WITHOUT ROWID;
-- Anti-cheat evidence, one row per person, match and kind of signal.
CREATE TABLE IF NOT EXISTS integrity_flags (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL,
  kind     TEXT NOT NULL,
  weight   INTEGER NOT NULL,
  count    INTEGER NOT NULL,
  detail   TEXT NOT NULL,
  first_ms INTEGER NOT NULL,
  last_ms  INTEGER NOT NULL,
  PRIMARY KEY (user_id, match_id, kind)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS reports (
  match_id    TEXT NOT NULL,
  reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT NOT NULL,
  created_ms  INTEGER NOT NULL,
  PRIMARY KEY (match_id, reporter_id, reported_id)
) WITHOUT ROWID;

-- Definitions live in data/achievements.toml.
CREATE TABLE IF NOT EXISTS achievements (
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id        TEXT NOT NULL,
  match_id  TEXT NOT NULL,                     -- where it was earned
  earned_ms INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS achievement_progress (
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id        TEXT NOT NULL,
  scope_key TEXT NOT NULL,                     -- match id, or the value itself for "distinct" goals
  value     INTEGER NOT NULL,
  PRIMARY KEY (user_id, id, scope_key)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS chat (
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  text       TEXT NOT NULL,
  created_ms INTEGER NOT NULL
);
