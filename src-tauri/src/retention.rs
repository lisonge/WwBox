use std::{fs, io, os::windows::fs::MetadataExt, path::Path};

fn linked(info: &fs::Metadata) -> bool {
    info.file_attributes() & 0x400 != 0
}
pub(crate) fn size(path: &Path) -> io::Result<u64> {
    let info = fs::symlink_metadata(path)?;
    if linked(&info) {
        return Ok(0);
    }
    if !info.is_dir() {
        return Ok(info.len());
    }
    fs::read_dir(path)?.try_fold(0u64, |total, entry| {
        Ok(total.saturating_add(size(&entry?.path())?))
    })
}
pub(crate) fn remove(path: &Path) -> io::Result<()> {
    let info = fs::symlink_metadata(path)?;
    if info.file_attributes() & 0x10 != 0 {
        if !linked(&info) {
            for entry in fs::read_dir(path)? {
                remove(&entry?.path())?;
            }
        }
        fs::remove_dir(path)
    } else {
        fs::remove_file(path)
    }
}
pub fn clean(root: &Path, max_sessions: usize, max_bytes: u64) -> io::Result<()> {
    if !root.exists() || linked(&fs::symlink_metadata(root)?) {
        return Ok(());
    }
    let mut sessions = Vec::new();
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if let Some(date) = name
            .strip_prefix("rust-")
            .or_else(|| name.strip_prefix("csharp-session-"))
        {
            let info = fs::symlink_metadata(entry.path())?;
            if info.is_dir() && !linked(&info) {
                sessions.push((date.to_owned(), entry.path()));
            }
        }
    }
    sessions.sort_by(|a, b| b.0.cmp(&a.0));
    let (mut retained, mut bytes) = (0, 0u64);
    for (_, session) in sessions {
        let result = (|| -> io::Result<()> {
            let current = size(&session)?;
            if retained == 0
                || (retained < max_sessions && bytes.saturating_add(current) <= max_bytes)
            {
                retained += 1;
                bytes = bytes.saturating_add(current);
                Ok(())
            } else {
                remove(&session)
            }
        })();
        if let Err(error) = result {
            eprintln!("Diagnostic cleanup: {error}");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retains_newest_and_does_not_follow_junctions() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        for i in 1..=7 {
            let session = root.join(format!("rust-20261209-00000{i}"));
            fs::create_dir_all(&session).unwrap();
            fs::write(session.join("heap.nettrace"), [0u8; 100]).unwrap();
        }
        let unrelated = root.join("other");
        fs::create_dir_all(&unrelated).unwrap();
        fs::write(unrelated.join("keep.txt"), b"keep").unwrap();
        junction::create(&unrelated, root.join("rust-20261209-000001/link")).unwrap();
        clean(&root, 5, 300).unwrap();
        assert_eq!(fs::read_dir(&root).unwrap().count(), 4);
        assert!(unrelated.join("keep.txt").exists());
        clean(&root, 1, 1).unwrap();
        assert_eq!(fs::read_dir(&root).unwrap().count(), 2);
        assert!(root.join("rust-20261209-000007").is_dir());
        fs::remove_dir_all(root).unwrap();
    }
}
