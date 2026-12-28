import { sendJson, listAlbums, publicAlbum } from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return sendJson(res, { error: 'Method not allowed.' }, 405);
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    // Setup pending: portfolio must keep working with an empty shelf.
    return sendJson(res, { albums: [], configured: false }, 200, { 'Cache-Control': 'public, s-maxage=30' });
  }
  try {
    const albums = (await listAlbums()).filter(a => a.visibility !== 'private').map(publicAlbum);
    return sendJson(res, { albums, configured: true }, 200, {
      'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
    });
  } catch (err) {
    console.error('albums list failed', err && err.message);
    return sendJson(res, { albums: [], configured: true, error: 'Albums could not be loaded right now.' }, 200, {
      'Cache-Control': 'public, s-maxage=15',
    });
  }
}
