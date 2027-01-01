//! Manual end-to-end check: run a full capture against a real game install.
//! Usage: cargo run -p wuwa-game-client --example capture -- <game exe or dir>
fn main() {
    let path = std::path::PathBuf::from(
        std::env::args().nth(1).expect("usage: capture <game exe or dir>"),
    );
    let root = path.parent().unwrap_or(&path).to_path_buf();
    let started = std::time::Instant::now();
    match wuwa_game_client::capture(&root) {
        Ok(capture) => {
            println!(
                "OK in {:.1}s: uid={} user={} finish={} star={} groups={} achievements={} chest_counts={} chest_slots={} explore={}",
                started.elapsed().as_secs_f32(),
                capture.uid,
                capture.user_name,
                capture.finish_count,
                capture.star_count,
                capture.groups.len(),
                capture.achievements.len(),
                capture.chest_counts.len(),
                capture.chest_slots.len(),
                capture.explore.len(),
            );
        }
        Err(error) => {
            eprintln!("ERR: {error}");
            std::process::exit(1);
        }
    }
}
