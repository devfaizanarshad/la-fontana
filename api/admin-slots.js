// Staff calendar for collection slots (staff only).
//   GET  /api/admin-slots?week=N  -> { capacity, week, maxWeek, label, range, days:[{date,label,slots:[{time,label,orders,held,blocked,note}]}] }
//   POST { time, held, blocked, note }   set one slot: held = places reserved by staff, blocked = whole slot closed
//   POST { date, blocked }               close or reopen every slot of one day
const { getDb, MAX_WEEKS, weekDates, generateDays, getCapacity, getBookedCounts, getHolds, isOfferedSlot, isBookableNow } = require('./_lib/db');
const { requireAdmin } = require('./_lib/auth');

const rangeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });

async function saveHold(db, time, held, blocked, note) {
  if (!held && !blocked) {
    const { error } = await db.from('slot_holds').delete().eq('slot_time', time);
    return error;
  }
  const { error } = await db.from('slot_holds').upsert({ slot_time: time, held, blocked, note: note || null, updated_at: new Date().toISOString() }, { onConflict: 'slot_time' });
  return error;
}

module.exports = async function handler(req, res) {
  if (!requireAdmin(req, res)) return;
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'Database not configured' });
  try {
    if (req.method === 'POST') {
      const body = req.body || {};
      const capacity = await getCapacity(db);
      if (typeof body.date === 'string') {
        if (typeof body.blocked !== 'boolean') return res.status(400).json({ error: 'Invalid value' });
        let day = null;
        for (let w = 0; w <= MAX_WEEKS && !day; w++) day = generateDays(new Date(), w).find(d => d.date === body.date);
        if (!day) return res.status(400).json({ error: 'That day is not bookable' });
        const first = new Date(day.slots[0].time), last = new Date(day.slots[day.slots.length - 1].time);
        const holds = await getHolds(db, first, last);
        for (const s of day.slots) {
          const old = holds.get(s.time);
          const err = await saveHold(db, s.time, old?.held || 0, body.blocked, old?.note);
          if (err) throw err;
        }
      } else {
        const { time, held, blocked, note } = body;
        if (typeof time !== 'string' || !isOfferedSlot(time)) return res.status(400).json({ error: 'That time is not bookable' });
        if (!Number.isInteger(held) || held < 0 || held > capacity || typeof blocked !== 'boolean') return res.status(400).json({ error: 'Invalid value' });
        if (note !== undefined && note !== null && (typeof note !== 'string' || note.length > 120)) return res.status(400).json({ error: 'Note is too long' });
        const err = await saveHold(db, new Date(time).toISOString(), held, blocked, note ? note.trim() : null);
        if (err) throw err;
      }
    } else if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

    const url = new URL(req.url, 'http://localhost');
    const week = Number(url.searchParams.get('week') ?? 0);
    if (!Number.isInteger(week) || week < 0 || week > MAX_WEEKS) return res.status(400).json({ error: 'Invalid week' });
    const dates = weekDates(new Date(), week);
    const range = `${rangeFmt.format(new Date(`${dates[0]}T12:00:00Z`))} – ${rangeFmt.format(new Date(`${dates[6]}T12:00:00Z`))}`;
    const label = week === 0 ? 'This week' : week === 1 ? 'Next week' : `In ${week} weeks`;
    const capacity = await getCapacity(db);
    const now = new Date();
    const days = generateDays(now, week, true);   // staff also see the earlier times of this week (read-only)
    res.setHeader('Cache-Control', 'no-store');
    if (!days.length) return res.status(200).json({ capacity, week, maxWeek: MAX_WEEKS, label, range, days: [] });
    const first = new Date(days[0].slots[0].time), lastDay = days[days.length - 1], last = new Date(lastDay.slots[lastDay.slots.length - 1].time);
    const [counts, holds] = await Promise.all([getBookedCounts(db, first, last, ['pending_payment', 'paid', 'accepted', 'preparing', 'ready', 'collected']), getHolds(db, first, last)]);
    res.status(200).json({
      capacity, week, maxWeek: MAX_WEEKS, label, range,
      days: days.map(d => ({
        date: d.date, label: d.label,
        slots: d.slots.map(s => {
          const h = holds.get(s.time);
          return { time: s.time, label: s.label, orders: counts.get(s.time) || 0, held: h?.held || 0, blocked: !!h?.blocked, note: h?.note || '', locked: !isBookableNow(s.time, now), passed: new Date(s.time) < now };
        })
      }))
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Could not update the calendar' });
  }
};
