// Checkout page: order summary, collection-time picker (with full slots), and order submission.
const GBP = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
const $ = sel => document.querySelector(sel);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };

let items = [];
let days = [];
let activeDay = 0;
let selected = null;   // { time, label, full, dayLabel }

function loadItems() {
  try {
    const raw = JSON.parse(localStorage.getItem('la_fontana_checkout') || '[]');
    return Array.isArray(raw) ? raw.filter(i => i && typeof i.id === 'string' && Number.isInteger(i.qty) && i.qty > 0 && typeof i.unit === 'number') : [];
  } catch (_) { return []; }
}

const isPizza = i => (i.category || 'pizza') === 'pizza';
const saveItems = () => { try { localStorage.setItem('la_fontana_checkout', JSON.stringify(items)); } catch (_) {} };

function renderSummary() {
  const box = $('#co-items');
  box.replaceChildren();
  let total = 0;
  // Pizzas first, then drinks and sides.
  for (const item of [...items].sort((a, b) => (isPizza(a) ? 0 : 1) - (isPizza(b) ? 0 : 1))) {
    const row = el('div', 'co-line');
    const info = el('div');
    info.append(el('strong', '', `${item.qty} × ${item.name}`));
    if (item.toppings?.length) info.append(el('small', '', `Extras: ${item.toppings.map(t => `${t.name} x${t.qty}`).join(', ')}`));
    if (item.removed?.length) info.append(el('small', '', `Without: ${item.removed.join(', ')}`));
    row.append(info, el('span', 'p', GBP.format(item.unit * item.qty)));
    box.append(row);
    total += item.unit * item.qty;
  }
  $('#co-total').textContent = GBP.format(total);
  renderExtras();
}

// Quiet add-on: a collapsed "+ Add a drink or side" under the order. Pizzas stay the focus.
let extras = [];
async function loadExtras() {
  try {
    const res = await fetch('/api/menu', { headers: { Accept: 'application/json' } });
    if (!res.ok) return;
    extras = ((await res.json()).items || []).filter(i => i.category && i.category !== 'pizza' && i.available !== false);
  } catch (_) { return; }
  $('#co-extras').hidden = !extras.length;
  renderExtras();
}
function renderExtras() {
  const list = $('#co-extras-list');
  if (!list || !extras.length) return;
  list.replaceChildren();
  for (const x of extras) {
    const line = items.find(i => i.id === x.id);
    const row = el('div', 'co-x');
    row.append(el('span', 'co-x-name', x.name), el('span', 'co-x-price', GBP.format(x.price)));
    const change = delta => {
      if (line) { line.qty = Math.max(0, Math.min(30, line.qty + delta)); if (!line.qty) items = items.filter(i => i !== line); }
      else if (delta > 0) items.push({ id: x.id, name: x.name, category: x.category, qty: 1, unit: x.price, removed: [], toppings: [] });
      saveItems(); renderSummary();
    };
    if (line) {
      const step = el('span', 'co-x-step');
      const minus = el('button', '', '−'); minus.type = 'button'; minus.setAttribute('aria-label', `Remove one ${x.name}`); minus.addEventListener('click', () => change(-1));
      const plus = el('button', '', '+'); plus.type = 'button'; plus.setAttribute('aria-label', `Add one more ${x.name}`); plus.addEventListener('click', () => change(1));
      step.append(minus, el('output', '', String(line.qty)), plus);
      row.append(step);
    } else {
      const add = el('button', 'co-x-add', 'Add'); add.type = 'button'; add.setAttribute('aria-label', `Add ${x.name}`); add.addEventListener('click', () => change(1));
      row.append(add);
    }
    list.append(row);
  }
}

function renderDays() {
  const wrap = $('#co-days');
  wrap.replaceChildren();
  days.forEach((day, index) => {
    const free = day.slots.filter(s => !s.full).length;
    const b = el('button', 'co-day');
    b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(index === activeDay));
    b.append(document.createTextNode(day.label), el('small', '', free ? `${free} times free` : day.slots.every(s => s.blocked) ? 'Unavailable' : 'Fully booked'));
    b.addEventListener('click', () => { activeDay = index; renderDays(); renderSlots(); });
    wrap.append(b);
  });
}

