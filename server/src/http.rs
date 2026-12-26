//! What the app and the admin page talk to.
use crate::meaning::{Message, cut};
use crate::net::random_bytes;
use crate::nostr::{Event, hex, is_hex64, npub, person, sha256};
use crate::notifier::App;
use crate::password::{self, SHORTEST, same};
use crate::push::{is_push_service, unbase64};
use crate::relays::relay_url;
use crate::store::{Device, Prefs, Settings, id_of};
use crate::{Result, now};
use http_body_util::{BodyExt, Full, Limited};
use hyper::body::{Bytes, Incoming};
use hyper::header::{HeaderName, HeaderValue};
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::{TokioIo, TokioTimer};
use ring::hmac;
use serde_json::{Map, Value, json};
use std::cell::RefCell;
use std::collections::HashMap;
use std::net::SocketAddr;
use std::rc::Rc;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::task::spawn_local;
use tokio::time::timeout;
use url::Url;

struct Refusal(u16, String);
fn refuse<T>(status: u16, text: impl Into<String>) -> Answer<T> {
    Err(Refusal(status, text.into()))
}
impl<E: Into<crate::Error>> From<E> for Refusal {
    fn from(e: E) -> Self {
        eprintln!("{}", e.into());
        Refusal(500, "Something went wrong.".into())
    }
}
type Answer<T> = std::result::Result<T, Refusal>;
type Body = Map<String, Value>;
const SESSION: i64 = 7 * 86400;

/// Counts per caller in a window of time.
struct Limit {
    hits: RefCell<HashMap<String, Vec<i64>>>,
    max: usize,
    seconds: i64,
}
impl Limit {
    fn new(max: usize, seconds: i64) -> Limit {
        Limit { hits: Default::default(), max, seconds }
    }
    /// False when there were too many before.
    fn hit(&self, who: &str) -> bool {
        let mut all = self.hits.borrow_mut();
        if all.len() > 2000 {
            all.retain(|_, t| t.last().is_some_and(|t| *t > now() - self.seconds));
        }
        if all.len() > 10000 {
            all.clear();
        }
        let hits = all.entry(who.to_owned()).or_default();
        hits.retain(|t| *t > now() - self.seconds);
        let ok = hits.len() < self.max;
        if ok {
            hits.push(now());
        }
        ok
    }
    fn clear(&self, who: &str) {
        self.hits.borrow_mut().remove(who);
    }
}

struct Server {
    app: Rc<App>,
    admin: String,
    /// Behind a proxy that ends TLS and adds who is calling to `x-forwarded-for`.
    proxied: bool,
    secret: String,
    logins: Limit,
    calls: Limit,
    /// One for every private message someone sends.
    quiets: Limit,
}
struct Call {
    method: Method,
    path: String,
    host: String,
    authorization: String,
    origin: Option<String>,
    is_json: bool,
    cookie: String,
    who: String,
}
async fn read(body: Incoming) -> Answer<Bytes> {
    match timeout(Duration::from_secs(20), Limited::new(body, 65536).collect()).await {
        Ok(Ok(b)) => Ok(b.to_bytes()),
        Ok(Err(e)) if e.is::<http_body_util::LengthLimitError>() => refuse(413, "Too much data."),
        _ => refuse(400, "Not readable."),
    }
}
fn parse(raw: &[u8]) -> Answer<Body> {
    match serde_json::from_slice(raw) {
        Ok(Value::Object(o)) => Ok(o),
        _ => refuse(400, "Not readable."),
    }
}
fn text<'a>(b: &'a Body, key: &str, max: usize) -> &'a str {
    b.get(key).and_then(Value::as_str).filter(|s| cut(s, max).len() == s.len()).unwrap_or_default()
}
fn strings(v: Option<&Value>) -> Vec<&str> {
    v.and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default()
}
fn unique(all: impl Iterator<Item = String>) -> Vec<String> {
    let mut out = vec![];
    for x in all {
        if !out.contains(&x) {
            out.push(x);
        }
    }
    out
}
fn host_of(u: &Url) -> &str {
    &u[url::Position::BeforeHost..url::Position::AfterPort]
}

