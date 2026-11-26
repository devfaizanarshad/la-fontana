// GET /api/admin-settings -> { capacity, paused }.  POST { capacity?, paused? } to change them (staff only).
const { getDb, getCapacity, getPaused } = require('./_lib/db');
const { requireAdmin } = require('./_lib/auth');

module.exports = async function handler(req, res) {
  if (!requireAdmin(req, res)) return;
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'Database not configured' });
  if (req.method === 'POST') {
    const { capacity, paused } = req.body || {};
    const rows = [];
    if (capacity !== undefined) {
      if (!Number.isInteger(capacity) || capacity < 1 || capacity > 20) return res.status(400).json({ error: 'Invalid capacity' });
      rows.push({ key: 'slot_capacity', value: capacity });
    }
    if (paused !== undefined) {
      if (typeof paused !== 'boolean') return res.status(400).json({ error: 'Invalid value' });
      rows.push({ key: 'ordering_paused', value: paused });
    }
    if (rows.length) {
      const { error } = await db.from('settings').upsert(rows, { onConflict: 'key' });
      if (error) { console.error(error); return res.status(500).json({ error: 'Could not save' }); }
    }
  } else if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ capacity: await getCapacity(db), paused: await getPaused(db) });
};
