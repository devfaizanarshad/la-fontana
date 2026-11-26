// Customer emails through Resend's REST API (no SDK needed).
// Env: RESEND_API_KEY, EMAIL_FROM (e.g. "La Fontana <orders@your-domain.co.uk>"), optional EMAIL_REPLY_TO,
//      optional SITE_URL (public address of the site, e.g. https://lafontana.co.uk).
// Images (assets/email/*.jpg): with SITE_URL they are linked from the website; without it (local dev) they are
// embedded in the email itself. Without RESEND_API_KEY nothing is sent. Email problems never block an order.
const fs = require('fs');
const path = require('path');

const PHONE = '07719 663 540';
const PHONE_LINK = 'tel:+447719663540';
const ADDRESS = '53a High Street, Thames Ditton KT7 0SF';
const MAP_LINK = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('La Fontana, ' + ADDRESS);
const HOURS = 'Thursday to Saturday, 5pm to 9pm';
const PHOTO_IDS = new Set(['bianca', 'bruschetta', 'bufalina', 'calabrese', 'calzone', 'capricciosa', 'fontana', 'ghiotta', 'golosa', 'margherita', 'napoletana', 'prosciutto-funghi', 'quattro-formaggi', 'salamino', 'vegetariana']);
const IMAGE_DIR = path.join(__dirname, '..', '..', 'assets', 'email');

// Theme (matches the website)
const C = { page: '#f8f1e4', card: '#fffaf1', forest: '#063c2b', forestDark: '#062d21', orange: '#c65739', ink: '#18231d', muted: '#6b7069', line: '#e9dfcc', mint: '#e8f1ec' };
const SERIF = "'Playfair Display',Georgia,'Times New Roman',serif";
const SANS = "'DM Sans',Arial,Helvetica,sans-serif";

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const GBP = pence => `£${(pence / 100).toFixed(2)}`;
const london = options => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', ...options });
const timeFmt = london({ hour: '2-digit', minute: '2-digit', hour12: false });
const dateFmt = london({ weekday: 'long', day: 'numeric', month: 'long' });

function describeLine(l) {
  const bits = [];
  if (l.toppings?.length) bits.push('extra ' + l.toppings.map(t => (t.qty > 1 ? `${t.name} x${t.qty}` : t.name)).join(', '));
  if (l.removed_ingredients?.length) bits.push('no ' + l.removed_ingredients.join(', '));
  return bits.join('; ');
}

// Public reference shown to customers (falls back to the running number until migration 005 has been run).
const orderRef = o => o.reference || `#${o.number}`;

// Wording and progress for each kind of message. steps: [label, done?]
function wording(kind, order, first, when) {
  const ref = orderRef(order);
  const pay = order.status === 'paid' ? 'Paid online' : 'Pay when you collect';
  const steps = (a, b, c, done) => [[a, done >= 1], [b, done >= 2], [c, done >= 3]];
  return {
    received: {
      subject: `Order ${ref} confirmed for ${when}`, eyebrow: `Order ${ref}`, head: 'Grazie! Your order is in.',
      intro: `Hi ${first}, we've got your order and your collection time is booked. We'll email you again the moment it's ready.`,
      pre: `Collection ${when}. We'll email you when it's ready.`, steps: steps('Order received', 'In the oven', 'Ready to collect', 1), pay
    },
    request: {
      subject: `We've received your request for ${when}`, eyebrow: `Request ${ref}`, head: 'We received your request.',
      intro: `Hi ${first}, that time was already fully booked, so we've passed your request to the kitchen. We'll call you shortly to confirm it or offer the nearest time.`,
      pre: `We'll call you to confirm your collection time.`, steps: steps('Request sent', 'We call you', 'Time confirmed', 1), pay, pending: true
    },
    confirmed: {
      subject: `Your time is confirmed: ${when}`, eyebrow: `Order ${ref}`, head: 'Good news, your time is confirmed.',
      intro: `Hi ${first}, the kitchen has confirmed your collection time. We'll email you again the moment your order is ready.`,
      pre: `Collection ${when} is confirmed.`, steps: steps('Order confirmed', 'In the oven', 'Ready to collect', 1), pay
    },
    moved: {
      subject: `New collection time for your order: ${when}`, eyebrow: `Order ${ref}`, head: 'Your collection time has changed.',
      intro: `Hi ${first}, we've moved your order to a new collection time. Please check the details below. If it doesn't suit you, just give us a call.`,
      pre: `Your new collection time is ${when}.`, steps: steps('Order confirmed', 'In the oven', 'Ready to collect', 1), pay, moved: true
    },
    ready: {
      subject: `Your order ${ref} is ready to collect`, eyebrow: `Order ${ref}`, head: 'Your order is ready!',
      intro: `Hi ${first}, your order is fresh out of the oven and waiting for you. Come and collect it while it's hot.`,
      pre: `Fresh out of the oven and waiting for you at ${ADDRESS}.`, steps: steps('Order received', 'In the oven', 'Ready to collect', 3), pay, ready: true
    },
    cancelled: {
      subject: `Order ${ref} has been cancelled`, eyebrow: `Order ${ref}`, head: "We're sorry, we couldn't take this order.",
      intro: `Hi ${first}, unfortunately we had to cancel order ${ref}. Please give us a call and we'll happily find you another time.`,
      pre: `Please call us on ${PHONE} and we'll find you another time.`, steps: null, pay: '', cancelled: true
    }
  }[kind];
}

