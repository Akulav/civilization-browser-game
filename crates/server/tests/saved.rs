//! Opens every match of a real database with this build. Point it at a COPY:
//! SAVED=copy.db cargo test --release -p server --test saved -- --nocapture

use server::{matches, replays, App, Config};

#[tokio::test(flavor = "multi_thread")]
async fn old_matches_still_open() {
    let Ok(db) = std::env::var("SAVED") else { return };
    let app = App::new(Config { data: "../../data".into(), web: "../../web/dist".into(), db, fast_clock: false, trust_proxy: false, admins: vec![] }).unwrap();
    let all: Vec<(String, String, u32)> = {
        let c = app.db.lock();
        let mut q = c.prepare("SELECT id,status,turn FROM matches").unwrap();
        let r = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap().collect::<Result<_, _>>().unwrap();
        r
    };
    let mut bad = vec![];
    for (id, status, turn) in all {
        let audit = replays::audit(&app, &id).map_err(|e| format!("{e:?}"));
        let states = audit.as_ref().map(|a| a["mismatches"].as_array().map_or(0, |m| m.len()));
        let opens = if status == "finished" { Ok(()) } else { matches::handle(&app, &id).await.map(|_| ()).map_err(|e| format!("{e:?}")) };
        println!("{status} turn {turn}: states that differ {states:?}, opens {opens:?}");
        if states != Ok(0) || opens.is_err() {
            bad.push(id);
        }
    }
    assert!(bad.is_empty(), "{} matches are damaged", bad.len());
}
