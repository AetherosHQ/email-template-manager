//! The plain text version that travels with the HTML: wrapped lines, ruled titles, aligned columns and full links.
use crate::mime::{attribute, entity, find_ci, tag_end};

const WIDTH: usize = 64;

enum Node { Text(String), Tag(Tag) }
struct Tag { name: String, attrs: String, kids: Vec<Node> }
impl Tag {
    fn get(&self, name: &str) -> String { attribute(&self.attrs, name) }
    fn has(&self, class: &str) -> bool { self.get("class").split_whitespace().any(|c| c == class) }
    fn style(&self, name: &str) -> String { self.get("style").split(';').filter_map(|d| d.split_once(':')).find(|(k, _)| k.trim().eq_ignore_ascii_case(name)).map(|(_, v)| v.trim().to_lowercase()).unwrap_or_default() }
    fn cells<'a>(&'a self, out: &mut Vec<Vec<&'a Tag>>) {
        for k in &self.kids { if let Node::Tag(t) = k { match t.name.as_str() {
            "tr" => out.push(t.kids.iter().filter_map(|c| match c { Node::Tag(c) if c.name == "td" || c.name == "th" => Some(c), _ => None }).collect()),
            "tbody" | "thead" | "tfoot" => t.cells(out),
            _ => {}
        } } }
    }
    fn bold(&self) -> bool { self.name == "th" || matches!(self.style("font-weight").as_str(), "bold" | "600" | "700" | "800" | "900") }
    fn points(&self) -> f32 { let s = self.style("font-size"); let n = |u: &str| s.strip_suffix(u).and_then(|v| v.trim().parse::<f32>().ok()); n("pt").or(n("px").map(|v| v * 0.75)).unwrap_or(0.0) }
}

/// A forgiving reader: tags left open are closed by what follows.
fn parse(html: &str) -> Tag {
    let b = html.as_bytes();
    let mut stack = vec![Tag { name: String::new(), attrs: String::new(), kids: vec![] }];
    let close = |stack: &mut Vec<Tag>| if stack.len() > 1 { let t = stack.pop().unwrap(); stack.last_mut().unwrap().kids.push(Node::Tag(t)); };
    let mut text = String::new();
    let mut at = 0;
    while at < html.len() {
        if html[at..].starts_with("<!--") { at = html[at..].find("-->").map_or(html.len(), |i| at + i + 3); continue; }
        if b[at] == b'<' && b.get(at + 1).is_some_and(|c| c.is_ascii_alphabetic() || b"/!?".contains(c)) {
            if !text.is_empty() { stack.last_mut().unwrap().kids.push(Node::Text(std::mem::take(&mut text))); }
            let Some(end) = tag_end(b, at) else { break };
            let shut = b[at + 1] == b'/';
            let start = at + 1 + shut as usize;
            let name: String = html[start..end].chars().take_while(|c| c.is_ascii_alphanumeric()).collect::<String>().to_lowercase();
            let attrs = html[(start + name.len()).min(end - 1)..end - 1].to_string();
            at = end;
            if name.is_empty() { continue; }
            if shut {
                // A closing tag never reaches past the cell it is in.
                let edge = if name == "table" || name == "tr" || name == "tbody" { 0 } else { stack.iter().rposition(|t| t.name == "td" || t.name == "th").unwrap_or(0) };
                if let Some(i) = stack.iter().rposition(|t| t.name == name).filter(|i| *i >= edge.max(1)) { while stack.len() > i { close(&mut stack); } }
                continue;
            }
            if matches!(name.as_str(), "head" | "style" | "script" | "title") { at = find_ci(html, &format!("</{name}"), at).map_or(at, |i| tag_end(b, i).unwrap_or(html.len())); continue; }
            let ends: &[&str] = match name.as_str() { "td" | "th" => &["td", "th"], "tr" => &["td", "th", "tr"], "li" => &["li"], "p" | "div" | "table" | "ul" | "ol" => &["p"], _ => &[] };
            while !ends.is_empty() {
                let Some(i) = stack.iter().rposition(|t| ends.contains(&t.name.as_str()) || matches!(t.name.as_str(), "table" | "td" | "th" | "ul" | "ol")) else { break };
                if !ends.contains(&stack[i].name.as_str()) { break; }
                while stack.len() > i.max(1) { close(&mut stack); }
            }
            let void = matches!(name.as_str(), "br" | "img" | "hr" | "meta" | "input" | "col" | "link" | "area" | "base" | "wbr") || attrs.ends_with('/');
            let tag = Tag { name, attrs, kids: vec![] };
            if void || stack.len() > 150 { stack.last_mut().unwrap().kids.push(Node::Tag(tag)); } else { stack.push(tag); }
            continue;
        }
        let c = html[at..].chars().next().unwrap();
        at += c.len_utf8();
        if c == '&' { if let Some((ch, len)) = html[at..].char_indices().take(10).find(|(_, c)| *c == ';').and_then(|(i, _)| Some((entity(&html[at..at + i])?, i + 1))) { text.push(ch); at += len; continue; } }
        text.push(c);
    }
    if !text.is_empty() { stack.last_mut().unwrap().kids.push(Node::Text(text)); }
    while stack.len() > 1 { close(&mut stack); }
    stack.pop().unwrap()
}