// Builds { subject, html, text, images }. `img(name)` turns an image name into the address used in the email.
function compose(kind, order, img) {
  const first = String(order.customer_name || '').trim().split(/\s+/)[0] || 'there';
  const at = new Date(order.collection_time);
  const time = timeFmt.format(at), date = dateFmt.format(at), when = `${date} at ${time}`;
  const t = wording(kind, order, first, when);
  if (!t) return null;
  const lines = order.items || [];
  const banner = img('banner');

  const logo = (color, lineColor) => `
    <table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto">
      <tr><td align="center" style="font:700 30px/1 ${SERIF};letter-spacing:-1px;color:${color}">LA FONTANA</td></tr>
      <tr><td align="center" style="padding-top:7px">
        <table role="presentation" cellpadding="0" cellspacing="0" align="center"><tr>
          <td width="26" style="border-top:1px solid ${lineColor};font-size:0;line-height:0">&nbsp;</td>
          <td style="padding:0 10px;font:500 10px/1 ${SANS};letter-spacing:3.2px;color:${color};white-space:nowrap">ITALIAN TAKEAWAY</td>
          <td width="26" style="border-top:1px solid ${lineColor};font-size:0;line-height:0">&nbsp;</td>
        </tr></table>
      </td></tr>
      <tr><td align="center" style="padding-top:9px">
        <table role="presentation" cellpadding="0" cellspacing="0" align="center"><tr>
          <td width="19" height="5" bgcolor="#118b51" style="font-size:0;line-height:0">&nbsp;</td><td width="19" height="5" bgcolor="#ffffff" style="font-size:0;line-height:0">&nbsp;</td><td width="19" height="5" bgcolor="#d72f27" style="font-size:0;line-height:0">&nbsp;</td>
        </tr></table>
      </td></tr>
    </table>`;

  const progress = !t.steps ? '' : `
    <tr><td class="px" style="padding:6px 44px 0">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        ${t.steps.map(([label, done], i) => `
        <td width="33%" valign="top" style="padding:${i === 0 ? '0 4px 0 0' : i === 2 ? '0 0 0 4px' : '0 2px'}">
          <div style="height:6px;border-radius:6px;background:${done ? C.forest : C.line};font-size:0;line-height:0">&nbsp;</div>
          <div class="step" style="padding-top:9px;font:${done ? 700 : 500} 13px/1.3 ${SANS};color:${done ? C.forest : '#9aa097'}">${done ? '&#10003;&nbsp;' : ''}${esc(label)}</div>
        </td>`).join('')}
      </tr></table>
    </td></tr>`;

  const collection = t.cancelled ? '' : `
    <tr><td class="px" style="padding:24px 44px 0">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.forest}" style="background:${C.forest};border-radius:18px">
        <tr><td class="card" style="padding:24px 26px 6px">
          <div style="font:700 11px/1 ${SANS};letter-spacing:2.4px;color:#9fd0b6">${t.pending ? 'REQUESTED COLLECTION TIME' : t.ready ? 'READY NOW &middot; YOUR SLOT WAS' : t.moved ? 'YOUR NEW COLLECTION TIME' : 'YOUR COLLECTION TIME'}</div>
          <div class="time" style="padding-top:10px;font:700 46px/1 ${SERIF};color:#ffffff;letter-spacing:-1px">${esc(time)}</div>
          <div style="padding-top:8px;font:500 17px/1.3 ${SANS};color:#e4f1ea">${esc(date)}</div>
        </td></tr>
        <tr><td class="card" style="padding:14px 26px 24px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #2b5c49"><tr>
            <td style="padding-top:16px;font:400 14px/1.5 ${SANS};color:#cfe3d8">Collect from<br><strong style="color:#ffffff;font-weight:700">La Fontana</strong>, ${esc(ADDRESS)}</td>
          </tr><tr>
            <td style="padding-top:14px"><a href="${MAP_LINK}" style="display:inline-block;background:${C.card};color:${C.forest};font:700 15px/1 ${SANS};text-decoration:none;padding:13px 22px;border-radius:12px">Get directions &rarr;</a></td>
          </tr></table>
        </td></tr>
      </table>
    </td></tr>`;

  const pill = (text, bg, color) => `<span style="display:inline-block;margin:6px 6px 0 0;padding:4px 10px;border-radius:99px;background:${bg};color:${color};font:700 12px/1.3 ${SANS}">${esc(text)}</span>`;
  const itemRows = lines.map((l, i) => {
    const photo = PHOTO_IDS.has(l.menu_item_id) ? img(l.menu_item_id) : null;
    const thumb = photo
      ? `<img src="${photo}" width="56" height="56" alt="" style="display:block;width:56px;height:56px;border-radius:50%">`
      : `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td width="56" height="56" align="center" valign="middle" bgcolor="${C.mint}" style="width:56px;height:56px;border-radius:50%;background:${C.mint};font:700 22px/1 ${SERIF};color:${C.forest}">${esc(String(l.item_name || '?').trim().charAt(0).toUpperCase())}</td></tr></table>`;
    const pills = [
      ...(l.toppings || []).map(tp => pill(`+ ${tp.name}${tp.qty > 1 ? ` x${tp.qty}` : ''}`, '#e3f2e9', '#0b5840')),
      ...(l.removed_ingredients || []).map(r => pill(`No ${r}`, '#fbe3dc', '#9a3a22'))
    ].join('');
    return `
        <tr>
          <td width="56" valign="top" style="padding:14px 0;${i ? `border-top:1px solid ${C.line}` : ''}">${thumb}</td>
          <td valign="top" style="padding:14px 10px 14px 14px;${i ? `border-top:1px solid ${C.line}` : ''}">
            <div style="font:700 16px/1.35 ${SANS};color:${C.ink}"><span style="color:${C.orange}">${esc(l.quantity)}&times;</span>&nbsp;${esc(l.item_name)}</div>
            ${pills ? `<div>${pills}</div>` : ''}
          </td>
          <td valign="top" align="right" style="padding:14px 0;white-space:nowrap;font:700 16px/1.35 ${SANS};color:${C.ink};${i ? `border-top:1px solid ${C.line}` : ''}">${GBP(l.unit_price_pence * l.quantity)}</td>
        </tr>`;
  }).join('');

  const itemsBlock = !lines.length || t.cancelled ? '' : `
    <tr><td class="px" style="padding:30px 44px 0">
      <div style="font:700 22px/1.2 ${SERIF};color:${C.forest}">Your order</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px">${itemRows}</table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:2px solid ${C.forest}"><tr>
        <td style="padding:16px 0 0;font:700 18px/1.2 ${SANS};color:${C.ink}">Total${t.pay ? `<div style="padding-top:8px"><span style="display:inline-block;padding:5px 12px;border-radius:99px;background:#fdecd0;color:#8a5a0b;font:700 12px/1.3 ${SANS}">${esc(t.pay)}</span></div>` : ''}</td>
        <td align="right" valign="top" style="padding:14px 0 0;font:700 26px/1.2 ${SERIF};color:${C.forest}">${GBP(order.total_pence)}</td>
      </tr></table>
      ${order.notes ? `<div style="margin-top:18px;padding:12px 14px;border-left:4px solid ${C.orange};background:#fdf3e4;border-radius:0 10px 10px 0;font:400 14px/1.5 ${SANS};color:${C.ink}"><strong>Your note:</strong> ${esc(order.notes)}</div>` : ''}
    </td></tr>`;

  const help = `
    <tr><td class="px" style="padding:30px 44px 38px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.mint}" style="background:${C.mint};border-radius:16px"><tr>
        <td class="card" style="padding:20px 22px">
          <div style="font:700 17px/1.3 ${SERIF};color:${C.forest}">${t.cancelled ? "Let's find you another time" : 'Need to change something?'}</div>
          <div style="padding-top:5px;font:400 14px/1.5 ${SANS};color:${C.muted}">${t.cancelled ? 'Call us and we will sort it out straight away.' : 'Running late or want to add something? Just give us a call.'}</div>
          <div style="padding-top:14px"><a href="${PHONE_LINK}" style="display:inline-block;background:${C.forest};color:#ffffff;font:700 15px/1 ${SANS};text-decoration:none;padding:13px 22px;border-radius:12px">Call ${PHONE}</a></div>
        </td>
      </tr></table>
    </td></tr>`;

  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only">
<title>${esc(t.subject)}</title>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700&family=Playfair+Display:wght@700&display=swap" rel="stylesheet">
<style>
  body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}
  img{border:0;outline:none;text-decoration:none}
  a{color:${C.forest}}
  @media only screen and (max-width:520px){
    .outer{padding:0!important}
    .wrap{border-radius:0!important;border:0!important}
    .px{padding-left:20px!important;padding-right:20px!important}
    .card{padding-left:20px!important;padding-right:20px!important}
    .head{font-size:27px!important}
    .time{font-size:42px!important}
    .step{font-size:12px!important}
  }
