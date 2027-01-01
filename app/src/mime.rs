//! Reads and writes `.emltpl` and `.eml` files. Parts the app does not edit are kept as they are.
use base64::{alphabet::STANDARD, engine::{general_purpose::{GeneralPurpose, GeneralPurposeConfig}, DecodePaddingMode, Engine}};
use crate::plain::to_plain;
use serde::{Deserialize, Serialize};
use std::hash::{BuildHasher, Hash, Hasher};

const B64: GeneralPurpose = GeneralPurpose::new(&STANDARD, GeneralPurposeConfig::new().with_decode_allow_trailing_bits(true).with_decode_padding_mode(DecodePaddingMode::Indifferent));

#[derive(Clone, Debug, PartialEq)]
pub struct Part { pub cid: Option<String>, pub filename: String, pub mime: String, pub data: Vec<u8> }

/// The parts of a message a person can edit as text. `html` keeps images as `cid:` references.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Fields { pub subject: String, pub to: String, pub cc: String, pub bcc: String, pub html: String }

#[derive(Clone, Debug, Default)]
pub struct Mail { pub fields: Fields, pub inline: Vec<Part>, pub attachments: Vec<Part>, pub extra_headers: Vec<String> }

#[derive(Serialize)]
pub struct FileInfo { pub filename: String, pub size: usize }

/// What the editor works on: images are `data:` addresses and only the inside of `<body>` is editable.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Doc { pub subject: String, pub to: String, pub cc: String, pub bcc: String, pub body: String, pub head_styles: String, pub body_style: String, pub attachments: Vec<FileInfo> }

#[derive(Deserialize)]
pub struct Edit { pub subject: String, pub to: String, pub cc: String, pub bcc: String, pub body: String }

/* ── Small text helpers ── */

/// Position of an ASCII needle, ignoring case.
pub(crate) fn find_ci(text: &str, needle: &str, from: usize) -> Option<usize> {
    let (t, n) = (text.as_bytes(), needle.as_bytes());
    (from..(t.len() + 1).saturating_sub(n.len())).find(|&i| t[i..i + n.len()].eq_ignore_ascii_case(n))
}
/// End of the tag that starts at `at` (just past `>`), minding quoted attributes.
pub(crate) fn tag_end(t: &[u8], at: usize) -> Option<usize> {
    let mut quote = 0u8;
    for (i, &c) in t.iter().enumerate().skip(at) {
        match c {
            b'"' | b'\'' if quote == 0 => quote = c,
            c if quote != 0 && c == quote => quote = 0,
            b'>' if quote == 0 => return Some(i + 1),
            _ => {}
        }
    }
    None
}
fn word(c: Option<&u8>) -> bool { c.is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_') }
/// An opening tag by name: (start, end past `>`).
fn find_tag(html: &str, name: &str, from: usize) -> Option<(usize, usize)> {
    let mut at = from;
    while let Some(i) = find_ci(html, name, at) {
        if !word(html.as_bytes().get(i + name.len())) { if let Some(e) = tag_end(html.as_bytes(), i) { return Some((i, e)); } }
        at = i + name.len();
    }
    None
}

/* ── Reading ── */

type Headers = Vec<(String, String)>;

fn split_entity(raw: &[u8]) -> (Headers, &[u8]) {
    let mut headers: Headers = vec![];
    let mut at = 0;
    while at < raw.len() {
        let nl = raw[at..].iter().position(|&c| c == b'\n').map_or(raw.len(), |i| at + i);
        let line = raw[at..nl].strip_suffix(b"\r").unwrap_or(&raw[at..nl]);
        at = (nl + 1).min(raw.len());
        if line.is_empty() { return (headers, &raw[at..]); }
        let line = String::from_utf8_lossy(line);
        if line.starts_with([' ', '\t']) { if let Some(h) = headers.last_mut() { h.1.push_str("\r\n"); h.1.push_str(&line); } }
        else if let Some((k, v)) = line.split_once(':') { if !k.is_empty() { headers.push((k.trim().into(), v.trim().into())); } }
    }
    (headers, &[])
}
fn header(h: &Headers, name: &str) -> String {
    h.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.split("\r\n").enumerate().map(|(i, l)| if i == 0 { l.to_string() } else { format!(" {}", l.trim_start_matches([' ', '\t'])) }).collect()).unwrap_or_default()
}
fn decode_charset(data: &[u8], charset: &str) -> String {
    match encoding_rs::Encoding::for_label(charset.trim().as_bytes()) {
        Some(e) => e.decode_with_bom_removal(data).0.into_owned(),
        None => encoding_rs::UTF_8.decode_with_bom_removal(data).0.into_owned(),
    }
}
fn hex(a: Option<&u8>, b: Option<&u8>) -> Option<u8> {
    let d = |c: &u8| (*c as char).to_digit(16);
    Some((d(a?)? * 16 + d(b?)?) as u8)
}
fn decode_qp(t: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(t.len());
    let lines = t.iter().filter(|&&c| c == b'\n').count();
    for (n, line) in t.split(|&c| c == b'\n').enumerate() {
        let last = n == lines;
        let cr = line.ends_with(b"\r");
        let mut body = if cr { &line[..line.len() - 1] } else { line };
        while let [rest @ .., b' ' | b'\t'] = body { body = rest; }
        let soft = !last && body.ends_with(b"=");
        if soft { body = &body[..body.len() - 1]; }
        let mut i = 0;
        while i < body.len() {
            match (body[i], hex(body.get(i + 1), body.get(i + 2))) { (b'=', Some(b)) => { out.push(b); i += 3; } (c, _) => { out.push(c); i += 1; } }
        }
        if !soft && !last { if cr { out.push(b'\r'); } out.push(b'\n'); }
    }
    out
}
fn decode_b64(t: &[u8]) -> Vec<u8> {
    let clean: Vec<u8> = t.iter().copied().filter(|c| c.is_ascii_alphanumeric() || matches!(c, b'+' | b'/')).collect();
    let whole = if clean.len() % 4 == 1 { &clean[..clean.len() - 1] } else { &clean[..] };
    B64.decode(whole).unwrap_or_default()
}