/// NIP-98: the request is signed by the account it is for. Returns the public key.
fn signed_by(call: &Call, body: &[u8]) -> Option<String> {
    let raw = unbase64(call.authorization.strip_prefix("Nostr ").unwrap_or(&call.authorization))?;
    let e = Event::parse(serde_json::from_slice(&raw).ok()?)?;
    let u = Url::parse(e.tagged("u").next()?).ok()?;
    // Generous with time: a remote signer may wait for a person.
    let ok = e.kind == 27235
        && host_of(&u) == call.host
        && u.path() == call.path
        && e.tagged("method").next()? == call.method.as_str()
        && e.tagged("payload").next()? == hex(&sha256(body))
        && (now() - e.created_at).abs() < 600
        && e.valid();
    ok.then_some(e.pubkey)
}

/// Refuses what makes no sense instead of guessing.
fn read_settings(v: &Body, allow_local: bool) -> Answer<Settings> {
    let lines = |k: &str| strings(v.get(k)).into_iter().filter(|s| !s.trim().is_empty()).collect::<Vec<_>>();
    let whole = |k: &str, name: &str, max: u64| match v.get(k).and_then(Value::as_u64) {
        Some(n) if (1..=max).contains(&n) => Ok(n as usize),
        _ => refuse(400, format!("{name} must be between 1 and {max}.")),
    };
    let mut relays = vec![];
    for r in lines("relays") {
        match relay_url(r, allow_local) {
            Some(u) => relays.push(u),
            None => return refuse(400, format!("Not a relay address: {}", cut(r, 80))),
        }
    }
    if relays.is_empty() {
        return refuse(400, "At least one relay is needed.");
    }
    let mut allowed = vec![];
    for p in lines("allowed") {
        let s = p.trim();
        match if is_hex64(s) { Some(s.to_owned()) } else { person(s) } {
            Some(pk) => allowed.push(pk),
            None => return refuse(400, format!("Not a public key: {}", cut(p, 80))),
        }
    }
    let registration = text(v, "registration", 10);
    if !["open", "list", "closed"].contains(&registration) {
        return refuse(400, "Choose who can register.");
    }
    Ok(Settings {
        paused: v.get("paused") == Some(&Value::Bool(true)),
        registration: registration.into(),
        allowed: unique(allowed.into_iter()),
        relays: unique(relays.into_iter()),
        max_relays: whole("maxRelays", "Connections", 500)?,
        hourly: whole("hourly", "Notifications per hour", 1000)?,
    })
}

