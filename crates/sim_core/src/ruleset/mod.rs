//! Loading, merging, hashing and validation of data packs.
//!
//! `RulesetSource` is the raw, serialisable content. It is what gets hashed and what the
//! server archives per match, so a running game never depends on the files on disk.
//! `Ruleset` is the indexed runtime form with one merged tech/civic graph per civilisation.

mod types;
pub use types::*;

use crate::{effects, victory};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

pub const SCHEMA_VERSION: u32 = 1;
/// Fingerprint of the simulation source this binary was built from (see `build.rs`).
pub const ENGINE: &str = env!("SIM_ENGINE");
/// Civ id used by city-states and free cities: base trees, no uniques.
pub const NO_CIV: &str = "";

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RulesetSource {
    pub rules: Rules,
    pub terrain: TerrainFile,
    pub techs: TreeFile,
    pub civics: TreeFile,
    pub units: UnitsFile,
    pub promotions: PromotionsFile,
    pub buildings: BuildingsFile,
    pub doctrines: DoctrinesFile,
    pub diplomacy: DiplomacyFile,
    pub espionage: EspionageFile,
    pub environment: EnvironmentFile,
    pub victory: VictoryFile,
    pub minors: MinorsFile,
    pub civs: BTreeMap<Id, CivDef>,
    /// Absent from rulesets archived before there were laws and crises.
    #[serde(default = "no_decisions")]
    pub decisions: DecisionsFile,
    #[serde(default = "no_projects")]
    pub projects: ProjectsFile,
}
fn no_projects() -> ProjectsFile {
    ProjectsFile { max_active: 0, share_max: 0, shift_work_pct: 0, shift_unhappy: 0, shift_accident_pct: 0, accident_loss_pct: 0, repair_pct: 0, raid_loss_pct: 0, bulwark_defense: 0, work: vec![] }
}
fn no_decisions() -> DecisionsFile {
    DecisionsFile { law_cooldown: 0, crisis_from: 0, crisis_turns: 0, crisis_gap: 0, urgent_gap: 0, fresh_only: false, era_pct: 0, charter: vec![], crisis: vec![] }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TreeKind {
    Tech,
    Civic,
}

#[derive(Clone, Debug, Default)]
pub struct Tree {
    pub nodes: BTreeMap<Id, NodeDef>,
    /// Topological order, stable for a given data set.
    pub order: Vec<Id>,
}
impl Tree {
    /// The node in this civ's graph that corresponds to a base id.
    pub fn by_base(&self, base: &str) -> Option<&NodeDef> {
        self.nodes.get(base).or_else(|| self.nodes.values().find(|n| n.base.as_deref() == Some(base)))
    }
}

#[derive(Clone, Debug)]
pub struct Ruleset {
    pub src: RulesetSource,
    pub hash: String,
    pub trees: BTreeMap<Id, [Tree; 2]>,
    pub units: BTreeMap<Id, UnitDef>,
    pub classes: BTreeMap<Id, ClassDef>,
    pub buildings: BTreeMap<Id, BuildingDef>,
    pub promotions: BTreeMap<Id, PromotionDef>,
}

#[derive(Debug)]
pub struct RulesetError(pub Vec<String>);
impl std::fmt::Display for RulesetError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "invalid ruleset:\n  - {}", self.0.join("\n  - "))
    }
}
impl std::error::Error for RulesetError {}