/// `=?charset?B?…?=` at the start of `s`: (length, charset, bytes).
fn encoded_word(s: &str) -> Option<(usize, String, Vec<u8>)> {
    let rest = s.strip_prefix("=?")?;
    let (charset, rest) = rest.split_once('?')?;
    let (kind, rest) = rest.split_once('?')?;
    let (text, _) = rest.split_once("?=")?;
    if charset.is_empty() || text.contains('?') { return None; }
    let data = match kind { "b" | "B" => decode_b64(text.as_bytes()), "q" | "Q" => { let t = text.replace('_', " "); let mut d = decode_qp(format!("{t}.").as_bytes()); d.pop(); d } _ => return None };
    Some((2 + charset.len() + 1 + kind.len() + 1 + text.len() + 2, charset.split('*').next()?.to_lowercase(), data))
}
pub fn decode_words(value: &str) -> String {
    let mut out = String::new();
    // Neighbouring encoded words are joined as bytes first: a character may be split between them.
    let mut run: Option<(String, Vec<u8>)> = None;
    let mut between = String::new();
    let mut at = 0;
    while at < value.len() {
        if let Some((len, charset, data)) = encoded_word(&value[at..]) {
            match &mut run {
                Some((c, d)) if between.trim().is_empty() && *c == charset => d.extend(data),
                _ => {
                    if let Some((c, d)) = &run { out.push_str(&decode_charset(d, c)); if !between.trim().is_empty() { out.push_str(&between); } } else { out.push_str(&between); }
                    run = Some((charset, data));
                }
            }
            between.clear();
            at += len;
        } else { let c = value[at..].chars().next().unwrap(); between.push(c); at += c.len_utf8(); }
    }
    if let Some((c, d)) = &run { out.push_str(&decode_charset(d, c)); }
    out + &between
}

struct Params { kind: String, list: Vec<(String, String)> }
impl Params { fn get(&self, k: &str) -> Option<&str> { self.list.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str()) } }

fn params(value: &str) -> Params {
    let mut fields = vec![String::new()];
    let (mut quoted, mut esc) = (false, false);
    for c in value.chars() {
        if esc { fields.last_mut().unwrap().push(c); esc = false; continue; }
        match c { '\\' if quoted => esc = true, '"' => quoted = !quoted, ';' if !quoted => fields.push(String::new()), c => fields.last_mut().unwrap().push(c) }
    }
    let mut it = fields.into_iter();
    let kind = it.next().unwrap_or_default().trim().to_lowercase();
    // name, name*, name*0 and name*0* are all forms of one parameter (RFC 2231).
    let mut pieces: Vec<(String, usize, bool, String)> = vec![];
    for f in it {
        let Some((k, v)) = f.split_once('=') else { continue };
        let k = k.trim().to_lowercase();
        let ext = k.ends_with('*');
        let k = k.trim_end_matches('*');
        let (name, n) = k.split_once('*').map_or((k, 0), |(a, b)| (a, b.parse().unwrap_or(0)));
        pieces.push((name.into(), n, ext, v.trim().into()));
    }
    pieces.sort_by_key(|p| p.1);
    let mut list: Vec<(String, String)> = vec![];
    for (name, ..) in &pieces {
        if list.iter().any(|(n, _)| n == name) { continue; }
        let mine: Vec<_> = pieces.iter().filter(|p| p.0 == *name).collect();
        let parts = mine.iter().any(|p| p.1 > 0);
        let v = if mine.iter().any(|p| p.2) {
            let joined: String = mine.iter().filter(|p| parts || p.2).map(|p| p.3.as_str()).collect();
            let mut bits = joined.splitn(3, '\'');
            let (charset, text) = match (bits.next(), bits.next(), bits.next()) { (Some(c), Some(_), Some(t)) => (c.to_string(), t.to_string()), _ => ("utf-8".into(), joined.clone()) };
            decode_charset(&unpercent(&text), &charset)
        } else { decode_words(&mine.iter().map(|p| p.3.as_str()).collect::<String>()) };
        list.push((name.clone(), v));
    }
    Params { kind, list }
}
fn unpercent(s: &str) -> Vec<u8> {
    let b = s.as_bytes();
    let (mut out, mut i) = (vec![], 0);
    while i < b.len() { match (b[i], hex(b.get(i + 1), b.get(i + 2))) { (b'%', Some(c)) => { out.push(c); i += 3; } (c, _) => { out.push(c); i += 1; } } }
    out
}
fn percent(s: &str) -> String { s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.!~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect() }