function renderSlots() {
  const wrap = $('#co-slots');
  wrap.replaceChildren();
  const day = days[activeDay];
  if (!day) return;
  for (const slot of day.slots) {
    const b = el('button', `co-slot${slot.full ? ' is-full' : ''}${slot.blocked ? ' is-blocked' : ''}`);
    b.type = 'button';
    if (slot.blocked) b.disabled = true;   // closed by the restaurant: cannot be booked or requested
    b.append(document.createTextNode(slot.label), el('small', '', slot.blocked ? 'Unavailable' : slot.full ? 'FULL · ask' : ''));
    b.setAttribute('aria-pressed', String(selected?.time === slot.time));
    b.setAttribute('aria-label', `${day.label} at ${slot.label}${slot.full ? ', fully booked, you can send a request' : ''}`);
    b.addEventListener('click', () => choose(slot, day));
    wrap.append(b);
  }
}

function choose(slot, day) {
  selected = { time: slot.time, label: slot.label, full: slot.full, dayLabel: day.label };
  renderSlots();
  $('#co-request').hidden = !slot.full;
  const when = $('#co-when');
  when.textContent = `${slot.full ? 'Requested' : 'Collection'}: ${day.label}, ${slot.label}`;
  when.classList.add('set');
  $('#co-submit').textContent = slot.full ? 'Send request for this time' : 'Place order';
  showError('');
}

function showError(message) {
  const e = $('#co-error');
  e.textContent = message; e.hidden = !message;
}

let week = 0, maxWeek = 0, weekLabel = '', weekRange = '';

function renderWeekBar() {
  const bar = $('#co-weeks');
  bar.replaceChildren();
  const nav = (text, label, target, disabled) => {
    const b = el('button', 'co-week-btn', text); b.type = 'button'; b.setAttribute('aria-label', label); b.disabled = disabled;
    b.addEventListener('click', () => loadSlots(target));
    return b;
  };
  const mid = el('div', 'co-week-label');
  mid.append(el('strong', '', weekLabel), el('span', '', weekRange));
  bar.append(nav('‹', 'Previous week', week - 1, week <= 0), mid, nav('›', 'Next week', week + 1, week >= maxWeek));
}

// Loads one calendar week of slots. With auto, skips ahead to the first week that has any times left.
async function loadSlots(target = week, { auto = false } = {}) {
  const state = $('#co-slots-state');
  try {
    let data;
    for (let w = target; ; w++) {
      const res = await fetch(`/api/slots?week=${w}`, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error();
      data = await res.json();
      if (data.paused || data.days.length || !auto || w >= data.maxWeek) break;
    }
    if (data.paused) { state.hidden = false; state.textContent = "We aren't taking online orders right now. Please call 07719 663 540."; $('#co-submit').disabled = true; return; }
    week = data.week; maxWeek = data.maxWeek; weekLabel = data.label || ''; weekRange = data.range || '';
    days = data.days || [];
    renderWeekBar();
    $('#co-legend').hidden = !days.length;
    state.hidden = days.length > 0;
    if (!days.length) { state.textContent = week >= maxWeek ? 'No collection times are available. Please call 07719 663 540.' : 'No collection times left this week. Try the next week.'; }

    // Keep a choice made in another week; refresh it if it is in this week (it may have just filled up).
    if (selected) {
      const day = days.find(d => d.slots.some(sl => sl.time === selected.time));
      const slot = day?.slots.find(sl => sl.time === selected.time);
      if (slot?.blocked) selected = null;   // the restaurant just closed this time
      else if (slot && slot.full !== selected.full) choose(slot, day);
    }
    if (!selected) {
      // Pre-select the earliest free time so ordering is one tap; the customer can change it.
      const day = days.find(d => d.slots.some(sl => !sl.full));
      if (day) choose(day.slots.find(sl => !sl.full), day);
    }
    const inWeek = selected ? days.findIndex(d => d.slots.some(sl => sl.time === selected.time)) : -1;
    activeDay = inWeek >= 0 ? inWeek : Math.max(0, days.findIndex(d => d.slots.some(sl => !sl.full)));
    renderDays(); renderSlots();
  } catch (_) {
    state.hidden = false;
    state.textContent = 'Could not load collection times. Please refresh, or call 07719 663 540.';
  }
}

function validate(form) {
  let ok = true;
  const name = form.elements.name, phone = form.elements.phone, email = form.elements.email;
  for (const f of [name, phone, email]) f.classList.remove('invalid');
  if (name.value.trim().length < 2) { name.classList.add('invalid'); ok = false; }
  if (!/^[+\d][\d\s()-]{6,}$/.test(phone.value.trim())) { phone.classList.add('invalid'); ok = false; }
  if (email.value.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.value.trim())) { email.classList.add('invalid'); ok = false; }
  if (!ok) { showError('Please check the highlighted details.'); form.querySelector('.invalid')?.focus(); }
  else if (!selected) { showError('Please choose a collection time.'); $('#h-time').scrollIntoView({ behavior: 'smooth', block: 'center' }); ok = false; }
  return ok;
}

