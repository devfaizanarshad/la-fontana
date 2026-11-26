// GET /api/menu — public menu and toppings, read from Supabase.
const { getDb } = require('./_lib/db');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const db = getDb();
  if (!db) return res.status(503).json({ error: 'Database not configured' });
  const [items, toppings] = await Promise.all([
    db.from('menu_items').select('id,name,price_pence,ingredients,note,allergens,available,category').eq('archived', false).order('sort_order'),
    db.from('toppings').select('name,price_pence,available').eq('archived', false).order('sort_order')
  ]);
  if (items.error || toppings.error) {
    console.error(items.error || toppings.error);
    return res.status(500).json({ error: 'Could not load menu' });
  }
  res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=120');
  res.status(200).json({
    items: items.data.map(i => ({
      id: i.id, name: i.name, price: i.price_pence / 100, ingredients: i.ingredients, category: i.category,
      note: i.note || undefined, allergens: i.allergens, available: i.available
    })),
    toppings: toppings.data.filter(t => t.available).map(t => ({ name: t.name, price: t.price_pence / 100 }))
  });
};
