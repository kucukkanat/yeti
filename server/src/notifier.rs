//! Listens for everyone who registered and sends what concerns them.
use crate::meaning::{Happening, Message, excerpt, is_muted, meaning, message, name_of, new_message, parent_of};
use crate::net::Net;
use crate::nostr::{Event, is_hex64};
use crate::now;
use crate::push::Push;
use crate::relays::{Plan, Relays, WRAP_AGE, relay_url};
use crate::store::{Device, Settings, Store};
use serde_json::{Value, json};
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::time::Duration;
use tokio::sync::watch;
use tokio::task::{AbortHandle, spawn_local};
use tokio::time::{interval, sleep};

/// How far back to look after a restart or a lost connection. Older news is no longer worth an interruption.
const LOOK_BACK: i64 = 3600;
/// Notes that tag more people than this are spam, or a conversation nobody can follow.
const MOST_TAGGED: usize = 50;
const KEEP: usize = 1000;
/// Several messages at once are one alert.
const DM_PAUSE: i64 = 20;

/// What is worth remembering of a note or a profile: whose it is, and its first line or the name.
#[derive(Clone)]
pub struct Found {
    author: String,
    line: String,
}
type Answer = watch::Receiver<Option<Option<Found>>>;

pub struct App {
    pub store: Store,
    pub push: Push,
    pub net: Net,
    pub relays: Relays,
    pub allow_local: bool,
    /// Time for a person's app to say that an envelope is only their own copy.
    pub hold: Duration,
    pub started: i64,
    /// The last time this was known to be running, before this start.
    from: i64,
    people: RefCell<HashMap<String, Rc<Vec<Device>>>>,
    mutes: RefCell<HashMap<String, Rc<Event>>>,
    cache: RefCell<HashMap<String, (i64, Answer)>>,
    sent_to: RefCell<HashMap<String, Vec<i64>>>,
    last_dm: RefCell<HashMap<String, i64>>,
    pending: RefCell<Option<AbortHandle>>,
    stopping: Cell<bool>,
}

impl App {
    pub fn start(store: Store, push: Push, allow_local: bool, hold: Duration) -> Rc<App> {
        let from = store.get("alive").unwrap_or(0).max(now() - LOOK_BACK);
        let app = Rc::new(App {
            store,
            push,
            net: Net::new(),
            relays: Default::default(),
            allow_local,
            hold,
            started: now(),
            from,
            people: Default::default(),
            mutes: Default::default(),
            cache: Default::default(),
            sent_to: Default::default(),
            last_dm: Default::default(),
            pending: Default::default(),
            stopping: Default::default(),
        });
        let me = app.clone();
        spawn_local(async move {
            let mut every = interval(Duration::from_secs(30));
            for n in 0u64.. {
                every.tick().await;
                if n > 0 {
                    let _ = me.store.set("alive", &now());
                }
                if n % 120 == 0 {
                    me.store.tidy();
                    me.sent_to.borrow_mut().retain(|_, t| t.last().is_some_and(|t| *t > now() - LOOK_BACK));
                    me.last_dm.borrow_mut().retain(|_, t| *t > now() - DM_PAUSE);
                }
            }
        });
        app.reload();
        app
    }
    pub fn stop(&self) {
        self.stopping.set(true);
        let _ = self.store.set("alive", &now());
    }
    pub fn settings(&self) -> Settings {
        self.store.settings()
    }
    /// Notes are asked for from here on.
    pub fn since(&self) -> i64 {
        self.from.max(now() - LOOK_BACK)
    }

