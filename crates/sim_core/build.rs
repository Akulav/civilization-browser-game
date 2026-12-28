//! Fingerprints the simulation source. A match remembers which engine it was played on, so a
//! server update is never mistaken for cheating when old orders are replayed.
use std::{fs, path::Path};

fn walk(dir: &Path, out: &mut Vec<std::path::PathBuf>) {
    for e in fs::read_dir(dir).unwrap().flatten() {
        let p = e.path();
        if p.is_dir() {
            walk(&p, out);
        } else if p.extension().is_some_and(|x| x == "rs") {
            out.push(p);
        }
    }
}

fn main() {
    println!("cargo:rerun-if-changed=src");
    let mut files = vec![];
    walk(Path::new("src"), &mut files);
    files.sort();
    // FNV-1a: this is a version label, not a security boundary.
    let mut h: u64 = 0xcbf29ce484222325;
    for f in files {
        for b in fs::read(f).unwrap().into_iter().filter(|b| *b != b'\r') {
            h = (h ^ b as u64).wrapping_mul(0x100000001b3);
        }
    }
    println!("cargo:rustc-env=SIM_ENGINE={h:016x}");
}