fn split_multipart<'a>(body: &'a [u8], boundary: &str) -> Vec<&'a [u8]> {
    let mark = format!("--{boundary}");
    let (mut parts, mut open, mut at) = (vec![], None, 0);
    while at < body.len() {
        let nl = body[at..].iter().position(|&c| c == b'\n').map_or(body.len(), |i| at + i);
        if let Some(rest) = body[at..nl].strip_prefix(mark.as_bytes()) {
            let rest = rest.trim_ascii_end();
            if rest.is_empty() || rest == b"--" {
                if let Some(s) = open.take() {
                    let mut e = at;
                    if e > s && body[e - 1] == b'\n' { e -= 1; if e > s && body[e - 1] == b'\r' { e -= 1; } }
                    parts.push(&body[s..e]);
                }
                if rest.is_empty() { open = Some((nl + 1).min(body.len())); }
            }
        }
        at = nl + 1;
    }
    if let Some(s) = open { parts.push(&body[s..]); }
    parts
}

const MANAGED: [&str; 8] = ["subject", "to", "cc", "bcc", "mime-version", "x-unsent", "date", "message-id"];

pub fn parse(raw: &[u8]) -> Mail {
    let raw = raw.strip_prefix(b"\xef\xbb\xbf").unwrap_or(raw);
    let (h, body) = split_entity(raw);
    let get = |k| decode_words(&header(&h, k));
    let mut mail = Mail { fields: Fields { subject: get("subject"), to: get("to"), cc: get("cc"), bcc: get("bcc"), html: String::new() }, ..Default::default() };
    mail.extra_headers = h.iter().filter(|(k, _)| { let k = k.to_lowercase(); !MANAGED.contains(&k.as_str()) && !k.starts_with("content-") }).map(|(k, v)| format!("{k}: {v}")).collect();
    let mut plain = String::new();
    visit(&h, body, &mut mail, &mut plain, 0);
    if mail.fields.html.is_empty() && !plain.trim().is_empty() {
        mail.fields.html = plain.trim().lines().map(|l| if l.is_empty() { "<p><br></p>".into() } else { format!("<p>{}</p>", l.replace('&', "&amp;").replace('<', "&lt;")) }).collect::<Vec<_>>().join("\n");
    }
    let html = &mail.fields.html;
    let mut used = vec![false; mail.attachments.len()];
    for_cids(html, &mail.attachments, |_, _, n| used[n] = true);
    let mut n = 0;
    let (inline, rest) = std::mem::take(&mut mail.attachments).into_iter().partition(|_| { n += 1; used[n - 1] });
    mail.inline = inline;
    mail.attachments = rest;
    mail
}
fn visit(h: &Headers, body: &[u8], mail: &mut Mail, plain: &mut String, depth: usize) {
    let ct = header(h, "content-type");
    let ct = params(if ct.is_empty() { "text/plain" } else { &ct });
    if let (true, Some(b), true) = (ct.kind.starts_with("multipart/"), ct.get("boundary"), depth < 40) {
        for p in split_multipart(body, b) { let (h, body) = split_entity(p); visit(&h, body, mail, plain, depth + 1); }
        return;
    }
    let data = match header(h, "content-transfer-encoding").to_lowercase().trim() { "base64" => decode_b64(body), "quoted-printable" => decode_qp(body), _ => body.to_vec() };
    let cd = params(&header(h, "content-disposition"));
    let charset = ct.get("charset").unwrap_or("");
    if cd.kind != "attachment" {
        if ct.kind == "text/html" && mail.fields.html.is_empty() { mail.fields.html = decode_charset(&data, charset); return; }
        if ct.kind == "text/plain" && cd.get("filename").is_none() && plain.is_empty() { *plain = decode_charset(&data, charset); return; }
    }
    let cid = header(h, "content-id").trim_start_matches('<').trim_end_matches('>').to_string();
    mail.attachments.push(Part {
        cid: Some(cid).filter(|c| !c.is_empty()),
        filename: cd.get("filename").or(ct.get("name")).unwrap_or("attachment").into(),
        mime: if ct.kind.is_empty() { "application/octet-stream".into() } else { ct.kind.clone() }, data,
    });
}

