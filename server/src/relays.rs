//! One connection to each relay, listening there for whoever reads from it.
use crate::nostr::Event;
use crate::notifier::App;
use crate::{Result, net, now};
use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use serde_json::{Value, json};
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;
use std::time::Duration;
use tokio::sync::mpsc::{UnboundedSender, unbounded_channel};
use tokio::task::{AbortHandle, spawn_local};
use tokio::time::{Instant, interval_at, sleep, timeout};
use tokio_tungstenite::client_async_with_config;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use url::Url;

/// Relay addresses come from strangers: encrypted, public names only.
pub fn relay_url(input: &str, allow_local: bool) -> Option<String> {
    if input.len() > 200 {
        return None;
    }
    let u = Url::parse(input.trim()).ok()?;
    let host = u.host_str()?;
    let plain = || Some(u.as_str().strip_suffix('/').unwrap_or(u.as_str()).to_owned());
    if allow_local && u.scheme() == "ws" && host == "localhost" {
        return plain();
    }
    if u.scheme() != "wss" || !u.username().is_empty() || u.password().is_some() || u.port().is_some() || u.query().is_some() || u.fragment().is_some() {
        return None;
    }
    let (_, last) = host.rsplit_once('.')?;
    let word = last.len() > 1 && last.starts_with(|c: char| c.is_ascii_lowercase());
    let public = host.bytes().all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'.' | b'-')) && !["internal", "local", "localhost", "flycast", "onion"].contains(&last);
    if word && public { plain() } else { None }
}

const PING: Duration = Duration::from_secs(30);
const MOST_BYTES: usize = 1 << 20;
const CHUNK: usize = 200;
/// Envelopes carry a date of up to two days before they were sent, and may have waited a little for a connection.
pub const WRAP_AGE: i64 = 3 * 86400;

#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Connecting,
    Open,
    Waiting,
}
pub struct Relay {
    pub url: String,
    pub state: Cell<State>,
    pub error: RefCell<String>,
    /// Why private messages cannot be read here. Empty when they can.
    pub dm_error: RefCell<String>,
    out: RefCell<Option<UnboundedSender<String>>>,
    /// Questions on their way. Closed when everything stored was handed over.
    asked: RefCell<HashMap<String, UnboundedSender<Value>>>,
    asks: Cell<u32>,
    /// How many subscriptions for notes and for messages it has.
    subs: Cell<[usize; 2]>,
    /// Subscriptions still handing over what is old, with the people they are for.
    catching: RefCell<HashMap<String, Vec<String>>>,
    task: RefCell<Option<AbortHandle>>,
}
impl Relay {
    fn send(&self, m: Value) {
        if let Some(out) = &*self.out.borrow() {
            let _ = out.send(m.to_string());
        }
    }
    fn close(&self) {
        if let Some(t) = self.task.borrow_mut().take() {
            t.abort();
        }
        self.out.take();
        self.asked.take();
    }
}

/// People by relay, in the order of the plan. Private messages are asked for on their own, because relays may refuse just those.
pub type Plan = Vec<(String, Vec<String>)>;
fn people(plan: &Plan, url: &str) -> Vec<String> {
    plan.iter().find(|x| x.0 == url).map(|x| x.1.clone()).unwrap_or_default()
}
#[derive(Default)]
pub struct Relays {
    open: RefCell<Vec<Rc<Relay>>>,
    notes: RefCell<Plan>,
    messages: RefCell<Plan>,
}

#[derive(Clone, Copy, PartialEq)]
enum Sort {
    Notes,
    Messages,
}

