import { sendJson, clearSessionCookie, guardMutation } from '../_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, { error: 'Method not allowed.' }, 405);
  if (guardMutation(req, res)) return;
  return sendJson(res, { ok: true }, 200, { 'Set-Cookie': clearSessionCookie() });
}
