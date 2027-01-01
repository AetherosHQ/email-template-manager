// The ten templates a person can start from. Everything here is invented.
// Outlook for Windows draws with Word's engine: tables with widths, solid colours, and a font on every cell.
// The rules for narrow windows, photos and dark mode are in components/index.ts.
import autumn from './autumn.png';
import winter from './winter.png';

export interface Example { name: string; about: string; subject: string; body: string }

const ARIAL = 'Arial, Helvetica, sans-serif';
const GEORGIA = 'Georgia, serif';
const VERDANA = 'Verdana, Geneva, sans-serif';
const TREBUCHET = "'Trebuchet MS', Helvetica, sans-serif";

interface Look { font?: string; size?: number; color?: string; bold?: boolean; align?: 'center' | 'right'; line?: number }
const look = (l: Look) => `font-family: ${l.font ?? ARIAL}; font-size: ${l.size ?? 11}pt; color: ${l.color ?? '#222222'};${l.bold ? ' font-weight: bold;' : ''}${l.align ? ` text-align: ${l.align};` : ''} line-height: ${l.line ?? 1.5};`;
const p = (text: string, l: Look = {}, after = 12) => `<p style="margin: 0 0 ${after}px; ${look(l)}">${text}</p>`;

interface Cell extends Look { w?: number; pad?: string; fill?: string; edge?: string; span?: number; top?: boolean; cls?: string }
const td = (inner: string, c: Cell = {}) => `<td${c.cls ? ` class="etm-${c.cls}"` : ''}${c.w ? ` width="${c.w}"` : ''}${c.span ? ` colspan="${c.span}"` : ''}${c.fill ? ` bgcolor="${c.fill}"` : ''}${c.align ? ` align="${c.align}"` : ''} valign="${c.top === false ? 'middle' : 'top'}" style="${c.w ? `width: ${c.w}px; ` : ''}padding: ${c.pad ?? '0'};${c.fill ? ` background-color: ${c.fill};` : ''}${c.edge ? ` ${c.edge};` : ''} ${look(c)}">${inner || '&nbsp;'}</td>`;
const tr = (...cells: string[]) => `<tr>${cells.join('')}</tr>`;
const table = (w: number, ...rows: string[]) => `<table class="etm-wide" width="${w}" cellspacing="0" cellpadding="0" border="0" style="width: ${w}px; border-collapse: collapse;"><tbody>${rows.join('')}</tbody></table>`;
const gap = (h = 16) => `<p style="margin: 0; font-family: ${ARIAL}; font-size: ${Math.round(h * 0.6)}pt; line-height: 1;">&nbsp;</p>`;
const button = (text: string, fill: string, l: Look = {}) => `<table cellspacing="0" cellpadding="0" border="0"${l.align ? ` align="${l.align}"` : ''} style="border-collapse: collapse;"><tbody>${tr(td(`<a href="https://example.com" style="color: ${l.color ?? '#ffffff'}; text-decoration: none;">${text}</a>`, { fill, pad: '11px 24px', bold: true, color: '#ffffff', ...l, align: 'center' }))}</tbody></table>`;
const photo = (src: string, alt: string) => `<img src="${src}" alt="${alt}" width="600" border="0" style="display: block; width: 600px; max-width: 100%; height: auto;">`;
const line = (color: string, side = 'bottom', w = 1) => `border-${side}: ${w}px solid ${color}`;

const invoice = (): string => {
  const ink = '#12355b';
  const head = (t: string, w: number, align?: 'right') => td(t, { w, align, pad: '9px 12px', edge: line(ink, 'bottom', 2), color: ink, bold: true, size: 10 });
  const row = (what: string, n: string, price: string, sum: string) => tr(...[what, n, price, sum].map((t, i) => td(t, { pad: '10px 12px', edge: line('#d5dde6'), align: i ? 'right' : undefined, size: 10 })));
  const total = (t: string, v: string, strong = false) => tr(td('', { span: 2 }), td(t, { align: 'right', pad: '7px 12px', bold: strong, size: strong ? 12 : 10, color: ink }), td(v, { align: 'right', pad: '7px 12px', bold: strong, size: strong ? 12 : 10, color: ink, ...(strong ? { edge: line(ink, 'top', 2) } : {}) }));
  return table(600, tr(td('{{company_name}}<br><span style="font-size: 9pt; font-weight: normal; color: #5b6b7c;">VAT {{vat_number}}</span>', { w: 340, bold: true, size: 13, color: ink }), td('Invoice {{invoice_number}}<br><span style="font-size: 9pt; color: #5b6b7c;">{{today}}</span>', { w: 260, align: 'right', size: 13, color: ink })))
    + gap() + p('Dear {{recipient_name}},') + p('here is the invoice for the work completed this month. Payment is due by <strong>{{today+30}}</strong>.', {}, 18)
    + table(600, tr(head('Description', 300), head('Quantity', 90, 'right'), head('Price', 100, 'right'), head('Amount', 110, 'right')), row('Design', '3 days', '€ 400.00', '€ 1,200.00'), row('Development', '5 days', '€ 450.00', '€ 2,250.00'), row('Hosting, one year', '1', '€ 180.00', '€ 180.00'), total('Subtotal', '€ 3,630.00'), total('VAT 22%', '€ 798.60'), total('Total', '€ 4,428.60', true))
    + gap() + p('Bank transfer to {{bank_account}}, with the invoice number as the reference.') + p('Kind regards,<br>{{sender_name}}', {}, 0);
};

