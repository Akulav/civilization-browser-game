//! Exact structural diff/patch over JSON values. Used in two places:
//! replay storage (state at turn N -> N+1) and WebSocket view updates.
//!
//! Wire format, chosen to be trivially applied in TypeScript:
//!   [0, value]                    replace
//!   [1, {key: node}, [deleted]]   object edit
//!   [2, {index: node}, len, [..]] array edit: patch items, truncate to len, append tail

use serde_json::{json, Map, Value};

pub fn diff(old: &Value, new: &Value) -> Option<Value> {
    if old == new {
        return None;
    }
    match (old, new) {
        (Value::Object(a), Value::Object(b)) => {
            let mut edits = Map::new();
            for (k, nv) in b {
                match a.get(k) {
                    Some(ov) => {
                        if let Some(d) = diff(ov, nv) {
                            edits.insert(k.clone(), d);
                        }
                    }
                    None => {
                        edits.insert(k.clone(), json!([0, nv]));
                    }
                }
            }
            let deleted: Vec<&String> = a.keys().filter(|k| !b.contains_key(*k)).collect();
            Some(json!([1, edits, deleted]))
        }
        (Value::Array(a), Value::Array(b)) if a.len() > 8 || b.len() > 8 => {
            let n = a.len().min(b.len());
            let mut edits = Map::new();
            for i in 0..n {
                if let Some(d) = diff(&a[i], &b[i]) {
                    edits.insert(i.to_string(), d);
                }
            }
            Some(json!([2, edits, n, &b[n..]]))
        }
        _ => Some(json!([0, new])),
    }
}

pub fn patch(target: &mut Value, delta: &Value) -> Result<(), String> {
    let node = delta.as_array().ok_or("delta node is not an array")?;
    let part = |i: usize| node.get(i).ok_or_else(|| "truncated delta node".to_string());
    match part(0)?.as_u64() {
        Some(0) => *target = part(1)?.clone(),
        Some(1) => {
            let obj = target.as_object_mut().ok_or("object delta on non-object")?;
            for (k, d) in part(1)?.as_object().ok_or("bad object edits")? {
                patch(obj.entry(k.clone()).or_insert(Value::Null), d)?;
            }
            for k in part(2)?.as_array().ok_or("bad deletions")? {
                obj.remove(k.as_str().ok_or("bad key")?);
            }
        }
        Some(2) => {
            let arr = target.as_array_mut().ok_or("array delta on non-array")?;
            for (i, d) in part(1)?.as_object().ok_or("bad array edits")? {
                let i: usize = i.parse().map_err(|_| "bad index")?;
                patch(arr.get_mut(i).ok_or("index out of range")?, d)?;
            }
            arr.truncate(part(2)?.as_u64().ok_or("bad length")? as usize);
            arr.extend(part(3)?.as_array().ok_or("bad tail")?.iter().cloned());
        }
        _ => return Err("unknown delta op".into()),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip() {
        let a = json!({"x": 1, "gone": [1], "deep": {"l": [0,1,2,3,4,5,6,7,8,9]}, "s": [1,2]});
        let b = json!({"x": 2, "new": null, "deep": {"l": [0,1,9,3,4,5,6,7,8,9,10,11]}, "s": [2]});
        for (from, to) in [(&a, &b), (&b, &a)] {
            let d = diff(from, to).unwrap();
            let mut v = from.clone();
            patch(&mut v, &d).unwrap();
            assert_eq!(&v, to);
        }
        assert!(diff(&a, &a).is_none());
    }
}