/// Calls `f(start, end, part)` for every `cid:` reference that names one of the parts.
fn for_cids(html: &str, parts: &[Part], mut f: impl FnMut(usize, usize, usize)) {
    let forms: Vec<Vec<String>> = parts.iter().map(|p| p.cid.as_ref().map_or(vec![], |c| vec![c.clone(), percent(c), c.replace('&', "&amp;")])).collect();
    if forms.iter().all(|f| f.is_empty()) { return; }
    let b = html.as_bytes();
    let mut at = 0;
    while let Some(i) = find_ci(html, "cid:", at) {
        at = i + 4;
        'parts: for (n, list) in forms.iter().enumerate() {
            for c in list {
                let e = at + c.len();
                if e <= b.len() && b[at..e].eq_ignore_ascii_case(c.as_bytes()) && b.get(e).is_none_or(|c| b"\"')&".contains(c) || c.is_ascii_whitespace()) { f(i, e, n); at = e; break 'parts; }
            }
        }
    }
}

/* ── Writing ── */

fn plain_ascii(s: &str) -> bool { s.bytes().all(|b| (0x20..=0x7e).contains(&b)) }
fn encode_words(s: &str) -> String {
    if plain_ascii(s) && !s.contains("=?") { return s.into(); }
    let mut words = vec![String::new()];
    for c in s.chars() {
        if words.last().unwrap().len() + c.len_utf8() > 42 { words.push(String::new()); }
        words.last_mut().unwrap().push(c);
    }
    words.iter().map(|w| format!("=?utf-8?B?{}?=", B64.encode(w))).collect::<Vec<_>>().join("\r\n ")
}
fn split_addresses(value: &str) -> Vec<&str> {
    let mut quoted = false;
    value.split(|c| { if c == '"' { quoted = !quoted; } !quoted && (c == ',' || c == ';') }).map(str::trim).filter(|a| !a.is_empty()).collect()
}
/// Each person as (name, address). Without a name, the address stands for it.
pub fn addresses(value: &str) -> Vec<(String, String)> {
    split_addresses(value).into_iter().map(|a| match a.strip_suffix('>').and_then(|x| x.rsplit_once('<')) {
        Some((name, address)) if !name.trim().is_empty() => (name.trim().trim_matches('"').into(), address.trim().into()),
        Some((_, address)) => (address.trim().into(), address.trim().into()),
        None => (a.into(), a.into()),
    }).collect()
}
fn encode_addresses(value: &str) -> String {
    split_addresses(value).into_iter().map(|a| match a.strip_suffix('>').and_then(|x| x.rsplit_once('<')) {
        Some((name, address)) if !plain_ascii(name) => format!("{} <{address}>", encode_words(name.trim().trim_matches('"'))),
        _ => a.into(),
    }).collect::<Vec<_>>().join(",\r\n ")
}
fn encode_qp(text: &str) -> String {
    let mut out = String::with_capacity(text.len() * 5 / 4);
    for (n, line) in text.replace("\r\n", "\n").replace('\r', "\n").split('\n').enumerate() {
        if n > 0 { out.push_str("\r\n"); }
        let mut width = 0;
        for (i, &b) in line.as_bytes().iter().enumerate() {
            let plain = ((33..=126).contains(&b) && b != b'=') || ((b == b' ' || b == b'\t') && i + 1 < line.len());
            let len = if plain { 1 } else { 3 };
            if width + len > 75 { out.push_str("=\r\n"); width = 0; }
            if plain { out.push(b as char); } else { out.push_str(&format!("={b:02X}")); }
            width += len;
        }
    }
    out
}

