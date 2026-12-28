//! The one passive-effect pipeline. Techs, civics, buildings, civ traits, promotions,
//! doctrines, city-state bonuses and congress resolutions are all just lists of
//! `Modifier`s: "add N / +P% to stat S when conditions hold". New content composes these in
//! TOML; only a genuinely new *stat* or *condition* needs a line of Rust.

use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Stat {
    // City yields (add is in whole yield points)
    Food,
    Production,
    Gold,
    Science,
    Culture,
    Influence,
    // Units
    Combat,
    CityDamage,
    Moves,
    EmbarkedMoves,
    Sight,
    Range,
    Heal,
    Xp,
    WithdrawChance,
    UnitUpkeep,
    PillageGold,
    SupplyRange,
    // Costs
    UnitCost,
    SettlerCost,
    BuildingCost,
    WonderCost,
    TileCost,
    UpgradeCost,
    // Cities and empire
    CityStrength,
    CityHp,
    Growth,
    Happiness,
    Loyalty,
    Pressure,
    BorderGrowth,
    GreatPoints,
    TradeCapacity,
    TradeYield,
    SpyCapacity,
    SpyOffense,
    SpyDefense,
    WarWeariness,
    Grievance,
    EnvoyInfluence,
    CongressVotes,
    DoctrinePressure,
    TechCost,
    CivicCost,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u32)]
pub enum Flag {
    Attacking,
    Defending,
    Ranged,
    Melee,
    VsCity,
    Fortified,
    Flanking,
    Rough,
    Open,
    RiverCrossing,
    Amphibious,
    FriendlyLand,
    ForeignLand,
    Aura,
    AtWar,
    AtPeace,
    Capital,
    Coastal,
    CityRiver,
    Happy,
    Garrisoned,
    WoundedSelf,
    WoundedTarget,
    Settled,
    TradeHub,
    FollowsDoctrine,
}

/// A condition written in TOML as `"flag"` or `"key:value"`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub enum Cond {
    Flag(Flag),
    /// Opposing unit's class or tag.
    Vs(String),
    Class(String),
    Domain(String),
    Feature(String),
    Terrain(String),
    Building(String),
    Season(String),
    EraMin(u8),
}

impl TryFrom<String> for Cond {
    type Error = String;
    fn try_from(s: String) -> Result<Self, String> {
        Ok(match s.split_once(':') {
            None => Cond::Flag(
                serde_json::from_value(serde_json::Value::String(s.clone())).map_err(|_| format!("unknown condition `{s}`"))?,
            ),
            Some((k, v)) => {
                let v = v.to_string();
                match k {
                    "vs" => Cond::Vs(v),
                    "class" => Cond::Class(v),
                    "domain" => Cond::Domain(v),
                    "feature" => Cond::Feature(v),
                    "terrain" => Cond::Terrain(v),
                    "building" => Cond::Building(v),
                    "season" => Cond::Season(v),
                    "era_min" => Cond::EraMin(v.parse().map_err(|_| format!("bad era in `{s}`"))?),
                    _ => return Err(format!("unknown condition key `{k}`")),
                }
            }
        })
    }
}
impl From<Cond> for String {
    fn from(c: Cond) -> String {
        match c {
            Cond::Flag(f) => serde_json::to_value(f).unwrap().as_str().unwrap().to_string(),
            Cond::Vs(v) => format!("vs:{v}"),
            Cond::Class(v) => format!("class:{v}"),
            Cond::Domain(v) => format!("domain:{v}"),
            Cond::Feature(v) => format!("feature:{v}"),
            Cond::Terrain(v) => format!("terrain:{v}"),
            Cond::Building(v) => format!("building:{v}"),
            Cond::Season(v) => format!("season:{v}"),
            Cond::EraMin(v) => format!("era_min:{v}"),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Modifier {
    pub stat: Stat,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub add: i32,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub pct: i32,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub when: Vec<Cond>,
}
fn is_zero(v: &i32) -> bool {
    *v == 0
}

/// The situation a modifier is evaluated in.
#[derive(Clone, Default)]
pub struct Ctx<'a> {
    pub flags: u32,
    pub class: &'a str,
    pub domain: &'a str,
    pub vs_class: &'a str,
    pub vs_tags: &'a [String],
    pub feature: &'a str,
    pub terrain: &'a str,
    pub season: &'a str,
    pub era: u8,
    pub buildings: Option<&'a BTreeSet<String>>,
}

impl Ctx<'_> {
    pub fn set(&mut self, f: Flag, on: bool) {
        if on {
            self.flags |= 1 << f as u32;
        }
    }
    pub fn has(&self, f: Flag) -> bool {
        self.flags & (1 << f as u32) != 0
    }
    pub fn holds(&self, c: &Cond) -> bool {
        match c {
            Cond::Flag(f) => self.has(*f),
            Cond::Vs(v) => !self.vs_class.is_empty() && (self.vs_class == v || self.vs_tags.contains(v)),
            Cond::Class(v) => self.class == v,
            Cond::Domain(v) => self.domain == v,
            Cond::Feature(v) => self.feature == v,
            Cond::Terrain(v) => self.terrain == v,
            Cond::Season(v) => self.season == v,
            Cond::EraMin(e) => self.era >= *e,
            Cond::Building(b) => self.buildings.is_some_and(|s| s.contains(b)),
        }
    }
}

impl Modifier {
    pub fn applies(&self, stat: Stat, ctx: &Ctx) -> bool {
        self.stat == stat && self.when.iter().all(|c| ctx.holds(c))
    }
}

/// Accumulated `(add, pct)` for one stat.
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct Total {
    pub add: i32,
    pub pct: i32,
}

impl std::ops::Add for Total {
    type Output = Total;
    fn add(self, o: Total) -> Total {
        Total { add: self.add + o.add, pct: self.pct + o.pct }
    }
}
impl Total {
    pub fn of<'a>(mods: impl IntoIterator<Item = &'a Modifier>, stat: Stat, ctx: &Ctx) -> Total {
        let mut t = Total::default();
        for m in mods {
            if m.applies(stat, ctx) {
                t.add += m.add;
                t.pct += m.pct;
            }
        }
        t
    }
    /// `(base + add*scale) * (100+pct)%`, never below zero percent.
    pub fn apply(&self, base: i64, scale: i64) -> i64 {
        (base + self.add as i64 * scale) * (100 + self.pct as i64).max(0) / 100
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn conditions_parse_and_gate() {
        let m: Modifier = toml::from_str("stat='combat'\nadd=7\nwhen=['attacking','vs:cavalry']").unwrap();
        let mut ctx = Ctx { vs_class: "cavalry", ..Default::default() };
        assert!(!m.applies(Stat::Combat, &ctx));
        ctx.set(Flag::Attacking, true);
        assert!(m.applies(Stat::Combat, &ctx));
        assert!(toml::from_str::<Modifier>("stat='combat'\nwhen=['nonsense']").is_err());
        let s: String = m.when[1].clone().into();
        assert_eq!(s, "vs:cavalry");
    }
}
