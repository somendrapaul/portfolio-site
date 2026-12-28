import { json, missingSetup, isAuthed, adminUsername } from '../_lib.js';

export default async function handler(request) {
  if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
  const missing = missingSetup();
  return json({
    configured: missing.length === 0,
    missing,
    authenticated: missing.length === 0 && isAuthed(request),
    username: adminUsername(),
  });
}