pub(crate) fn entity(name: &str) -> Option<char> {
    if let Some(n) = name.strip_prefix('#') { return char::from_u32(match n.strip_prefix(['x', 'X']) { Some(h) => u32::from_str_radix(h, 16).ok()?, None => n.parse().ok()? }); }
    Some(match name { "nbsp" => ' ', "amp" => '&', "lt" => '<', "gt" => '>', "quot" => '"', "apos" => '\'', "euro" => '€', "copy" => '©', "hellip" => '…', "ndash" => '–', "mdash" => '—', "rsquo" => '’', "lsquo" => '‘', "ldquo" => '“', "rdquo" => '”', "bull" => '•', "rarr" => '→', "middot" => '·', "times" => '×', "trade" => '™', "reg" => '®', "deg" => '°', "agrave" => 'à', "egrave" => 'è', "eacute" => 'é', "igrave" => 'ì', "ograve" => 'ò', "ugrave" => 'ù', _ => return None })
}
/// The bare text of a message, for search.
pub fn to_text(html: &str) -> String {
    let b = html.as_bytes();
    let mut out = String::new();
    let mut at = 0;
    while at < html.len() {
        if html[at..].starts_with("<!--") { at = html[at..].find("-->").map_or(html.len(), |i| at + i + 3); continue; }
        if b[at] == b'<' {
            let Some(end) = tag_end(b, at) else { break };
            let close = b.get(at + 1) == Some(&b'/');
            let name: String = html[at + 1 + close as usize..end].chars().take_while(|c| c.is_ascii_alphanumeric()).collect::<String>().to_lowercase();
            at = end;
            match (close, name.as_str()) {
                (false, "head" | "style" | "script" | "title") => at = find_ci(html, &format!("</{name}"), at).map_or(at, |i| tag_end(b, i).unwrap_or(html.len())),
                (false, "br") => out.push('\n'),
                (false, "li") => out.push_str("\n- "),
                (true, "td" | "th") => out.push('\t'),
                (true, "tr") => out.push('\n'),
                (true, "p" | "div" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "ul" | "ol" | "table" | "blockquote") => out.push_str("\n\n"),
                _ => {}
            }
            continue;
        }
        let c = html[at..].chars().next().unwrap();
        at += c.len_utf8();
        if c.is_whitespace() { if !out.ends_with([' ', '\n', '\t']) { out.push(' '); } continue; }
        if c == '&' { if let Some((ch, len)) = html[at..].char_indices().take(10).find(|(_, c)| *c == ';').and_then(|(i, _)| Some((entity(&html[at..at + i])?, i + 1))) { out.push(ch); at += len; continue; } }
        out.push(c);
    }
    let mut text = String::new();
    let mut blank = 0;
    for line in out.split('\n').map(|l| l.trim_matches([' ', '\u{a0}', '\t'])) {
        if line.is_empty() { blank += 1; continue; }
        if !text.is_empty() { text.push_str(if blank > 0 { "\n\n" } else { "\n" }); }
        text.push_str(line);
        blank = 0;
    }
    text
}

fn file_param(name: &str, value: &str) -> String {
    let clean = value.replace(['\r', '\n'], " ");
    if plain_ascii(&clean) { format!("{name}=\"{}\"", clean.replace('\\', "\\\\").replace('"', "\\\"")) } else { format!("{name}*=utf-8''{}", percent(&clean)) }
}
fn part(p: &Part, inline: bool) -> String {
    let data = B64.encode(&p.data);
    let lines: Vec<&str> = data.as_bytes().chunks(76).map(|c| std::str::from_utf8(c).unwrap()).collect();
    let cid = p.cid.as_ref().map_or(String::new(), |c| format!("Content-ID: <{c}>\r\n"));
    format!("Content-Type: {}; {}\r\nContent-Transfer-Encoding: base64\r\n{cid}Content-Disposition: {}; {}\r\n\r\n{}", p.mime, file_param("name", &p.filename), if inline { "inline" } else { "attachment" }, file_param("filename", &p.filename), lines.join("\r\n"))
}
fn multipart(kind: &str, parts: &[String]) -> String {
    let id = || std::collections::hash_map::RandomState::new().build_hasher().finish();
    let b = format!("=_{:016x}{:08x}", id(), id() as u32);
    format!("Content-Type: multipart/{kind}; boundary=\"{b}\"\r\n\r\n{}--{b}--\r\n", parts.iter().map(|p| format!("--{b}\r\n{p}\r\n")).collect::<String>())
}
fn date() -> String {
    let s = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs()) as i64;
    let days = s / 86400;
    let z = days + 719468;
    let era = z / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (d, m) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    let y = yoe + era * 400 + (m <= 2) as i64;
    let day = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"][(days % 7) as usize];
    let month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m as usize - 1];
    format!("{day}, {d:02} {month} {y} {:02}:{:02}:{:02} +0000", s / 3600 % 24, s / 60 % 60, s % 60)
}

pub fn build(mail: &Mail) -> Vec<u8> {
    let f = &mail.fields;
    let text = |kind: &str, body: &str| format!("Content-Type: text/{kind}; charset=\"utf-8\"\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n{}", encode_qp(body));
    let mut html = text("html", &f.html);
    if !mail.inline.is_empty() { html = multipart("related", &std::iter::once(html).chain(mail.inline.iter().map(|p| part(p, true))).collect::<Vec<_>>()); }
    let mut content = multipart("alternative", &[text("plain", &to_plain(&f.html)), html]);
    if !mail.attachments.is_empty() { content = multipart("mixed", &std::iter::once(content).chain(mail.attachments.iter().map(|p| part(p, false))).collect::<Vec<_>>()); }
    let clean = |s: &str| s.split(['\r', '\n']).map(str::trim).filter(|l| !l.is_empty()).collect::<Vec<_>>().join(" ");
    let mut head = vec![format!("Subject: {}", encode_words(&clean(&f.subject)))];
    for (k, v) in [("To", &f.to), ("Cc", &f.cc), ("Bcc", &f.bcc)] { if !v.trim().is_empty() { head.push(format!("{k}: {}", encode_addresses(&clean(v)))); } }
    head.push("X-Unsent: 1".into());
    head.push(format!("Date: {}", date()));
    head.extend(mail.extra_headers.iter().cloned());
    head.push("MIME-Version: 1.0".into());
    format!("{}\r\n{content}", head.join("\r\n")).into_bytes()
}

