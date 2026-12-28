import { sendJson, missingSetup, isAuthed, adminUsername } from '../_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return sendJson(res, { error: 'Method not allowed.' }, 405);
  const missing = missingSetup();
  return sendJson(res, {
    configured: missing.length === 0,
    missing,
    authenticated: missing.length === 0 && isAuthed(req),
    username: adminUsername(),
  });
}
