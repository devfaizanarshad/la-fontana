// POST /api/order — validates a basket, prices it on the server and stores a pending order.
// Payment (Stripe) is added in the next step; until then orders stay "pending_payment".
const crypto = require('crypto');
const { sendOrderEmail } = require('./_lib/email');
const { ipLimited, orderLimited } = require('./_lib/spam');
const { getDb, getCapacity, getPaused, getBookedCounts, getHolds, slotLoad, isOfferedSlot } = require('./_lib/db');

const fail = (res, code, error) => res.status(code).json({ error });
// Public order reference: LF-XXXX-XXXX, random, no look-alike characters (no 0/O, 1/I/L).
const REF_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const makeReference = () => { const c = () => Array.from({ length: 4 }, () => REF_CHARS[crypto.randomInt(REF_CHARS.length)]).join(''); return `LF-${c()}-${c()}`; };
const clean = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return fail(res, 405, 'Method not allowed');
  const db = getDb();
  if (!db) return fail(res, 503, 'Database not configured');

  if (ipLimited(req)) return fail(res, 429, 'Too many orders from this connection. Please wait a few minutes, or call 07719 663 540.');
  if (await getPaused(db)) return fail(res, 423, "We aren't taking online orders right now. Please call 07719 663 540.");

  const body = typeof req.body === 'string' ? safeParse(req.body) : req.body;
  if (!body || typeof body !== 'object') return fail(res, 400, 'Invalid request');

  // Honeypot: real customers never see this field. Pretend it worked so bots do not adapt, but save nothing.
  if (clean(body.hp, 100)) return res.status(201).json({ orderId: null, number: 0, reference: makeReference(), total: 0, requested: false });

  const name = clean(body.customer?.name, 80);
  const phone = clean(body.customer?.phone, 25);
  const email = clean(body.customer?.email, 120);
  const notes = clean(body.notes, 300);
  if (name.length < 2) return fail(res, 400, 'Please enter your name');
  if (!/^[+\d][\d\s()-]{6,}$/.test(phone)) return fail(res, 400, 'Please enter a valid phone number');
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(res, 400, 'Please enter a valid email');
  if (await orderLimited(db)) return fail(res, 429, 'We are very busy right now. Please try again in a few minutes, or call 07719 663 540.');
  if (!isOfferedSlot(body.collectionTime)) return fail(res, 400, 'Please choose one of the available collection times');
  const slotTime = new Date(body.collectionTime);
  // Full slot: the customer may still ask for it (requestSlot) and the owner decides; otherwise refuse.
  const [capacity, counts, holds] = await Promise.all([getCapacity(db), getBookedCounts(db, slotTime, slotTime), getHolds(db, slotTime, slotTime)]);
  const hold = holds.get(slotTime.toISOString());
  if (hold?.blocked) return fail(res, 409, 'That time is not available. Please choose another.');   // closed by staff: no orders, no requests
  const slotFull = slotLoad(counts.get(slotTime.toISOString()), hold, capacity) >= capacity;
  if (slotFull && body.requestSlot !== true) return fail(res, 409, 'That time has just been taken. Please choose another or send a request.');
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 30) return fail(res, 400, 'Your basket is empty');

  const [menu, tops] = await Promise.all([
    db.from('menu_items').select('id,name,price_pence,ingredients,available,category').eq('archived', false),
    db.from('toppings').select('name,price_pence,available').eq('archived', false)
  ]);
  if (menu.error || tops.error) { console.error(menu.error || tops.error); return fail(res, 500, 'Could not load menu'); }
  const menuById = new Map(menu.data.map(m => [m.id, m]));
  const toppingByName = new Map(tops.data.map(t => [t.name, t]));

  const lines = [];
  let total = 0;
  for (const item of body.items) {
    const dish = menuById.get(item?.id);
    if (!dish || !dish.available) return fail(res, 400, 'An item in your basket is no longer available');
    const qty = item.qty;
    if (!Number.isInteger(qty) || qty < 1 || qty > 30) return fail(res, 400, 'Invalid quantity');

    const removed = [...new Set(Array.isArray(item.removedIngredients) ? item.removedIngredients : [])];
    if (!removed.every(r => dish.ingredients.includes(r))) return fail(res, 400, 'Invalid ingredient selection');
    const wanted = Array.isArray(item.toppings) ? item.toppings : [];
    if (dish.category !== 'pizza' && (wanted.length || removed.length)) return fail(res, 400, 'Only pizzas can be customised');

    const chosen = [];
    let unit = dish.price_pence;
    for (const t of wanted) {
      const topping = toppingByName.get(t?.name);
      if (!topping || !topping.available || ![1, 2].includes(t.qty)) return fail(res, 400, 'Invalid topping selection');
      chosen.push({ name: topping.name, qty: t.qty, price_pence: topping.price_pence });
      unit += topping.price_pence * t.qty;
    }
    total += unit * qty;
    lines.push({ menu_item_id: dish.id, item_name: dish.name, unit_price_pence: unit, quantity: qty, removed_ingredients: removed, toppings: chosen });
  }

  const row = {
    customer_name: name, customer_phone: phone, customer_email: email || null,
    collection_time: new Date(body.collectionTime).toISOString(), notes: notes || null,
    status: slotFull ? 'requested' : 'pending_payment', total_pence: total
  };
  let order;
  for (let attempt = 0; attempt < 5; attempt++) {
    order = await db.from('orders').insert({ ...row, reference: makeReference() }).select('id,number,reference').single();
    if (order.error?.code === '23505') continue;                                           // reference already used: draw another
    if (order.error && /reference/.test(order.error.message || '')) {                      // migration 005 not run yet: fall back to the running number
      console.warn('orders.reference missing: run db/migration-005-order-reference.sql');
      order = await db.from('orders').insert(row).select('id,number').single();
    }
    break;
  }
  if (order.error) { console.error(order.error); return fail(res, 500, 'Could not create order'); }

  const items = await db.from('order_items').insert(lines.map(l => ({ ...l, order_id: order.data.id })));
  if (items.error) {
    console.error(items.error);
    await db.from('orders').delete().eq('id', order.data.id);
    return fail(res, 500, 'Could not save order items');
  }
  const emailed = email ? await sendOrderEmail(db, order.data.id, slotFull ? 'request' : 'received') : false;
  res.status(201).json({ orderId: order.data.id, number: order.data.number, reference: order.data.reference || `#${order.data.number}`, total: total / 100, requested: slotFull, emailed });
};

function safeParse(text) { try { return JSON.parse(text); } catch { return null; } }