/* ── Between the file and the editor ── */

/// (before `<body`, its attributes, inside, from `</body>` on)
fn split_html(html: &str) -> (String, String, String, String) {
    if let Some((s, e)) = find_tag(html, "<body", 0) {
        let end = find_ci(html, "</body", e).unwrap_or(html.len());
        return (html[..s].into(), html[s + 5..e - 1].into(), html[e..end].into(), html[end..].into());
    }
    let mut inner = html.to_string();
    if find_tag(html, "<html", 0).is_some() {
        if let Some((s, e)) = find_tag(&inner, "<head", 0) { if let Some(c) = find_ci(&inner, "</head", e).and_then(|c| tag_end(inner.as_bytes(), c)) { inner.replace_range(s..c, ""); } }
        for t in ["<html", "</html", "<!doctype"] { while let Some((s, e)) = find_tag(&inner, t, 0) { inner.replace_range(s..e, ""); } }
    }
    ("<!DOCTYPE html>\r\n<html>\r\n<head><meta http-equiv=\"Content-Type\" content=\"text/html; charset=utf-8\"></head>\r\n".into(), String::new(), inner, "</body>\r\n</html>".into())
}
/// The value of an attribute, from the text between the name of a tag and its `>`.
pub(crate) fn attribute(attrs: &str, name: &str) -> String {
    let mut at = 0;
    while let Some(i) = find_ci(attrs, name, at) {
        at = i + name.len();
        if i > 0 && !attrs.as_bytes()[i - 1].is_ascii_whitespace() && !b"\"'".contains(&attrs.as_bytes()[i - 1]) { continue; }
        let Some(v) = attrs[at..].trim_start().strip_prefix('=').map(str::trim_start) else { continue };
        let raw = match v.chars().next() { Some(q @ ('"' | '\'')) => v[1..].split(q).next(), _ => v.split(|c: char| c.is_whitespace()).next() }.unwrap_or("");
        return raw.replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&nbsp;", " ").replace("&amp;", "&");
    }
    String::new()
}

/// Fits components to a narrow window. Outlook's reading pane is often below 620 pixels.
const FIT: &str = "/* fit */@media only screen and (max-width:620px){table.etm-wide{width:100% !important;}table.etm-band{width:100% !important;table-layout:fixed !important;}td.etm-fill{width:auto !important;}td.etm-fill img{width:100% !important;}}@media only screen and (max-width:480px){td.etm-stack{display:block !important;width:auto !important;}td.etm-gap{display:block !important;width:auto !important;height:16px !important;}}/* end fit */";
fn with_fit(mut before: String, body: &str) -> String {
    const OPEN: &str = "<style type=\"text/css\">";
    if let (Some(a), Some(b)) = (before.find("/* fit */"), before.find("/* end fit */")) { if a < b {
        let (a, b) = (if before[..a].ends_with(OPEN) { a - OPEN.len() } else { a }, b + 13);
        let b = if before[..a + OPEN.len()].ends_with(OPEN) && before[b..].starts_with("</style>") { b + 8 } else { b };
        before.replace_range(a..b, "");
    } }
    if !body.contains("etm-") { return before; }
    let style = format!("{OPEN}{FIT}</style>");
    match find_ci(&before, "</head", 0) { Some(i) => before.insert_str(i, &style), None => before.push_str(&format!("<head>{style}</head>")) }
    before
}

/// Replies from some apps show the names of the images, so they are short and plain: "Our team" becomes `Our_team.png`.
fn image_name(html: &str, at: usize, ext: &str, taken: &[Part]) -> String {
    let alt = html[..at].rfind('<').filter(|i| html[*i..at].to_ascii_lowercase().starts_with("<img")).and_then(|i| tag_end(html.as_bytes(), i).map(|e| {
        let (head, rest) = (&html[i + 4..at], &html[at..e - 1]);
        let first = attribute(head, "alt");
        // The address of the image itself is long and holds no spaces: look after it.
        if first.is_empty() { attribute(&rest[rest.find(['"', '\'']).unwrap_or(0)..], "alt") } else { first }
    })).unwrap_or_default();
    let mut name = String::new();
    let alt = if alt.is_empty() && html[..at].rfind("<td").is_some_and(|i| html[i..at].contains("etm-fill")) { "Band".into() } else { alt };
    if !alt.contains("{{") { for w in alt.split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| !w.is_empty()) { if name.len() + w.len() > 24 { break; } if !name.is_empty() { name.push('_'); } name.push_str(w); } }
    if name.is_empty() { name = "Image".into(); }
    (1..).map(|n| if n == 1 { format!("{name}.{ext}") } else { format!("{name}_{n}.{ext}") }).find(|f| !taken.iter().any(|p| p.filename.eq_ignore_ascii_case(f))).unwrap()
}

