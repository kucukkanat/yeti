//! Notes and the ids people share (NIP-01, NIP-19).
use k256::schnorr::{Signature, VerifyingKey, signature::hazmat::PrehashVerifier};
use ring::digest::{SHA256, digest};
use serde::Deserialize;
use serde_json::Value;

#[derive(Clone, Debug, Deserialize)]
pub struct Event {
    pub id: String,
    pub pubkey: String,
    pub created_at: i64,
    pub kind: u64,
    pub tags: Vec<Vec<String>>,
    pub content: String,
    pub sig: String,
}

pub fn sha256(data: impl AsRef<[u8]>) -> [u8; 32] {
    digest(&SHA256, data.as_ref()).as_ref().try_into().unwrap()
}
pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
pub fn unhex(s: &str) -> Option<Vec<u8>> {
    if s.len() % 2 != 0 || !s.is_ascii() {
        return None;
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).ok()).collect()
}
pub fn is_hex64(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

impl Event {
    pub fn parse(v: Value) -> Option<Event> {
        serde_json::from_value::<Event>(v).ok().filter(|e| is_hex64(&e.id) && is_hex64(&e.pubkey))
    }
    /** The values of all tags with this name. */
    pub fn tagged<'a>(&'a self, name: &'a str) -> impl DoubleEndedIterator<Item = &'a str> {
        self.tags.iter().filter(move |t| t.len() > 1 && t[0] == name && !t[1].is_empty()).map(|t| t[1].as_str())
    }
    /** The id belongs to the content, and the signature to both. */
    pub fn valid(&self) -> bool {
        let Ok(raw) = serde_json::to_string(&(0, &self.pubkey, self.created_at, self.kind, &self.tags, &self.content)) else { return false };
        let id = sha256(raw);
        if hex(&id) != self.id {
            return false;
        }
        let check = || {
            let key = VerifyingKey::from_bytes(&unhex(&self.pubkey)?).ok()?;
            let sig = Signature::try_from(unhex(&self.sig)?.as_slice()).ok()?;
            key.verify_prehash(&id, &sig).ok()
        };
        check().is_some()
    }
}

const CHARSET: &[u8; 32] = b"qpzry9x8gf2tvdw0s3jn54khce6mua7l";
fn polymod(values: impl Iterator<Item = u8>) -> u32 {
    let mut chk: u32 = 1;
    for v in values {
        let top = chk >> 25;
        chk = (chk & 0x1ff_ffff) << 5 ^ u32::from(v);
        for (i, g) in [0x3b6a57b2u32, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].iter().enumerate() {
            if top >> i & 1 == 1 {
                chk ^= g;
            }
        }
    }
    chk
}
fn expand(prefix: &str) -> Vec<u8> {
    prefix.bytes().map(|b| b >> 5).chain([0]).chain(prefix.bytes().map(|b| b & 31)).collect()
}
fn regroup(data: &[u8], from: u32, to: u32, pad: bool) -> Option<Vec<u8>> {
    let (mut acc, mut bits, mut out) = (0u32, 0, vec![]);
    for &v in data {
        acc = (acc << from | u32::from(v)) & 0xffff;
        bits += from;
        while bits >= to {
            bits -= to;
            out.push((acc >> bits & ((1 << to) - 1)) as u8);
        }
    }
    let rest = acc << (to - bits) & ((1 << to) - 1);
    if pad && bits > 0 {
        out.push(rest as u8);
    } else if !pad && (bits >= from || rest != 0) {
        return None;
    }
    Some(out)
}
pub fn bech32(prefix: &str, data: &[u8]) -> String {
    let words = regroup(data, 8, 5, true).unwrap();
    let sum = polymod(expand(prefix).into_iter().chain(words.iter().copied()).chain([0; 6])) ^ 1;
    let tail = (0..6).map(|i| (sum >> (5 * (5 - i)) & 31) as u8);
    let body = words.iter().copied().chain(tail).map(|w| CHARSET[usize::from(w)] as char);
    format!("{prefix}1{}", body.collect::<String>())
}
/// Lower case only.
fn unbech32(s: &str) -> Option<(&str, Vec<u8>)> {
    let (prefix, body) = s.rsplit_once('1')?;
    if prefix.is_empty() || body.len() < 6 || s.len() > 5000 {
        return None;
    }
    let words = body.bytes().map(|b| CHARSET.iter().position(|c| *c == b).map(|p| p as u8)).collect::<Option<Vec<u8>>>()?;
    if polymod(expand(prefix).into_iter().chain(words.iter().copied())) != 1 {
        return None;
    }
    Some((prefix, regroup(&words[..words.len() - 6], 5, 8, false)?))
}
/// Whom an npub or nprofile stands for.
pub fn person(entity: &str) -> Option<String> {
    let (prefix, data) = unbech32(entity)?;
    match prefix {
        "npub" => (data.len() == 32).then(|| hex(&data)),
        "nprofile" => {
            let mut rest = data.as_slice();
            while let [kind, len, tail @ ..] = rest {
                let value = tail.get(..usize::from(*len))?;
                if *kind == 0 {
                    return (value.len() == 32).then(|| hex(value));
                }
                rest = &tail[usize::from(*len)..];
            }
            None
        }
        _ => None,
    }
}
pub fn npub(pubkey: &str) -> String {
    bech32("npub", &unhex(pubkey).unwrap_or_default())
}
pub fn nevent(id: &str, author: &str) -> String {
    let mut data = vec![0, 32];
    data.extend(unhex(id).unwrap_or_default());
    data.extend([2, 32]);
    data.extend(unhex(author).unwrap_or_default());
    bech32("nevent", &data)
}