    /// After people or settings changed. Several changes in a row are one.
    pub fn changed(self: &Rc<Self>) {
        let me = self.clone();
        let task = spawn_local(async move {
            sleep(Duration::from_millis(300)).await;
            me.reload();
        });
        if let Some(old) = self.pending.borrow_mut().replace(task.abort_handle()) {
            old.abort();
        }
    }
    fn reload(self: &Rc<Self>) {
        let Settings { relays, max_relays, .. } = self.settings();
        let mut people: HashMap<String, Vec<Device>> = HashMap::new();
        for d in self.store.devices() {
            people.entry(d.pubkey.clone()).or_default().push(d);
        }
        self.mutes.borrow_mut().retain(|pk, _| people.contains_key(pk));
        let mut everyone: Vec<String> = people.keys().cloned().collect();
        everyone.sort();
        let mut plan: Plan = vec![];
        for u in relays.iter().filter_map(|u| relay_url(u, self.allow_local)) {
            if !plan.iter().any(|x| x.0 == u) {
                plan.push((u, everyone.clone()));
            }
        }
        let mut own: HashMap<&str, Vec<String>> = HashMap::new();
        for pk in &everyone {
            for u in people[pk].iter().flat_map(|d| &d.relays).collect::<HashSet<_>>() {
                if !plan.iter().any(|x| x.0 == *u) {
                    own.entry(u).or_default().push(pk.clone());
                }
            }
        }
        // Those that serve the most people first.
        let mut own: Vec<_> = own.into_iter().collect();
        own.sort_by(|a, b| b.1.len().cmp(&a.1.len()).then(a.0.cmp(b.0)));
        let room = max_relays.saturating_sub(plan.len());
        plan.extend(own.into_iter().take(room).map(|(u, pks)| (u.to_owned(), pks)));
        let mut messages: Plan = vec![];
        let mut count = plan.len();
        for pk in &everyone {
            let mut seen = HashSet::new();
            for u in people[pk].iter().filter(|d| d.prefs.messages).flat_map(|d| &d.dm_relays).filter(|u| seen.insert(*u)) {
                if let Some(m) = messages.iter_mut().find(|m| m.0 == *u) {
                    m.1.push(pk.clone());
                    continue;
                }
                let known = plan.iter().any(|x| x.0 == *u);
                if known || count < max_relays {
                    count += usize::from(!known);
                    messages.push((u.clone(), vec![pk.clone()]));
                }
            }
        }
        *self.people.borrow_mut() = people.into_iter().map(|(k, v)| (k, Rc::new(v))).collect();
        let _ = self.store.keep_primed(&messages);
        self.watch(plan, messages);
    }

    /// Asked once, however many wait for it, and remembered for a while.
    async fn lookup(self: &Rc<Self>, profile: bool, id: &str) -> Option<Found> {
        let key = format!("{}{id}", if profile { 'p' } else { 'e' });
        let kept = self.cache.borrow().get(&key).filter(|c| now() - c.0 < if profile { 6 * 3600 } else { 24 * 3600 }).map(|c| c.1.clone());
        let mut answer = kept.unwrap_or_else(|| {
            let (tell, answer) = watch::channel(None);
            let mut cache = self.cache.borrow_mut();
            if cache.len() >= KEEP {
                cache.clear();
            }
            cache.insert(key.clone(), (now(), answer.clone()));
            let (me, id) = (self.clone(), id.to_owned());
            spawn_local(async move {
                let filter = if profile { json!({ "kinds": [0], "authors": [id], "limit": 1 }) } else { json!({ "ids": [id], "limit": 1 }) };
                let e = me.latest(filter, |e| if profile { e.kind == 0 && e.pubkey == id } else { e.id == id }).await;
                let found = e.map(|e| Found { line: if profile { name_of(&e.content).unwrap_or_default() } else { excerpt(&e) }, author: e.pubkey });
                // Not found is worth another try soon.
                if found.is_none() {
                    me.cache.borrow_mut().remove(&key);
                }
                let _ = tell.send(Some(found));
            });
            answer
        });
        answer.wait_for(Option::is_some).await.ok()?.clone()?
    }
    pub async fn name(self: &Rc<Self>, pubkey: &str) -> String {
        self.lookup(true, pubkey).await.map(|f| f.line).filter(|n| !n.is_empty()).unwrap_or("Someone".into())
    }

