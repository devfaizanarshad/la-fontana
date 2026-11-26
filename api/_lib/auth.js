// Staff authentication: one shared password -> signed session token (kept on the kitchen tablet for 30 days).
const crypto = require('crypto');

const SESSION_MS = 30 * 24 * 3600 * 1000;
const secret = () => process.env.ADMIN_SESSION_SECRET || '';
const sha = value => crypto.createHash('sha256').update(String(value)).digest();

function checkPassword(input) {
  const expected = process.env.ADMIN_PASSWORD || '';
  if (!expected || !secret()) return false;
  return crypto.timingSafeEqual(sha(input), sha(expected));
}

function signToken() {
  const body = Buffer.from(JSON.stringify({ exp: Date.now() + SESSION_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token) {
  if (!secret() || typeof token !== 'string') return false;
  const [body, sig] = token.split('.');
  if (!body || !sig) return false;
  const expected = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try { return JSON.parse(Buffer.from(body, 'base64url').toString()).exp > Date.now(); } catch { return false; }
}

// Returns true if the request is from signed-in staff; otherwise sends 401 and returns false.
function requireAdmin(req, res) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ') && verifyToken(header.slice(7))) return true;
  res.status(401).json({ error: 'Please sign in' });
  return false;
}

module.exports = { checkPassword, signToken, requireAdmin };
