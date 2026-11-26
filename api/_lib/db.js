// Shared helpers for API routes. Files starting with "_" are not exposed as routes by Vercel.
const { createClient } = require('@supabase/supabase-js');

function getDb() {
  const { SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) return null;
  return createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
}

// Opening hours: Thursday–Saturday 17:00–21:00, UK time (as printed on the menu).
const OPEN_DAYS = [4, 5, 6];
const OPEN_FROM = 17 * 60;
const OPEN_UNTIL = 21 * 60;
const MIN_LEAD_MINUTES = 30;
const SLOT_MINUTES = 15;
const MAX_WEEKS = 8;           // how far ahead customers can book (week 0 = this week)
const DEFAULT_CAPACITY = 3;
// Orders in these states hold a slot. Cancelled, collected and owner-pending requests do not.
const SLOT_HOLDING = ['pending_payment', 'paid', 'accepted', 'preparing', 'ready'];

const tzFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false
});
function londonParts(date) {
  const parts = tzFormat.formatToParts(date);
  const get = type => parts.find(p => p.type === type).value;
  return {
    day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')),
    minutes: (Number(get('hour')) % 24) * 60 + Number(get('minute')),
    date: `${get('year')}-${get('month')}-${get('day')}`
  };
}

// The seven calendar days (Mon–Sun, UK time) of the week `week` weeks from now, as YYYY-MM-DD.
function weekDates(now = new Date(), week = 0) {
  const today = londonParts(now);
  const noon = new Date(`${today.date}T12:00:00Z`).getTime();
  const monday = noon - ((today.day + 6) % 7) * 86400000 + week * 7 * 86400000;
  return Array.from({ length: 7 }, (_, i) => new Date(monday + i * 86400000).toISOString().slice(0, 10));
}

// All bookable slots in one calendar week, grouped by UK day. Slots already in the past (or inside the lead time) are skipped.
// includePast (staff calendar only): keep earlier times of the week too, so staff can look back over the current week.
function generateDays(now = new Date(), week = 0, includePast = false) {
  const step = SLOT_MINUTES * 60000;
  const dates = weekDates(now, week);
  const inWeek = new Set(dates);
  const earliest = includePast ? 0 : now.getTime() + MIN_LEAD_MINUTES * 60000;
  const from = Math.max(earliest, new Date(`${dates[0]}T00:00:00Z`).getTime() - 86400000);
  const to = new Date(`${dates[6]}T00:00:00Z`).getTime() + 2 * 86400000;
  const days = [];
  const dayLabel = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'long', day: 'numeric', month: 'short' });
  for (let t = Math.ceil(from / step) * step; t <= to; t += step) {
    if (t < earliest) continue;
    const when = new Date(t);
    const { day, minutes, date } = londonParts(when);
    if (!inWeek.has(date) || !OPEN_DAYS.includes(day) || minutes < OPEN_FROM || minutes > OPEN_UNTIL) continue;
    let entry = days[days.length - 1];
    if (!entry || entry.date !== date) { entry = { date, label: dayLabel.format(when), slots: [] }; days.push(entry); }
    entry.slots.push({ time: when.toISOString(), label: `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}` });
  }
  return days;
}

async function getCapacity(db) {
  const { data } = await db.from('settings').select('value').eq('key', 'slot_capacity').maybeSingle();
  const n = Number(data?.value);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_CAPACITY;
}

// The owner can pause online ordering (e.g. kitchen overloaded) from the staff screen.
async function getPaused(db) {
  const { data } = await db.from('settings').select('value').eq('key', 'ordering_paused').maybeSingle();
  return data?.value === true;
}

// Map of ISO slot time -> number of orders holding it.
async function getBookedCounts(db, from, to, statuses = SLOT_HOLDING) {
  const { data, error } = await db.from('orders').select('collection_time')
    .in('status', statuses).gte('collection_time', from.toISOString()).lte('collection_time', to.toISOString());
  if (error) throw error;
  const counts = new Map();
  for (const row of data) {
    const key = new Date(row.collection_time).toISOString();
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

// Map of ISO slot time -> { held, blocked, note } set by staff in the admin calendar.
async function getHolds(db, from, to) {
  const { data, error } = await db.from('slot_holds').select('slot_time, held, blocked, note')
    .gte('slot_time', from.toISOString()).lte('slot_time', to.toISOString());
  if (error) {
    // Table not created yet (migration 004 not run): behave as if nothing is held, so booking keeps working.
    if (error.code === '42P01' || /slot_holds/.test(error.message || '')) { console.warn('slot_holds missing: run db/migration-004-slot-holds.sql'); return new Map(); }
    throw error;
  }
  const holds = new Map();
  for (const row of data) holds.set(new Date(row.slot_time).toISOString(), { held: row.held, blocked: row.blocked, note: row.note });
  return holds;
}

// Places of a slot in use: online orders + staff holds; a blocked slot counts as completely full.
function slotLoad(booked, hold, capacity) {
  return hold?.blocked ? capacity : (booked || 0) + (hold?.held || 0);
}

// True when `iso` is exactly one of the offered slots (any week up to MAX_WEEKS ahead).
function isOfferedSlot(iso, now = new Date()) {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return false;
  const key = when.toISOString();
  const date = londonParts(when).date;
  for (let week = 0; week <= MAX_WEEKS; week++) {
    if (!weekDates(now, week).includes(date)) continue;
    return generateDays(now, week).some(d => d.slots.some(slot => slot.time === key));
  }
  return false;
}

const isBookableNow = (iso, now = new Date()) => new Date(iso).getTime() >= now.getTime() + MIN_LEAD_MINUTES * 60000;

module.exports = { isBookableNow, getDb, MAX_WEEKS, weekDates, generateDays, getCapacity, getPaused, getBookedCounts, getHolds, slotLoad, isOfferedSlot };
