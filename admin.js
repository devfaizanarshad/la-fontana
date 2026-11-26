// La Fontana kitchen & owner screen: live ticket wall, sold-out toggles, ordering controls.
const $ = sel => document.querySelector(sel);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const icon = name => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'ico'); const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', `#${name}`); s.append(u); return s; };
const GBP = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
const TOKEN_KEY = 'la_fontana_staff_token';
const dayFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short' });
const clockFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hour12: false });
const dateKeyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' });   // YYYY-MM-DD
const dayLabelFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short' });

let token = null;
let orders = [];
let clockOffset = 0;            // server time minus device time, so "late" is judged correctly
let seen = null;                // ids already shown, to detect new orders
let fresh = new Set();          // ids to flash
let soundOn = true;
let audio = null;
let pollTimer = null;
let view = 'orders';

try { token = localStorage.getItem(TOKEN_KEY); } catch (_) {}

async function api(path, options = {}) {
  const res = await fetch(`/api/${path}`, {
    method: options.body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  if (res.status === 401) { signOut(); throw new Error('signed out'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

/* ---------- Sign in / out ---------- */
async function signIn(event) {
  event.preventDefault();
  const error = $('#login-error'), button = event.submitter;
  error.hidden = true; button.disabled = true;
  try {
    const res = await fetch('/api/admin-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: $('#password').value }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not sign in');
    token = data.token;
    try { localStorage.setItem(TOKEN_KEY, token); } catch (_) {}
    $('#password').value = '';
    start();
  } catch (e) { error.textContent = e.message; error.hidden = false; }
  button.disabled = false;
}
function signOut() {
  flushPending();
  token = null; clearInterval(pollTimer);
  try { localStorage.removeItem(TOKEN_KEY); } catch (_) {}
  $('#app').hidden = true; $('#login').hidden = false;
  document.title = 'La Fontana — Kitchen';
}

/* ---------- Sound: on by default, unlocked by the first tap anywhere ---------- */
// Browsers only allow sound after a tap, so the first tap on the page (signing in, Done, anything) switches it on.
let soundUnlocked = false, justUnlocked = false;
function ding() {
  if (!soundOn || !audio) return;
  const play = (freq, at) => {
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = 'sine'; o.frequency.value = freq; o.connect(g); g.connect(audio.destination);
    const t = audio.currentTime + at;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.35, t + .02); g.gain.exponentialRampToValueAtTime(.001, t + .7);
    o.start(t); o.stop(t + .75);
  };
  play(880, 0); play(1175, .22); play(880, .6); play(1175, .82);
}
function unlockSound() {
  if (soundUnlocked) return;
  try { audio = new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); soundUnlocked = true; justUnlocked = true; setTimeout(() => { justUnlocked = false; }, 600); } catch (_) {}
  updateSoundBtn();
}
function toggleSound() {
  if (justUnlocked) { justUnlocked = false; ding(); return; }   // this tap just switched sound on: play the bell so they hear it works
  soundOn = !soundOn;
  if (soundOn) ding();
  updateSoundBtn();
}
function updateSoundBtn() {
  const b = $('#sound-btn');
  const live = soundUnlocked && soundOn;
  b.classList.toggle('wake', !soundUnlocked);
  b.setAttribute('aria-pressed', String(live));
  b.setAttribute('aria-label', !soundUnlocked ? 'Tap to turn on sound' : live ? 'Sound on. Tap to mute' : 'Muted. Tap to turn sound on');
  b.replaceChildren(icon(live || !soundUnlocked ? 'i-bell' : 'i-bell-off'), el('span', '', !soundUnlocked ? 'Tap to turn on sound' : live ? '' : 'Muted'));
}

/* ---------- Orders: one list in time order, one tap per order ---------- */
const STAGE = {
  pending_payment: 'new', paid: 'new', requested: 'req',
  accepted: 'new', preparing: 'new', ready: 'new', collected: 'done', cancelled: 'done'
};
const isActive = o => STAGE[o.status] !== 'done';
const MOVABLE = ['requested', 'pending_payment', 'paid', 'accepted'];
const UNDO_MS = 5000;
const nowMs = () => Date.now() + clockOffset;
const pending = new Map();      // id -> { status, previous, timer }: changes waiting out the undo window
let lastSig = '';
let menuFor = null;             // order id whose extra options (change time / cancel) are showing
let showDone = false;

const londonDate = iso => dateKeyFmt.format(new Date(iso));
const todayKey = () => dateKeyFmt.format(new Date(nowMs()));

function dueInfo(order) {
  const when = new Date(order.time);
  const mins = Math.round((when.getTime() - nowMs()) / 60000);
  const info = { clock: clockFmt.format(when), pill: '', tone: '' };
  if (!isActive(order) || londonDate(order.time) > todayKey()) return info;
  const late = -mins;
  if (late > 2) { info.pill = `${late >= 1440 ? `${Math.floor(late / 1440)}d` : late >= 60 ? `${Math.floor(late / 60)}h` : `${late}m`} late`; info.tone = 'late'; }
  else if (mins <= 0) { info.pill = 'Due now'; info.tone = 'soon'; }
  else if (mins <= 15) { info.pill = `in ${mins}m`; info.tone = 'soon'; }
  else if (mins < 60) info.pill = `in ${mins}m`;
  else info.pill = `in ${Math.floor(mins / 60)}h ${mins % 60}m`;
  return info;
}

// Change status at once on screen, save after the undo window. Customer emails only go out once it is saved.
function setStatus(order, status) {
  const p = pending.get(order.id);
  const previous = p ? p.previous : order.status;
  if (p) clearTimeout(p.timer);
  order.status = status;
  menuFor = null;
  const entry = { status, previous, timer: setTimeout(() => commit(order.id), UNDO_MS) };
  pending.set(order.id, entry);
  render();
  const what = status === 'collected' ? 'done' : status === 'cancelled' ? 'cancelled' : previous === 'requested' ? 'approved' : 'back on the list';
  toast(`#${order.number} ${order.name}: ${what}`, () => {
    clearTimeout(entry.timer); pending.delete(order.id);
    order.status = previous; render();
  });
}
function commit(id) {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  const order = orders.find(o => o.id === id);
  return api('admin-order', { body: { id, status: p.status } }).catch(e => {
    if (order) { order.status = p.previous; render(); }
    flash(`Could not update order${order ? ` #${order.number}` : ''}: ${e.message}`);
  });
}
// Save anything still waiting if the page is closed or hidden.
function flushPending() {
  for (const [id, p] of pending) {
    clearTimeout(p.timer); pending.delete(id);
    fetch('/api/admin-order', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ id, status: p.status }) }).catch(() => {});
  }
}

function toast(text, undo) {
  const t = $('#toast');
  $('#toast-text').textContent = text;
  t.hidden = false;
  toast.undo = undo;
  t.classList.remove('run'); void t.offsetWidth; t.classList.add('run');
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; toast.undo = null; }, UNDO_MS);
}

