// GET /api/admin-orders — live orders for the kitchen board (staff only).
const { getDb } = require('./_lib/db');
const { requireAdmin } = require('./_lib/auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!requireAdmin(req, res)) return;
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'Database not configured' });
  // Everything still in progress, plus the last 7 days of finished orders for review.
  const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const columns = withRef => `id,number,${withRef ? 'reference,' : ''}customer_name,customer_phone,customer_email,collection_time,notes,status,total_pence,created_at,order_items(menu_item_id,item_name,quantity,unit_price_pence,removed_ingredients,toppings,menu_items(category))`;
  const load = withRef => db.from('orders').select(columns(withRef))
    .or(`status.in.(pending_payment,requested,paid,accepted,preparing,ready),collection_time.gte.${since}`)
    .order('collection_time', { ascending: true }).limit(500);
  let { data, error } = await load(true);
  if (error && /reference/.test(error.message || '')) ({ data, error } = await load(false));   // migration 005 not run yet
  if (error) { console.error(error); return res.status(500).json({ error: 'Could not load orders' }); }
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    now: new Date().toISOString(),
    orders: data.map(o => ({
      id: o.id, number: o.number, ref: o.reference || `#${o.number}`, name: o.customer_name, phone: o.customer_phone, email: o.customer_email,
      time: o.collection_time, notes: o.notes, status: o.status, total: o.total_pence / 100, created: o.created_at,
      items: (o.order_items || []).map(i => ({
        id: i.menu_item_id, name: i.item_name, qty: i.quantity, unit: i.unit_price_pence / 100, category: i.menu_items?.category || 'pizza',
        removed: i.removed_ingredients || [], toppings: i.toppings || []
      }))
    }))
  });
};
