//! What a note means to someone, and how a notification says it.
use crate::nostr::{Event, is_hex64, nevent, person};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use unicode_normalization::UnicodeNormalization;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Happening {
    Reply,
    Mention,
    Quote,
    Like,
    Repost,
}
use Happening::*;
impl Happening {
    pub fn name(self) -> &'static str {
        match self {
            Reply => "reply",
            Mention => "mention",
            Quote => "quote",
            Like => "like",
            Repost => "repost",
        }
    }
    fn verb(self) -> &'static str {
        match self {
            Reply => "replied",
            Mention => "mentioned you",
            Quote => "quoted you",
            Like => "liked your note",
            Repost => "reposted your note",
        }
    }
    /// About a note of theirs, not about a new one.
    pub fn mine(self) -> bool {
        matches!(self, Like | Repost)
    }
}

/// What a note answers (NIP-10), and its author where the note says so. Same rules as src/nostr/threads.ts.
pub fn parent_of(e: &Event) -> Option<(&str, Option<&str>)> {
    let tags: Vec<_> = e.tags.iter().filter(|t| t.len() > 1 && t[0] == "e" && is_hex64(&t[1])).collect();
    let mark = |t: &Vec<String>, m: &str| t.get(3).is_some_and(|x| x == m);
    let t = tags
        .iter()
        .find(|t| mark(t, "reply"))
        .or_else(|| tags.iter().find(|t| mark(t, "root")))
        .or_else(|| tags.iter().rfind(|t| !mark(t, "mention")))?;
    Some((&t[1], t.get(4).map(String::as_str).filter(|a| is_hex64(a))))
}

fn starts(s: &[u8], word: &str) -> bool {
    s.len() >= word.len() && s[..word.len()].eq_ignore_ascii_case(word.as_bytes())
}
/// The next id in a text, with or without `nostr:` before it: where it is, and the id in lower case.
fn entity(s: &str, from: usize) -> Option<(usize, usize, String)> {
    let b = s.as_bytes();
    let id = |at: usize| -> Option<usize> {
        let name = ["npub", "nprofile", "note", "nevent", "naddr"].into_iter().find(|n| starts(&b[at..], n))?;
        let start = at + name.len();
        if b.get(start) != Some(&b'1') {
            return None;
        }
        let n = b[start + 1..].iter().take_while(|c| c.is_ascii_alphanumeric() && !matches!(c.to_ascii_lowercase(), b'1' | b'b' | b'i' | b'o')).count();
        (n >= 20).then_some(start + 1 + n)
    };
    (from..b.len()).filter(|i| matches!(b[*i], b'n' | b'N')).find_map(|i| {
        if starts(&b[i..], "nostr:")
            && let Some(end) = id(i + 6)
        {
            return Some((i, end, s[i + 6..end].to_ascii_lowercase()));
        }
        id(i).map(|end| (i, end, s[i..end].to_ascii_lowercase()))
    })
}
fn names(text: &str, me: &str) -> bool {
    let mut from = 0;
    while let Some((_, end, id)) = entity(text, from) {
        if person(&id).as_deref() == Some(me) {
            return true;
        }
        from = end;
    }
    false
}

/// What an event that tags someone means to them. None when it is not worth interrupting anyone.
pub fn meaning(e: &Event, me: &str, parent_author: Option<&str>) -> Option<Happening> {
    if e.pubkey == me {
        return None;
    }
    if matches!(e.kind, 6 | 7 | 16) {
        // Reactions tag everyone in the conversation; the author of the note comes last.
        if e.tagged("p").next_back() != Some(me) || !e.tagged("e").any(is_hex64) || e.content == "-" {
            return None;
        }
        return Some(if e.kind == 7 { Like } else { Repost });
    }
    if e.kind != 1 {
        return None;
    }
    if let Some((_, author)) = parent_of(e)
        && author.or(parent_author) == Some(me)
    {
        return Some(Reply);
    }
    if e.tags.iter().any(|t| t[..].first().is_some_and(|n| n == "q") && t.get(3).is_some_and(|a| a == me)) {
        return Some(Quote);
    }
    names(&e.content, me).then_some(Mention)
}

fn fold(s: &str) -> String {
    s.nfkc().collect::<String>().to_lowercase()
}
/// The start of a text, counted as browsers do.
pub fn cut(s: &str, units: usize) -> &str {
    let mut n = 0;
    for (i, c) in s.char_indices() {
        n += c.len_utf16();
        if n > units {
            return &s[..i];
        }
    }
    s
}
/// The public part of a mute list (kind 10000). The private part can only be read by its owner.
pub fn is_muted(e: &Event, list: Option<&Event>) -> bool {
    let Some(list) = list else { return false };
    if list.tagged("p").any(|p| p == e.pubkey) {
        return true;
    }
    let threads: HashSet<_> = list.tagged("e").collect();
    if e.tagged("e").any(|id| threads.contains(id)) {
        return true;
    }
    let topics: HashSet<_> = list.tagged("t").map(fold).collect();
    if !topics.is_empty() && e.tagged("t").any(|t| topics.contains(&fold(t))) {
        return true;
    }
    let words: Vec<_> = list.tagged("word").map(|w| fold(w.trim())).filter(|w| !w.is_empty()).collect();
    if words.is_empty() {
        return false;
    }
    let text = fold(cut(&e.content, 40000));
    words.iter().any(|w| text.contains(w))
}