fn len(s: &str) -> usize { s.chars().filter(|c| !matches!(c, '\u{200b}' | '\u{fe0e}' | '\u{fe0f}')).count() }
fn wrap(text: &str, width: usize) -> Vec<String> {
    let mut out = vec![];
    for line in text.split('\n') {
        if len(line) <= width { out.push(line.to_string()); continue; }
        let mut now = String::new();
        for w in line.split(' ') {
            if !now.is_empty() && len(&now) + 1 + len(w) > width { out.push(std::mem::take(&mut now)); }
            if !now.is_empty() { now.push(' '); }
            now.push_str(w);
        }
        out.push(now);
    }
    out
}
fn hang(mark: &str, text: &str, width: usize) -> String {
    let pad = len(mark);
    wrap(text, width.saturating_sub(pad).max(20)).iter().enumerate().map(|(i, l)| if i == 0 { format!("{mark}{l}") } else { format!("{}{l}", " ".repeat(pad)) }).collect::<Vec<_>>().join("\n")
}
fn rule(n: usize) -> String { "\u{2500}".repeat(n.min(WIDTH)) }

#[derive(Default)]
struct Out { blocks: Vec<String>, line: String, band: bool }
impl Out {
    fn flush(&mut self) {
        let text = std::mem::take(&mut self.line);
        let lines: Vec<&str> = text.split('\n').map(|l| l.trim_matches(|c: char| c.is_whitespace() || c == '\u{200b}')).collect();
        let (Some(a), Some(b)) = (lines.iter().position(|l| !l.is_empty()), lines.iter().rposition(|l| !l.is_empty())) else { return };
        self.blocks.push(lines[a..=b].join("\n"));
    }
    fn walk(&mut self, nodes: &[Node]) {
        for n in nodes {
            let t = match n {
                Node::Text(s) => { for c in s.chars() { if c.is_whitespace() { if !self.line.ends_with([' ', '\n']) { self.line.push(' '); } } else { self.line.push(c); } } continue; }
                Node::Tag(t) => t,
            };
            match t.name.as_str() {
                "br" => self.line.push('\n'),
                "img" => if self.band { self.line.push_str(&t.get("alt")); },
                "hr" => { self.flush(); self.blocks.push(rule(WIDTH)); }
                "a" => {
                    let inside = Out::of(t, self.band);
                    let text = inside.blocks.join(" ").trim_end_matches(['\u{2192}', ' ']).to_string();
                    let href = t.get("href");
                    let bare = href.strip_prefix("mailto:").or(href.strip_prefix("tel:")).unwrap_or(&href);
                    self.line.push_str(&text);
                    let web = href.contains("://") || href.starts_with("mailto:");
                    if web && !text.contains(bare) { if !text.is_empty() { self.line.push(' '); } self.line.push_str(&format!("\u{2192} {bare}")); }
                }
                "ul" | "ol" => {
                    self.flush();
                    let items = t.kids.iter().filter_map(|k| match k { Node::Tag(l) if l.name == "li" => Some(Out::of(l, false).blocks.join("\n")), _ => None }).filter(|s| !s.is_empty());
                    let list: Vec<String> = items.enumerate().map(|(i, s)| hang(&if t.name == "ol" { format!("{}. ", i + 1) } else { "\u{25a0} ".into() }, &s, WIDTH)).collect();
                    if !list.is_empty() { self.blocks.push(list.join("\n")); }
                }
                "table" => { self.flush(); self.table(t); }
                "p" | "div" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "blockquote" | "center" | "pre" | "address" | "section" => {
                    self.flush();
                    let mut inner = Out::of(t, self.band).blocks;
                    let title = matches!(t.name.as_str(), "h1" | "h2") || t.bold() && t.points() >= 16.0;
                    if let (true, [one]) = (title, &mut inner[..]) { if len(one) >= 10 && !one.contains('\n') { let n = len(one); one.push_str(&format!("\n{}", rule(n))); } }
                    self.blocks.append(&mut inner);
                }
                _ => self.walk(&t.kids),
            }
        }
    }
    fn of(t: &Tag, band: bool) -> Out { let mut o = Out { band, ..Out::default() }; o.walk(&t.kids); o.flush(); o }