pub fn to_doc(mail: &Mail) -> Doc {
    let f = &mail.fields;
    let (before, attrs, body, _) = split_html(&f.html);
    let (mut shown, mut last) = (String::with_capacity(body.len()), 0);
    for_cids(&body, &mail.inline, |s, e, n| { let p = &mail.inline[n]; shown.push_str(&body[last..s]); shown.push_str(&format!("data:{};base64,", p.mime)); B64.encode_string(&p.data, &mut shown); last = e; });
    shown.push_str(&body[last..]);
    let (mut styles, mut at) = (vec![], 0);
    while let Some((_, e)) = find_tag(&before, "<style", at) { let end = find_ci(&before, "</style", e).unwrap_or(before.len()); styles.push(before[e..end].replace("<!--", "").replace("-->", "")); at = end; }
    Doc { subject: f.subject.clone(), to: f.to.clone(), cc: f.cc.clone(), bcc: f.bcc.clone(), body: shown, head_styles: styles.join("\n"), body_style: attribute(&attrs, "style").replace('"', "'"), attachments: mail.attachments.iter().map(|a| FileInfo { filename: a.filename.clone(), size: a.data.len() }).collect() }
}

/// A `data:image/…;base64,…` address at the start of `s`: (length, type, bytes).
fn data_image(s: &str) -> Option<(usize, String, Vec<u8>)> {
    let head = s.get(..s.len().min(200).min(s.find(',')? + 1))?;
    let mime = head.strip_prefix("data:")?.split([';', ',']).next()?;
    if !mime.starts_with("image/") || !head.ends_with(";base64,") { return None; }
    let len = s.as_bytes()[head.len()..].iter().take_while(|c| c.is_ascii_alphanumeric() || b"+/=".contains(c) || c.is_ascii_whitespace()).count();
    Some((head.len() + len, mime.into(), decode_b64(&s.as_bytes()[head.len()..head.len() + len])))
}

/// The end of the content ids this app gives.
const OWN: &str = "@email-template-manager";

/// Put an edited body back into the message. Images become attached parts, and unchanged ones keep their name.
pub fn apply(mail: Mail, edit: &Edit) -> Mail {
    let (before, attrs, _, after) = split_html(&mail.fields.html);
    let mut inline: Vec<Part> = vec![];
    let (mut body, mut at) = (String::with_capacity(edit.body.len().min(1 << 20)), 0);
    while let Some(i) = edit.body[at..].find("data:image/").map(|i| i + at) {
        body.push_str(&edit.body[at..i]);
        let Some((len, mime, data)) = data_image(&edit.body[i..]) else { body.push_str("data:"); at = i + 5; continue };
        at = i + len;
        let n = inline.iter().position(|p| p.data == data).unwrap_or_else(|| {
            let ext = match mime.as_str() { "image/jpeg" => "jpg", "image/svg+xml" => "svg", "image/x-icon" => "ico", m => &m[6..] };
            let known = mail.inline.iter().find(|p| p.data == data);
            let own = |p: &Part| p.cid.as_ref().is_some_and(|c| c.ends_with(OWN));
            let filename = match known { Some(p) if !own(p) => p.filename.clone(), _ => image_name(&edit.body, i, ext, &inline) };
            inline.push(match known { Some(p) => Part { filename, ..p.clone() }, None => {
                let mut h = std::collections::hash_map::DefaultHasher::new();
                data.hash(&mut h);
                Part { cid: Some(format!("{:016x}{OWN}", h.finish())), filename, mime: mime.clone(), data }
            } });
            inline.len() - 1
        });
        body.push_str(&format!("cid:{}", inline[n].cid.as_deref().unwrap_or("")));
    }
    body.push_str(&edit.body[at..]);
    let before = with_fit(before, &body);
    let fields = Fields { subject: edit.subject.clone(), to: edit.to.clone(), cc: edit.cc.clone(), bcc: edit.bcc.clone(), html: format!("{before}<body{attrs}>{body}{after}") };
    Mail { fields, inline, ..mail }
}

#[cfg(test)]
mod tests {
    use super::*;
    const PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    fn logo(cid: &str) -> Part { Part { cid: Some(cid.into()), filename: "logo.png".into(), mime: "image/png".into(), data: decode_b64(PNG.as_bytes()) } }
    fn edit(body: String) -> Edit { Edit { subject: String::new(), to: String::new(), cc: String::new(), bcc: String::new(), body } }