const sortItems = items => [...items].sort((a, b) => (a.category === 'pizza' ? 0 : 1) - (b.category === 'pizza' ? 0 : 1));
const summary = o => sortItems(o.items).map(i => `${i.qty} ${i.name}`).join(', ');
const byTime = (a, b) => new Date(a.time) - new Date(b.time);

function mods(item) {
  if (!item.removed.length && !item.toppings.length) return null;
  const m = el('span', 'mods');
  item.removed.forEach(r => m.append(el('span', 'mod no', `No ${r.toLowerCase()}`)));
  item.toppings.forEach(x => m.append(el('span', 'mod add', `+ ${x.name}${x.qty > 1 ? ` ×${x.qty}` : ''}`)));
  return m;
}

// Pizzas one per line, big. Drinks and sides together on one quiet line.
function itemList(order) {
  const ul = el('ul', 'tk-items');
  const extras = [];
  for (const i of order.items) {
    if (i.category !== 'pizza') { extras.push(i); continue; }
    const li = el('li', 'tk-p');
    li.append(el('span', 'q', String(i.qty)), el('span', 'n', i.name));
    const m = mods(i); if (m) li.append(m);
    ul.append(li);
  }
  if (extras.length) {
    const li = el('li', 'tk-x');
    li.append(el('span', 'q', '+'), el('span', 'n', extras.map(i => `${i.qty} ${i.name}`).join(' · ')));
    ul.append(li);
  }
  return ul;
}

function btn(label, cls, onClick, iconName) {
  const b = el('button', cls); b.type = 'button';
  if (iconName) b.append(icon(iconName));
  b.append(el('span', '', label));
  b.addEventListener('click', onClick);
  return b;
}

function ticket(o) {
  const req = STAGE[o.status] === 'req', d = dueInfo(o);
  const t = el('article', `tk${req ? ' req' : ''}${d.tone === 'late' ? ' late' : ''}${fresh.has(o.id) ? ' fresh' : ''}`);

  const head = el('div', 'tk-head');
  head.append(el('span', 'tk-time', d.clock));
  if (d.pill) head.append(el('span', `pill ${d.tone}`, d.pill));
  head.append(el('span', 'tk-num', `#${o.number}`));
  t.append(head);
  if (req) t.append(el('div', 'tk-req', 'Slot was full. Customer asks for this time.'));
  t.append(itemList(o));
  if (o.notes) { const n = el('div', 'tk-note'); n.append(icon('i-note'), el('span', '', o.notes)); t.append(n); }

  const who = el('div', 'tk-who');
  const call = el('a', 'tk-phone'); call.href = `tel:${o.phone.replace(/[^\d+]/g, '')}`;
  call.append(icon('i-phone'), el('span', '', o.phone));
  who.append(el('span', 'tk-name', o.name), call, el('span', 'tk-total', GBP.format(o.total)));
  t.append(who);

  if (menuFor === o.id) {
    const opts = el('div', 'tk-opts');
    if (MOVABLE.includes(o.status)) opts.append(btn(req ? 'Offer another time' : 'Change time', 'sbtn', () => { menuFor = null; render(); openMove(o); }));
    opts.append(btn(req ? 'Decline' : 'Cancel order', 'sbtn danger', () => setStatus(o, 'cancelled')));
    t.append(opts);
  }

  const foot = el('div', 'tk-foot');
  foot.append(req ? btn('Approve', 'go approve', () => setStatus(o, 'pending_payment'), 'i-check')
                  : btn('Done', 'go', () => setStatus(o, 'collected'), 'i-check'));
  const more = el('button', `more${menuFor === o.id ? ' on' : ''}`); more.type = 'button';
  more.setAttribute('aria-label', menuFor === o.id ? 'Hide options' : `More options for order ${o.number}`);
  more.append(icon(menuFor === o.id ? 'i-x' : 'i-more'));
  more.addEventListener('click', () => { menuFor = menuFor === o.id ? null : o.id; render(); });
  foot.append(more);
  t.append(foot);
  return t;
}

function doneRow(o) {
  const r = el('div', `mini${o.status === 'cancelled' ? ' cancelled' : ''}`);
  const mid = el('span', 'mini-mid');
  mid.append(el('b', '', `${clockFmt.format(new Date(o.time))} · #${o.number} ${o.name}`), el('span', '', summary(o)));
  r.append(mid, el('span', `mini-st${o.status === 'cancelled' ? ' x' : ''}`, o.status === 'cancelled' ? 'Cancelled' : 'Done'));
  r.append(btn('Put back', 'sbtn', () => setStatus(o, 'pending_payment')));
  return r;
}

function render() {
  const today = todayKey();
  const active = orders.filter(isActive).sort((a, b) => (STAGE[a.status] === 'req' ? 0 : 1) - (STAGE[b.status] === 'req' ? 0 : 1) || byTime(a, b));

  // Pizzas still to make today (and anything overdue).
  const tally = new Map(); let total = 0;
  for (const o of active) if (londonDate(o.time) <= today && STAGE[o.status] !== 'req') for (const i of o.items) if (i.category === 'pizza') { total += i.qty; tally.set(i.name, (tally.get(i.name) || 0) + i.qty); }
  const t = $('#tally'); t.hidden = !total;
  if (total) {
    t.replaceChildren(el('span', 'tally-h', `${total} pizza${total === 1 ? '' : 's'} to make`));
    [...tally].sort((a, b) => b[1] - a[1]).forEach(([name, q]) => { const c = el('span', 'tally-c'); c.append(el('b', '', String(q)), el('span', '', name)); t.append(c); });
  }

  // Today first (with anything overdue), then later days under their own heading.
  const groups = new Map();
  for (const o of active) { const k = londonDate(o.time) <= today ? today : londonDate(o.time); (groups.get(k) || groups.set(k, []).get(k)).push(o); }
  const list = $('#list'), parts = [];
  if (!active.length) {
    const e = el('div', 'empty'); e.append(icon('i-pizza'), el('h3', '', 'No orders right now'), el('p', '', 'New orders appear here with a bell.'));
    parts.push(e);
  }
  for (const k of [...groups.keys()].sort()) {
    const g = groups.get(k);
    if (k !== today || groups.size > 1) parts.push(el('h2', 'day-div', `${k === today ? 'Today' : dayLabelFmt.format(new Date(`${k}T12:00:00Z`))} · ${g.length}`));
    const grid = el('div', 'grid'); g.forEach(o => grid.append(ticket(o))); parts.push(grid);
  }
  list.replaceChildren(...parts);

  // Finished today: tucked away at the bottom, for the odd mistake.
  const done = orders.filter(o => !isActive(o) && londonDate(o.time) === today).sort((a, b) => byTime(b, a));
  $('#donebox').hidden = !done.length;
  if (done.length) {
    const takings = done.filter(o => o.status === 'collected').reduce((s, o) => s + o.total, 0);
    const tg = $('#done-toggle');
    tg.replaceChildren(icon('i-check'), el('span', '', `${done.length} done today · ${GBP.format(takings)}`), icon('i-chev'));
    tg.setAttribute('aria-expanded', String(showDone));
    const dl = $('#done-list'); dl.hidden = !showDone;
    dl.replaceChildren(...(showDone ? done.map(doneRow) : []));
  }

  const waiting = active.length;
  const badge = $('#tab-count'); badge.textContent = waiting; badge.hidden = !waiting;
  document.title = waiting ? `(${waiting}) La Fontana — Kitchen` : 'La Fontana — Kitchen';
}