fn digest(json: &str) -> String {
    Sha256::digest(json.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

impl Ruleset {
    /// Loads `data/`: the fixed files plus every `civs/*.toml`.
    pub fn load_dir(dir: &std::path::Path) -> Result<Self, RulesetError> {
        let mut errs = vec![];
        fn read<T: serde::de::DeserializeOwned>(p: std::path::PathBuf, errs: &mut Vec<String>) -> Option<T> {
            let r = std::fs::read_to_string(&p)
                .map_err(|e| e.to_string())
                .and_then(|s| toml::from_str(&s).map_err(|e| e.to_string()));
            r.map_err(|e| errs.push(format!("{}: {e}", p.display()))).ok()
        }
        let mut civs = BTreeMap::new();
        let mut paths: Vec<_> = std::fs::read_dir(dir.join("civs"))
            .map_err(|e| RulesetError(vec![format!("{}/civs: {e}", dir.display())]))?
            .filter_map(|e| Some(e.ok()?.path()))
            .filter(|p| p.extension().is_some_and(|e| e == "toml"))
            .collect();
        paths.sort();
        for p in paths {
            let stem = p.file_stem().unwrap().to_string_lossy().to_string();
            if let Some(c) = read::<CivDef>(p, &mut errs) {
                if c.id != stem {
                    errs.push(format!("civs/{stem}.toml declares id `{}`; it must match the file name", c.id));
                }
                civs.insert(c.id.clone(), c);
            }
        }
        macro_rules! files {
            ($($field:ident = $file:literal),*) => {{
                $(let $field = read(dir.join($file), &mut errs);)*
                match ($($field,)*) {
                    ($(Some($field),)*) if errs.is_empty() => Some(RulesetSource { $($field,)* civs }),
                    _ => None,
                }
            }};
        }
        let src = files!(
            rules = "rules.toml",
            terrain = "terrain.toml",
            techs = "tech_base.toml",
            civics = "civics.toml",
            units = "units.toml",
            promotions = "promotions.toml",
            buildings = "buildings.toml",
            doctrines = "doctrines.toml",
            diplomacy = "diplomacy.toml",
            espionage = "espionage.toml",
            environment = "environment.toml",
            victory = "victory.toml",
            minors = "minors.toml",
            decisions = "decisions.toml",
            projects = "projects.toml"
        );
        match src {
            Some(s) => Self::build(s),
            None => Err(RulesetError(errs)),
        }
    }

    /// Reads an archived ruleset. Its identity is the archived text itself, so a newer build
    /// that has learned extra fields still recognises it.
    pub fn from_json(json: &str) -> Result<Self, RulesetError> {
        let mut rs = Self::build(serde_json::from_str(json).map_err(|e| RulesetError(vec![e.to_string()]))?)?;
        rs.hash = digest(json);
        Ok(rs)
    }
    /// Canonical serialisation: struct field order is fixed and maps are sorted.
    pub fn to_json(&self) -> String {
        serde_json::to_string(&self.src).expect("ruleset serialises")
    }

    pub fn build(src: RulesetSource) -> Result<Self, RulesetError> {
        let mut errs = vec![];
        if src.rules.schema_version != SCHEMA_VERSION {
            errs.push(format!("schema_version {} but this build reads {SCHEMA_VERSION}", src.rules.schema_version));
        }
        let mut units = BTreeMap::new();
        let mut buildings = BTreeMap::new();
        let civ_units = src.civs.values().flat_map(|c| c.unit.iter().map(move |u| (Some(&c.id), u)));
        for (civ, u) in src.units.unit.iter().map(|u| (None, u)).chain(civ_units) {
            let mut u = u.clone();
            u.civ = civ.cloned();
            if let Some(old) = units.insert(u.id.clone(), u) {
                errs.push(format!("duplicate unit `{}`", old.id));
            }
        }
        let civ_buildings = src.civs.values().flat_map(|c| c.building.iter().map(move |b| (Some(&c.id), b)));
        for (civ, b) in src.buildings.building.iter().map(|b| (None, b)).chain(civ_buildings) {
            let mut b = b.clone();
            b.civ = civ.cloned();
            if let Some(old) = buildings.insert(b.id.clone(), b) {
                errs.push(format!("duplicate building `{}`", old.id));
            }
        }
        let classes: BTreeMap<_, _> = src.units.class.iter().map(|c| (c.id.clone(), c.clone())).collect();
        let promotions: BTreeMap<_, _> = src.promotions.promotion.iter().map(|p| (p.id.clone(), p.clone())).collect();

        let mut trees = BTreeMap::new();
        let base = |f: &TreeFile, label: &str, errs: &mut Vec<String>| merge_tree(f, None, label, errs);
        trees.insert(NO_CIV.to_string(), [base(&src.techs, "tech_base", &mut errs), base(&src.civics, "civics", &mut errs)]);
        for c in src.civs.values() {
            let tech = merge_tree(&src.techs, Some(c), &format!("civ `{}` techs", c.id), &mut errs);
            let civic = merge_tree(&src.civics, None, "civics", &mut vec![]);
            trees.insert(c.id.clone(), [tech, civic]);
        }
        let hash = digest(&serde_json::to_string(&src).unwrap());
        let rs = Ruleset { src, hash, trees, units, classes, buildings, promotions };
        rs.validate(&mut errs);
        if errs.is_empty() {
            Ok(rs)
        } else {
            Err(RulesetError(errs))
        }
    }

    pub fn rules(&self) -> &Rules {
        &self.src.rules
    }
    pub fn tree(&self, civ: &str, k: TreeKind) -> &Tree {
        &self.trees.get(civ).unwrap_or_else(|| &self.trees[NO_CIV])[k as usize]
    }
    pub fn unit(&self, id: &str) -> &UnitDef {
        &self.units[id]
    }
    pub fn class_of(&self, unit: &str) -> &ClassDef {
        &self.classes[&self.units[unit].class]
    }
    pub fn building(&self, id: &str) -> &BuildingDef {
        &self.buildings[id]
    }
    pub fn terrain(&self, i: u8) -> &TerrainDef {
        &self.src.terrain.terrain[i as usize]
    }
    pub fn feature(&self, i: u8) -> &FeatureDef {
        &self.src.terrain.feature[i as usize]
    }
    pub fn resource(&self, i: u8) -> &ResourceDef {
        &self.src.terrain.resource[i as usize]
    }
    pub fn improvement(&self, i: u8) -> &ImprovementDef {
        &self.src.terrain.improvement[i as usize]
    }
    pub fn resource_index(&self, id: &str) -> Option<u8> {
        self.src.terrain.resource.iter().position(|r| r.id == id).map(|i| i as u8)
    }
    pub fn improvement_index(&self, id: &str) -> Option<u8> {
        self.src.terrain.improvement.iter().position(|r| r.id == id).map(|i| i as u8)
    }
    pub fn doctrine(&self, id: &str) -> Option<&DoctrineDef> {
        self.src.doctrines.doctrine.iter().find(|d| d.id == id)
    }
    pub fn tenet(&self, id: &str) -> Option<&TenetDef> {
        self.src.doctrines.tenet.iter().find(|d| d.id == id)
    }
    pub fn agreement(&self, id: &str) -> Option<&AgreementDef> {
        self.src.diplomacy.agreement.iter().find(|d| d.id == id)
    }
    pub fn weather(&self, id: &str) -> Option<&WeatherDef> {
        self.src.environment.weather.iter().find(|d| d.id == id)
    }
    pub fn crisis(&self, id: &str) -> Option<&CrisisDef> {
        self.src.decisions.crisis.iter().find(|d| d.id == id)
    }
    pub fn law(&self, charter: &str, id: &str) -> Option<&LawDef> {
        self.src.decisions.charter.iter().find(|c| c.id == charter)?.law.iter().find(|l| l.id == id)
    }
    pub fn mission(&self, id: &str) -> Option<&MissionDef> {
        self.src.espionage.mission.iter().find(|d| d.id == id)
    }
    /// The version of a base unit this civ actually fields.
    pub fn unit_for<'a>(&'a self, civ: &str, id: &'a str) -> &'a str {
        self.units
            .values()
            .find(|u| u.civ.as_deref() == Some(civ) && u.replaces.as_deref() == Some(id))
            .map_or(id, |u| &u.id)
    }
    pub fn building_for<'a>(&'a self, civ: &str, id: &'a str) -> &'a str {
        self.buildings
            .values()
            .find(|u| u.civ.as_deref() == Some(civ) && u.replaces.as_deref() == Some(id))
            .map_or(id, |u| &u.id)
    }

    fn validate(&self, errs: &mut Vec<String>) {
        let s = &self.src;
        let t = &s.terrain;
        macro_rules! ids {
            ($v:expr) => {
                $v.iter().map(|x| x.id.as_str()).collect::<BTreeSet<&str>>()
            };
        }
        let (terrains, features) = (ids!(t.terrain), ids!(t.feature));
        let (resources, improvements) = (ids!(t.resource), ids!(t.improvement));
        let kinds = effects::registry();
        let mut all_caps: BTreeSet<&str> = BTreeSet::new();
        for tr in self.trees.values().flatten() {
            all_caps.extend(tr.nodes.values().flat_map(|n| n.grants.iter().map(|g| g.as_str())));
        }
        all_caps.extend(self.buildings.values().flat_map(|b| b.grants.iter().map(|g| g.as_str())));
        all_caps.extend(s.civs.values().flat_map(|b| b.grants.iter().map(|g| g.as_str())));
        // Capabilities obtainable by *every* civ, through its own merged trees.
        let common: BTreeSet<&str> = {
            let mut it = s.civs.keys().map(|c| {
                self.trees[c].iter().flat_map(|t| t.nodes.values().flat_map(|n| n.grants.iter().map(|g| g.as_str()))).collect::<BTreeSet<_>>()
            });
            let first = it.next().unwrap_or_default();
            it.fold(first, |a, b| a.intersection(&b).copied().collect())
        };
        let mut e = |ok: bool, msg: String| {
            if !ok {
                errs.push(msg);
            }
        };
        let mut need_cap = |c: &str, who: String, civ_only: bool| {
            let set = if civ_only { &all_caps } else { &common };
            if !set.contains(c) {
                e(false, format!("{who} needs capability `{c}` which {} grants", if civ_only { "nothing" } else { "not every civ" }));
            }
        };
        for x in &t.terrain {
            x.requires.iter().for_each(|c| need_cap(c, format!("terrain `{}`", x.id), false));
        }
        for x in &t.feature {
            x.clear_requires.iter().for_each(|c| need_cap(c, format!("feature `{}`", x.id), false));
        }
        for x in &t.resource {
            x.reveal.iter().for_each(|c| need_cap(c, format!("resource `{}`", x.id), false));
        }
        for x in &t.improvement {
            x.requires.iter().chain(x.bonus.iter().map(|b| &b.cap)).for_each(|c| need_cap(c, format!("improvement `{}`", x.id), false));
        }
        for u in self.units.values() {
            u.requires.iter().chain(&u.obsolete).for_each(|c| need_cap(c, format!("unit `{}`", u.id), u.civ.is_some()));
        }
        for b in self.buildings.values() {
            b.requires.iter().for_each(|c| need_cap(c, format!("building `{}`", b.id), b.civ.is_some()));
        }
        s.doctrines.doctrine.iter().for_each(|d| need_cap(&d.requires, format!("doctrine `{}`", d.id), false));
        for a in &s.diplomacy.agreement {
            a.requires.iter().for_each(|c| need_cap(c, format!("agreement `{}`", a.id), false));
        }
        for a in &s.diplomacy.casus_belli {
            a.requires.iter().for_each(|c| need_cap(c, format!("casus belli `{}`", a.id), false));
        }
        for a in &s.espionage.mission {
            a.requires.iter().for_each(|c| need_cap(c, format!("mission `{}`", a.id), false));
        }
        for w in &s.projects.work {
            w.requires.iter().chain(w.longer.iter().map(|l| &l.cap)).for_each(|c| need_cap(c, format!("mega project `{}`", w.id), false));
        }
        for c in &s.decisions.charter {
            need_cap(&c.requires, format!("charter `{}`", c.id), false);
        }
        for c in [&s.rules.trade.cap, &s.rules.espionage.cap, &s.rules.congress.cap].into_iter().chain(&s.rules.combat.formation_cap) {
            need_cap(c, "rules.toml".into(), false);
        }
        for c in s.techs.required_caps.iter().chain(&s.civics.required_caps) {
            need_cap(c, "required_caps".into(), false);
        }

        for x in &t.resource {
            e(improvements.contains(x.improvement.as_str()), format!("resource `{}`: unknown improvement `{}`", x.id, x.improvement));
            x.terrains.iter().for_each(|i| e(terrains.contains(i.as_str()), format!("resource `{}`: unknown terrain `{i}`", x.id)));
            x.features.iter().for_each(|i| e(features.contains(i.as_str()), format!("resource `{}`: unknown feature `{i}`", x.id)));
        }
        for x in &t.improvement {
            x.terrains.iter().for_each(|i| e(terrains.contains(i.as_str()), format!("improvement `{}`: unknown terrain `{i}`", x.id)));
            x.features.iter().for_each(|i| e(features.contains(i.as_str()), format!("improvement `{}`: unknown feature `{i}`", x.id)));
        }
        for x in &t.feature {
            x.terrains.iter().for_each(|i| e(terrains.contains(i.as_str()), format!("feature `{}`: unknown terrain `{i}`", x.id)));
        }
        for want in ["ocean", "coast"] {
            e(terrains.contains(want), format!("terrain `{want}` is required by the map generator"));
        }
        e(t.terrain.len() < 256 && t.resource.len() < 256 && t.improvement.len() < 256, "too many terrain entries".into());

        for b in self.buildings.values() {
            b.resource.iter().for_each(|i| e(resources.contains(i.as_str()), format!("building `{}`: unknown resource `{i}`", b.id)));
        }
        for (label, tr) in [("tech_base.toml", &s.techs), ("civics.toml", &s.civics)] {
            tr.node.iter().for_each(|n| e((n.track as usize) < tr.tracks.len().max(1), format!("{label}: `{}` sits on track {} of {}", n.id, n.track, tr.tracks.len())));
        }

        let promo_trees = ids!(s.promotions.tree);
        for c in self.classes.values() {
            c.tree.iter().for_each(|t| e(promo_trees.contains(t.as_str()), format!("class `{}`: unknown promotion tree `{t}`", c.id)));
        }
        for u in self.units.values() {
            e(self.classes.contains_key(&u.class), format!("unit `{}`: unknown class `{}`", u.id, u.class));
            u.upgrades_to.iter().chain(&u.replaces).for_each(|i| e(self.units.contains_key(i), format!("unit `{}`: unknown unit `{i}`", u.id)));
            u.resource.iter().for_each(|i| e(resources.contains(i.as_str()), format!("unit `{}`: unknown resource `{i}`", u.id)));
            e(u.ranged == 0 || u.range > 0, format!("unit `{}`: ranged strength without range", u.id));
            let mut seen = BTreeSet::new();
            let mut cur = Some(&u.id);
            while let Some(c) = cur {
                if !seen.insert(c) {
                    e(false, format!("unit `{}`: upgrade cycle", u.id));
                    break;
                }
                cur = self.units.get(c).and_then(|d| d.upgrades_to.as_ref());
            }
        }
        for b in self.buildings.values() {
            b.requires_building.iter().chain(&b.replaces).for_each(|i| e(self.buildings.contains_key(i), format!("building `{}`: unknown building `{i}`", b.id)));
        }
        for p in self.promotions.values() {
            e(promo_trees.contains(p.tree.as_str()), format!("promotion `{}`: unknown tree `{}`", p.id, p.tree));
            if let Some(tr) = s.promotions.tree.iter().find(|t| t.id == p.tree) {
                e(p.elite || tr.branches.contains(&p.branch), format!("promotion `{}`: unknown branch `{}`", p.id, p.branch));
            }
            for r in &p.requires {
                match self.promotions.get(r) {
                    Some(q) => e(q.tree == p.tree && q.tier < p.tier, format!("promotion `{}`: requirement `{r}` must be a lower tier of the same tree", p.id)),
                    None => e(false, format!("promotion `{}`: unknown promotion `{r}`", p.id)),
                }
            }
            e(p.tier <= 1 || p.elite || !p.requires.is_empty(), format!("promotion `{}`: tier {} needs a requirement", p.id, p.tier));
        }
        let effect_lists = (self.units.values().flat_map(|u| u.abilities.iter().map(move |a| (&u.id, &a.effects))))
            .chain(self.buildings.values().map(|b| (&b.id, &b.on_complete)))
            .chain(s.espionage.mission.iter().map(|m| (&m.id, &m.effects)))
            .chain(s.environment.site.iter().map(|m| (&m.id, &m.effects)))
            .chain(s.decisions.charter.iter().flat_map(|c| c.law.iter().map(|l| (&l.id, &l.effects))))
            .chain(s.decisions.crisis.iter().flat_map(|c| {
                c.choice.iter().flat_map(move |h| {
                    let vow = h.vow.iter().flat_map(|v| [&v.kept, &v.broken]);
                    std::iter::once(&h.effects).chain(vow).map(move |e| (&c.id, e))
                })
            }));
        for (who, list) in effect_lists {
            for x in list {
                match kinds.get(&x.kind) {
                    None => e(false, format!("`{who}`: unknown effect kind `{}`", x.kind)),
                    Some(h) => {
                        if let Err(m) = h.validate(x, self) {
                            e(false, format!("`{who}`: effect `{}`: {m}", x.kind));
                        }
                    }
                }
            }
        }
        for c in &s.decisions.charter {
            e(c.law.len() >= 2, format!("charter `{}` needs at least two laws to choose from", c.id));
        }
        for w in &s.projects.work {
            e(w.size[0] >= 1 && w.size[0] <= w.size[1] && w.cost > 0, format!("mega project `{}`: size must be shortest then longest, and it needs a cost", w.id));
        }
        e((0..=100).contains(&s.projects.share_max), "projects.toml: share_max is a percentage".into());
        let crises = ids!(s.decisions.crisis);
        let laws: BTreeSet<&str> = s.decisions.charter.iter().flat_map(|c| c.law.iter().map(|l| l.id.as_str())).collect();
        for c in &s.decisions.crisis {
            e(c.choice.len() >= 2 && c.silence < c.choice.len(), format!("crisis `{}` needs two answers or more, and `silence` must be one of them", c.id));
            e(c.after_law.iter().all(|l| laws.contains(l.as_str())), format!("crisis `{}`: unknown law", c.id));
            e(c.choice.iter().filter_map(|h| h.then.as_ref()).all(|t| crises.contains(t.as_str())), format!("crisis `{}` leads to an unknown crisis", c.id));
            let free = c.choice.iter().any(|h| h.gold == 0 && h.influence == 0);
            e(free, format!("crisis `{}` needs an answer anyone can afford", c.id));
        }
        let nodes = ids!(s.techs.node);
        const COUNTS: [&str; 19] = ["cities", "pop", "coastal", "wonders", "buildings", "hill_works", "river_works", "roads", "army", "veterans", "spies", "routes", "routes_done", "kills", "losses", "met", "laws", "works", "explored"];
        for x in &s.techs.practice {
            e(nodes.contains(x.node.as_str()) && x.amount > 0, format!("practice `{}`: unknown technology or no amount", x.node));
            for k in &x.count {
                let known = match k.split_once(':') {
                    Some(("imp", i)) => s.terrain.improvement.iter().any(|d| d.id == i),
                    Some(("res", i)) => s.terrain.resource.iter().any(|d| d.id == i),
                    Some(("bld", i)) => self.buildings.get(i).is_some_and(|b| b.replaces.is_none()),
                    Some(("cls", i)) => self.classes.contains_key(i),
                    _ => k == "great" || COUNTS.contains(&k.as_str()),
                };
                e(known, format!("practice `{}`: nothing counts `{k}`", x.node));
            }
        }
        for w in &s.environment.weather {
            e(w.turns[0] <= w.turns[1] && w.turns[0] > 0, format!("weather `{}`: turns must be shortest then longest", w.id));
            w.terrains.iter().for_each(|i| e(terrains.contains(i.as_str()), format!("weather `{}`: unknown terrain `{i}`", w.id)));
        }
        for v in &s.victory.condition {
            match victory::registry().get(v.kind.as_str()) {
                None => e(false, format!("victory `{}`: unknown kind `{}`", v.id, v.kind)),
                Some(h) => h.params().iter().for_each(|p| e(v.params.contains_key(*p), format!("victory `{}`: missing param `{p}`", v.id))),
            }
        }
        let start_units = s.rules.mapgen.start_units.iter().chain(&s.rules.mapgen.minor_start_units).chain(&s.rules.great_people.unit_pool);
        start_units.for_each(|u| e(self.units.contains_key(u), format!("rules.toml: unknown unit `{u}`")));
        if let Some(x) = &s.rules.stronghold {
            e(terrains.contains(x.terrain.as_str()), format!("stronghold: unknown terrain `{}`", x.terrain));
            e(self.buildings.get(&x.building).is_some_and(|b| b.special), format!("stronghold: `{}` must be a building marked special", x.building));
            e(self.units.get(&x.guard).is_some_and(|u| u.special), format!("stronghold: `{}` must be a unit marked special", x.guard));
            e((2..=5).contains(&x.moat), "stronghold: moat must be 2 to 5".into());
        }
        let minor_kinds = ids!(s.minors.kind);
        s.minors.city.iter().for_each(|c| e(minor_kinds.contains(c.kind.as_str()), format!("city-state `{}`: unknown kind `{}`", c.name, c.kind)));
        let (seasons, disasters) = (ids!(s.environment.season), &s.environment.disaster);
        disasters.iter().for_each(|d| d.seasons.iter().for_each(|x| e(seasons.contains(x.as_str()), format!("disaster `{}`: unknown season `{x}`", d.id))));
        s.environment.weather.iter().for_each(|d| d.seasons.iter().for_each(|x| e(seasons.contains(x.as_str()), format!("weather `{}`: unknown season `{x}`", d.id))));
        e(!s.environment.season.is_empty(), "at least one season is required".into());
        e(s.rules.pacing.era_cost_pct.len() >= s.techs.era.len(), "pacing.era_cost_pct must cover every era".into());
        let bands = &s.rules.happiness.bands;
        e(bands.windows(2).all(|w| w[0].at_least > w[1].at_least) && bands.last().is_some_and(|b| b.at_least <= -99), "happiness.bands must descend and end at -99 or lower".into());
        e(["defender", "declarer"].contains(&s.rules.turns.war_first_mover.as_str()), "turns.war_first_mover must be defender or declarer".into());
        e(!s.rules.speed.is_empty() && !s.rules.map_size.is_empty() && !s.rules.ai.difficulty.is_empty(), "speed, map_size and ai.difficulty need entries".into());
        for c in s.civs.values() {
            e(c.cities.len() >= 8, format!("civ `{}` needs at least 8 city names", c.id));
            e(!c.unit.is_empty() && !c.building.is_empty(), format!("civ `{}` needs a unique unit and a unique building", c.id));
            e((2..=4).contains(&(c.branch.len() + c.replace.len())), format!("civ `{}` must define 2-4 unique/replacement techs", c.id));
            let is_hex = |h: &str| h.len() == 7 && h.starts_with('#') && h[1..].chars().all(|c| c.is_ascii_hexdigit());
            e(is_hex(&c.color) && is_hex(&c.color2), format!("civ `{}`: colors must be #rrggbb", c.id));
            e(c.roof.is_empty() || is_hex(&c.roof), format!("civ `{}`: roof must be #rrggbb", c.id));
            let flag = c.flag.to_lowercase();
            e(flag.is_empty() || (flag.starts_with("<svg") && !["<script", "href", "url(", "<foreign"].iter().any(|x| flag.contains(x))), format!("civ `{}`: flag must be a self-contained SVG", c.id));
            c.personality.army.keys().for_each(|i| e(self.classes.contains_key(i), format!("civ `{}`: unknown unit class `{i}` in army", c.id)));
            if let Some(m) = &c.music {
                e(m.scale.len() >= 5 && (40..=600).contains(&m.root) && (200..=2000).contains(&m.beat) && m.pulse.len() == 8, format!("civ `{}`: music needs 5+ scale notes, a root of 40-600 Hz, a beat of 200-2000 ms and 8 pulses", c.id));
                e(m.theme.len() == 2 && m.theme.iter().all(|t| t.len() == 8), format!("civ `{}`: theme needs two bars of eight", c.id));
            }
            c.bias.terrains.keys().for_each(|i| e(terrains.contains(i.as_str()), format!("civ `{}`: unknown bias terrain `{i}`", c.id)));
            c.bias.features.keys().for_each(|i| e(features.contains(i.as_str()), format!("civ `{}`: unknown bias feature `{i}`", c.id)));
        }
    }
}

/// Layers a civ over a base tree and checks the result is a sound DAG with capability parity.
fn merge_tree(file: &TreeFile, civ: Option<&CivDef>, label: &str, errs: &mut Vec<String>) -> Tree {
    let mut nodes: BTreeMap<Id, NodeDef> = BTreeMap::new();
    for n in &file.node {
        let mut n = n.clone();
        n.base = Some(n.id.clone());
        n.unique = false;
        if usize::from(n.era) >= file.era.len().max(8) {
            errs.push(format!("{label}: `{}` has era {} out of range", n.id, n.era));
        }
        if let Some(old) = nodes.insert(n.id.clone(), n) {
            errs.push(format!("{label}: duplicate node `{}`", old.id));
        }
    }
    let base_caps: BTreeSet<Cap> = nodes.values().flat_map(|n| n.grants.clone()).collect();
    if let Some(c) = civ {
        for (id, f) in &c.flavor {
            match nodes.get_mut(id) {
                Some(n) => {
                    n.name = f.name.clone();
                    if let Some(d) = &f.desc {
                        n.desc = d.clone();
                    }
                    if let Some(i) = &f.icon {
                        n.icon = i.clone();
                    }
                }
                None => errs.push(format!("{label}: flavor for unknown tech `{id}`")),
            }
        }
        for r in &c.replace {
            let Some(old) = r.base.as_ref().and_then(|b| nodes.remove(b)) else {
                errs.push(format!("{label}: `{}` must set `base` to an existing tech", r.id));
                continue;
            };
            for cap in &old.grants {
                if !r.grants.contains(cap) {
                    errs.push(format!("{label}: `{}` replaces `{}` but drops capability `{cap}`", r.id, old.id));
                }
            }
            let mut n = r.clone();
            n.era = old.era;
            n.unique = true;
            if n.prereqs.is_empty() {
                n.prereqs = old.prereqs.clone();
            }
            for other in nodes.values_mut() {
                for p in &mut other.prereqs {
                    if *p == old.id {
                        *p = r.id.clone();
                    }
                }
            }
            nodes.insert(n.id.clone(), n);
        }
        for b in &c.branch {
            let mut n = b.clone();
            n.unique = true;
            n.base = None;
            if n.prereqs.is_empty() {
                errs.push(format!("{label}: branch tech `{}` is an orphan (no prerequisites)", n.id));
            }
            // Let branch authors refer to base ids even when that base tech was replaced.
            for p in &mut n.prereqs {
                if !nodes.contains_key(p) {
                    if let Some(r) = c.replace.iter().find(|r| r.base.as_ref() == Some(p)) {
                        *p = r.id.clone();
                    }
                }
            }
            if nodes.insert(n.id.clone(), n).is_some() {
                errs.push(format!("{label}: branch tech `{}` collides with an existing id", b.id));
            }
        }
    }
    for n in nodes.values() {
        for p in &n.prereqs {
            match nodes.get(p) {
                None => errs.push(format!("{label}: `{}` requires unknown `{p}`", n.id)),
                Some(q) if q.era > n.era => errs.push(format!("{label}: `{}` (era {}) requires later-era `{p}`", n.id, n.era)),
                _ => {}
            }
        }
        if n.prereqs.is_empty() && !nodes.values().any(|m| m.prereqs.contains(&n.id)) {
            errs.push(format!("{label}: `{}` is an orphan (no prerequisites and nothing depends on it)", n.id));
        }
        if n.cost <= 0 {
            errs.push(format!("{label}: `{}` needs a positive cost", n.id));
        }
    }
    let caps: BTreeSet<Cap> = nodes.values().flat_map(|n| n.grants.clone()).collect();
    for lost in base_caps.difference(&caps) {
        errs.push(format!("{label}: lost required capability `{lost}`"));
    }
    // Kahn's algorithm; anything left over is on a cycle.
    let mut order = vec![];
    let mut done: BTreeSet<Id> = BTreeSet::new();
    loop {
        let ready: Vec<Id> = nodes
            .values()
            .filter(|n| !done.contains(&n.id) && n.prereqs.iter().all(|p| done.contains(p)))
            .map(|n| n.id.clone())
            .collect();
        if ready.is_empty() {
            break;
        }
        done.extend(ready.iter().cloned());
        order.extend(ready);
    }
    if order.len() != nodes.len() {
        let stuck: Vec<_> = nodes.keys().filter(|k| !done.contains(*k)).cloned().collect();
        errs.push(format!("{label}: cycle or unreachable nodes: {}", stuck.join(", ")));
    }
    Tree { nodes, order }
}
