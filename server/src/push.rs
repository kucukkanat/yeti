//! Web push: a message only the browser can read (RFC 8291), sent by a server it knows (RFC 8292).
use crate::net::{Net, random_bytes};
use crate::store::{Device, Store};
use crate::{Result, now};
use base64::Engine;
use http_body_util::Full;
use hyper::Request;
use hyper::body::Bytes;
use hyper_util::rt::TokioIo;
use ring::aead::{AES_128_GCM, Aad, LessSafeKey, Nonce, UnboundKey};
use ring::agreement::{ECDH_P256, EphemeralPrivateKey, UnparsedPublicKey, agree_ephemeral};
use ring::hkdf::{HKDF_SHA256, KeyType, Salt};
use ring::rand::SystemRandom;
use ring::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::time::Duration;
use tokio::time::timeout;
use url::Url;

/// Only the push services of browsers: otherwise anyone could make this server send requests wherever they like.
pub fn is_push_service(endpoint: &str) -> bool {
    let Ok(u) = Url::parse(endpoint) else { return false };
    let host = u.host_str().unwrap_or_default();
    let ours = |s: &str| host == s || host.strip_suffix(s).is_some_and(|h| h.ends_with('.'));
    u.scheme() == "https" && u.port().is_none() && u.username().is_empty() && ["fcm.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com"].into_iter().any(ours)
}

const URL_SAFE: base64::engine::GeneralPurpose = base64::engine::general_purpose::URL_SAFE_NO_PAD;
/// Either alphabet, with or without padding.
pub fn unbase64(s: &str) -> Option<Vec<u8>> {
    URL_SAFE.decode(s.trim().trim_end_matches('=').replace('+', "-").replace('/', "_")).ok()
}

/// Subscriptions belong to this key: losing it would silently end all of them, so it lives beside them.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Keys {
    public_key: String,
    private_key: String,
}
pub struct Push {
    pub public_key: String,
    key: EcdsaKeyPair,
    contact: String,
}

struct Length(usize);
impl KeyType for Length {
    fn len(&self) -> usize {
        self.0
    }
}
fn derive<const N: usize>(salt: &[u8], secret: &[u8], info: &[&[u8]]) -> Result<[u8; N]> {
    let mut out = [0; N];
    Salt::new(HKDF_SHA256, salt).extract(secret).expand(info, Length(N)).and_then(|k| k.fill(&mut out)).map_err(|_| "Key")?;
    Ok(out)
}
fn encrypt(payload: &[u8], p256dh: &[u8], auth: &[u8]) -> Result<Vec<u8>> {
    let rng = SystemRandom::new();
    let ours = EphemeralPrivateKey::generate(&ECDH_P256, &rng).map_err(|_| "Key")?;
    let public = ours.compute_public_key().map_err(|_| "Key")?;
    let ikm: [u8; 32] = agree_ephemeral(ours, &UnparsedPublicKey::new(&ECDH_P256, p256dh), |shared| derive(auth, shared, &[b"WebPush: info\0", p256dh, public.as_ref()])).map_err(|_| "Key of the browser")??;
    let salt: [u8; 16] = random_bytes();
    let key: [u8; 16] = derive(&salt, &ikm, &[b"Content-Encoding: aes128gcm\0"])?;
    let nonce: [u8; 12] = derive(&salt, &ikm, &[b"Content-Encoding: nonce\0"])?;
    // The 2 marks the last record.
    let mut sealed = [payload, &[2]].concat();
    let key = LessSafeKey::new(UnboundKey::new(&AES_128_GCM, &key).map_err(|_| "Key")?);
    key.seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::empty(), &mut sealed).map_err(|_| "Encryption")?;
    Ok([&salt[..], &4096u32.to_be_bytes(), &[public.as_ref().len() as u8], public.as_ref(), &sealed].concat())
}

impl Push {
    pub fn new(store: &Store, contact: String) -> Result<Push> {
        let rng = SystemRandom::new();
        let keys = match store.get::<Keys>("vapid") {
            Some(k) => k,
            None => {
                let doc = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng).map_err(|_| "Key")?;
                let pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, doc.as_ref(), &rng).map_err(|e| e.to_string())?;
                // Where the private key is in the form ring writes.
                let k = Keys { public_key: URL_SAFE.encode(pair.public_key()), private_key: URL_SAFE.encode(&doc.as_ref()[36..68]) };
                store.set("vapid", &k)?;
                k
            }
        };
        let (Some(private), Some(public)) = (unbase64(&keys.private_key), unbase64(&keys.public_key)) else { return Err("The saved key is not readable".into()) };
        let key = EcdsaKeyPair::from_private_key_and_public_key(&ECDSA_P256_SHA256_FIXED_SIGNING, &private, &public, &rng).map_err(|e| format!("The saved key does not work: {e}"))?;
        Ok(Push { public_key: keys.public_key, key, contact })
    }
    fn authorization(&self, u: &Url) -> Result<String> {
        let part = |v: serde_json::Value| URL_SAFE.encode(v.to_string());
        let head = part(json!({ "typ": "JWT", "alg": "ES256" }));
        let claims = part(json!({ "aud": u.origin().ascii_serialization(), "exp": now() + 12 * 3600, "sub": self.contact }));
        let sig = self.key.sign(&SystemRandom::new(), format!("{head}.{claims}").as_bytes()).map_err(|_| "Signature")?;
        Ok(format!("vapid t={head}.{claims}.{}, k={}", URL_SAFE.encode(sig), self.public_key))
    }
    /// Delivers one message to a push service and says what it answered.
    async fn try_send(&self, net: &Net, d: &Device, payload: &str) -> Result<u16> {
        let u = Url::parse(&d.endpoint)?;
        let (Some(p256dh), Some(auth)) = (unbase64(&d.p256dh), unbase64(&d.auth)) else { return Err("Keys of the browser".into()) };
        let body = encrypt(payload.as_bytes(), &p256dh, &auth)?;
        let host = &u[url::Position::BeforeHost..url::Position::AfterPort];
        let request = Request::post(&u[url::Position::BeforePath..url::Position::AfterQuery])
            .header("host", host)
            .header("ttl", "86400")
            .header("urgency", "high")
            .header("content-type", "application/octet-stream")
            .header("content-encoding", "aes128gcm")
            .header("authorization", self.authorization(&u)?)
            .body(Full::new(Bytes::from(body)))?;
        let (mut to, connection) = hyper::client::conn::http1::handshake(TokioIo::new(net.connect(&u).await?)).await?;
        let connection = tokio::task::spawn_local(connection);
        let answer = to.send_request(request).await;
        connection.abort();
        Ok(answer?.status().as_u16())
    }
    /// 0 when there was no answer.
    pub async fn send(&self, net: &Net, d: &Device, payload: &str) -> u16 {
        timeout(Duration::from_secs(15), self.try_send(net, d, payload)).await.ok().and_then(|r| r.map_err(|e| eprintln!("Push: {e}")).ok()).unwrap_or(0)
    }
}

#[cfg(test)]
mod tests {
    use super::is_push_service;

    #[test]
    fn only_push_services() {
        for u in ["https://fcm.googleapis.com/fcm/send/x", "https://web.push.apple.com/x"] {
            assert!(is_push_service(u), "{u}");
        }
        for u in ["https://evilfcm.googleapis.com.example.com/", "https://notpush.apple.com.evil.com", "http://fcm.googleapis.com/", "https://xfcm.googleapis.com/", "https://fcm.googleapis.com:22/"] {
            assert!(!is_push_service(u), "{u}");
        }
    }
}