    fn table(&mut self, t: &Tag) {
        let mut rows = vec![];
        t.cells(&mut rows);
        let band = t.has("etm-band");
        let stacked = rows.iter().flatten().any(|c| c.has("etm-stack"));
        if t.get("data-component") == "gantt" {
            // The bars are colour only, so the names and dates say it all.
            let tasks: Vec<Vec<String>> = rows.iter().filter_map(|r| Some(Out::of(r.first()?, false).blocks.join("\n"))).filter(|s| !s.is_empty()).map(|s| s.split('\n').map(str::to_string).collect()).collect();
            let wide = tasks.iter().filter_map(|t| t.first()).map(|n| len(n)).max().unwrap_or(0);
            self.blocks.push(tasks.iter().map(|t| format!("{}{}  {}", t[0], " ".repeat(wide - len(&t[0])), t[1..].join(" ")).trim_end().to_string()).collect::<Vec<_>>().join("\n"));
            return;
        }
        let all = rows.iter().map(|r| r.iter().map(|c| c.get("colspan").parse().unwrap_or(1usize).clamp(1, 100)).sum::<usize>()).max().unwrap_or(1);
        // (column, text, right, bold) of the cells that say something.
        let mut lines: Vec<Vec<(usize, String, bool, bool)>> = vec![];
        let mut said = false;
        for row in &rows {
            let (mut at, mut line) = (0, vec![]);
            for c in row {
                let text = Out::of(c, band).blocks.join("\n");
                said |= !text.is_empty();
                let right = c.get("align").eq_ignore_ascii_case("right");
                let span = c.get("colspan").parse().unwrap_or(1usize).clamp(1, 100);
                if !text.is_empty() && span == all && all > 1 && !band && !stacked {
                    // A cell as wide as the table stands on its own.
                    if !lines.is_empty() { self.columns(std::mem::take(&mut lines)); }
                    self.blocks.push(text);
                } else if !text.is_empty() { line.push((if right { at + span - 1 } else { at }, text, right, c.bold())); }
                at += span;
            }
            if !line.is_empty() { lines.push(line); }
        }
        if lines.is_empty() { if !said && rows.iter().flatten().any(|c| c.get("style").contains("border")) { self.blocks.push(rule(WIDTH)); } return; }
        if band { self.blocks.push(format!("{}\n{}\n{}", rule(WIDTH), lines.iter().flatten().map(|c| c.1.as_str()).collect::<Vec<_>>().join("\n"), rule(WIDTH))); return; }
        if stacked || lines.iter().all(|l| l.len() == 1) {
            let all: Vec<String> = lines.into_iter().flatten().map(|c| c.1).collect();
            self.blocks.extend(all);
            return;
        }
        self.columns(lines);
    }
    fn columns(&mut self, lines: Vec<Vec<(usize, String, bool, bool)>>) {
        let n = lines.iter().flatten().map(|c| c.0 + 1).max().unwrap_or(1);
        let last = lines.iter().map(|l| l.last().map_or(0, |c| c.0)).max().unwrap_or(0);
        let mut widths = vec![0; n];
        for (c, text, ..) in lines.iter().flatten() { widths[*c] = widths[*c].max(text.split('\n').map(len).max().unwrap_or(0)); }
        let used = widths.iter().filter(|w| **w > 0).count();
        let before: usize = widths.iter().take(last).filter(|w| **w > 0).map(|w| w + 2).sum();
        let single = lines.iter().flatten().all(|c| c.0 == last || !c.1.contains('\n'));
        if !single || lines.len() == 1 && lines[0].iter().any(|c| c.1.contains("\u{2192} ")) || before > 44 && before + widths[last] > WIDTH + 8 {
            // Too wide for columns: one cell after the other.
            self.blocks.extend(lines.into_iter().map(|l| { let gap = if l.iter().any(|c| c.1.contains('\n')) { "\n\n" } else { "\n" }; l.into_iter().map(|c| c.1).collect::<Vec<_>>().join(gap) }));
            return;
        }
        let room = WIDTH.saturating_sub(before).max(24);
        let head = lines.len() > 1 && used > 1 && lines[0].len() > 1 && lines[0].iter().all(|c| c.3) && !lines[1].iter().all(|c| c.3);
        let mut out = vec![];
        for (i, l) in lines.iter().enumerate() {
            let mut line = String::new();
            for c in 0..n {
                if widths[c] == 0 { continue; }
                let cell = l.iter().find(|x| x.0 == c);
                let text = cell.map_or("", |x| x.1.as_str());
                if c == last { let right = cell.is_some_and(|x| x.2); line = if right { format!("{line}{}{text}", " ".repeat(widths[c].saturating_sub(len(text)))) } else { hang(&line, text, before + room) }; break; }
                let pad = " ".repeat(widths[c].saturating_sub(len(text)));
                line.push_str(&if cell.is_some_and(|x| x.2) { format!("{pad}{text}  ") } else { format!("{text}{pad}  ") });
            }
            out.push(line.split('\n').map(str::trim_end).collect::<Vec<_>>().join("\n"));
            if i == 0 && head { out.push(rule(before + widths[last].min(room))); }
        }
        self.blocks.push(out.join("\n"));
    }
}