</style></head>
<body style="margin:0;padding:0;background:${C.page}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(t.pre)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.page}" style="background:${C.page}"><tr><td class="outer" align="center" style="padding:36px 16px">
  <table role="presentation" class="wrap" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.card}" style="max-width:680px;background:${C.card};border:1px solid #eadfca;border-radius:22px;overflow:hidden">
    <tr><td align="center" style="padding:30px 20px 24px">${logo(C.forest, '#648475')}</td></tr>
    ${banner ? `<tr><td style="font-size:0;line-height:0"><img src="${banner}" width="680" alt="La Fontana Italian Takeaway, Thames Ditton" style="display:block;width:100%;height:auto"></td></tr>` : ''}
    <tr><td class="px" style="padding:34px 44px 22px">
      <div style="font:700 12px/1 ${SANS};letter-spacing:2.6px;color:${C.orange};text-transform:uppercase">${esc(t.eyebrow)}</div>
      <div class="head" style="padding-top:12px;font:700 36px/1.15 ${SERIF};letter-spacing:-.6px;color:${C.forestDark}">${esc(t.head)}</div>
      <div style="padding-top:14px;font:400 17px/1.6 ${SANS};color:#3d463f">${esc(t.intro)}</div>
    </td></tr>
    ${progress}
    ${collection}
    ${itemsBlock}
    ${help}
    <tr><td align="center" bgcolor="${C.forestDark}" style="background:${C.forestDark};padding:34px 24px 32px">
      ${logo('#f9f2e5', '#5f8372')}
      <div style="padding-top:20px;font:400 14px/1.7 ${SANS};color:#bcd3c6">${esc(ADDRESS)}<br>${esc(HOURS)} &middot; Collection only<br><a href="${PHONE_LINK}" style="color:#ffffff;font-weight:700;text-decoration:none">${PHONE}</a></div>
      <div style="padding-top:18px;font:400 12px/1.6 ${SANS};color:#86a595">You're receiving this email because you placed an order with La Fontana.</div>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;

  const text = [t.head, '', t.intro, '', `Order reference: ${orderRef(order)}`, '',
    ...(t.cancelled ? [] : [`${t.pending ? 'Requested collection' : 'Collection'}: ${when}`, `Where: La Fontana, ${ADDRESS}`, `Directions: ${MAP_LINK}`, '']),
    ...(t.cancelled ? [] : lines.map(l => `${l.quantity} x ${l.item_name}${describeLine(l) ? ` (${describeLine(l)})` : ''}  ${GBP(l.unit_price_pence * l.quantity)}`)),
    ...(t.cancelled || !lines.length ? [] : [`Total: ${GBP(order.total_pence)}${t.pay ? ` (${t.pay.toLowerCase()})` : ''}`, '']),
    ...(order.notes && !t.cancelled ? [`Your note: ${order.notes}`, ''] : []),
    `Questions? Call ${PHONE}.`, `La Fontana Italian Takeaway, ${ADDRESS}. ${HOURS}.`].join('\n');
  return { subject: t.subject, html, text };
}