function tickClock() { const c = $('#clock'); if (c) c.textContent = clockFmt.format(new Date(nowMs())); }

function flash(message) {
  const a = $('#alert'); a.textContent = message; a.hidden = false;
  clearTimeout(flash.t); flash.t = setTimeout(() => { a.hidden = true; }, 12000);
}

async function loadOrders() {
  try {
    const data = await api('admin-orders');
    clockOffset = new Date(data.now).getTime() - Date.now();
    orders = data.orders;
    for (const o of orders) { const p = pending.get(o.id); if (p) o.status = p.status; }   // keep changes still in their undo window
    const waiting = orders.filter(o => ['new', 'req'].includes(STAGE[o.status]));
    fresh = new Set();
    if (seen) {
      const added = waiting.filter(o => !seen.has(o.id));
      added.forEach(o => fresh.add(o.id));
      if (added.length) {
        const first = added[0];
        const when = `${dayFmt.format(new Date(first.time))} ${clockFmt.format(new Date(first.time))}`;
        flash(first.status === 'requested' ? `Time request from ${first.name} for ${when}` : `New order ${first.ref} from ${first.name} for ${when}${added.length > 1 ? ` (+${added.length - 1} more)` : ''}`);
        ding();
      }
    }
    seen = new Set(orders.map(o => o.id));
    // Only redraw when something changed (or the minute ticked), so the screen never flickers or jumps.
    const sig = JSON.stringify(orders) + Math.floor(nowMs() / 60000);
    if (sig !== lastSig || fresh.size) { lastSig = sig; render(); }
    setLive(true);
  } catch (e) { if (e.message !== 'signed out') setLive(false); }
}
function setLive(ok) {
  // The header "Live" badge was removed; nothing to update.
}

/* ---------- Menu: sold out, prices, add & remove ---------- */
let menu = { items: [], toppings: [] };
let editing = null;   // { kind, entry } — entry null when adding

async function loadMenu() { menu = await api('admin-menu'); renderMenu(); }

function menuTile(kind, entry) {
  const isPizza = kind === 'item' && entry.category === 'pizza';
  const tile = el('div', 'tile' + (entry.available ? '' : ' off'));
  const main = el('button', 'tile-main'); main.type = 'button';
  if (isPizza) { const img = el('img'); img.src = 'assets/' + entry.id + '.webp'; img.alt = ''; img.onerror = () => img.remove(); main.append(img); }
  else tile.classList.add('tile-text');
  const state = el('span', 'state', entry.available ? 'ON SALE' : 'SOLD OUT');
  main.append(state, el('b', '', entry.name), el('span', '', GBP.format(entry.price_pence / 100)));
  const describe = () => main.setAttribute('aria-label', entry.name + (entry.available ? ', on sale. Tap to mark sold out' : ', sold out. Tap to put back on sale'));
  describe();
  main.addEventListener('click', async () => {
    const set = on => { entry.available = on; tile.classList.toggle('off', !on); state.textContent = on ? 'ON SALE' : 'SOLD OUT'; describe(); };
    set(!entry.available);
    try { await api('admin-menu', { body: { action: 'toggle', kind, key: entry.id, available: entry.available } }); }
    catch (e) { set(!entry.available); flash(e.message); }
  });
  const edit = el('button', 'tile-edit'); edit.type = 'button'; edit.setAttribute('aria-label', 'Edit ' + entry.name); edit.append(icon('i-edit'));
  edit.addEventListener('click', () => openEditor(kind, entry));
  tile.append(main, edit);
  return tile;
}
function renderMenu() {
  $('#tiles-pizza').replaceChildren(...menu.items.filter(i => i.category === 'pizza').map(i => menuTile('item', i)));
  const extras = menu.items.filter(i => i.category !== 'pizza');
  $('#tiles-extra').replaceChildren(...(extras.length ? extras.map(i => menuTile('item', i)) : [el('p', 'group-empty', 'No drinks or sides yet. Add one and it appears on the website straight away.')]));
  $('#tiles-topping').replaceChildren(...(menu.toppings.length ? menu.toppings.map(t => menuTile('topping', t)) : [el('p', 'group-empty', 'No extra toppings yet.')]));
}
function openEditor(kind, entry) {
  editing = { kind, entry };
  const form = $('#edit-form'); form.reset();
  $('#edit-error').hidden = true;
  $('#edit-title').textContent = entry ? 'Edit ' + entry.name : kind === 'topping' ? 'New topping' : 'New drink or side';
  form.elements.name.value = entry ? entry.name : '';
  form.elements.price.value = entry ? (entry.price_pence / 100).toFixed(2) : '';
  const showCategory = kind === 'item' && !entry;
  $('#edit-category').hidden = !showCategory;
  if (showCategory) form.elements.category.value = 'drink';
  $('#edit-remove').hidden = !entry || (kind === 'item' && entry.category === 'pizza');
  $('#edit-save').textContent = entry ? 'Save changes' : 'Add to menu';
  $('#edit-dialog').showModal();
  form.elements.name.focus();
}
function editorError(message) { const e = $('#edit-error'); e.textContent = message; e.hidden = false; }
async function saveEditor(event) {
  event.preventDefault();
  const form = event.currentTarget, { kind, entry } = editing;
  const name = form.elements.name.value.trim(), price = Number(form.elements.price.value);
  if (!name) return editorError('Please enter a name.');
  if (form.elements.price.value === '' || !(price >= 0) || price > 200) return editorError('Please enter a price between £0 and £200.');
  const body = entry ? { action: 'update', kind, key: entry.id, name, price }
                     : { action: 'add', kind, name, price, category: form.elements.category.value };
  const save = $('#edit-save'); save.disabled = true;
  try { await api('admin-menu', { body }); $('#edit-dialog').close(); await loadMenu(); }
  catch (e) { editorError(e.message); }
  save.disabled = false;
}
async function removeFromMenu() {
  const { kind, entry } = editing;
  if (!entry || !confirm('Remove ' + entry.name + ' from the menu? Past orders keep it.')) return;
  try { await api('admin-menu', { body: { action: 'archive', kind, key: entry.id } }); $('#edit-dialog').close(); await loadMenu(); }
  catch (e) { editorError(e.message); }
}

