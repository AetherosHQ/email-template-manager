import test from 'node:test';
import assert from 'node:assert/strict';
import { fillHtml, fillText, findPlaceholders, isoWeek, renameIn, report, resolve, shiftDate, type FillContext } from '../src/shared/placeholders';

const ctx: FillContext = {
  now: new Date(2026, 11, 31, 9, 5), dateFormat: 'dd/MM/yyyy', language: 'en',
  values: [
    { name: 'vat_number', value: 'IT 0123 & <co>', ask: false },
    { name: 'address', value: 'Via Roma 1\n20100 Milano', ask: false },
    { name: 'empty', value: '', ask: false },
    { name: 'recipient', value: 'Ada', ask: true },
  ],
};

test('dates, formats, offsets and languages', () => {
  assert.equal(resolve('today', ctx), '31/12/2026');
  assert.equal(resolve('today:d MMMM yyyy', ctx), '31 December 2026');
  assert.equal(resolve('today:d MMMM yyyy:it', ctx), '31 dicembre 2026');
  assert.equal(resolve('today:it', ctx), '31/12/2026');
  assert.equal(resolve('today+30', ctx), '30/01/2027');
  assert.equal(resolve('today - 1w', ctx), '24/12/2026');
  assert.equal(resolve('today+2m', ctx), '28/02/2027');
  assert.equal(resolve('today:EEEE d', ctx), 'Thursday 31');
  assert.equal(resolve("today:d 'of' MMMM", ctx), '31 of December');
  assert.equal(resolve('now', ctx), '09:05');
  assert.equal(resolve('now:HH:mm', ctx), '09:05');
  assert.equal(resolve('month:it', ctx), 'dicembre');
  assert.equal(resolve('week', ctx), '53');
  assert.equal(isoWeek(new Date(2027, 0, 4)), 1);
  assert.equal(shiftDate(new Date(2028, 1, 29), 1, 'y').getDate(), 28);
});

test('html is escaped, broken into lines and encoded in links', () => {
  assert.equal(fillHtml('<p>{{vat_number}}</p>', ctx), '<p>IT 0123 &amp; &lt;co&gt;</p>');
  assert.equal(fillHtml('<td>{{ address }}</td>', ctx), '<td>Via Roma 1<br>20100 Milano</td>');
  assert.equal(fillHtml('<a href="https://x.test/?v={{vat_number}}">a</a>', ctx), '<a href="https://x.test/?v=IT%200123%20%26%20%3Cco%3E">a</a>');
  assert.equal(fillHtml('<a href="https://x.test/%7B%7Brecipient%7D%7D">a</a>', ctx), '<a href="https://x.test/Ada">a</a>');
  assert.equal(fillHtml('<p>{{unknown}}</p>', ctx), '<p>{{unknown}}</p>');
  assert.equal(fillHtml('<!--[if mso]><p>{{today}}</p><![endif]-->', ctx), '<!--[if mso]><p>{{today}}</p><![endif]-->');
});

test('headers stay on one line', () => {
  assert.equal(fillText('Sent to {{address}} on {{today}}', ctx), 'Sent to Via Roma 1 20100 Milano on 31/12/2026');
});

test('missing and asked values are reported', () => {
  const names = findPlaceholders('{{today}} {{empty}} {{recipient}}', '<p>{{nope:x}} {{vat_number}}</p>');
  const r = report(names, ctx);
  assert.deepEqual(r.missing, ['empty', 'nope']);
  assert.deepEqual(r.ask.map((v) => v.name), ['recipient']);
  assert.equal(fillText('{{recipient}} {{nope}}', { ...ctx, answers: { recipient: 'Bo', nope: 'ok' } }), 'Bo ok');
});

test('renaming keeps formats and leaves other names alone', () => {
  assert.equal(renameIn('{{vat}} {{ vat }} {{vat_number}}', 'vat', 'tax_id'), '{{tax_id}} {{tax_id}} {{vat_number}}');
});
