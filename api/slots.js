// GET /api/slots?week=N — bookable collection slots for one calendar week (0 = this week) and how full each is.
// Only counts are returned, never any customer details.
const { getDb, MAX_WEEKS, weekDates, generateDays, getCapacity, getPaused, getBookedCounts, getHolds, slotLoad } = require('./_lib/db');

const rangeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'Database not configured' });
  const url = new URL(req.url, 'http://localhost');
  const week = Number(url.searchParams.get('week') ?? 0);
  if (!Number.isInteger(week) || week < 0 || week > MAX_WEEKS) return res.status(400).json({ error: 'Invalid week' });
  try {
    if (await getPaused(db)) return res.status(200).json({ paused: true, capacity: 0, week, maxWeek: MAX_WEEKS, days: [] });
    const dates = weekDates(new Date(), week);
    const range = `${rangeFmt.format(new Date(`${dates[0]}T12:00:00Z`))} – ${rangeFmt.format(new Date(`${dates[6]}T12:00:00Z`))}`;
    const label = week === 0 ? 'This week' : week === 1 ? 'Next week' : `In ${week} weeks`;
    const days = generateDays(new Date(), week);
    const capacity = await getCapacity(db);
    res.setHeader('Cache-Control', 'no-store');
    if (!days.length) return res.status(200).json({ capacity, week, maxWeek: MAX_WEEKS, label, range, days: [] });
    const first = new Date(days[0].slots[0].time);
    const lastDay = days[days.length - 1];
    const last = new Date(lastDay.slots[lastDay.slots.length - 1].time);
    const [counts, holds] = await Promise.all([getBookedCounts(db, first, last), getHolds(db, first, last)]);
    res.status(200).json({
      capacity, week, maxWeek: MAX_WEEKS, label, range,
      days: days.map(d => ({
        date: d.date, label: d.label,
        slots: d.slots.map(s => {
          const hold = holds.get(s.time);
          const booked = slotLoad(counts.get(s.time), hold, capacity);
          return { time: s.time, label: s.label, booked, full: booked >= capacity, blocked: !!hold?.blocked };
        })
      }))
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Could not load collection times' });
  }
};