// Image addresses: public URLs when SITE_URL is set, otherwise the files are embedded in the email (cid:).
function imageSource() {
  const site = String(process.env.SITE_URL || '').replace(/\/+$/, '');
  const attachments = new Map();
  const img = name => {
    if (site) return `${site}/assets/email/${name}.jpg`;
    if (!attachments.has(name)) {
      try {
        attachments.set(name, { filename: `${name}.jpg`, content: fs.readFileSync(path.join(IMAGE_DIR, `${name}.jpg`)).toString('base64'), content_type: 'image/jpeg', content_id: `lf-${name}` });
      } catch (_) { attachments.set(name, null); }   // file missing: the template falls back to no image
    }
    return attachments.get(name) ? `cid:lf-${name}` : null;
  };
  return { img, attachments: () => [...attachments.values()].filter(Boolean) };
}

async function post(payload) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000)
  });
  if (res.ok) return true;
  console.error('Resend error', res.status, await res.text().catch(() => ''));
  return false;
}

// Build and send one message. If the version with embedded images is refused, send again without them.
async function sendComposed(to, kind, order) {
  const from = process.env.EMAIL_FROM;
  if (!process.env.RESEND_API_KEY || !from) { console.info('Email skipped (RESEND_API_KEY / EMAIL_FROM not set):', kind); return false; }
  const base = { from, to: [to], ...(process.env.EMAIL_REPLY_TO ? { reply_to: process.env.EMAIL_REPLY_TO } : {}) };
  try {
    const source = imageSource();
    const mail = compose(kind, order, source.img);
    if (!mail) return false;
    const files = source.attachments();
    if (await post({ ...base, ...mail, ...(files.length ? { attachments: files } : {}) })) return true;
    if (!files.length) return false;
    const plain = compose(kind, order, () => null);
    return await post({ ...base, ...plain });
  } catch (error) {
    console.error('Email failed:', error.message);
    return false;
  }
}

// Load an order and email its customer. Never throws; returns false when nothing was sent (no email address, no key, or a failure).
async function sendOrderEmail(db, orderId, kind) {
  try {
    const { data: order, error } = await db.from('orders').select('id,number,reference,customer_name,customer_email,collection_time,notes,status,total_pence').eq('id', orderId).single();
    if (error || !order?.customer_email) return false;
    const { data: items } = await db.from('order_items').select('menu_item_id,item_name,unit_price_pence,quantity,removed_ingredients,toppings').eq('order_id', orderId);
    return await sendComposed(order.customer_email, kind, { ...order, items: items || [] });
  } catch (error) {
    console.error('Order email failed:', error.message);
    return false;
  }
}

module.exports = { sendOrderEmail, compose };