/* ---------- Change an order's collection time ---------- */
const mv = { order: null, week: 0, data: null, day: 0, pick: null };
const mondayMs = key => { const d = new Date(`${key}T12:00:00Z`); return d.getTime() - ((d.getUTCDay() + 6) % 7) * 86400000; };
const weekIndex = iso => Math.max(0, Math.round((mondayMs(londonDate(iso)) - mondayMs(todayKey())) / (7 * 86400000)));
const slotWhen = iso => `${dayFmt.format(new Date(iso))} ${new Date(iso).toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short' })} at ${clockFmt.format(new Date(iso))}`;
function openMove(order) {
  mv.order = order; mv.pick = null; mv.day = 0;
  $('#mv-sub').replaceChildren(document.createTextNode(`${order.name} · ${order.ref}. Now booked for `), Object.assign(el('b'), { textContent: slotWhen(order.time) }), document.createTextNode(order.status === 'requested' ? '. Picking a time here also confirms the request.' : '. The customer is emailed the new time.'));
  $('#move-dialog').showModal();
  loadMove(weekIndex(order.time)).catch(e => { $('#move-dialog').close(); flash(e.message); });
}
async function loadMove(week) {
  mv.data = await api(`admin-slots?week=${week}`);
  mv.week = mv.data.week;
  const cur = mv.data.days.findIndex(d => d.slots.some(s => s.time === new Date(mv.order.time).toISOString()));
  mv.day = cur >= 0 ? cur : Math.max(0, mv.data.days.findIndex(d => d.slots.some(s => !s.locked)));
  renderMove();
}
function renderMove() {
  const d = mv.data, cap = d.capacity, curKey = new Date(mv.order.time).toISOString();
  $('#mv-label').textContent = d.label; $('#mv-range').textContent = d.range;
  $('#mv-prev').disabled = mv.week <= 0; $('#mv-next').disabled = mv.week >= d.maxWeek;
  const days = $('#mv-days'), grid = $('#mv-slots');
  days.replaceChildren(); grid.replaceChildren();
  d.days.forEach((day, i) => {
    const b = el('button', 'cal-day'); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(i === mv.day));
    b.append(document.createTextNode(shortDay(day.label)), el('small', '', day.label.replace(/^\w+\s+/, '')));
    b.addEventListener('click', () => { mv.day = i; renderMove(); });
    days.append(b);
  });
  const day = d.days[mv.day];
  for (const s of day?.slots || []) {
    const isCur = s.time === curKey, free = !s.locked && !s.blocked && s.orders + s.held < cap;
    const b = el('button', `mv-slot${free ? ' free' : ''}${isCur ? ' current' : ''}`); b.type = 'button';
    b.disabled = !free || isCur;
    b.setAttribute('aria-pressed', String(mv.pick === s.time));
    b.append(document.createTextNode(s.label), el('small', '', isCur ? 'Current' : s.locked ? 'Passed' : s.blocked ? 'Closed' : free ? `${cap - s.orders - s.held} free` : 'Full'));
    b.addEventListener('click', () => { mv.pick = s.time; renderMove(); });
    grid.append(b);
  }
  $('#mv-pick').textContent = mv.pick ? `New time: ${slotWhen(mv.pick)}` : 'Choose a free time.';
  $('#mv-save').disabled = !mv.pick;
  $('#mv-save').textContent = mv.order.status === 'requested' ? 'Confirm this time' : 'Move order';
}
async function saveMove() {
  const btn = $('#mv-save'); btn.disabled = true;
  try {
    const r = await api('admin-order', { body: { id: mv.order.id, collectionTime: mv.pick } });
    $('#move-dialog').close();
    await loadOrders();
    flash(`Moved to ${slotWhen(mv.pick)}.${r.emailed ? ' The customer has been emailed.' : mv.order.email ? '' : ' Call the customer to tell them (no email on file).'}`);
  } catch (e) { flash(e.message); loadMove(mv.week).catch(() => {}); }
  btn.disabled = !mv.pick;
}

/* ---------- Settings ---------- */
let settings = { capacity: 3, paused: false };
function renderSettings() {
  $('#cap-value').textContent = settings.capacity;
  $('#pause-card').classList.toggle('paused', settings.paused);
  $('#pause-title').textContent = settings.paused ? 'Online ordering is paused' : 'Online ordering is on';
  $('#pause-text').textContent = settings.paused ? 'Customers see a message asking them to call. Turn it back on when you’re ready.' : 'Customers can order from the website. Pause it if the kitchen is overloaded.';
  const b = $('#pause-btn');
  b.className = `btn ${settings.paused ? 'btn-ready' : 'btn-warn'}`;
  b.replaceChildren(icon(settings.paused ? 'i-play' : 'i-pause'), el('span', '', settings.paused ? 'Turn orders back on' : 'Pause orders'));
}
async function loadSettings() { settings = await api('admin-settings'); renderSettings(); }
async function saveSetting(change) {
  const before = { ...settings };
  Object.assign(settings, change); renderSettings();
  try { settings = await api('admin-settings', { body: change }); renderSettings(); }
  catch (e) { settings = before; renderSettings(); flash(e.message); }
}

