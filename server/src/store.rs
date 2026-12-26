//! Everything that is kept, in one SQLite file.
use crate::nostr::{hex, sha256};
use crate::{Result, now};
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::collections::HashSet;

const DAY: i64 = 86400;
/// Devices per person. The oldest makes way.
const MOST_DEVICES: i64 = 10;

fn yes() -> bool {
    true
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Prefs {
    #[serde(default = "yes")]
    pub replies: bool,
    #[serde(default = "yes")]
    pub mentions: bool,
    /// Likes and reposts.
    #[serde(default = "yes")]
    pub likes: bool,
    /// That a private message came. Missing for devices from before there was a choice.
    #[serde(default)]
    pub messages: bool,
}
#[derive(Clone, Debug)]
pub struct Device {
    /// Stands for the endpoint, which is a secret, in the admin page.
    pub id: String,
    pub pubkey: String,
    pub endpoint: String,
    pub p256dh: String,
    pub auth: String,
    pub prefs: Prefs,
    pub relays: Vec<String>,
    /// Where private messages for this person are delivered.
    pub dm_relays: Vec<String>,
    pub created: i64,
    pub last_sent: i64,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Everything keeps running, but nothing is sent.
    pub paused: bool,
    /// open, list or closed.
    pub registration: String,
    /// Public keys that may register when registration is `list`.
    pub allowed: Vec<String>,
    /// Read for everyone.
    pub relays: Vec<String>,
    pub max_relays: usize,
    /// Most notifications per person and hour.
    pub hourly: usize,
}
impl Default for Settings {
    fn default() -> Self {
        let relays = ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.primal.net", "wss://purplepag.es"].map(String::from).to_vec();
        Settings { paused: false, registration: "open".into(), allowed: vec![], relays, max_relays: 60, hourly: 30 }
    }
}
pub struct LogEntry {
    pub at: i64,
    pub pubkey: String,
    pub what: String,
    /// The push service's answer; 0 when there was none.
    pub status: u16,
}

pub fn id_of(endpoint: &str, pubkey: &str) -> String {
    hex(&sha256(format!("{pubkey} {endpoint}")))[..24].to_owned()
}
const COLUMNS: &str = "id, pubkey, endpoint, p256dh, auth, prefs, relays, dmRelays, created, lastSent";
fn device(r: &Row) -> rusqlite::Result<Device> {
    let list = |s: String| serde_json::from_str(&s).unwrap_or_default();
    Ok(Device {
        id: r.get(0)?,
        pubkey: r.get(1)?,
        endpoint: r.get(2)?,
        p256dh: r.get(3)?,
        auth: r.get(4)?,
        prefs: serde_json::from_str(&r.get::<_, String>(5)?).unwrap_or(Prefs { replies: true, mentions: true, likes: true, messages: false }),
        relays: list(r.get(6)?),
        dm_relays: list(r.get(7)?),
        created: r.get(8)?,
        last_sent: r.get(9)?,
    })
}

pub struct Store {
    db: Connection,
}
impl Store {
    pub fn open(path: &str) -> Result<Store> {
        let db = Connection::open(path)?;
        db.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA cache_size = -256;
             CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS devices (
               id TEXT PRIMARY KEY, pubkey TEXT NOT NULL, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
               prefs TEXT NOT NULL, relays TEXT NOT NULL, created INTEGER NOT NULL, lastSent INTEGER NOT NULL DEFAULT 0,
               dmRelays TEXT NOT NULL DEFAULT '[]');
             CREATE INDEX IF NOT EXISTS devices_pubkey ON devices (pubkey);
             CREATE TABLE IF NOT EXISTS seen (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS log (at INTEGER NOT NULL, pubkey TEXT NOT NULL, what TEXT NOT NULL, status INTEGER NOT NULL);
             CREATE INDEX IF NOT EXISTS log_at ON log (at);
             CREATE TABLE IF NOT EXISTS primed (relay TEXT NOT NULL, pubkey TEXT NOT NULL, PRIMARY KEY (relay, pubkey));",
        )?;
        Ok(Store { db })
    }

    pub fn get<T: DeserializeOwned>(&self, key: &str) -> Option<T> {
        let v: Option<String> = self.db.query_row("SELECT value FROM kv WHERE key = ?", [key], |r| r.get(0)).optional().ok()?;
        serde_json::from_str(&v?).ok()
    }
    pub fn set(&self, key: &str, value: &impl Serialize) -> Result<()> {
        self.db.execute("INSERT INTO kv VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", params![key, serde_json::to_string(value)?])?;
        Ok(())
    }
    pub fn settings(&self) -> Settings {
        self.get("settings").unwrap_or_default()
    }

    /// True when this device was not there before.
    pub fn add_device(&self, d: &Device) -> Result<bool> {
        let fresh = self.device(&d.id).is_none();
        self.db.execute(
            "INSERT INTO devices (id, pubkey, endpoint, p256dh, auth, prefs, relays, created, dmRelays) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (id) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, prefs = excluded.prefs, relays = excluded.relays, dmRelays = excluded.dmRelays",
            params![d.id, d.pubkey, d.endpoint, d.p256dh, d.auth, serde_json::to_string(&d.prefs)?, serde_json::to_string(&d.relays)?, now(), serde_json::to_string(&d.dm_relays)?],
        )?;
        self.db.execute(
            "DELETE FROM devices WHERE pubkey = ?1 AND id NOT IN (SELECT id FROM devices WHERE pubkey = ?1 ORDER BY created DESC, rowid DESC LIMIT ?2)",
            params![d.pubkey, MOST_DEVICES],
        )?;
        Ok(fresh)
    }
    pub fn device(&self, id: &str) -> Option<Device> {
        self.db.query_row(&format!("SELECT {COLUMNS} FROM devices WHERE id = ?"), [id], device).ok()
    }
    pub fn find(&self, endpoint: &str, pubkey: &str) -> Option<Device> {
        self.device(&id_of(endpoint, pubkey))
    }
    pub fn devices(&self) -> Vec<Device> {
        let read = || -> rusqlite::Result<Vec<Device>> { self.db.prepare(&format!("SELECT {COLUMNS} FROM devices ORDER BY created DESC"))?.query_map([], device)?.collect() };
        read().unwrap_or_default()
    }
    pub fn remove_device(&self, id: &str) {
        let _ = self.db.execute("DELETE FROM devices WHERE id = ?", [id]);
    }

    /// True the first time only.
    pub fn see(&self, id: &str) -> bool {
        self.db.execute("INSERT OR IGNORE INTO seen VALUES (?, ?)", params![id, now()]).is_ok_and(|n| n > 0)
    }

    /// Whether this relay's old envelopes for this person are known, so that any other is news.
    pub fn is_primed(&self, relay: &str, pubkey: &str) -> bool {
        self.db.query_row("SELECT 1 FROM primed WHERE relay = ? AND pubkey = ?", [relay, pubkey], |_| Ok(())).is_ok()
    }
    pub fn prime(&self, relay: &str, people: &[String]) {
        for p in people {
            let _ = self.db.execute("INSERT OR IGNORE INTO primed VALUES (?, ?)", [relay, p]);
        }
    }
    /// Whoever is no longer listened for starts anew if they come back.
    pub fn keep_primed(&self, plan: &[(String, Vec<String>)]) -> Result<()> {
        let keep: HashSet<(&str, &str)> = plan.iter().flat_map(|(u, ps)| ps.iter().map(move |p| (u.as_str(), p.as_str()))).collect();
        let all: Vec<(String, String)> = self.db.prepare("SELECT relay, pubkey FROM primed")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        for (relay, pubkey) in all.iter().filter(|(r, p)| !keep.contains(&(r, p))) {
            self.db.execute("DELETE FROM primed WHERE relay = ? AND pubkey = ?", [relay, pubkey])?;
        }
        Ok(())
    }

    pub fn record(&self, d: &Device, what: &str, status: u16) {
        let _ = self.db.execute("INSERT INTO log VALUES (?, ?, ?, ?)", params![now(), d.pubkey, what, status]);
        if (200..300).contains(&status) {
            let _ = self.db.execute("UPDATE devices SET lastSent = ? WHERE id = ?", params![now(), d.id]);
        }
    }
    pub fn recent(&self) -> Vec<LogEntry> {
        let read = || -> rusqlite::Result<Vec<LogEntry>> {
            self.db.prepare("SELECT at, pubkey, what, status FROM log ORDER BY at DESC, rowid DESC LIMIT 50")?.query_map([], |r| Ok(LogEntry { at: r.get(0)?, pubkey: r.get(1)?, what: r.get(2)?, status: r.get(3)? }))?.collect()
        };
        read().unwrap_or_default()
    }
    /// Sent and failed in the last 24 hours.
    pub fn counts(&self) -> (i64, i64) {
        self.db
            .query_row("SELECT COALESCE(SUM(status BETWEEN 200 AND 299), 0), COALESCE(SUM(status NOT BETWEEN 200 AND 299), 0) FROM log WHERE at > ?", [now() - DAY], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap_or_default()
    }
    pub fn tidy(&self) {
        let _ = self.db.execute("DELETE FROM seen WHERE at < ?", [now() - 4 * DAY]);
        let _ = self.db.execute("DELETE FROM log WHERE at < ?", [now() - 7 * DAY]);
    }
}
