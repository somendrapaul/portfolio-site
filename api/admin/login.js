import { json, missingSetup, checkPassword, adminUsername, makeSessionCookie, guardMutation, readJson } from '../_lib.js';

// Best-effort in-memory rate limit (per warm serverless instance).
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 5;

function clientIp(request) {
  return (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
}

export default async function handler(request) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const bad = guardMutation(request);
  if (bad) return bad;
  const missing = missingSetup();
  if (missing.length) return json({ error: 'Admin setup is not complete yet.', missing }, 503);

  const ip = clientIp(request);
  const now = Date.now();
  const rec = attempts.get(ip);
  if (rec && rec.count >= MAX_FAILS && now - rec.first < WINDOW_MS) {
    return json({ error: 'Too many wrong attempts. Wait 15 minutes and try again.' }, 429);
  }

  const body = await readJson(request);
  const username = body && typeof body.username === 'string' ? body.username.trim() : '';
  const password = body && typeof body.password === 'string' ? body.password : '';

  // Small fixed delay slows password guessing.
  await new Promise(r => setTimeout(r, 600));

  if (username !== adminUsername() || !checkPassword(password)) {
    const cur = rec && now - rec.first < WINDOW_MS ? rec : { count: 0, first: now };
    cur.count += 1;
    attempts.set(ip, cur);
    return json({ error: 'Wrong username or password.' }, 401);
  }
  attempts.delete(ip);
  return json({ ok: true }, 200, { 'Set-Cookie': makeSessionCookie() });
}