/* ---------- Collection times: keep places for phone orders, close times ---------- */
const cal = { week: 0, data: null, day: 0, queue: Promise.resolve() };
const shortDay = label => label.replace(/^(\w{3})\w*/, '$1');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
async function loadCal(week = cal.week, opts = {}) {
  cal.data = await api(`admin-slots?week=${week}`);
  cal.week = cal.data.week;
  if (opts.pickDay || cal.day >= cal.data.days.length) cal.day = Math.max(0, cal.data.days.findIndex(d => d.slots.some(s => !s.locked)));
  renderCal();
}
function renderCal() {
  const d = cal.data;
  if (!d) return;
  const cap = d.capacity;
  $('#cal-week-label').textContent = d.label;
  $('#cal-week-range').textContent = d.range;
  $('#cal-prev').disabled = cal.week <= 0;
  $('#cal-next').disabled = cal.week >= d.maxWeek;
  const days = $('#cal-days'), rows = $('#cal-rows'), sum = $('#cal-sum');
  days.replaceChildren(); rows.replaceChildren(); sum.replaceChildren();
  $('#cal-empty').hidden = d.days.length > 0;
  $('#cal-dayblock').hidden = !d.days.length;
  d.days.forEach((day, i) => {
    const live = day.slots.filter(s => !s.locked), orders = day.slots.reduce((n, s) => n + s.orders, 0), closed = live.filter(s => s.blocked).length;
    const b = el('button', 'cal-day'); if (!live.length) b.classList.add('is-past'); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(i === cal.day));
    b.append(document.createTextNode(shortDay(day.label)), el('small', '', !live.length ? (orders ? `${plural(orders, 'order')} · over` : 'Over') : closed === live.length ? 'Closed' : orders ? plural(orders, 'order') : 'No orders yet'));
    b.addEventListener('click', () => { cal.day = i; renderCal(); });
    days.append(b);
  });
  const day = d.days[cal.day];
  if (!day) return;
  const orders = day.slots.reduce((n, s) => n + s.orders, 0);
  const held = day.slots.reduce((n, s) => n + (s.blocked ? 0 : s.held), 0);
  const live = day.slots.filter(s => !s.locked), closed = live.filter(s => s.blocked).length;
  sum.append(el('span', 'cal-chip', plural(orders, 'online order')));
  if (held) sum.append(el('span', 'cal-chip c-held', `${plural(held, 'place')} kept for you`));
  if (closed) sum.append(el('span', 'cal-chip c-closed', live.length && closed === live.length ? 'Whole day closed' : `${plural(closed, 'time')} closed`));
  $('#cal-dayblock').hidden = !live.length;
  $('#cal-dayblock').textContent = live.length && closed === live.length ? 'Reopen whole day' : 'Close whole day';

  for (const s of day.slots) {
    const free = Math.max(0, cap - s.orders - s.held);
    if (s.locked) {
      const row = el('div', 'cal-row is-past');
      const info = el('div', 'cal-info');
      const bits = [s.orders ? plural(s.orders, 'order') : 'No orders'];
      if (s.held) bits.push(`${s.held} were kept`);
      if (s.blocked) bits.push('closed');
      info.append(el('span', 'cal-status', bits.join(' · ')));
      row.append(el('div', 'cal-time', s.label), info, el('span', 'cal-over', s.passed ? 'Passed' : 'Too late to change'));
      if (s.note) row.append(el('div', 'cal-pastnote', s.note));
      rows.append(row);
      continue;
    }
    const row = el('div', `cal-row${s.blocked ? ' is-closed' : s.held ? ' has-held' : free === 0 ? ' is-full' : s.orders ? ' has-orders' : ''}`);
    const info = el('div', 'cal-info');
    if (cap <= 8) {
      const pips = el('div', 'cal-pips');
      for (let i = 0; i < cap; i++) pips.append(el('i', `pip${i < s.orders ? ' p-order' : i < s.orders + s.held ? ' p-held' : ''}`));
      info.append(pips);
    }
    const parts = [];
    if (s.blocked) { parts.push('Closed to customers'); if (s.orders) parts.push(`${plural(s.orders, 'order')} already booked`); }
    else {
      if (s.orders) parts.push(plural(s.orders, 'online order'));
      if (s.held) parts.push(`${s.held} kept for you`);
      parts.push(free ? `${free} free online` : 'full online');
    }
    info.append(el('span', 'cal-status', parts.join(' · ')));

    const ctrl = el('div', 'cal-ctrl');
    if (!s.blocked) {
      const keep = el('div', 'cal-keep');
      const minus = el('button', '', '−'); minus.type = 'button'; minus.disabled = s.held <= 0; minus.setAttribute('aria-label', `Keep one place fewer at ${s.label}`);
      const plus = el('button', '', '+'); plus.type = 'button'; plus.disabled = free <= 0; plus.setAttribute('aria-label', `Keep one more place at ${s.label}`);
      minus.addEventListener('click', () => setSlot(s, { held: s.held - 1 }));
      plus.addEventListener('click', () => setSlot(s, { held: s.held + 1 }));
      keep.append(el('span', '', 'Keep for me'), minus, el('output', '', String(s.held)), plus);
      ctrl.append(keep);
    }
    const toggle = el('button', 'cal-toggle', s.blocked ? 'Reopen' : 'Close'); toggle.type = 'button';
    toggle.setAttribute('aria-label', `${s.blocked ? 'Reopen' : 'Close'} ${s.label}`);
    toggle.addEventListener('click', () => setSlot(s, { blocked: !s.blocked }));
    ctrl.append(toggle);

    row.append(el('div', 'cal-time', s.label), info, ctrl);
    if (s.blocked || s.held) {
      const note = el('input', 'cal-note'); note.type = 'text'; note.maxLength = 120; note.value = s.note || '';
      note.placeholder = 'Add a note, e.g. phone order for John (optional)'; note.setAttribute('aria-label', `Note for ${s.label}`);
      note.addEventListener('change', () => setSlot(s, { note: note.value.trim() }));
      note.addEventListener('keydown', e => { if (e.key === 'Enter') note.blur(); });
      row.append(note);
    }
    rows.append(row);
  }
}
// Change one slot: show it at once, then save. Saves run one after another so quick taps cannot overtake each other.
function setSlot(s, patch) {
  Object.assign(s, patch);
  if (!s.blocked && !s.held) s.note = '';
  const body = { time: s.time, held: s.held, blocked: s.blocked, note: s.note || '' };
  const week = cal.week;
  renderCal();
  cal.queue = cal.queue.then(() => api(`admin-slots?week=${week}`, { body })).then(data => {
    if (cal.week !== week) return;
    cal.data = data;
    if (!document.activeElement?.classList.contains('cal-note')) renderCal();   // don't wipe a note being typed
  }).catch(e => { if (e.message !== 'signed out') { flash(e.message); loadCal().catch(() => {}); } });
}
function toggleCalDay() {
  const day = cal.data?.days[cal.day];
  if (!day) return;
  const live = day.slots.filter(s => !s.locked);
  if (!live.length) return;
  const closing = !live.every(s => s.blocked);
  if (closing && !confirm(`Close every time on ${day.label}?\nCustomers won't be able to book or request it. Orders already placed stay.`)) return;
  live.forEach(s => { s.blocked = closing; });
  const week = cal.week;
  renderCal();
  cal.queue = cal.queue.then(() => api(`admin-slots?week=${week}`, { body: { date: day.date, blocked: closing } })).then(data => {
    if (cal.week === week) { cal.data = data; renderCal(); }
  }).catch(e => { if (e.message !== 'signed out') { flash(e.message); loadCal().catch(() => {}); } });
}

/* ---------- History: past orders and simple analysis ---------- */
// Figures (takings, best sellers, busiest times, regulars) count collected orders only: that is money actually taken.
const hist = { days: '30', orders: [], status: 'all', shown: 50, open: new Set(), loading: null };
const OPEN_STATUSES = ['pending_payment', 'requested', 'paid', 'accepted', 'preparing', 'ready'];
// The day an order counts on: its collection time, but a finished order booked for later counts now (it was handed over early).
const histWhen = o => !OPEN_STATUSES.includes(o.status) && new Date(o.time).getTime() > nowMs() ? new Date(nowMs()).toISOString() : o.time;
async function saveAllPending() {
  if (pending.size) { $('#toast').hidden = true; toast.undo = null; }   // once saved, Undo can no longer take it back
  await Promise.all([...pending.keys()].map(id => { clearTimeout(pending.get(id).timer); return commit(id); })); }
const weekdayFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'long' });
const hourFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', hour12: false });
const shortDateFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', year: '2-digit' });
const STATUS_NAME = { collected: 'Collected', cancelled: 'Cancelled', requested: 'Time request' };
const keyToDate = k => new Date(`${k}T12:00:00Z`);
const addDays = (k, n) => { const d = keyToDate(k); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const money = n => GBP.format(n);
const plural2 = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

async function loadHistory() {
  const days = hist.days;
  $('#h-loading').hidden = false; $('#h-loading').textContent = 'Loading…';
  // Ask a little wider than needed, then cut to London days here (avoids time-zone maths on the server).
  const from = days === 'all' ? '' : `?from=${encodeURIComponent(new Date(nowMs() - (Number(days) + 2) * 86400000).toISOString())}`;
  const req = hist.loading = api(`admin-history${from}`);
  try {
    const data = await req;
    if (req !== hist.loading) return;   // a newer period was picked meanwhile
    clockOffset = new Date(data.now).getTime() - Date.now();
    const today = todayKey(), start = days === 'all' ? '' : addDays(today, -(Number(days) === 0 ? 0 : Number(days) - 1));
    hist.orders = data.orders.map(o => ({ ...o, when: histWhen(o) })).filter(o => { const k = londonDate(o.when); return k <= today && k >= start; });
    hist.shown = 50; hist.open.clear();
    $('#h-loading').hidden = true; $('#h-body').hidden = false;
    renderHistory();
    if (data.truncated) flash('Showing the newest 20,000 orders only.');
  } catch (e) {
    if (req === hist.loading) $('#h-loading').textContent = e.message === 'signed out' ? '' : `Could not load history: ${e.message}`;
  }
}

function histFiltered() {
  const q = ($('#h-search').value || '').trim().toLowerCase();
  return q ? hist.orders.filter(o => matchesSearch(o, q)) : hist.orders;
}
const searchText = o => `${o.ref} ${o.number} ${o.name} ${o.phone} ${o.email || ''}`.toLowerCase().replace(/\s+/g, ' ');
function matchesSearch(o, q) {
  const t = searchText(o), flat = t.replace(/[\s()-]/g, '');
  return q.split(' ').every(w => t.includes(w) || flat.includes(w.replace(/[\s()-]/g, '')));
}

function renderHistory() {
  const all = histFiltered();
  const sold = all.filter(o => o.status === 'collected');
  const cancelled = all.filter(o => o.status === 'cancelled').length;
  const past = all.filter(o => OPEN_STATUSES.includes(o.status) && new Date(o.time).getTime() < nowMs() - 3600000);
  const takings = sold.reduce((s, o) => s + o.total, 0);
  const pizzas = sold.reduce((s, o) => s + o.items.filter(i => i.category === 'pizza').reduce((n, i) => n + i.qty, 0), 0);

  // Headline numbers.
  const stat = (value, label, sub) => { const d = el('div', 'h-stat'); d.append(el('b', '', value), el('span', '', label)); if (sub) d.append(el('small', '', sub)); return d; };
  $('#h-stats').replaceChildren(
    stat(money(takings), 'Takings', 'collected orders'),
    stat(String(sold.length), 'Orders collected'),
    stat(sold.length ? money(takings / sold.length) : '—', 'Average order'),
    stat(String(pizzas), 'Pizzas sold'),
    stat(String(cancelled), 'Cancelled'));
  const nudge = $('#h-nudge');
  nudge.hidden = !past.length;
  if (past.length) {
    nudge.replaceChildren(document.createTextNode(`${plural2(past.length, 'past order')} never marked Done, so ${past.length === 1 ? 'it is' : 'they are'} not in the figures. `));
    const b = el('button', 'h-link', 'Show them'); b.type = 'button';
    b.addEventListener('click', () => { setHistStatus('open'); $('#h-rows').closest('.h-card').scrollIntoView({ behavior: 'smooth' }); });
    nudge.append(b);
  }

  renderHistChart(sold);
  rankBars($('#h-top'), tallyBy(sold.flatMap(o => o.items.map(i => [i.name, i.qty, i.qty * i.unit]))), (n, v) => `${n} sold · ${money(v)}`, 8);
  rankBars($('#h-times'), tallyBy(sold.map(o => [clockFmt.format(new Date(o.time)), 1, o.total])), (n, v) => `${plural2(n, 'order')} · ${money(v)}`, 8);
  const dayOrder = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  rankBars($('#h-days'), tallyBy(sold.map(o => [weekdayFmt.format(new Date(o.when)), 1, o.total])).sort((a, b) => dayOrder.indexOf(a.key) - dayOrder.indexOf(b.key)), (n, v) => `${plural2(n, 'order')} · ${money(v)}`, 7, true);
  renderRegulars(sold);
  renderHistRows(all);
}

// [[key, count, money], ...] -> [{key, n, v}] sorted by count.
function tallyBy(rows) {
  const m = new Map();
  for (const [key, n, v] of rows) { const e = m.get(key) || { key, n: 0, v: 0 }; e.n += n; e.v += v; m.set(key, e); }
  return [...m.values()].sort((a, b) => b.n - a.n || b.v - a.v);
}
// Ranked horizontal bars: label, bar, number. Hover shows the money too.
function rankBars(box, data, tip, limit, keepOrder) {
  const list = keepOrder ? data : data.slice(0, limit);
  if (!list.length) { box.replaceChildren(el('p', 'h-none', 'Nothing collected yet in this period.')); return; }
  const max = Math.max(...list.map(d => d.n));
  box.replaceChildren(...list.map(d => {
    const row = el('div', 'h-row');
    const track = el('span', 'h-track'); const bar = el('i', 'h-fill'); bar.style.width = `${Math.max(2, (d.n / max) * 100)}%`; track.append(bar);
    row.append(el('span', 'h-label', d.key), track, el('b', 'h-num', String(d.n)));
    hoverTip(row, () => `<b>${esc(d.key)}</b><br>${esc(tip(d.n, d.v))}`);
    return row;
  }));
}
function renderRegulars(sold) {
  const m = new Map();
  for (const o of sold) {
    const key = o.phone.replace(/[^\d+]/g, '');
    const e = m.get(key) || { name: o.name, phone: o.phone, n: 0, v: 0, last: o.time };
    e.n++; e.v += o.total; if (o.time > e.last) { e.last = o.time; e.name = o.name; }
    m.set(key, e);
  }
  const regs = [...m.values()].filter(e => e.n > 1).sort((a, b) => b.n - a.n || b.v - a.v).slice(0, 8);
  const box = $('#h-regs');
  if (!regs.length) { box.replaceChildren(el('p', 'h-none', 'No repeat customers yet in this period.')); return; }
  box.replaceChildren(...regs.map(e => {
    const b = el('button', 'h-reg'); b.type = 'button';
    const who = el('span', 'h-reg-who'); who.append(el('b', '', e.name), el('small', '', e.phone));
    b.append(who, el('span', 'h-reg-n', `${e.n} orders`), el('b', 'h-reg-v', money(e.v)));
    b.setAttribute('aria-label', `${e.name}, ${e.n} orders, ${money(e.v)}. Show their orders`);
    b.addEventListener('click', () => { $('#h-search').value = e.phone; renderHistory(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
    return b;
  }));
}

// Takings over time: per hour for one day, per opening day up to a month, per week beyond that.
function renderHistChart(sold) {
  const box = $('#h-chart');
  const today = todayKey();
  let buckets, title, keyOf;
  if (hist.days === '0') {
    title = 'Takings by hour';
    keyOf = o => hourFmt.format(new Date(o.when));
    const hours = new Set(['17', '18', '19', '20']); sold.forEach(o => hours.add(keyOf(o)));
    buckets = [...hours].sort().map(h => ({ key: h, label: `${h}:00`, tipLabel: `${h}:00–${h}:59` }));
  } else {
    const first = hist.days === 'all' ? (sold.length ? londonDate(sold.reduce((m, o) => o.when < m ? o.when : m, sold[0].when)) : today) : addDays(today, -(Number(hist.days) - 1));
    const span = Math.round((keyToDate(today) - keyToDate(first)) / 86400000) + 1;
    if (span <= 35) {
      title = 'Takings per day';
      keyOf = o => londonDate(o.when);
      const had = new Set(sold.map(keyOf));
      buckets = [];
      for (let k = first; k <= today; k = addDays(k, 1)) {
        const wd = keyToDate(k).getUTCDay();   // opening days Thu–Sat, plus any day that had orders
        if ([4, 5, 6].includes(wd) || had.has(k)) buckets.push({ key: k, label: dayLabelFmt.format(keyToDate(k)).replace(/^\w+ /, ''), tipLabel: dayLabelFmt.format(keyToDate(k)) });
      }
    } else {
      title = 'Takings per week';
      const monday = k => addDays(k, -((keyToDate(k).getUTCDay() + 6) % 7));
      keyOf = o => monday(londonDate(o.when));
      buckets = [];
      for (let k = monday(first); k <= today; k = addDays(k, 7)) buckets.push({ key: k, label: dayLabelFmt.format(keyToDate(k)).replace(/^\w+ /, ''), tipLabel: `Week of ${dayLabelFmt.format(keyToDate(k))}` });
    }
  }
  const sums = new Map();
  for (const o of sold) { const k = keyOf(o); const e = sums.get(k) || { v: 0, n: 0 }; e.v += o.total; e.n++; sums.set(k, e); }
  $('#h-chart-title').textContent = title;
  $('#h-chart-sub').textContent = 'collected orders';

  const max = Math.max(0, ...buckets.map(b => sums.get(b.key)?.v || 0));
  if (!max) { box.replaceChildren(el('p', 'h-none', 'No takings in this period yet.')); return; }
  const step = niceStep(max / 3), top = Math.ceil(max / step) * step;
  const plot = el('div', 'hc-plot');
  const grid = el('div', 'hc-grid');
  for (let v = top; v >= 0; v -= step) { const g = el('div', 'hc-line'); g.style.bottom = `${(v / top) * 100}%`; g.append(el('span', '', money(v).replace('.00', ''))); grid.append(g); }
  const cols = el('div', 'hc-cols');
  cols.style.setProperty('--n', buckets.length);
  const fit = Math.max(2, Math.floor(((box.clientWidth || 900) - 48) / 58));   // how many x labels fit without overlapping
  const labelEvery = Math.ceil(buckets.length / fit);
  buckets.forEach((b, i) => {
    const s = sums.get(b.key) || { v: 0, n: 0 };
    const col = el('div', 'hc-col');
    const bar = el('i', 'hc-bar'); bar.style.height = `${(s.v / top) * 100}%`; if (!s.v) bar.classList.add('zero');
    col.append(bar);
    col.append(el('span', `hc-x${i % labelEvery ? ' hide' : ''}`, b.label));
    hoverTip(col, () => `<b>${esc(b.tipLabel)}</b><br>${money(s.v)} · ${plural2(s.n, 'order')}`);
    cols.append(col);
  });
  plot.append(grid, cols);
  box.replaceChildren(plot);
}
function niceStep(x) {
  const p = 10 ** Math.floor(Math.log10(Math.max(x, 1)));
  return [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= x) || 10 * p;
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function hoverTip(target, html) {
  const tip = $('#h-tip');
  target.addEventListener('pointerenter', () => { tip.innerHTML = html(); tip.hidden = false; target.classList.add('hot'); });
  target.addEventListener('pointermove', e => {
    const w = tip.offsetWidth, x = Math.min(window.innerWidth - w - 8, Math.max(8, e.clientX - w / 2));
    tip.style.left = `${x}px`; tip.style.top = `${e.clientY - tip.offsetHeight - 14}px`;
  });
  target.addEventListener('pointerleave', () => { tip.hidden = true; target.classList.remove('hot'); });
}

function histStatusMatch(o) {
  if (hist.status === 'all') return true;
  if (hist.status === 'open') return OPEN_STATUSES.includes(o.status);
  return o.status === hist.status;
}
function setHistStatus(s) {
  hist.status = s; hist.shown = 50;
  document.querySelectorAll('.h-st').forEach(b => b.classList.toggle('active', b.dataset.status === s));
  renderHistRows(histFiltered());
}
function renderHistRows(all) {
  const list = all.filter(histStatusMatch);
  $('#h-count').textContent = list.length;
  $('#h-empty').hidden = list.length > 0;
  $('#h-more').hidden = list.length <= hist.shown;
  $('#h-more').textContent = `Show more (${list.length - hist.shown} left)`;
  const rows = [];
  for (const o of list.slice(0, hist.shown)) {
    const when = new Date(o.time);
    const tr = el('tr', `h-tr${hist.open.has(o.id) ? ' open' : ''}`); tr.tabIndex = 0;
    const st = o.status === 'collected' ? 'ok' : o.status === 'cancelled' ? 'x' : 'open';
    const who = el('td'); who.append(el('b', '', o.name), el('small', '', o.phone));
    const status = el('td'); status.append(el('span', `h-pill ${st}`, STATUS_NAME[o.status] || 'Not done'));
    tr.append(el('td', '', shortDateFmt.format(when)), el('td', '', clockFmt.format(when)), el('td', 'h-ordno', `#${o.number}`), who, el('td', 'h-items', summary(o)), el('td', 'r h-total', money(o.total)), status);
    const toggle = () => { hist.open.has(o.id) ? hist.open.delete(o.id) : hist.open.add(o.id); renderHistRows(histFiltered()); };
    tr.addEventListener('click', toggle);
    tr.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    rows.push(tr);
    if (hist.open.has(o.id)) {
      const det = el('tr', 'h-det'); const td = el('td'); td.colSpan = 7;
      const lines = el('ul', 'h-lines');
      for (const i of sortItems(o.items)) {
        const li = el('li'); const n = el('span'); n.append(el('b', '', `${i.qty} × ${i.name}`)); const m = mods(i); if (m) n.append(m);
        li.append(n, el('span', 'h-p', money(i.qty * i.unit))); lines.append(li);
      }
      const meta = el('div', 'h-meta');
      meta.append(el('span', '', `Ref ${o.ref}`));
      if (o.email) meta.append(el('span', '', o.email));
      meta.append(el('span', '', `Ordered ${dayLabelFmt.format(new Date(o.created))} ${clockFmt.format(new Date(o.created))}`));
      const call = el('a', 'h-call'); call.href = `tel:${o.phone.replace(/[^\d+]/g, '')}`; call.textContent = `Call ${o.phone}`; meta.append(call);
      td.append(lines);
      if (o.notes) { const n = el('div', 'tk-note'); n.append(icon('i-note'), el('span', '', o.notes)); td.append(n); }
      td.append(meta);
      det.append(td); rows.push(det);
    }
  }
  $('#h-rows').replaceChildren(...rows);
}

function downloadHistoryCsv() {
  const list = histFiltered().filter(histStatusMatch);
  const cell = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = ['Date', 'Time', 'Order', 'Reference', 'Customer', 'Phone', 'Email', 'Status', 'Items', 'Notes', 'Total'];
  const lines = list.map(o => [dateKeyFmt.format(new Date(o.time)), clockFmt.format(new Date(o.time)), o.number, o.ref, o.name, o.phone, o.email || '', STATUS_NAME[o.status] || 'Not done',
    sortItems(o.items).map(i => `${i.qty}x ${i.name}${i.removed.length ? ` (no ${i.removed.join(', no ')})` : ''}${i.toppings.length ? ` (+${i.toppings.map(t => t.name).join(', +')})` : ''}`).join('; '),
    o.notes || '', o.total.toFixed(2)].map(cell).join(','));
  const blob = new Blob(['﻿' + [head.join(','), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = el('a'); a.href = URL.createObjectURL(blob);
  const label = { 0: 'today', 7: '7-days', 30: '30-days', 90: '3-months', all: 'all-time' }[hist.days];
  a.download = `la-fontana-orders-${label}-${todayKey()}.csv`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---------- Navigation & start ---------- */
function showView(name) {
  view = name;
  $('#app').classList.toggle('v-orders', name === 'orders');
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.view === name));
  for (const v of ['orders', 'history', 'menu', 'calendar', 'settings']) $(`#view-${v}`).hidden = v !== name;
  if (name === 'history') saveAllPending().finally(loadHistory);   // a Done still in its undo window is saved first, so it shows here
  if (name === 'menu') loadMenu().catch(e => flash(e.message));
  if (name === 'settings') loadSettings().catch(e => flash(e.message));
  if (name === 'calendar') loadCal(cal.week, { pickDay: true }).catch(e => flash(e.message));
}
function start() {
  $('#login').hidden = true; $('#app').hidden = false;
  updateSoundBtn();
  tickClock(); clearInterval(start.clock); start.clock = setInterval(tickClock, 10000);
  seen = null;
  loadOrders();
  clearInterval(pollTimer);
  pollTimer = setInterval(() => { if (view !== 'orders') return; if (!document.hidden) loadOrders(); else render(); }, 6000);
}

document.addEventListener('DOMContentLoaded', () => {
  $('#login-form').addEventListener('submit', signIn);
  $('#logout').addEventListener('click', signOut);
  $('#sound-btn').addEventListener('click', toggleSound);
  document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => showView(t.dataset.view)));
  $('#toast-undo').addEventListener('click', () => { const u = toast.undo; $('#toast').hidden = true; toast.undo = null; if (u) u(); });
  window.addEventListener('pagehide', flushPending);
  document.querySelectorAll('.h-per').forEach(b => b.addEventListener('click', () => { hist.days = b.dataset.days; document.querySelectorAll('.h-per').forEach(x => x.classList.toggle('active', x === b)); loadHistory(); }));
  document.querySelectorAll('.h-st').forEach(b => b.addEventListener('click', () => setHistStatus(b.dataset.status)));
  $('#h-search').addEventListener('input', () => { hist.shown = 50; renderHistory(); });
  $('#h-more').addEventListener('click', () => { hist.shown += 50; renderHistRows(histFiltered()); });
  $('#h-csv').addEventListener('click', downloadHistoryCsv);
  $('#done-toggle').addEventListener('click', () => { showDone = !showDone; render(); });
  document.addEventListener('pointerdown', unlockSound, { capture: true });
  document.addEventListener('keydown', unlockSound, { capture: true });
  $('#cap-minus').addEventListener('click', () => settings.capacity > 1 && saveSetting({ capacity: settings.capacity - 1 }));
  $('#cap-plus').addEventListener('click', () => settings.capacity < 20 && saveSetting({ capacity: settings.capacity + 1 }));
  $('#pause-btn').addEventListener('click', () => saveSetting({ paused: !settings.paused }));
  $('#cal-prev').addEventListener('click', () => loadCal(cal.week - 1, { pickDay: true }).catch(e => flash(e.message)));
  $('#cal-next').addEventListener('click', () => loadCal(cal.week + 1, { pickDay: true }).catch(e => flash(e.message)));
  $('#cal-dayblock').addEventListener('click', toggleCalDay);
  $('#mv-prev').addEventListener('click', () => { mv.pick = null; loadMove(mv.week - 1).catch(e => flash(e.message)); });
  $('#mv-next').addEventListener('click', () => { mv.pick = null; loadMove(mv.week + 1).catch(e => flash(e.message)); });
  $('#mv-cancel').addEventListener('click', () => $('#move-dialog').close());
  $('#mv-save').addEventListener('click', saveMove);
  $('#add-extra').addEventListener('click', () => openEditor('item', null));
  $('#add-topping').addEventListener('click', () => openEditor('topping', null));
  $('#edit-form').addEventListener('submit', saveEditor);
  $('#edit-cancel').addEventListener('click', () => $('#edit-dialog').close());
  $('#edit-remove').addEventListener('click', removeFromMenu);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushPending(); if (!document.hidden && token && view === 'orders') loadOrders(); });
  if (token) start();
});
