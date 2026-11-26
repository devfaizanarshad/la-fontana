// Spam protection for POST /api/order. No extra database table needed.
//  1. Per-IP limit held in memory (best effort: serverless instances do not share memory).
//  2. A global flood guard, counted from the orders table, so it holds across every instance.
// There is deliberately no per-phone limit: a customer may place as many orders as they like.
const IP_WINDOW_MS = 10 * 60 * 1000, IP_MAX = 6;
const FLOOD_WINDOW_MS = 10 * 60 * 1000, FLOOD_MAX = 40;

const hits = new Map();   // ip -> [timestamps]

function clientIp(req) {
  const fwd = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket?.remoteAddress || 'unknown';
}

// Records this attempt and says whether the IP is over its limit.
function ipLimited(req) {
  const ip = clientIp(req), now = Date.now();
  const recent = (hits.get(ip) || []).filter(t => now - t < IP_WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some(t => now - t < IP_WINDOW_MS)) hits.delete(k);
  return recent.length > IP_MAX;
}

// True when the whole shop is being flooded with orders (bots), not for any one customer.
async function orderLimited(db) {
  const since = new Date(Date.now() - FLOOD_WINDOW_MS).toISOString();
  const { count, error } = await db.from('orders').select('id', { count: 'exact', head: true }).gte('created_at', since).neq('status', 'cancelled');
  if (error) { console.error(error); return false; }   // if the check itself fails, do not block real customers
  return count >= FLOOD_MAX;
}

module.exports = { ipLimited, orderLimited };
