// api/counter.js - visitor counter for the physics portal.
// Total visits (real, never seeded) + one count per visitor per day.
// Uses an Upstash-compatible Redis REST endpoint from env:
//   KV_REST_API_URL / KV_REST_API_TOKEN  (Vercel Marketplace Upstash, or his own Upstash DB)
// If those are missing the endpoint answers 204 with no body, so the page shows nothing.
const crypto = require('crypto');

async function redis(commands) {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  const res = await fetch(url + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
  });
  if (!res.ok) return null;
  const out = await res.json();
  return Array.isArray(out) ? out.map(r => r && r.result) : null;
}

function visitorId(req) {
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const ua = req.headers['user-agent'] || '';
  const salt = process.env.COUNTER_SALT || 'phys-portal';
  return crypto.createHash('sha256').update(salt + '|' + ip + '|' + ua).digest('hex').slice(0, 32);
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  if (req.method !== 'GET') { res.status(405).end(); return; }
  const day = new Date().toISOString().slice(0, 10);
  const vid = visitorId(req);
  try {
    const r = await redis([
      ['SADD', 'visitors:' + day, vid],
      ['EXPIRE', 'visitors:' + day, 172800],
      ['SCARD', 'visitors:' + day],
      ['GET', 'total'],
    ]);
    if (!r) { res.status(204).end(); return; }
    // Only raise the total for a visitor we have not seen today.
    if (r[0] === 1) await redis([['INCR', 'total']]);
    const total = r[0] === 1 ? Number(r[3] || 0) + 1 : Number(r[3] || 0);
    res.status(200).json({ total, today: Number(r[2] || 0) });
  } catch (e) {
    res.status(204).end();
  }
};
