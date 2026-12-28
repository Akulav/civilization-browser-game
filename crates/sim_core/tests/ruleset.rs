mod common;
use common::*;
use sim_core::ruleset::*;

fn broken(f: impl FnOnce(&mut RulesetSource)) -> String {
    let mut src = rules().src.clone();
    f(&mut src);
    Ruleset::build(src).expect_err("should be rejected").to_string()
}

#[test]
fn shipped_data_is_valid() {
    let rs = rules();
    assert!(CIVS.iter().all(|c| rs.src.civs.contains_key(*c)), "the five launch civilizations ship");
    assert_eq!(rs.hash.len(), 64);
    for (civ, [tech, _]) in &rs.trees {
        assert_eq!(tech.order.len(), tech.nodes.len(), "{civ}");
    }
}

#[test]
fn hash_is_stable_and_content_sensitive() {
    let rs = rules();
    let again = Ruleset::from_json(&rs.to_json()).unwrap();
    assert_eq!(rs.hash, again.hash, "archived rulesets must hash identically");
    let mut src = rs.src.clone();
    src.rules.combat.base_damage += 1;
    assert_ne!(Ruleset::build(src).unwrap().hash, rs.hash);
}

#[test]
fn replaced_tech_keeps_capabilities_and_dependents() {
    let rs = rules();
    let t = rs.tree("venice", TreeKind::Tech);
    assert!(!t.nodes.contains_key("writing"));
    let c = &t.nodes["cipher_secretaries"];
    assert!(c.grants.contains(&"builds_libraries".to_string()) && c.grants.contains(&"unlocks_spy_network".to_string()));
    assert!(t.nodes["philosophy"].prereqs.contains(&"cipher_secretaries".to_string()));
    assert_eq!(rs.tree("venice", TreeKind::Tech).by_base("writing").unwrap().id, "cipher_secretaries");
}

#[test]
fn rejects_lost_capability() {
    let e = broken(|s| s.civs.get_mut("venice").unwrap().replace[0].grants.retain(|g| g != "builds_libraries"));
    assert!(e.contains("drops capability `builds_libraries`"), "{e}");
}

#[test]
fn rejects_cycles_orphans_and_typos() {
    let e = broken(|s| s.techs.node.iter_mut().find(|n| n.id == "agriculture").unwrap().prereqs = vec!["mining".into()]);
    assert!(e.contains("cycle"), "{e}");
    let e = broken(|s| s.civs.get_mut("abbasids").unwrap().branch[0].prereqs.clear());
    assert!(e.contains("orphan"), "{e}");
    let e = broken(|s| s.units.unit[0].requires = vec!["unlocks_nonsense".into()]);
    assert!(e.contains("unlocks_nonsense"), "{e}");
    let e = broken(|s| s.espionage.mission[0].effects[0].kind = "explode".into());
    assert!(e.contains("unknown effect kind"), "{e}");
    let e = broken(|s| {
        s.victory.condition[0].params.clear();
    });
    assert!(e.contains("missing param"), "{e}");
}

/// The README tells people to start from this file; it must stay a working civilization.
#[test]
fn the_example_sixth_civ_is_playable() {
    let text = std::fs::read_to_string(data_dir().join("../docs/example-civ/solvane.toml")).unwrap();
    let mut src = rules().src.clone();
    src.civs.insert("solvane".into(), toml::from_str(&text).unwrap());
    let rs = std::sync::Arc::new(Ruleset::build(src).unwrap_or_else(|e| panic!("{e}")));
    let tech = rs.tree("solvane", TreeKind::Tech);
    assert_eq!(tech.nodes["pottery"].name, "Votive Clay");
    assert_eq!(tech.by_base("philosophy").unwrap().id, "sun_liturgy");
    assert!(tech.nodes.contains_key("pilgrim_roads"));

    let mut cfg = config(11, 2, "duel");
    cfg.slots[0].civ = "solvane".into();
    let mut g = sim_core::Game::new(rs, cfg).unwrap();
    assert!(g.s.units.values().any(|u| u.owner == 0 && u.kind == "sunstrider"), "starts with its own scout");
    for _ in 0..5 {
        for p in 0..2 {
            g.apply(p, &sim_core::Command::EndTurn).unwrap();
        }
    }
    assert_eq!(g.s.turn, 6);
}