const reminder = (): string => {
  const pair = (a: string, b: string, strong = false) => tr(td(a, { w: 180, pad: '8px 16px', fill: '#fff6e5', color: '#6b4a00', size: 10 }), td(b, { w: 380, pad: '8px 16px', fill: '#fff6e5', bold: strong }));
  return p('Dear {{recipient_name}},') + p('our records show that the invoice below is still open. It may have crossed with your payment, in which case please ignore this message.', {}, 18)
    + table(560, tr(td('Payment open', { span: 2, pad: '12px 16px', fill: '#f2a900', bold: true, size: 12, color: '#2b1d00' })), pair('Invoice', '{{invoice_number}}'), pair('Amount', '€ {{amount}}', true), pair('Due date', '{{due_date}}'), pair('Bank account', '{{bank_account}}'))
    + gap() + p('Could you arrange the transfer by <strong>{{today+7}}</strong>? If something about the invoice is not right, reply to this message and we will look at it together.') + p('Kind regards,<br>{{sender_name}}<br>{{company_name}}', {}, 0);
};

const quote = (): string => {
  const green = '#1f5c4a';
  const option = (name: string, price: string, items: string[], main: boolean) => td(p(name, { bold: true, size: 12, color: green }, 4) + p(price, { font: GEORGIA, size: 22, color: '#1c2b26', line: 1.2 }, 10) + items.map((t, i) => p(t, { size: 10, color: '#46554f' }, i === items.length - 1 ? 0 : 5)).join(''), { w: 280, pad: '20px', cls: 'stack', edge: `border: ${main ? 2 : 1}px solid ${main ? '#3f8a72' : '#c9d8d1'}` });
  return p('A proposal for {{client_company}}', { font: GEORGIA, size: 22, color: green, line: 1.25 }, 6) + p('{{today:d MMMM yyyy}}, valid until {{today+30:d MMMM yyyy}}', { size: 9.5, color: '#6a7771' }, 20)
    + p('Dear {{recipient_name}},') + p('thank you for the conversation. You asked for a new website that your team can keep up to date alone. We suggest one of these two ways to get there.', {}, 18)
    + table(580, tr(option('Essential', '€ 4,800', ['Up to 8 pages', 'Editing course for 2 people', 'Ready in 5 weeks'], false), td('', { w: 20, cls: 'gap' }), option('Complete', '€ 7,900', ['Up to 20 pages, 2 languages', 'Texts and photographs', 'Ready in 8 weeks'], true)))
    + gap() + p('Half is due at the start and half on delivery. Prices exclude VAT.') + p('To go ahead, reply with the option you prefer and we will send the agreement.') + p('Kind regards,<br>{{sender_name}}<br>{{company_name}}', {}, 0);
};

const notes = (): string => {
  const head = (t: string, w: number) => td(t, { w, pad: '8px 10px', edge: line('#3b3b98', 'bottom', 2), bold: true, size: 10, color: '#3b3b98' });
  const task = (a: string, b: string, c: string) => tr(...[a, b, c].map((t) => td(t, { pad: '9px 10px', edge: line('#dcdcec'), size: 10.5 })));
  const h = (t: string) => p(t, { bold: true, size: 13, color: '#3b3b98' }, 6);
  const li = (t: string) => `<li style="${look({})}">${t}</li>`;
  return p('Meeting of {{today:d MMMM yyyy}}', { bold: true, size: 17, color: '#1d1d3d', line: 1.3 }, 4) + p('Present: {{participants}}', { size: 10, color: '#66667f' }, 20)
    + h('Decisions') + `<ul style="margin: 0 0 18px; padding-left: 24px;">${li('The first version goes to five customers before everyone else.')}${li('The price stays the same until the summer.')}${li('Support answers in one working day.')}</ul>`
    + h('Next steps') + table(600, tr(head('What', 320), head('Who', 140), head('By', 140)), task('Choose the five customers', 'Anna', '{{today+3}}'), task('Prepare the guide', 'Marco', '{{today+7}}'), task('Book the review', 'Linh', '{{today+14}}'))
    + gap() + p('The next meeting is on {{next_meeting}}. If I missed something, reply to everyone and I will correct it.') + p('{{sender_name}}', {}, 0);
};

