//! Where the database goes, and that nothing is lost when a host starts giving us a data folder.

use server::db::{place, Db};
use std::path::PathBuf;

fn folder(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("tesserae-place-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}
fn some(p: &std::path::Path) -> Option<String> {
    Some(p.to_string_lossy().into_owned())
}
/// A server's database with one account in it, still open.
fn add(path: &str, name: &str) -> (Db, rusqlite::Connection) {
    let db = Db::open(path).unwrap();
    let c = rusqlite::Connection::open(path).unwrap();
    c.execute("INSERT INTO users(name,password_hash,created_ms) VALUES (?1,'x',0)", [name]).unwrap();
    (db, c)
}
fn names(path: &str) -> Vec<String> {
    let c = rusqlite::Connection::open(path).unwrap();
    let mut q = c.prepare("SELECT name FROM users ORDER BY name").unwrap();
    let l = q.query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect();
    l
}

#[test]
fn the_data_folder_wins_unless_told_otherwise() {
    let (site, data) = (folder("site1"), folder("data1").join("deeper"));
    assert_eq!(place(None, None, &site).unwrap(), site.join("civ.db").to_string_lossy());
    assert_eq!(place(Some(String::new()), Some(String::new()), &site).unwrap(), site.join("civ.db").to_string_lossy());
    assert_eq!(place(Some("mine.db".into()), some(&data), &site).unwrap(), "mine.db");
    assert_eq!(place(None, some(&data), &site).unwrap(), data.join("civ.db").to_string_lossy());
    assert!(data.is_dir() && !data.join("civ.db").exists());
}

#[test]
fn an_older_database_comes_along_once() {
    let (site, data) = (folder("site2"), folder("data2"));
    let old = site.join("civ.db").to_string_lossy().into_owned();
    let open = add(&old, "Ana"); // still open, so the account may only be in the write-ahead log
    let new = place(None, some(&data), &site).unwrap();
    drop(open);
    assert_eq!(names(&new), ["Ana"]);
    assert_eq!(names(&old), ["Ana"], "the old one is left alone");
    // From now on the data folder counts, whatever happens to the old file.
    drop(add(&new, "Bo"));
    drop(add(&old, "Cy"));
    assert_eq!(place(None, some(&data), &site).unwrap(), new);
    assert_eq!(names(&new), ["Ana", "Bo"]);
    assert!(!data.join("civ.db.part").exists());
}

#[test]
fn a_broken_database_stops_the_start_instead_of_being_forgotten() {
    let (site, data) = (folder("site3"), folder("data3"));
    std::fs::write(site.join("civ.db"), b"this is not a database at all, not even a little").unwrap();
    assert!(place(None, some(&data), &site).is_err());
    assert!(!data.join("civ.db").exists());
}
