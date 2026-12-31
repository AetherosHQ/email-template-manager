import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEdit, buildMail, decodeWords, emptyMail, htmlToText, parseMail, toDoc } from '../src/main/mime';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const uri = `data:image/png;base64,${png.toString('base64')}`;

test('a message survives writing and reading', () => {
  const mail = {
    ...emptyMail(), subject: 'Fattura è pronta, {{today}} · ' + 'àèìòù '.repeat(20).trim(), to: 'Zoë Ünal <z@example.com>, "Rossi, Mario" <m@example.com>, {{client_email}}',
    cc: 'c@example.com', html: `<html><head></head><body style="color:red"><p>città ${'long '.repeat(60)}= €</p><img src="cid:a@b"></body></html>`,
    inline: [{ cid: 'a@b', filename: 'logo.png', mime: 'image/png', data: png }],
    attachments: [{ filename: 'però.pdf', mime: 'application/pdf', data: Buffer.from('pdf bytes') }],
    extraHeaders: ['X-Priority: 1'],
  };
  const raw = buildMail(mail);
  assert.ok(raw.toString('latin1').split('\r\n').every((l) => l.length <= 998 && !/[^\x00-\x7f]/.test(l)));
  const back = parseMail(raw);
  assert.equal(back.subject, mail.subject);
  assert.equal(back.to.replace(/\s+/g, ' '), 'Zoë Ünal <z@example.com>, "Rossi, Mario" <m@example.com>, {{client_email}}');
  assert.equal(back.html, mail.html);
  assert.deepEqual(back.inline, mail.inline);
  assert.equal(back.attachments[0]!.filename, 'però.pdf');
  assert.deepEqual(back.attachments[0]!.data, Buffer.from('pdf bytes'));
  assert.deepEqual(back.extraHeaders, ['X-Priority: 1']);
});

test('the editor sees images as data and gives them back as parts', () => {
  const html = '<html><head><style>.a{color:red}</style></head><body style="margin:0" class="x"><p>Hi <img src="cid:logo"></p></body></html>';
  const mail = { ...emptyMail(), html, inline: [{ cid: 'logo', filename: 'logo.png', mime: 'image/png', data: png }] };
  const doc = toDoc(mail);
  assert.equal(doc.body, `<p>Hi <img src="${uri}"></p>`);
  assert.equal(doc.headStyles, '.a{color:red}');
  assert.equal(doc.bodyStyle, 'margin:0');
  const same = applyEdit(mail, { ...doc });
  assert.equal(same.html, html);
  assert.equal(same.inline[0]!.filename, 'logo.png');
  const removed = applyEdit(mail, { ...doc, body: '<p>Hi</p>' });
  assert.equal(removed.inline.length, 0);
  const twice = applyEdit(emptyMail(), { ...doc, body: `<img src="${uri}"><td style="background:url('${uri}')"></td>` });
  assert.equal(twice.inline.length, 1);
  assert.match(twice.html, /<body><img src="cid:/);
});

test('other senders: charsets, folded headers, encoded words, LF line ends', () => {
  const raw = Buffer.from('Subject: =?iso-8859-1?Q?Caff=E8_?=\n =?iso-8859-1?Q?due?=\nContent-Type: text/html; charset=iso-8859-1\nContent-Transfer-Encoding: quoted-printable\n\n<p>perch=E9 =\nno</p>\n', 'latin1');
  const m = parseMail(raw);
  assert.equal(m.subject, 'Caffè due');
  assert.equal(m.html.trim(), '<p>perché no</p>');
  assert.equal(decodeWords('=?utf-8?B?w6g=?= x'), 'è x');
  assert.equal(parseMail(Buffer.from('Subject: a\r\n\r\none\r\n<two>')).html, '<p>one</p>\n<p>&lt;two></p>');
});

test('plain text version', () => {
  assert.equal(htmlToText('<style>x</style><p>One&nbsp;&amp; two</p><ul><li>a</li><li>b</li></ul><table><tr><td>1</td><td>2</td></tr></table>'), 'One & two\n\n- a\n- b\n\n1\t2');
});