    #[test]
    fn a_message_survives_writing_and_reading() {
        let mail = Mail {
            fields: Fields { subject: format!("Fattura è pronta, {{{{today}}}} · {}", "àèìòù ".repeat(20).trim()), to: "Zoë Ünal <z@example.com>, \"Rossi, Mario\" <m@example.com>, {{client_email}}".into(), cc: "c@example.com".into(), bcc: String::new(),
                html: format!("<html><head></head><body style=\"color:red\"><p>città {}= €</p><img src=\"cid:a@b\"></body></html>", "long ".repeat(60)) },
            inline: vec![logo("a@b")], attachments: vec![Part { cid: None, filename: "però.pdf".into(), mime: "application/pdf".into(), data: b"pdf bytes".to_vec() }], extra_headers: vec!["X-Priority: 1".into()],
        };
        let raw = build(&mail);
        assert!(raw.is_ascii() && raw.split(|c| *c == b'\n').all(|l| l.len() <= 998));
        let back = parse(&raw);
        assert_eq!(back.fields, mail.fields);
        assert_eq!(back.inline, mail.inline);
        assert_eq!(back.attachments, mail.attachments);
        assert_eq!(back.extra_headers, mail.extra_headers);
    }
    #[test]
    fn the_editor_sees_images_as_data_and_gives_them_back_as_parts() {
        let html = "<html><head><style>.a{color:red}</style></head><body style=\"margin:0\" class=\"x\"><p>Hi <img src=\"cid:logo\"></p></body></html>";
        let mail = || Mail { fields: Fields { html: html.into(), ..Default::default() }, inline: vec![logo("logo")], ..Default::default() };
        let doc = to_doc(&mail());
        let uri = format!("data:image/png;base64,{PNG}");
        assert_eq!(doc.body, format!("<p>Hi <img src=\"{uri}\"></p>"));
        assert_eq!((doc.head_styles.as_str(), doc.body_style.as_str()), (".a{color:red}", "margin:0"));
        let same = apply(mail(), &edit(doc.body));
        assert_eq!(same.fields.html, html);
        assert_eq!(same.inline[0].filename, "logo.png");
        assert!(apply(mail(), &edit("<p>Hi</p>".into())).inline.is_empty());
        let twice = apply(Mail::default(), &edit(format!("<img src=\"{uri}\"><td style=\"background:url('{uri}')\"></td>")));
        assert_eq!(twice.inline.len(), 1);
        assert!(twice.fields.html.contains("<body><img src=\"cid:"));
    }
    #[test]
    fn short_image_names_and_one_style_for_narrow_windows() {
        let uri = format!("data:image/png;base64,{PNG}");
        let body = format!("<table class=\"etm-wide\"><tr><td><img src=\"{uri}\" width=\"9\" alt=\"Our team &amp; dog\"></td></tr></table>");
        let one = apply(Mail::default(), &edit(body.clone()));
        assert_eq!(one.inline[0].filename, "Our_team_dog.png");
        let doc = to_doc(&one);
        assert_eq!(doc.body, body);
        // A new description gives a new name and keeps the id.
        let two = apply(one.clone(), &edit(body.replace("Our team &amp; dog", "")));
        assert_eq!((two.inline[0].filename.as_str(), &two.inline[0].cid), ("Image.png", &one.inline[0].cid));
        assert_eq!(two.fields.html.matches("/* fit */").count(), 1);
        assert!(!apply(two, &edit("<p>plain</p>".into())).fields.html.contains("style"));
    }
    #[test]
    fn other_senders() {
        let m = parse(b"Subject: =?iso-8859-1?Q?Caff=E8_?=\n =?iso-8859-1?Q?due?=\nContent-Type: text/html; charset=iso-8859-1\nContent-Transfer-Encoding: quoted-printable\n\n<p>perch=E9 =\nno</p>\n");
        assert_eq!(m.fields.subject, "Caffè due");
        assert_eq!(m.fields.html.trim(), "<p>perché no</p>");
        assert_eq!(decode_words("=?utf-8?B?w6g=?= x"), "è x");
        assert_eq!(parse(b"Subject: a\r\n\r\none\r\n<two>").fields.html, "<p>one</p>\n<p>&lt;two></p>");
        assert_eq!(params("attachment; filename*0*=utf-8''per%C3%B2; filename*1=.pdf").get("filename"), Some("però.pdf"));
        for junk in [&b""[..], b"\n", b"Content-Type: multipart/mixed; boundary=b\n\n--b", b"<body", "Subject: =?\n\n<body \u{e9}".as_bytes()] { let m = parse(junk); to_doc(&m); build(&m); }
    }
    #[test]
    fn plain_text_version() {
        assert_eq!(to_text("<style>x</style><p>One&nbsp;&amp; two</p><ul><li>a</li><li>b</li></ul><table><tr><td>1</td><td>2</td></tr></table>"), "One & two\n\n- a\n- b\n\n1\t2");
    }
}
