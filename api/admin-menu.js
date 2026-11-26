// Staff menu management.
// GET  /api/admin-menu -> { items, toppings }  (everything not removed, with on/off state)
// POST /api/admin-menu { action:'toggle'|'add'|'update'|'archive', kind:'item'|'topping', ... }
//   toggle:  { key, available }
//   add:     { name, price (pounds), category? ('side'|'drink', items only) }
//   update:  { key, name?, price? }
//   archive: { key }   -> hidden everywhere, order history kept
const { getDb } = require('./_lib/db');
const { requireAdmin } = require('./_lib/auth');

const bad = (res, msg) => res.status(400).json({ error: msg });
const toPence = pounds => Math.round(Number(pounds) * 100);
const cleanName = v => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, 60) : '');
const slug = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item';

module.exports = async function handler(req, res) {
  if (!requireAdmin(req, res)) return;
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'Database not configured' });

  if (req.method === 'GET') {
    const [items, toppings] = await Promise.all([
      db.from('menu_items').select('id,name,price_pence,category,available').eq('archived', false).order('sort_order'),
      db.from('toppings').select('id,name,price_pence,available').eq('archived', false).order('sort_order')
    ]);
    if (items.error || toppings.error) return res.status(500).json({ error: 'Could not load menu' });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ items: items.data, toppings: toppings.data });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { action, kind } = req.body || {};
  if (!['item', 'topping'].includes(kind)) return bad(res, 'Invalid request');
  const table = kind === 'item' ? 'menu_items' : 'toppings';
  const key = req.body.key;
  const keyOk = kind === 'item' ? typeof key === 'string' : Number.isInteger(key);

  try {
    if (action === 'toggle') {
      if (!keyOk || typeof req.body.available !== 'boolean') return bad(res, 'Invalid request');
      await run(db.from(table).update({ available: req.body.available }).eq('id', key));
    } else if (action === 'archive') {
      if (!keyOk) return bad(res, 'Invalid request');
      await run(db.from(table).update({ archived: true, available: false }).eq('id', key));
    } else if (action === 'update') {
      if (!keyOk) return bad(res, 'Invalid request');
      const patch = {};
      if (req.body.name !== undefined) { const name = cleanName(req.body.name); if (!name) return bad(res, 'Please enter a name'); patch.name = name; }
      if (req.body.price !== undefined) { const p = toPence(req.body.price); if (!Number.isInteger(p) || p < 0 || p > 20000) return bad(res, 'Please enter a price between £0 and £200'); patch.price_pence = p; }
      if (!Object.keys(patch).length) return bad(res, 'Nothing to change');
      await run(db.from(table).update(patch).eq('id', key));
    } else if (action === 'add') {
      const name = cleanName(req.body.name);
      const price = toPence(req.body.price);
      if (!name) return bad(res, 'Please enter a name');
      if (!Number.isInteger(price) || price < 0 || price > 20000) return bad(res, 'Please enter a price between £0 and £200');
      const last = await run(db.from(table).select('sort_order').order('sort_order', { ascending: false }).limit(1));
      const sort_order = (last[0]?.sort_order || 0) + 1;
      if (kind === 'topping') {
        await run(db.from('toppings').insert({ name, price_pence: price, sort_order }));
      } else {
        const category = ['side', 'drink'].includes(req.body.category) ? req.body.category : null;
        if (!category) return bad(res, 'Choose drink or side');
        // Unique, readable id: "coca-cola", then "coca-cola-2" and so on.
        const base = slug(name);
        const taken = await run(db.from('menu_items').select('id').like('id', `${base}%`));
        let id = base, n = 2;
        while (taken.some(r => r.id === id)) id = `${base}-${n++}`;
        await run(db.from('menu_items').insert({ id, name, price_pence: price, category, sort_order, ingredients: [] }));
      }
    } else return bad(res, 'Invalid request');
    res.status(200).json({ ok: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Could not save. Please try again.' });
  }
};

async function run(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}