impl Server {
    fn sign(&self, until: &str) -> String {
        // A new password ends every session.
        let key = sha256(format!("{} {}", self.secret, password::version(&self.app.store, &self.admin)));
        hex(hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, &key), until.as_bytes()).as_ref())
    }
    fn is_admin(&self, cookie: &str) -> bool {
        let session = cookie.split(';').find_map(|c| c.trim().strip_prefix("session=")).unwrap_or_default();
        let (until, mac) = session.split_once('.').unwrap_or_default();
        until.parse::<i64>().is_ok_and(|t| t > now()) && same(mac.as_bytes(), self.sign(until).as_bytes())
    }
    fn cookie(&self, value: &str, age: i64) -> String {
        format!("session={value}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age={age}{}", if self.proxied { "; Secure" } else { "" })
    }
    fn open(&self) -> String {
        let until = (now() + SESSION).to_string();
        self.cookie(&format!("{until}.{}", self.sign(&until)), SESSION)
    }
    /// Wrong guesses count together, wherever they are made.
    async fn confirm(&self, who: &str, input: Option<&Value>) -> Answer<bool> {
        // Counted first, so that many guesses at once do not slip through.
        if !self.logins.hit(who) {
            return refuse(429, "Too many attempts. Try again in 15 minutes.");
        }
        let ok = password::matches(&self.app.store, &self.admin, input.and_then(Value::as_str).unwrap_or_default()).await?;
        if ok {
            self.logins.clear(who);
        }
        Ok(ok)
    }

    /// Used by the app, from any site. Nothing here depends on cookies.
    async fn api(&self, call: &Call, body: Incoming) -> Answer<Value> {
        let app = &self.app;
        if call.path == "/api/config" && call.method == Method::GET {
            return Ok(json!({ "publicKey": app.push.public_key }));
        }
        if call.method != Method::POST {
            return refuse(404, "Not found.");
        }
        if !if call.path == "/api/quiet" { &self.quiets } else { &self.calls }.hit(&call.who) {
            return refuse(429, "Too many requests. Try again in a few minutes.");
        }
        let raw = read(body).await?;
        let body = parse(&raw)?;
        let endpoint = text(&body, "endpoint", 1000);
        if call.path == "/api/subscribe" {
            let Some(pubkey) = signed_by(call, &raw) else { return refuse(401, "This request is not signed correctly. Is the clock of this device right?") };
            let settings = app.settings();
            let known = app.store.find(endpoint, &pubkey).is_some();
            if !known && (settings.registration == "closed" || settings.registration == "list" && !settings.allowed.contains(&pubkey)) {
                return refuse(403, "This server does not accept new people right now.");
            }
            let empty = Map::new();
            let part = |k: &str| body.get(k).and_then(Value::as_object).unwrap_or(&empty);
            let (p256dh, auth) = (text(part("keys"), "p256dh", 200), text(part("keys"), "auth", 100));
            let sizes = (unbase64(p256dh).map(|k| k.len()), unbase64(auth).map(|k| k.len()));
            if !(app.allow_local || is_push_service(endpoint)) || sizes != (Some(65), Some(16)) {
                return refuse(400, "This browser’s push service is not supported.");
            }
            let on = |k: &str| part("prefs").get(k) != Some(&Value::Bool(false));
            let prefs = Prefs { replies: on("replies"), mentions: on("mentions"), likes: on("likes"), messages: part("prefs").get("messages") == Some(&Value::Bool(true)) };
            let urls = |k: &str| {
                let mut u = unique(strings(body.get(k)).into_iter().take(8).filter_map(|u| relay_url(u, app.allow_local)));
                u.truncate(4);
                u
            };
            let d = Device {
                id: id_of(endpoint, &pubkey),
                relays: urls("relays"),
                dm_relays: if prefs.messages { urls("dmRelays") } else { vec![] },
                pubkey,
                endpoint: endpoint.into(),
                p256dh: p256dh.into(),
                auth: auth.into(),
                prefs,
                created: now(),
                last_sent: 0,
            };
            let fresh = app.store.add_device(&d)?;
            app.changed();
            if fresh {
                let app = app.clone();
                spawn_local(async move {
                    let m = Message { title: "Notifications are on".into(), body: "You will hear from Yeti here.".into(), path: "/activity".into(), tag: "welcome".into() };
                    app.deliver(&d, &m, "welcome").await;
                });
            }
            return Ok(json!({ "ok": true }));
        }
        // Whoever knows the endpoint is the device itself.
        let pubkey = text(&body, "pubkey", 64);
        let device = app.store.find(endpoint, pubkey);
        match call.path.as_str() {
            "/api/unsubscribe" => {
                if let Some(d) = device {
                    app.store.remove_device(&d.id);
                }
                app.changed();
                Ok(json!({ "ok": true }))
            }
            "/api/check" => Ok(json!({ "known": device.is_some(), "messages": device.is_none_or(|d| !d.prefs.messages || app.hears(&d.dm_relays)) })),
            "/api/quiet" if device.is_none() => refuse(404, "This device is not registered."),
            "/api/quiet" => {
                app.quiet(pubkey, strings(body.get("ids")).into_iter().filter(|i| is_hex64(i)).take(20));
                Ok(json!({ "ok": true }))
            }
            _ => refuse(404, "Not found."),
        }
    }

    async fn state(&self) -> Value {
        let app = &self.app;
        let devices = app.store.devices();
        let recent = app.store.recent();
        let shown = &devices[..devices.len().min(500)];
        let people = unique(shown.iter().map(|d| d.pubkey.clone()).chain(recent.iter().map(|l| l.pubkey.clone())));
        // Names are a nicety; the page does not wait long for them.
        let names: HashMap<&str, String> = futures_util::future::join_all(people.iter().map(|pk| async { (pk.as_str(), timeout(Duration::from_millis(1500), app.name(pk)).await.unwrap_or("Someone".into())) })).await.into_iter().collect();
        let settings = app.settings();
        let mut shown_settings = json!(settings);
        shown_settings["allowed"] = settings.allowed.iter().map(|p| npub(p)).collect();
        let (sent, failed) = app.store.counts();
        json!({
            "uptime": now() - app.started,
            "memory": memory(),
            "people": devices.iter().map(|d| &d.pubkey).collect::<std::collections::HashSet<_>>().len(),
            "deviceCount": devices.len(),
            "sent": sent,
            "failed": failed,
            "settings": shown_settings,
            "relays": app.relay_status(),
            "devices": shown.iter().map(|d| json!({
                "id": d.id, "name": names[d.pubkey.as_str()], "npub": npub(&d.pubkey), "service": Url::parse(&d.endpoint).ok().and_then(|u| u.host_str().map(String::from)),
                "prefs": d.prefs, "created": d.created, "lastSent": d.last_sent,
            })).collect::<Vec<_>>(),
            "log": recent.iter().map(|l| json!({ "at": l.at, "what": l.what, "status": l.status, "name": names[l.pubkey.as_str()], "npub": npub(&l.pubkey) })).collect::<Vec<_>>(),
        })
    }

    async fn admin(&self, call: &Call, body: Incoming, cookie: &mut Option<String>) -> Answer<Value> {
        let app = &self.app;
        let (post, path) = (call.method == Method::POST, call.path.as_str());
        if post {
            // A form on another site can send neither of these.
            let foreign = call.origin.as_ref().is_some_and(|o| Url::parse(o).map(|u| host_of(&u) != call.host).unwrap_or(true));
            if !call.is_json || foreign {
                return refuse(403, "Not allowed.");
            }
        }
        if post && path == "/admin/login" {
            if !self.confirm(&call.who, parse(&read(body).await?)?.get("password")).await? {
                return refuse(401, "Wrong password.");
            }
            *cookie = Some(self.open());
            return Ok(json!({ "ok": true }));
        }
        if !self.is_admin(&call.cookie) {
            return refuse(401, "Sign in first.");
        }
        if path == "/admin/state" && call.method == Method::GET {
            return Ok(self.state().await);
        }
        if !post {
            return refuse(404, "Not found.");
        }
        let body = parse(&read(body).await?)?;
        let ok = Ok(json!({ "ok": true }));
        match path {
            "/admin/logout" => {
                *cookie = Some(self.cookie("", 0));
                ok
            }
            "/admin/password" => {
                let next = text(&body, "next", 200);
                if next.chars().count() < SHORTEST {
                    return refuse(400, format!("The new password needs at least {SHORTEST} characters."));
                }
                // Not 401: the session itself is fine.
                if !self.confirm(&call.who, body.get("current")).await? {
                    return refuse(403, "The current password is wrong.");
                }
                password::change(&app.store, &self.admin, next).await?;
                *cookie = Some(self.open());
                ok
            }
            "/admin/settings" => {
                app.store.set("settings", &read_settings(&body, app.allow_local)?)?;
                app.changed();
                ok
            }
            "/admin/remove" | "/admin/test" => {
                let Some(d) = app.store.device(text(&body, "id", 64)) else { return refuse(404, "This device is gone.") };
                if path == "/admin/remove" {
                    app.store.remove_device(&d.id);
                    app.changed();
                    return ok;
                }
                let m = Message { title: "Test".into(), body: "A test from the Yeti push server.".into(), path: "/activity".into(), tag: "test".into() };
                let status = app.deliver(&d, &m, "test").await;
                Ok(json!({ "ok": (200..300).contains(&status), "status": status }))
            }
            "/admin/broadcast" => {
                let (title, words) = (text(&body, "title", 80).trim(), text(&body, "body", 300).trim());
                if title.is_empty() {
                    return refuse(400, "A title is needed, of 80 characters at most.");
                }
                if words.is_empty() && body.get("body").and_then(Value::as_str).is_some_and(|b| !b.is_empty()) {
                    return refuse(400, "The text can have 300 characters at most.");
                }
                let (sent, failed) = app.broadcast(&Message { title: title.into(), body: words.into(), path: "/".into(), tag: format!("announcement:{}", now()) }).await;
                Ok(json!({ "sent": sent, "failed": failed }))
            }
            _ => refuse(404, "Not found."),
        }
    }

    async fn answer(&self, r: Request<Incoming>, from: SocketAddr) -> Response<Full<Bytes>> {
        let (parts, body) = r.into_parts();
        let header = |k: &str| parts.headers.get(k).and_then(|v| v.to_str().ok()).unwrap_or_default().to_owned();
        // The last one is from the proxy itself; anything before it is only claimed.
        let named = if self.proxied { header("x-forwarded-for").rsplit(',').next().unwrap_or_default().trim().to_owned() } else { String::new() };
        let call = Call {
            method: parts.method.clone(),
            path: parts.uri.path().to_owned(),
            host: header("host"),
            authorization: header("authorization"),
            origin: Some(header("origin")).filter(|o| !o.is_empty()),
            is_json: header("content-type").starts_with("application/json"),
            cookie: header("cookie"),
            who: if named.is_empty() { from.ip().to_string() } else { named },
        };
        let mut headers: Vec<(&str, String)> = vec![("x-content-type-options", "nosniff".into()), ("referrer-policy", "no-referrer".into())];
        if self.proxied {
            headers.push(("strict-transport-security", "max-age=31536000".into()));
        }
        let page: Option<(&str, &'static [u8])> = match call.path.as_str() {
            "/" => Some(("text/html", include_bytes!("../public/index.html"))),
            "/admin.js" => Some(("text/javascript", include_bytes!("../public/admin.js"))),
            "/admin.css" => Some(("text/css", include_bytes!("../public/admin.css"))),
            _ => None,
        };
        let (status, content) = if let Some((kind, file)) = page.filter(|_| matches!(call.method, Method::GET | Method::HEAD)) {
            headers.push(("content-type", format!("{kind}; charset=utf-8")));
            headers.push(("cache-control", "no-cache".into()));
            headers.push(("content-security-policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'".into()));
            (200, Bytes::from_static(file))
        } else if call.path.starts_with("/api/") && call.method == Method::OPTIONS {
            headers.push(("access-control-allow-origin", "*".into()));
            headers.push(("access-control-allow-headers", "authorization, content-type".into()));
            headers.push(("access-control-allow-methods", "GET, POST".into()));
            headers.push(("access-control-max-age", "86400".into()));
            (204, Bytes::new())
        } else {
            let mut cookie = None;
            let answer = if call.path == "/health" {
                Ok(json!({ "ok": true }))
            } else if call.path.starts_with("/api/") {
                headers.push(("access-control-allow-origin", "*".into()));
                self.api(&call, body).await
            } else if call.path.starts_with("/admin/") {
                self.admin(&call, body, &mut cookie).await
            } else {
                refuse(404, "Not found.")
            };
            headers.extend(cookie.map(|c| ("set-cookie", c)));
            headers.push(("content-type", "application/json".into()));
            headers.push(("cache-control", "no-store".into()));
            match answer {
                Ok(v) => (200, v.to_string().into()),
                Err(Refusal(status, error)) => (status, json!({ "error": error }).to_string().into()),
            }
        };
        let mut out = Response::new(Full::new(content));
        *out.status_mut() = StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        for (k, v) in headers {
            if let Ok(v) = HeaderValue::from_str(&v) {
                out.headers_mut().insert(HeaderName::from_static(k), v);
            }
        }
        out
    }
}