impl App {
    pub fn watch(self: &Rc<Self>, notes: Plan, messages: Plan) {
        let old_notes = self.relays.notes.replace(notes);
        let old_messages = self.relays.messages.replace(messages);
        let mut urls: Vec<String> = vec![];
        for (u, _) in self.relays.notes.borrow().iter().chain(self.relays.messages.borrow().iter()) {
            if !urls.contains(u) {
                urls.push(u.clone());
            }
        }
        self.relays.open.borrow_mut().retain(|r| {
            let keep = urls.contains(&r.url);
            if !keep {
                r.close();
            }
            keep
        });
        for url in urls {
            let Some(r) = self.relay(&url) else {
                self.connect(url);
                continue;
            };
            if people(&self.relays.notes.borrow(), &url) != people(&old_notes, &url) {
                self.listen(&r, Sort::Notes);
            }
            if people(&self.relays.messages.borrow(), &url) != people(&old_messages, &url) {
                self.listen(&r, Sort::Messages);
            }
        }
    }
    fn relay(&self, url: &str) -> Option<Rc<Relay>> {
        self.relays.open.borrow().iter().find(|r| r.url == url).cloned()
    }
    fn connect(self: &Rc<Self>, url: String) {
        let r = Rc::new(Relay {
            url,
            state: Cell::new(State::Connecting),
            error: Default::default(),
            dm_error: Default::default(),
            out: Default::default(),
            asked: Default::default(),
            asks: Default::default(),
            subs: Default::default(),
            catching: Default::default(),
            task: Default::default(),
        });
        self.relays.open.borrow_mut().push(r.clone());
        let (app, relay) = (self.clone(), r.clone());
        let task = spawn_local(async move {
            let mut tries = 0;
            loop {
                relay.state.set(State::Connecting);
                let talked = Cell::new(false);
                if let Err(e) = app.talk(&relay, &talked).await {
                    *relay.error.borrow_mut() = e.to_string().chars().take(120).collect();
                }
                if talked.get() {
                    tries = 0;
                }
                relay.state.set(State::Waiting);
                relay.out.take();
                relay.asked.take();
                let wait = 2000f64 * 2f64.powi(tries);
                tries = (tries + 1).min(20);
                sleep(Duration::from_millis((wait.min(600_000.) * (0.7 + net::random() * 0.6)) as u64)).await;
            }
        });
        *r.task.borrow_mut() = Some(task.abort_handle());
    }
    /// One connection, from the first word to the last.
    async fn talk(self: &Rc<Self>, r: &Rc<Relay>, talked: &Cell<bool>) -> Result<()> {
        let config = WebSocketConfig { max_message_size: Some(MOST_BYTES), max_frame_size: Some(MOST_BYTES), write_buffer_size: 0, ..Default::default() };
        let (mut ws, _) = timeout(Duration::from_secs(10), async {
            let stream = self.net.connect(&Url::parse(&r.url)?).await?;
            Ok::<_, crate::Error>(client_async_with_config(&r.url, stream, Some(config)).await?)
        })
        .await
        .map_err(|_| "Opening handshake has timed out")??;
        let (out, mut outgoing) = unbounded_channel();
        *r.out.borrow_mut() = Some(out);
        r.state.set(State::Open);
        r.error.borrow_mut().clear();
        r.subs.set([0, 0]);
        r.catching.borrow_mut().clear();
        self.listen(r, Sort::Notes);
        self.listen(r, Sort::Messages);
        let mut alive = true;
        let mut ping = interval_at(Instant::now() + PING, PING);
        loop {
            tokio::select! {
                m = ws.next() => match m {
                    Some(m) => {
                        alive = true;
                        match m? {
                            Message::Text(t) => {
                                talked.set(true);
                                if let Ok(Value::Array(m)) = serde_json::from_str(t.as_str()) {
                                    self.hear(r, m);
                                }
                            }
                            Message::Close(_) => return Ok(()),
                            _ => {}
                        }
                    }
                    None => return Ok(()),
                },
                Some(m) = outgoing.recv() => ws.send(Message::Text(m)).await?,
                _ = ping.tick() => {
                    if !std::mem::take(&mut alive) {
                        return Err("No answer".into());
                    }
                    ws.send(Message::Ping(vec![])).await?;
                }
            }
        }
    }
    fn hear(self: &Rc<Self>, r: &Rc<Relay>, mut m: Vec<Value>) {
        let value = if m.len() > 2 { m[2].take() } else { Value::Null };
        let (Some(kind), Some(sub)) = (m.first().and_then(Value::as_str), m.get(1).and_then(Value::as_str)) else { return };
        if let Some(q) = r.asked.borrow().get(sub).cloned() {
            if kind == "EVENT" {
                let _ = q.send(value);
                return;
            }
            // Dropping it below tells whoever asked that this is all.
        } else {
            let wraps = sub.starts_with('d');
            match kind {
                "EVENT" if wraps => self.on_wrap(value, &r.url, r.catching.borrow().contains_key(sub)),
                "EVENT" => self.on_note(value),
                "EOSE" if wraps => {
                    if let Some(people) = r.catching.borrow_mut().remove(sub) {
                        self.store.prime(&r.url, &people);
                    }
                }
                "CLOSED" => {
                    let why = value.as_str().unwrap_or("closed").chars().take(120).collect();
                    *if wraps { &r.dm_error } else { &r.error }.borrow_mut() = why;
                }
                _ => {}
            }
            return;
        }
        if kind == "EOSE" || kind == "CLOSED" {
            r.asked.borrow_mut().remove(sub);
        }
    }
    fn listen(&self, r: &Relay, sort: Sort) {
        if r.state.get() != State::Open {
            return;
        }
        let notes = sort == Sort::Notes;
        let (letter, at) = if notes { ('w', 0) } else { ('d', 1) };
        let who = people(&if notes { &self.relays.notes } else { &self.relays.messages }.borrow(), &r.url);
        if !notes {
            r.dm_error.borrow_mut().clear();
        }
        let mut n = 0;
        for some in who.chunks(CHUNK) {
            let id = format!("{letter}{n}");
            if notes {
                r.send(json!(["REQ", id, { "kinds": [1, 6, 7, 16], "#p": some, "since": self.since() }, { "kinds": [10000], "authors": some }]));
            } else {
                r.catching.borrow_mut().insert(id.clone(), some.to_vec());
                r.send(json!(["REQ", id, { "kinds": [1059], "#p": some, "since": now() - WRAP_AGE }]));
            }
            n += 1;
        }
        let mut subs = r.subs.get();
        for i in n..subs[at] {
            let id = format!("{letter}{i}");
            r.send(json!(["CLOSE", id]));
            r.catching.borrow_mut().remove(&id);
        }
        subs[at] = n;
        r.subs.set(subs);
    }

