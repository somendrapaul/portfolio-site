import { handleUpload } from '@vercel/blob/client';
import { json, isConfigured, isAuthed, PDF_PREFIX, COVER_PREFIX, MAX_PDF_BYTES, MAX_COVER_BYTES, readJson } from '../_lib.js';

// Client-direct upload token endpoint: the browser sends PDF bytes straight
// to Vercel Blob, so large album PDFs never pass through this function.
// A token is only issued to a logged-in admin, for album paths only.
export default async function handler(request) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  if (!isConfigured()) return json({ error: 'Admin setup is not complete yet.' }, 503);
  const body = await readJson(request);
  if (!body) return json({ error: 'Bad request.' }, 400);
  try {
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        if (!isAuthed(request)) throw new Error('Please log in again.');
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
    return json(result);
  } catch (err) {
    return json({ error: (err && err.message) || 'Upload could not be started.' }, 400);
  }
}
