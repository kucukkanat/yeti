//! The password starts as ADMIN_PASSWORD and can be changed in the admin page. Setting a different ADMIN_PASSWORD takes
//! over again: that is the way back in for someone who forgot theirs.
use crate::Result;
use crate::net::random_bytes;
use crate::nostr::{hex, sha256};
use crate::store::Store;
use serde::{Deserialize, Serialize};
use tokio::task::spawn_blocking;

#[derive(Serialize, Deserialize)]
struct Saved {
    salt: String,
    hash: String,
    /// Which ADMIN_PASSWORD was in force when this was chosen.
    over: String,
}
pub const SHORTEST: usize = 12;

/// Without telling by the time it takes how much of it is right.
pub fn same(a: &[u8], b: &[u8]) -> bool {
    std::hint::black_box(sha256(a).iter().zip(sha256(b)).fold(0, |d, (x, y)| d | (x ^ y))) == 0
}
async fn stretch(password: String, salt: String) -> Result<String> {
    let run = move || {
        let mut out = [0; 32];
        scrypt::scrypt(password.as_bytes(), salt.as_bytes(), &scrypt::Params::new(14, 8, 1, 32).unwrap(), &mut out).unwrap();
        hex(&out)
    };
    Ok(spawn_blocking(run).await?)
}
fn saved(store: &Store, first: &str) -> Option<Saved> {
    store.get::<Saved>("password").filter(|s| s.over == hex(&sha256(format!("password {first}"))))
}
/// Differs for every password, so that a new one ends the sessions of the old.
pub fn version(store: &Store, first: &str) -> String {
    saved(store, first).map(|s| s.hash).unwrap_or(first.to_owned())
}
pub async fn matches(store: &Store, first: &str, input: &str) -> Result<bool> {
    if input.len() > 1000 {
        return Ok(false);
    }
    Ok(match saved(store, first) {
        Some(s) => same(stretch(input.to_owned(), s.salt).await?.as_bytes(), s.hash.as_bytes()),
        None => same(input.as_bytes(), first.as_bytes()),
    })
}
pub async fn change(store: &Store, first: &str, next: &str) -> Result<()> {
    let salt = hex(&random_bytes::<16>());
    let hash = stretch(next.to_owned(), salt.clone()).await?;
    store.set("password", &Saved { salt, hash, over: hex(&sha256(format!("password {first}"))) })
}