const update = (): string => {
  const bar = (name: string, done: number, state: string, color: string) => { const w = Math.round(done * 2.4); return tr(td(name, { w: 190, pad: '11px 0', edge: line('#e3e3e3'), bold: true, size: 10.5 }), td(`<table width="240" cellspacing="0" cellpadding="0" border="0" style="width: 240px; border-collapse: collapse;"><tbody>${tr(td('', { w, fill: color, size: 6, line: 1 }), ...(done < 100 ? [td('', { w: 240 - w, fill: '#e6e6e6', size: 6, line: 1 })] : []))}</tbody></table>`, { w: 260, pad: '15px 0 11px', edge: line('#e3e3e3') }), td(state, { w: 150, pad: '11px 0', edge: line('#e3e3e3'), align: 'right', size: 10, color })); };
  return table(600, tr(td('{{project_name}}', { w: 400, pad: '16px 0', edge: line('#111111', 'top', 4), bold: true, size: 18, color: '#111111' }), td('Week {{week}}', { w: 200, pad: '16px 0', edge: line('#111111', 'top', 4), align: 'right', size: 18, color: '#767676' })))
    + p('The project is on track for {{delivery_date}}. The texts are the only part that needs attention.', { size: 12 }, 16)
    + table(600, bar('Design', 100, 'Finished', '#1a7f4b'), bar('Development', 65, 'On track', '#0b62c4'), bar('Texts', 30, 'One week late', '#c43d0b'))
    + gap() + p('<strong>Done this week:</strong> the booking page works on phones and the payment test passed.', {}, 8) + p('<strong>Coming next:</strong> search, and the first visit with real customers.', {}, 8) + p('<strong>What we need from you:</strong> the product descriptions by {{today+5:EEEE d MMMM}}.', {}, 18) + p('{{sender_name}}', {}, 0);
};

const newsletter = (): string => {
  const brick = '#b5452c';
  const story = (title: string, text: string) => td(p(title, { font: GEORGIA, size: 14, color: '#2a1a14', line: 1.3 }, 6) + p(text, { size: 10, color: '#574740' }, 8) + p(`<a href="https://example.com" style="color: ${brick};">Read more</a>`, { size: 10 }, 0), { w: 260, cls: 'stack' });
  return table(600, tr(td('{{company_name}}', { pad: '0 0 12px', font: GEORGIA, size: 13, color: '#2a1a14' }), td('{{month}} {{year}}', { pad: '0 0 12px', align: 'right', size: 10, color: '#8a766d', top: false })), tr(td(photo(autumn, 'Autumn hills'), { span: 2 })),
    tr(td(p('A new season in the workshop', { font: GEORGIA, size: 24, color: '#2a1a14', line: 1.2 }, 10) + p('We moved to a larger space, welcomed two new colleagues and finished the project we told you about in spring. Here is what comes next.', { color: '#574740' }, 18) + button('See the new workshop', brick), { span: 2, pad: '26px 30px 28px', fill: '#fbf1ea' })))
    + gap(24) + table(600, tr(td('', { w: 30 }), story('Open day on Saturday', 'Come and see how we work, from 10:00 to 16:00. Coffee is on us.'), td('', { w: 20, cls: 'gap' }), story('Three tips for the cold months', 'Small checks that take ten minutes and avoid a repair in January.'), td('', { w: 30 })))
    + gap(24) + table(600, tr(td('You receive this message because you are a customer of {{company_name}}. Reply with "stop" and we will not write again.', { pad: '14px 30px', edge: line('#eadbd2', 'top'), size: 8.5, color: '#8a766d' })));
};

const welcome = (): string => {
  const step = (n: string, title: string, text: string) => tr(td(n, { w: 48, pad: '12px 0', align: 'center', color: '#0a7c86', bold: true, size: 20, font: TREBUCHET, edge: line('#ffffff', 'bottom', 4) }), td(p(title, { font: TREBUCHET, bold: true, size: 11.5, color: '#063f45' }, 2) + p(text, { font: TREBUCHET, size: 10.5, color: '#37565a' }, 0), { w: 512, pad: '12px 18px', fill: '#e8f5f6', edge: line('#ffffff', 'bottom', 4) }));
  const t = { font: TREBUCHET };
  return p('Welcome, {{recipient_name}}', { ...t, bold: true, size: 22, color: '#0a7c86', line: 1.25 }, 12) + p('we are glad to start working with you. This is what happens in the first two weeks.', t, 18)
    + table(560, step('1', 'A call to get to know each other', 'Thirty minutes, by {{today+3}}. We agree on goals and dates.'), step('2', 'Access for your team', 'Send us the names and addresses, and everyone receives an invitation.'), step('3', 'The first result', 'By {{today+14}} you have something real to try and to comment on.'))
    + gap() + p('Your contact is <strong>{{sender_name}}</strong>, at {{phone}}. Call for anything, also for small questions.', t) + p('See you soon,<br>{{company_name}}', t, 0);
};

