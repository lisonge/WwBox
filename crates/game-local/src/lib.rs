pub mod launcher;
pub mod local_quests;

fn read_json(path: &std::path::Path) -> std::io::Result<serde_json::Value> {
    Ok(serde_json::from_slice(&std::fs::read(path)?)?)
}
