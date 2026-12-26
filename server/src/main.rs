//! Sends the app's notifications. See README.md.
mod http;
mod meaning;
mod net;
mod nostr;
mod notifier;
mod password;
mod push;
mod relays;
mod store;

use std::time::Duration;
use tokio::signal::unix::{SignalKind, signal};

pub type Error = Box<dyn std::error::Error + Send + Sync>;
pub type Result<T> = std::result::Result<T, Error>;

pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() as i64
}
fn env(key: &str) -> Option<String> {
    std::env::var(key).ok().filter(|v| !v.is_empty())
}

fn main() -> Result<()> {
    let admin = env("ADMIN_PASSWORD").unwrap_or_default();
    if admin.chars().count() < password::SHORTEST {
        eprintln!("Set ADMIN_PASSWORD to at least {} characters.", password::SHORTEST);
        std::process::exit(1);
    }
    let dir = env("DATA_DIR").unwrap_or("./data".into());
    std::fs::create_dir_all(&dir)?;
    let store = store::Store::open(&format!("{dir}/push.db"))?;
    let push = push::Push::new(&store, env("CONTACT").unwrap_or("https://github.com/kucukkanat/yeti".into()))?;
    let allow_local = env("ALLOW_LOCAL").as_deref() == Some("1");
    let hold = env("HOLD_MS").and_then(|v| v.parse().ok()).unwrap_or(5000);
    let proxied = env("PROXIED").as_deref() == Some("1");
    let port = env("PORT").map(|p| p.parse()).transpose()?.unwrap_or(8080u16);

    // One thread does everything. Another comes and goes for looking up names of servers.
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().max_blocking_threads(2).thread_keep_alive(Duration::from_secs(1)).thread_stack_size(512 * 1024).build()?;
    tokio::task::LocalSet::new().block_on(&runtime, async {
        let app = notifier::App::start(store, push, allow_local, Duration::from_millis(hold));
        let server = http::serve(app.clone(), admin, proxied, port).await?;
        println!("Listening on {server}");
        let (mut int, mut term) = (signal(SignalKind::interrupt())?, signal(SignalKind::terminate())?);
        tokio::select! { _ = int.recv() => {}, _ = term.recv() => {} }
        app.stop();
        Ok::<_, Error>(())
    })?;
    // Whatever is on its way ends here.
    std::process::exit(0);
}