fn space(c: char) -> bool {
    matches!(c, '\t'..='\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}
const MEDIA: [&str; 9] = [".jpg", ".jpeg", ".png", ".gif", ".webp", ".avif", ".mp4", ".mov", ".webm"];
fn without_media(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(c) = rest.chars().next() {
        let b = rest.as_bytes();
        let scheme = ["http://", "https://"].into_iter().find(|p| starts(b, p));
        if let Some(p) = scheme {
            let end = rest.find(space).unwrap_or(rest.len());
            let address = rest[p.len()..end].to_ascii_lowercase();
            if MEDIA.iter().any(|m| address.rfind(m).is_some_and(|i| i > 0)) {
                out.push('📎');
                rest = &rest[end..];
                continue;
            }
        }
        out.push(c);
        rest = &rest[c.len_utf8()..];
    }
    out
}

/// One line of a text, as short as a notification needs it.
pub fn line(content: &str, max: usize) -> String {
    let s = without_media(cut(content, 4000));
    let mut plain = String::with_capacity(s.len());
    let mut from = 0;
    while let Some((start, end, id)) = entity(&s, from) {
        plain.push_str(&s[from..start]);
        plain.push_str(if person(&id).is_some() { "@…" } else { "🔗" });
        from = end;
    }
    plain.push_str(&s[from..]);
    // Control and direction characters can make a line read differently from what it says.
    let odd = |c: char| c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}') || space(c);
    let words: Vec<&str> = plain.split(odd).filter(|w| !w.is_empty()).collect();
    let s = words.join(" ");
    if s.chars().count() > max { s.chars().take(max - 1).chain(['…']).collect() } else { s }
}
pub fn excerpt(e: &Event) -> String {
    if e.tags.iter().any(|t| t.first().is_some_and(|n| n == "content-warning")) { "Sensitive content".into() } else { line(&e.content, 160) }
}
pub fn name_of(profile: &str) -> Option<String> {
    let p: Value = serde_json::from_str(profile).ok()?;
    ["display_name", "name"].iter().filter_map(|k| p.get(k)?.as_str()).find(|n| !n.trim_matches(space).is_empty()).map(|n| line(n, 40))
}

#[derive(Serialize, Clone)]
pub struct Message {
    pub title: String,
    pub body: String,
    /// An address inside the app.
    pub path: String,
    /// A later message with the same tag takes the place of the earlier one.
    pub tag: String,
}
/// `target`: for likes and reposts, whose note that is and its first line.
pub fn message(e: &Event, what: Happening, me: &str, name: &str, target: Option<(&str, &str)>) -> Message {
    let id = if what.mine() { e.tagged("e").rfind(|x| is_hex64(x)).unwrap_or_default() } else { &e.id };
    Message {
        title: format!("{name} {}", what.verb()),
        body: if what.mine() { target.filter(|t| t.0 == me).map(|t| t.1.to_owned()).unwrap_or_default() } else { excerpt(e) },
        path: format!("/n/{}", nevent(id, if what.mine() { me } else { &e.pubkey })),
        tag: if what.mine() { format!("{}:{id}", what.name()) } else { id.to_owned() },
    }
}
/// All that can be said: who wrote and what is encrypted, as it should be.
pub fn new_message() -> Message {
    Message { title: "New private message".into(), body: String::new(), path: "/messages".into(), tag: "messages".into() }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::nostr::npub;

    fn note(content: &str, tags: &[&[&str]]) -> Event {
        let tags = tags.iter().map(|t| t.iter().map(|x| x.to_string()).collect()).collect();
        Event { id: "a".repeat(64), pubkey: "b".repeat(64), created_at: 0, kind: 1, tags, content: content.into(), sig: String::new() }
    }

    #[test]
    fn one_short_line_of_a_note() {
        assert_eq!(excerpt(&note("a\n\nb\u{202e}  c https://x.com/y.jpg", &[])), "a b c 📎");
        assert_eq!(excerpt(&note("see HTTPS://x.com/y.PNG?w=1 and https://x.com/", &[])), "see 📎 and https://x.com/");
        assert_eq!(excerpt(&note(&"🙂".repeat(300), &[])).chars().count(), 160);
        assert_eq!(excerpt(&note("secret", &[&["content-warning", ""]])), "Sensitive content");
        let me = "7e7e9c42a91bfef19fa929e5fda1b72e0ebc1a4c1141673e2794234d86addf4e";
        assert_eq!(npub(me), "npub10elfcs4fr0l0r8af98jlmgdh9c8tcxjvz9qkw038js35mp4dma8qzvjptg");
        assert_eq!(excerpt(&note(&format!("hi nostr:{}! ünd NOSTR:{}", npub(me), npub(me).to_uppercase()), &[])), "hi @…! ünd @…");
        assert_eq!(name_of(r#"{"display_name":" ","name":"Mara\nL"}"#).as_deref(), Some("Mara L"));
    }

    #[test]
    fn what_a_note_means() {
        let (me, id) = ("c".repeat(64), "d".repeat(64));
        assert_eq!(meaning(&note("x", &[&["e", &id, "", "root"]]), &me, Some(&me)), Some(Reply));
        assert_eq!(meaning(&note("x", &[&["e", &id, "", "root", &me]]), &me, None), Some(Reply));
        assert_eq!(meaning(&note("x", &[&["q", &id, "", &me]]), &me, None), Some(Quote));
        assert_eq!(meaning(&note(&npub(&me), &[]), &me, None), Some(Mention));
        assert_eq!(meaning(&note("x", &[&["p", &me]]), &me, None), None);
    }

    #[test]
    fn muted_words_and_topics() {
        let e = note("About CRYPTO things", &[&["t", "News"]]);
        assert!(is_muted(&e, Some(&note("", &[&["word", "crypto"]]))));
        assert!(is_muted(&e, Some(&note("", &[&["t", "news"]]))));
        assert!(!is_muted(&e, Some(&note("", &[&["word", " "], &["t", "other"]]))));
    }
}
