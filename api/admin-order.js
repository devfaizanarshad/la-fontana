// POST /api/admin-order (staff only)
//   { id, status }           move an order along; the customer is emailed for ready / cancelled / confirmed
//   { id, collectionTime }   move an order to another free time. A time request is confirmed at the same moment.
const { getDb, getCapacity, getBookedCounts, getHolds, slotLoad, isOfferedSlot } = require('./_lib/db');
const { requireAdmin } = require('./_lib/auth');
const { sendOrderEmail } = require('./_lib/email');

const ALLOWED = ['pending_payment', 'accepted', 'preparing', 'ready', 'collected', 'cancelled'];
const MOVABLE = ['requested', 'pending_payment', 'paid', 'accepted'];   // not once cooking has started

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requireAdmin(req, res)) return;
  const { id, status, collectionTime } = req.body || {};
  if (typeof id !== 'string') return res.status(400).json({ error: 'Invalid request' });
  const moving = collectionTime !== undefined;
  if (moving ? typeof collectionTime !== 'string' : !ALLOWED.includes(status)) return res.status(400).json({ error: 'Invalid request' });
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'Database not configured' });

  const { data: before } = await db.from('orders').select('status,collection_time').eq('id', id).maybeSingle();
  if (!before) return res.status(404).json({ error: 'Order not found' });

  const update = {};
  let kind = null;
  if (moving) {
    if (!MOVABLE.includes(before.status)) return res.status(409).json({ error: 'This order can no longer be moved' });
    if (!isOfferedSlot(collectionTime)) return res.status(400).json({ error: 'That time is not available' });
    const slot = new Date(collectionTime), key = slot.toISOString();
    if (key === new Date(before.collection_time).toISOString()) return res.status(400).json({ error: 'The order is already at that time' });
    const [capacity, counts, holds] = await Promise.all([getCapacity(db), getBookedCounts(db, slot, slot), getHolds(db, slot, slot)]);
    const hold = holds.get(key);
    if (hold?.blocked) return res.status(409).json({ error: 'That time is closed' });
    if (slotLoad(counts.get(key), hold, capacity) >= capacity) return res.status(409).json({ error: 'That time is already full' });
    update.collection_time = key;
    if (before.status === 'requested') update.status = 'pending_payment';   // moving a request = agreeing the new time with the customer
    kind = before.status === 'requested' ? 'confirmed' : 'moved';
  } else {
    update.status = status;
    if (before.status !== status) {
      if (status === 'ready') kind = 'ready';
      else if (status === 'cancelled') kind = 'cancelled';
      else if (before.status === 'requested' && ['pending_payment', 'accepted'].includes(status)) kind = 'confirmed';   // request approved as asked
    }
  }

  const { error } = await db.from('orders').update(update).eq('id', id);
  if (error) { console.error(error); return res.status(500).json({ error: 'Could not update the order' }); }
  // Tell the customer (only when something really changed, so a double tap never sends twice).
  const emailed = kind ? await sendOrderEmail(db, id, kind) : false;
  res.status(200).json({ ok: true, emailed });
};
