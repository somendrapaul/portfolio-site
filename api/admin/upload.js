import { handleUpload } from '@vercel/blob/client';
import { sendJson, isConfigured, isAuthed, PDF_PREFIX, COVER_PREFIX, MAX_PDF_BYTES, MAX_COVER_BYTES, readJson } from '../_lib.js';

// Client-direct upload token endpoint: the browser sends PDF bytes straight
// to Vercel Blob, so large album PDFs never pass through this function.
// A token is only issued to a logged-in admin, for album paths only.
export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, { error: 'Method not allowed.' }, 405);
  if (!isConfigured()) return sendJson(res, { error: 'Admin setup is not complete yet.' }, 503);
  const body = await readJson(req);
  if (!body) return sendJson(res, { error: 'Bad request.' }, 400);
  try {
    const result = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async (pathname) => {
        if (!isAuthed(req)) throw new Error('Please log in again.');
        if (pathname.startsWith(PDF_PREFIX) && pathname.toLowerCase().endsWith('.pdf')) {
          return {
            allowedContentTypes: ['application/pdf'],
            maximumSizeInBytes: MAX_PDF_BYTES,
            addRandomSuffix: true,
            tokenPayload: JSON.stringify({ kind: 'pdf' }),
          };
        }
        if (pathname.startsWith(COVER_PREFIX) && /\.(jpe?g|png|webp)$/i.test(pathname)) {
          return {
            allowedContentTypes: ['image/jpeg', 'image/png', 'image/webp'],
            maximumSizeInBytes: MAX_COVER_BYTES,
            addRandomSuffix: true,
            tokenPayload: JSON.stringify({ kind: 'cover' }),
          };
        }
        throw new Error('That file type or path is not allowed.');
      },
      onUploadCompleted: async () => {
        // Album metadata is saved by the admin page right after upload,
        // once it has the blob URLs and the album details together.
      },
    });
    return sendJson(res, result);
  } catch (err) {
    return sendJson(res, { error: (err && err.message) || 'Upload could not be started.' }, 400);
  }
}