async function submit(event) {
  event.preventDefault();
  const form = event.currentTarget, button = $('#co-submit');
  showError('');
  if (!validate(form)) return;
  const payload = {
    customer: { name: form.elements.name.value, phone: form.elements.phone.value, email: form.elements.email.value },
    collectionTime: selected.time, requestSlot: selected.full, notes: form.elements.notes.value, hp: form.elements.website.value,
    items: items.map(i => ({ id: i.id, qty: i.qty, removedIngredients: i.removed || [], toppings: i.toppings || [] }))
  };
  const label = button.textContent;
  button.disabled = true; button.textContent = 'Sending…';
  try {
    const res = await fetch('/api/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 409) await loadSlots();   // someone just took it: refresh availability
      throw new Error(data.error || 'Could not place your order');
    }
    try {
      localStorage.removeItem('la_fontana_demo_cart'); localStorage.removeItem('la_fontana_checkout');
      // Remember contact details on this device so the next order is faster.
      localStorage.setItem('la_fontana_customer', JSON.stringify({ name: payload.customer.name, phone: payload.customer.phone, email: payload.customer.email }));
    } catch (_) {}
    $('#co-form').hidden = true;
    $('.co-lead').hidden = true;
    $('#co-done-title').textContent = data.requested ? `Request ${data.reference} sent` : `Order ${data.reference} received`;
    $('#co-done-text').textContent = data.requested
      ? `${selected.dayLabel} at ${selected.label} is fully booked, so we've passed your request to the restaurant. We'll call you on ${payload.customer.phone} to confirm or suggest the nearest time. Total ${GBP.format(data.total)}, payable on collection.`
      : `Thank you! Collection ${selected.dayLabel} at ${selected.label}. Total ${GBP.format(data.total)}, payable on collection. ${data.emailed ? `We've emailed your confirmation to ${payload.customer.email.trim()}.` : "We'll confirm by phone if we need anything."}`;
    $('#co-done').hidden = false;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (error) {
    showError(error.message);
    button.disabled = false; button.textContent = label;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  items = loadItems();
  if (!items.length) { $('#co-empty').hidden = false; return; }
  $('#co-form').hidden = false;
  try {
    const saved = JSON.parse(localStorage.getItem('la_fontana_customer') || 'null');
    if (saved) for (const key of ['name', 'phone', 'email']) if (typeof saved[key] === 'string') $('#co-form').elements[key].value = saved[key];
  } catch (_) {}
  renderSummary();
  loadSlots(0, { auto: true });
  loadExtras();
  $('#co-form').addEventListener('submit', submit);
});
