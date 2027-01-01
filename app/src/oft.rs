//! Writes Outlook templates for Windows (`.oft`): a compound file with MAPI properties, described in [MS-OXMSG].
use crate::{Result, mime::{Mail, Part, addresses}, plain::to_plain};
use std::io::{Cursor, Write};

/// Long, flag, text and bytes.
enum Value<'a> { I(i32), B(bool), S(&'a str), D(&'a [u8]) }
use Value::*;

type File = cfb::CompoundFile<Cursor<Vec<u8>>>;
/// Writes the properties of one object. Small values sit in the list itself, the others each in a stream.
fn object(file: &mut File, at: &str, head: &[u8], list: &[(u16, Value)]) -> Result<()> {
    let mut table = head.to_vec();
    for (id, value) in list {
        let (kind, size, data) = match value {
            I(n) => (0x0003, n.to_le_bytes(), None),
            B(b) => (0x000b, (*b as i32).to_le_bytes(), None),
            // The length counts the closing zero, which the stream leaves out.
            S(s) => { let d: Vec<u8> = s.encode_utf16().flat_map(u16::to_le_bytes).collect(); (0x001f, (d.len() as i32 + 2).to_le_bytes(), Some(d)) }
            D(d) => (0x0102, (d.len() as i32).to_le_bytes(), Some(d.to_vec())),
        };
        table.extend(u16::to_le_bytes(kind));
        table.extend(id.to_le_bytes());
        table.extend(6u32.to_le_bytes());
        table.extend(size);
        table.extend([0; 4]);
        if let Some(d) = data { file.create_stream(format!("{at}/__substg1.0_{id:04X}{kind:04X}"))?.write_all(&d)?; }
    }
    file.create_stream(format!("{at}/__properties_version1.0"))?.write_all(&table)?;
    Ok(())
}

/// Outlook reads the body of a draft from rich text, which carries the HTML inside it ([MS-OXRTFEX]).
fn rich_text(html: &str) -> Vec<u8> {
    let mut rtf = String::from("{\\rtf1\\ansi\\ansicpg1252\\fromhtml1\\uc1\\deff0{\\fonttbl{\\f0\\fswiss Arial;}}\r\n{\\*\\htmltag64 ");
    for c in html.chars() {
        match c {
            '\\' | '{' | '}' => { rtf.push('\\'); rtf.push(c); }
            '\r' => {}
            '\n' | '\t' => rtf.push(' '),
            ' '..='~' => rtf.push(c),
            c => { let mut b = [0; 2]; for u in c.encode_utf16(&mut b) { rtf.push_str(&format!("\\u{}?", *u as i16)); } }
        }
    }
    rtf.push_str("}}");
    let n = rtf.len() as u32;
    [&(n + 12).to_le_bytes()[..], &n.to_le_bytes(), b"MELA", &[0; 4], rtf.as_bytes()].concat()
}

pub fn build(mail: &Mail) -> Result<Vec<u8>> {
    let f = &mail.fields;
    let mut file = cfb::CompoundFile::create_with_version(cfb::Version::V3, Cursor::new(vec![]))?;
    file.set_storage_clsid("/", uuid::Uuid::from_u128(0x0006F046_0000_0000_C000_000000000046))?;
    // No properties with names of their own, so these lists are empty.
    file.create_storage("/__nameid_version1.0")?;
    for id in ["00020102", "00030102", "00040102"] { file.create_stream(format!("/__nameid_version1.0/__substg1.0_{id}"))?; }

    let people: Vec<(i32, String, String)> = [(1, &f.to), (2, &f.cc), (3, &f.bcc)].into_iter().flat_map(|(kind, list)| addresses(list).into_iter().map(move |(name, address)| (kind, name, address))).collect();
    let parts: Vec<(&Part, bool)> = mail.inline.iter().map(|p| (p, true)).chain(mail.attachments.iter().map(|p| (p, false))).collect();
    let shown = |k: i32| people.iter().filter(|p| p.0 == k).map(|p| p.1.as_str()).collect::<Vec<_>>().join("; ");
    let (to, cc, bcc, plain, rtf) = (shown(1), shown(2), shown(3), to_plain(&f.html).replace('\n', "\r\n"), rich_text(&f.html));
    let (people_n, parts_n) = (people.len() as u32, parts.len() as u32);
    let head: Vec<u8> = [0, 0, people_n, parts_n, people_n, parts_n, 0, 0].into_iter().flat_map(u32::to_le_bytes).collect();
    object(&mut file, "", &head, &[
        (0x001a, S("IPM.Note")), (0x0037, S(&f.subject)), (0x003d, S("")), (0x0e1d, S(&f.subject)), (0x0070, S(&f.subject)),
        (0x0e04, S(&to)), (0x0e03, S(&cc)), (0x0e02, S(&bcc)),
        // Unsent, with the texts in Unicode.
        (0x0e07, I(8 | if parts.is_empty() { 0 } else { 16 })), (0x340d, I(0x0004_0e79)), (0x0017, I(1)), (0x0026, I(0)), (0x0036, I(0)), (0x0ffe, I(5)), (0x0e1b, B(!parts.is_empty())),
        (0x3fde, I(65001)), (0x1000, S(&plain)), (0x1013, D(f.html.as_bytes())), (0x1009, D(&rtf)), (0x0e1f, B(true)),
    ])?;
    for (n, (kind, name, address)) in people.iter().enumerate() {
        let at = format!("/__recip_version1.0_#{n:08X}");
        file.create_storage(&at)?;
        object(&mut file, &at, &[0; 8], &[(0x3000, I(n as i32)), (0x0c15, I(*kind)), (0x0ffe, I(6)), (0x3900, I(0)), (0x3001, S(name)), (0x3002, S("SMTP")), (0x3003, S(address)), (0x39fe, S(address))])?;
    }
    for (n, (p, inline)) in parts.iter().enumerate() {
        let at = format!("/__attach_version1.0_#{n:08X}");
        file.create_storage(&at)?;
        let ext = p.filename.rfind('.').map_or("", |i| &p.filename[i..]);
        let mut list = vec![(0x0e21, I(n as i32)), (0x0ffe, I(7)), (0x3705, I(1)), (0x370b, I(-1)), (0x0e20, I(p.data.len() as i32)), (0x3001, S(&p.filename)), (0x3704, S(&p.filename)), (0x3707, S(&p.filename)), (0x3703, S(ext)), (0x370e, S(&p.mime)), (0x3701, D(&p.data))];
        if *inline { list.extend([(0x3712, S(p.cid.as_deref().unwrap_or(""))), (0x3714, I(4)), (0x7ffe, B(true))]); }
        object(&mut file, &at, &[0; 8], &list)?;
    }
    file.flush()?;
    Ok(file.into_inner().into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mime::Fields;
    use std::io::Read;
    #[test]
    fn a_template_outlook_for_windows_can_read() {
        let mail = Mail {
            fields: Fields { subject: "Città {{today}}".into(), to: "Anna Example <anna@example.com>, {{client_email}}".into(), cc: "c@example.com".into(), bcc: String::new(), html: "<html><body><p style=\"color:{x}\">È € 🙂</p><img src=\"cid:a@b\"></body></html>".into() },
            inline: vec![Part { cid: Some("a@b".into()), filename: "Logo.png".into(), mime: "image/png".into(), data: vec![7; 5000] }], ..Default::default()
        };
        let mut file = cfb::CompoundFile::open(Cursor::new(build(&mail).unwrap())).unwrap();
        let mut read = |p: &str| { let mut v = vec![]; file.open_stream(p).unwrap().read_to_end(&mut v).unwrap(); v };
        let text = |v: Vec<u8>| String::from_utf16(&v.chunks(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<_>>()).unwrap();
        assert_eq!(text(read("/__substg1.0_0037001F")), mail.fields.subject);
        assert_eq!(read("/__substg1.0_10130102"), mail.fields.html.as_bytes());
        assert_eq!(text(read("/__recip_version1.0_#00000001/__substg1.0_3003001F")), "{{client_email}}");
        assert_eq!(text(read("/__attach_version1.0_#00000000/__substg1.0_3712001F")), "a@b");
        assert_eq!(read("/__attach_version1.0_#00000000/__substg1.0_37010102").len(), 5000);
        let rtf = String::from_utf8(read("/__substg1.0_10090102")[16..].to_vec()).unwrap();
        assert!(rtf.contains("\\{x\\}") && rtf.contains("\\u8364?") && rtf.contains("\\u-10179?\\u-8638?"));
        assert_eq!(read("/__properties_version1.0").len() % 16, 0);
        build(&Mail::default()).unwrap();
    }
}