pub fn to_plain(html: &str) -> String {
    let root = parse(html);
    Out::of(&root, false).blocks.iter().map(|b| b.split('\n').flat_map(|l| if l.contains("  ") || l.starts_with(' ') { vec![l.to_string()] } else { wrap(l, WIDTH) }).collect::<Vec<_>>().join("\n")).collect::<Vec<_>>().join("\n\n")
}

#[cfg(test)]
mod tests {
    use super::to_plain;
    #[test]
    fn a_readable_text_version() {
        assert_eq!(to_plain("<style>x</style><p>One&nbsp;&amp; two</p><ul><li>a</li><li>b</li></ul><hr><p>See <a href=\"https://example.com\">the page</a> or <a href=\"mailto:a@example.com\">a@example.com</a></p>"),
            format!("One & two\n\n■ a\n■ b\n\n{}\n\nSee the page → https://example.com or a@example.com", "─".repeat(64)));
        let long = to_plain(&format!("<p>{}</p>", "word ".repeat(40)));
        assert!(long.lines().count() == 4 && long.lines().all(|l| l.chars().count() <= 64));
        assert_eq!(to_plain("<table><tr><td style=\"font-weight: bold\">Item</td><td align=\"right\" style=\"font-weight: bold\">Amount</td></tr><tr><td height=\"8\">&nbsp;</td></tr><tr><td>Design</td><td align=\"right\">€ 1,200</td></tr></table>"),
            "Item     Amount\n───────────────\nDesign  € 1,200");
        assert_eq!(to_plain("<table class=\"etm-wide\"><tr><td class=\"etm-stack\"><p>A</p><p>b</p></td><td>&nbsp;</td><td class=\"etm-stack\"><p>C</p></td></tr></table>"), "A\nb\n\nC");
        assert_eq!(to_plain("<table class=\"etm-band\"><tr><td><img alt=\"Example Ltd\"></td><td><img alt=\"\"></td></tr></table>"), format!("{0}\nExample Ltd\n{0}", "─".repeat(64)));
        assert_eq!(to_plain("<table><tr><td colspan=\"2\">March</td></tr><tr><td>Mon</td><td>Tue</td></tr><tr><td>1</td><td>2</td></tr></table>"), "March\n\nMon  Tue\n1    2");
        assert_eq!(to_plain("<table data-component=\"gantt\"><tr><td></td><td>Jan</td></tr><tr><td>Design<br>Jan 4</td><td></td></tr><tr><td>Go<br>Jan 9</td><td></td></tr></table>"), "Design  Jan 4\nGo      Jan 9");
        assert_eq!(to_plain("<a href=\"https://example.com\">Read &rarr;</a>"), "Read \u{2192} https://example.com");
        // Broken or deep HTML never stops a save.
        for junk in ["<", "<table><tr><td>a<td>b<tr><td>c", "</td></p>x", "<p", "<a href=x>", &"<div>".repeat(5000), &"<table><tr><td>".repeat(900)] { to_plain(junk); }
        assert_eq!(to_plain("<table><tr><td>a<td>b<tr><td>c<td>d</table>"), "a  b\nc  d");
    }
}
