import {
  sendJson, guardAdmin, requestUrl, guardMutation, readJson, listAlbums, saveAlbum, deleteBlobs,
  sanitizeAlbum, validBlobUrl, validPathname, adminAlbum, PDF_PREFIX, COVER_PREFIX,
} from '../_lib.js';

const ID_RE = /^[a-z0-9][a-z0-9-]{7,79}$/;

function fileFields(input, existing = {}) {
  const out = {};
  if (input.pdfUrl !== undefined || !existing.pdfUrl) {
    if (!validBlobUrl(input.pdfUrl, PDF_PREFIX) || !validPathname(input.pdfPathname, PDF_PREFIX)) {
      return { error: 'Album PDF upload is missing or invalid.' };
    }
    out.pdfUrl = input.pdfUrl;
    out.pdfPathname = input.pdfPathname;
    out.fileSize = Number.isFinite(Number(input.fileSize)) ? Math.max(0, Math.trunc(Number(input.fileSize))) : null;
    out.pageCount = Number.isInteger(Number(input.pageCount)) && Number(input.pageCount) > 0 ? Number(input.pageCount) : null;
  }
  if (input.coverUrl !== undefined) {
    if (input.coverUrl === '' || input.coverUrl === null) {
      out.coverUrl = '';
      out.coverPathname = '';
    } else if (validBlobUrl(input.coverUrl, COVER_PREFIX) && validPathname(input.coverPathname, COVER_PREFIX)) {
      out.coverUrl = input.coverUrl;
      out.coverPathname = input.coverPathname;
    } else {
      return { error: 'Cover image upload is invalid.' };
    }
  }
  return { fields: out };
}

export default async function handler(req, res) {
  if (guardAdmin(req, res)) return;

  try {
    if (req.method === 'GET') {
      const albums = await listAlbums();
      return sendJson(res, { albums: albums.map(adminAlbum) });
    }

    if (guardMutation(req, res)) return;

    if (req.method === 'POST') {
      const input = await readJson(req);
      if (!input || !ID_RE.test(input.id || '')) return sendJson(res, { error: 'Invalid album id.' }, 400);
      const existing = await listAlbums();
      if (existing.some(a => a.id === input.id)) return sendJson(res, { error: 'This album already exists.' }, 409);
      const { album, error } = sanitizeAlbum(input);
      if (error) return sendJson(res, { error }, 400);
      const files = fileFields(input);
      if (files.error) return sendJson(res, { error: files.error }, 400);
      const now = new Date().toISOString();
      const saved = await saveAlbum({ id: input.id, ...album, ...files.fields, createdAt: now, updatedAt: now });
      return sendJson(res, { album: adminAlbum(saved) }, 201);
    }

    if (req.method === 'PUT') {
      const input = await readJson(req);
      if (!input || !ID_RE.test(input.id || '')) return sendJson(res, { error: 'Invalid album id.' }, 400);
      const existing = (await listAlbums()).find(a => a.id === input.id);
      if (!existing) return sendJson(res, { error: 'Album not found.' }, 404);
      const { album, error } = sanitizeAlbum(input, existing);
      if (error) return sendJson(res, { error }, 400);
      const files = fileFields(input, existing);
      if (files.error) return sendJson(res, { error: files.error }, 400);
      const oldUrls = [];
      if (files.fields.pdfUrl && files.fields.pdfUrl !== existing.pdfUrl) oldUrls.push(existing.pdfUrl);
      if (files.fields.coverUrl !== undefined && files.fields.coverUrl !== existing.coverUrl) oldUrls.push(existing.coverUrl);
      const saved = await saveAlbum({ ...album, ...files.fields, updatedAt: new Date().toISOString() });
      if (oldUrls.length) { try { await deleteBlobs(oldUrls); } catch { /* best effort */ } }
      return sendJson(res, { album: adminAlbum(saved) });
    }

    if (req.method === 'DELETE') {
      const id = requestUrl(req).searchParams.get('id') || '';
      if (!ID_RE.test(id)) return sendJson(res, { error: 'Invalid album id.' }, 400);
      const existing = (await listAlbums()).find(a => a.id === id);
      if (!existing) return sendJson(res, { error: 'Album not found.' }, 404);
      await deleteBlobs([existing.pdfUrl, existing.coverUrl, existing._metaUrl]);
      return sendJson(res, { ok: true });
    }

    return sendJson(res, { error: 'Method not allowed.' }, 405);
  } catch (err) {
    console.error('admin albums failed', err && err.message);
    return sendJson(res, { error: 'Something went wrong on the server. Please try again.' }, 500);
  }
}
