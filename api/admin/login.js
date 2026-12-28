import { sendJson, header, missingSetup, checkPassword, adminUsername, makeSessionCookie, guardMutation, readJson } from '../_lib.js';

// Best-effort in-memory rate limit (per warm serverless instance).
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 5;

function clientIp(req) {
  return header(req, 'x-forwarded-for').split(',')[0].trim() || 'unknown';
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, { error: 'Method not allowed.' }, 405);
  if (guardMutation(req, res)) return;
  const missing = missingSetup();
  if (missing.length) return sendJson(res, { error: 'Admin setup is not complete yet.', missing }, 503);

  const ip = clientIp(req);
  const now = Date.now();
  const rec = attempts.get(ip);
  if (rec && rec.count >= MAX_FAILS && now - rec.first < WINDOW_MS) {
    return sendJson(res, { error: 'Too many wrong attempts. Wait 15 minutes and try again.' }, 429);
  }

  const body = await readJson(req);
  const username = body && typeof body.username === 'string' ? body.username.trim() : '';
  const password = body && typeof body.password === 'string' ? body.password : '';

  // Small fixed delay slows password guessing.
  await new Promise(r => setTimeout(r, 600));

  if (username !== adminUsername() || !checkPassword(password)) {
    const cur = rec && now - rec.first < WINDOW_MS ? rec : { count: 0, first: now };
    cur.count += 1;
    attempts.set(ip, cur);
    return sendJson(res, { error: 'Wrong username or password.' }, 401);
  }
  attempts.delete(ip);
  return sendJson(res, { ok: true }, 200, { 'Set-Cookie': makeSessionCookie() });
}