const event = (): string => {
  const f = { font: VERDANA };
  const fact = (a: string, b: string, w: number) => td(p(a, { ...f, size: 8.5, color: '#8b5a00' }, 3) + p(b, { ...f, bold: true, size: 10.5, color: '#231942' }, 0), { w, pad: '16px 20px', fill: '#ffd166' });
  return table(600, tr(td(p('You are invited', { ...f, size: 10, color: '#ffd166' }, 14) + p('An evening<br>about good work', { ...f, bold: true, size: 26, color: '#ffffff', line: 1.2 }, 16) + p('Three short talks, a visit to the studio and time to meet the people you usually only write to.', { ...f, size: 10.5, color: '#d9d2ec', line: 1.6 }, 0), { span: 3, pad: '38px 40px 36px', fill: '#231942' })), tr(fact('When', '{{event_date}}', 220), fact('Time', '18:30', 130), fact('Where', '{{event_place}}', 250)))
    + gap(22) + p('Dear {{recipient_name}},', { ...f, size: 10.5 }) + p('we would like to have you with us. Places are limited to 40, so please confirm by <strong>{{reply_by}}</strong>.', { ...f, size: 10.5 }, 18) + button('Confirm my place', '#231942', f) + gap(18) + p('{{sender_name}}<br>{{company_name}}', { ...f, size: 10.5 }, 0);
};

const greetings = (): string => {
  const g: Look = { font: GEORGIA, align: 'center', color: '#dfe7f2' };
  return table(600, tr(td(photo(winter, 'Winter night'), {})),
    tr(td(p('Season\u2019s greetings', { ...g, size: 28, color: '#ffffff', line: 1.2 }, 14) + p('Dear {{recipient_name}},', { ...g, size: 12.5 }, 10) + p('thank you for the trust and the good company in {{year}}. We wish you quiet days, and a new year with room for the things that matter to you.', { ...g, size: 12.5, line: 1.6 }, 22) + p('{{sender_name}}<br>and everyone at {{company_name}}', { ...g, size: 11, color: '#a9bbd3' }, 0), { pad: '30px 70px 40px', fill: '#14284b', align: 'center' })));
};

const closed = (): string => {
  const box = (a: string, b: string, fill: string, color: string) => td(p(a, { size: 10, color }, 4) + p(b, { bold: true, size: 17, color, line: 1.3 }, 0), { w: 270, pad: '20px 22px', fill, cls: 'stack' });
  return p('Our office will be closed', { bold: true, size: 20, color: '#7a1f3d', line: 1.3 }, 14) + p('Dear customers,') + p('we are taking a short break. Orders that reach us before we close leave on the same day.', {}, 18)
    + table(560, tr(box('Closed from', '{{closed_from}}', '#7a1f3d', '#ffffff'), td('', { w: 20, cls: 'gap' }), box('Back on', '{{back_on}}', '#f6e3e9', '#7a1f3d')))
    + gap() + p('For urgent matters call {{emergency_phone}}. We answer all other messages, in the order they arrive, when we are back.') + p('Thank you for your patience,<br>{{company_name}}', {}, 0);
};

export const EXAMPLES: Example[] = [
  { name: 'Invoice', about: 'Items, VAT and total', subject: 'Invoice {{invoice_number}} from {{company_name}}', body: invoice() },
  { name: 'Newsletter', about: 'Picture, main story, two articles', subject: 'News from {{company_name}}, {{month}} {{year}}', body: newsletter() },
  { name: 'Event invitation', about: 'Date, place and a reply button', subject: 'You are invited: {{event_date}}', body: event() },
  { name: 'Quote', about: 'Two options side by side', subject: 'Our proposal for {{client_company}}', body: quote() },
  { name: 'Project update', about: 'Progress bars and next steps', subject: '{{project_name}}: week {{week}}', body: update() },
  { name: 'Season\u2019s greetings', about: 'Picture and a short wish', subject: 'Season\u2019s greetings from {{company_name}}', body: greetings() },
  { name: 'Welcome', about: 'Three first steps for a new client', subject: 'Welcome to {{company_name}}', body: welcome() },
  { name: 'Payment reminder', about: 'Friendly, with the invoice details', subject: 'Reminder: invoice {{invoice_number}}', body: reminder() },
  { name: 'Meeting notes', about: 'Decisions and who does what', subject: 'Notes from our meeting of {{today}}', body: notes() },
  { name: 'Office closed', about: 'Closing and return dates', subject: 'We are closed from {{closed_from}}', body: closed() },
];
