// POST /api/admin-login { password } -> { token }
const { checkPassword, signToken } = require('./_lib/auth');

const failures = new Map();   // ip -> { count, until }  (best-effort throttle)

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
  const record = failures.get(ip);
  if (record && record.until > Date.now()) return res.status(429).json({ error: 'Too many tries. Wait a minute and try again.' });
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!checkPassword(password)) {
    const count = (record?.count || 0) + 1;
    failures.set(ip, { count, until: count >= 5 ? Date.now() + 60000 : 0 });
    return res.status(401).json({ error: 'That password is not right' });
  }
  failures.delete(ip);
  res.status(200).json({ token: signToken() });
};
