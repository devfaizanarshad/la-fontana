// GET /api/admin-history?from=ISO&to=ISO (staff only)
// Every order collected between `from` and `to` (any status), newest first, for the History tab.
// No `from` = everything. Reads in pages of 1000 so long ranges are not cut off.
const { getDb } = require('./_lib/db');
const { requireAdmin } = require('./_lib/auth');

const PAGE = 1000, MAX_ROWS = 20000;

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!requireAdmin(req, res)) return;
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'Database not configured' });

  const url = new URL(req.url, 'http://x');
  const from = url.searchParams.get('from'), to = url.searchParams.get('to');
  const valid = v => !v || !Number.isNaN(Date.parse(v));
  if (!valid(from) || !valid(to)) return res.status(400).json({ error: 'Invalid date range' });

  const columns = withRef => `id,number,${withRef ? 'reference,' : ''}customer_name,customer_phone,customer_email,collection_time,notes,status,total_pence,created_at,order_items(menu_item_id,item_name,quantity,unit_price_pence,removed_ingredients,toppings,menu_items(category))`;
  const page = (withRef, start) => {
    let q = db.from('orders').select(columns(withRef));
    if (from) q = q.gte('collection_time', new Date(from).toISOString());
    if (to) q = q.lt('collection_time', new Date(to).toISOString());
    return q.order('collection_time', { ascending: false }).range(start, start + PAGE - 1);
  };

  let withRef = true, rows = [];
  for (let start = 0; start < MAX_ROWS; start += PAGE) {
    let { data, error } = await page(withRef, start);
    if (error && withRef && /reference/.test(error.message || '')) { withRef = false; ({ data, error } = await page(false, start)); }   // migration 005 not run yet
    if (error) { console.error(error); return res.status(500).json({ error: 'Could not load order history' }); }
    rows = rows.concat(data);
    if (data.length < PAGE) break;
  }

  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    now: new Date().toISOString(),
    truncated: rows.length >= MAX_ROWS,
    orders: rows.map(o => ({
      id: o.id, number: o.number, ref: o.reference || `#${o.number}`, name: o.customer_name, phone: o.customer_phone, email: o.customer_email,
      time: o.collection_time, notes: o.notes, status: o.status, total: o.total_pence / 100, created: o.created_at,
      items: (o.order_items || []).map(i => ({
        id: i.menu_item_id, name: i.item_name, qty: i.quantity, unit: i.unit_price_pence / 100, category: i.menu_items?.category || 'pizza',
        removed: i.removed_ingredients || [], toppings: i.toppings || []
      }))
    }))
  });
};