    /// Asks every open relay on the list and keeps the newest valid answer.
    pub async fn latest(&self, filter: Value, wanted: impl Fn(&Event) -> bool) -> Option<Event> {
        let urls = self.settings().relays;
        let filter = &filter;
        let mut best: Option<Event> = None;
        let questions = urls.iter().filter_map(|u| self.relay(&relay_url(u, self.allow_local)?)).filter(|r| r.state.get() == State::Open).map(|r| async move {
            r.asks.set(r.asks.get() + 1);
            let id = format!("q{}", r.asks.get());
            let (tx, mut answers) = unbounded_channel();
            r.asked.borrow_mut().insert(id.clone(), tx);
            r.send(json!(["REQ", id, filter]));
            let mut found = vec![];
            let _ = timeout(Duration::from_secs(4), async {
                while let Some(v) = answers.recv().await {
                    if found.len() < 10 {
                        found.extend(Event::parse(v));
                    }
                }
            })
            .await;
            r.asked.borrow_mut().remove(&id);
            r.send(json!(["CLOSE", id]));
            found
        });
        for e in futures_util::future::join_all(questions).await.into_iter().flatten() {
            if wanted(&e) && best.as_ref().is_none_or(|b| b.created_at < e.created_at) && e.valid() {
                best = Some(e);
            }
        }
        best
    }
    pub fn relay_status(&self) -> Value {
        let status = |r: &Rc<Relay>| {
            json!({
                "url": r.url, "state": r.state.get(), "error": *r.error.borrow(), "dmError": *r.dm_error.borrow(),
                "people": people(&self.relays.notes.borrow(), &r.url).len(), "messages": people(&self.relays.messages.borrow(), &r.url).len(),
            })
        };
        self.relays.open.borrow().iter().map(status).collect()
    }
    /// Whether at least one of these relays shows private messages.
    pub fn hears(&self, urls: &[String]) -> bool {
        self.relays.open.borrow().iter().any(|r| urls.contains(&r.url) && r.state.get() == State::Open && r.dm_error.borrow().is_empty())
    }
}

#[cfg(test)]
mod tests {
    use super::relay_url;

    #[test]
    fn addresses_from_strangers_lead_only_to_relays() {
        for u in ["ws://relay.example.com", "wss://localhost", "wss://10.0.0.1", "wss://[fdaa::3]", "wss://db.internal", "wss://a.example.com:22", "https://a.example.com", "7", "wss://a:b@x.com", "wss://x.com/?a"] {
            assert_eq!(relay_url(u, false), None, "{u}");
        }
        assert_eq!(relay_url("wss://nos.lol/", false).as_deref(), Some("wss://nos.lol"));
        assert_eq!(relay_url(" wss://NOS.lol/a ", false).as_deref(), Some("wss://nos.lol/a"));
        assert_eq!(relay_url("ws://localhost:7777", true).as_deref(), Some("ws://localhost:7777"));
    }
}