    pub fn on_note(self: &Rc<Self>, input: Value) {
        let Some(e) = Event::parse(input) else { return };
        if e.kind == 10000 {
            let news = self.people.borrow().contains_key(&e.pubkey) && self.mutes.borrow().get(&e.pubkey).is_none_or(|old| old.created_at < e.created_at);
            if news && e.valid() {
                self.mutes.borrow_mut().insert(e.pubkey.clone(), Rc::new(e));
            }
            return;
        }
        let mut named: Vec<&str> = vec![];
        for p in e.tagged("p") {
            if !named.contains(&p) {
                named.push(p);
                if named.len() > MOST_TAGGED {
                    return;
                }
            }
        }
        let people: Vec<String> = named.into_iter().filter(|p| *p != e.pubkey && self.people.borrow().contains_key(*p)).map(String::from).collect();
        if people.is_empty() || e.created_at < now() - LOOK_BACK || e.created_at > now() + 600 {
            return;
        }
        // Checked before it counts as seen: a forged copy must not hide the real one.
        if !e.valid() || !self.store.see(&e.id) || self.settings().paused {
            return;
        }
        let me = self.clone();
        spawn_local(async move { me.tell(e, people).await });
    }
    async fn tell(self: Rc<Self>, e: Event, people: Vec<String>) {
        let parent = if e.kind == 1 { parent_of(&e) } else { None };
        let parent_author = match parent {
            Some((id, None)) => self.lookup(false, id).await.map(|f| f.author),
            _ => None,
        };
        for me in people {
            let Some(what) = meaning(&e, &me, parent_author.as_deref()) else { continue };
            let muted = self.mutes.borrow().get(&me).cloned();
            if is_muted(&e, muted.as_deref()) {
                continue;
            }
            let wanted = |d: &&Device| {
                d.created <= e.created_at
                    && match what {
                        Happening::Reply => d.prefs.replies,
                        Happening::Mention | Happening::Quote => d.prefs.mentions,
                        Happening::Like | Happening::Repost => d.prefs.likes,
                    }
            };
            let devices: Vec<Device> = self.people.borrow().get(&me).map(|ds| ds.iter().filter(wanted).cloned().collect()).unwrap_or_default();
            if devices.is_empty() || !self.room(&me) {
                continue;
            }
            let target = match e.tagged("e").rfind(|x| is_hex64(x)) {
                Some(id) if what.mine() => self.lookup(false, id).await,
                _ => None,
            };
            let name = self.name(&e.pubkey).await;
            let m = message(&e, what, &me, &name, target.as_ref().map(|t| (t.author.as_str(), t.line.as_str())));
            futures_util::future::join_all(devices.iter().map(|d| self.deliver(d, &m, what.name()))).await;
        }
    }
    /// `old`: it was already there when the relay was asked.
    pub fn on_wrap(self: &Rc<Self>, input: Value, relay: &str, old: bool) {
        let Some(e) = Event::parse(input).filter(|e| e.kind == 1059 && e.created_at > now() - WRAP_AGE) else { return };
        let Some(me) = e.tagged("p").next().map(String::from) else { return };
        if !self.people.borrow().get(&me).is_some_and(|ds| ds.iter().any(|d| d.prefs.messages)) || !e.valid() {
            return;
        }
        // Marked for this person only: nobody can silence an envelope for someone else.
        let mark = format!("{me}:{}", e.id);
        // There before anyone listened. After a lost connection, what is old may still be news.
        if old && !self.store.is_primed(relay, &me) {
            self.store.see(&mark);
            return;
        }
        let app = self.clone();
        spawn_local(async move {
            sleep(app.hold).await;
            if app.stopping.get() || !app.store.see(&mark) || app.settings().paused {
                return;
            }
            let recent = app.last_dm.borrow().get(&me).is_some_and(|t| *t > now() - DM_PAUSE);
            if recent || !app.room(&format!("messages:{me}")) {
                return;
            }
            app.last_dm.borrow_mut().insert(me.clone(), now());
            let devices = app.people.borrow().get(&me).cloned().unwrap_or_default();
            let m = new_message();
            futures_util::future::join_all(devices.iter().filter(|d| d.prefs.messages).map(|d| app.deliver(d, &m, "private message"))).await;
        });
    }
    /// Envelopes a person sent to themselves.
    pub fn quiet<'a>(&self, pubkey: &str, ids: impl Iterator<Item = &'a str>) {
        for id in ids {
            self.store.see(&format!("{pubkey}:{id}"));
        }
    }
    fn room(&self, me: &str) -> bool {
        let mut all = self.sent_to.borrow_mut();
        let recent = all.entry(me.to_owned()).or_default();
        recent.retain(|t| *t > now() - 3600);
        let ok = recent.len() < self.settings().hourly;
        if ok {
            recent.push(now());
        }
        ok
    }

    pub async fn deliver(self: &Rc<Self>, d: &Device, m: &Message, what: &str) -> u16 {
        let status = self.push.send(&self.net, d, &serde_json::to_string(m).unwrap()).await;
        self.store.record(d, what, status);
        // The browser or the person has ended this subscription.
        if status == 404 || status == 410 {
            self.store.remove_device(&d.id);
            self.changed();
        }
        status
    }
    /// To every device, a few at a time. Says how many worked and how many did not.
    pub async fn broadcast(self: &Rc<Self>, m: &Message) -> (usize, usize) {
        let mut seen = HashSet::new();
        // A device with two accounts hears it once.
        let queue = RefCell::new(self.store.devices().into_iter().filter(|d| seen.insert(d.endpoint.clone())).collect::<Vec<_>>());
        let (sent, failed) = (Cell::new(0), Cell::new(0));
        let work = || async {
            loop {
                let Some(d) = queue.borrow_mut().pop() else { break };
                let n = if (200..300).contains(&self.deliver(&d, m, "announcement").await) { &sent } else { &failed };
                n.set(n.get() + 1);
            }
        };
        futures_util::future::join_all((0..10).map(|_| work())).await;
        (sent.get(), failed.get())
    }
}