/// In use right now, in megabytes.
fn memory() -> u64 {
    let pages = std::fs::read_to_string("/proc/self/statm").ok().and_then(|s| s.split(' ').nth(1)?.parse::<u64>().ok());
    (pages.unwrap_or(0) * 4096 + 524_288) / 1_048_576
}

/// Runs in the background. Returns the port.
pub async fn serve(app: Rc<App>, admin: String, proxied: bool, port: u16) -> Result<u16> {
    let secret = match app.store.get("session-key") {
        Some(s) => s,
        None => {
            let s = hex(&random_bytes::<32>());
            app.store.set("session-key", &s)?;
            s
        }
    };
    let server = Rc::new(Server { app, admin, proxied, secret, logins: Limit::new(8, 900), calls: Limit::new(60, 600), quiets: Limit::new(600, 600) });
    let listener = TcpListener::bind(("0.0.0.0", port)).await?;
    let port = listener.local_addr()?.port();
    spawn_local(async move {
        loop {
            let Ok((stream, from)) = listener.accept().await else {
                // Out of files, for example. Trying at once would only spin.
                tokio::time::sleep(Duration::from_millis(100)).await;
                continue;
            };
            let server = server.clone();
            spawn_local(async move {
                let service = service_fn(|r| {
                    let server = server.clone();
                    async move { Ok::<_, std::convert::Infallible>(server.answer(r, from).await) }
                });
                let _ = hyper::server::conn::http1::Builder::new().timer(TokioTimer::new()).header_read_timeout(Duration::from_secs(60)).max_buf_size(32768).serve_connection(TokioIo::new(stream), service).await;
            });
        }
    });
    Ok(port)
}
