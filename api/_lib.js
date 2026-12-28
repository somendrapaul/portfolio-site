import { createHmac, createHash, timingSafeEqual } from 'node:crypto';
import { list, put, del } from '@vercel/blob';

export const META_PREFIX = 'albums/meta/';
export const PDF_PREFIX = 'albums/pdf/';
export const COVER_PREFIX = 'albums/cover/';
export const MAX_PDF_BYTES = 250 * 1024 * 1024;
export const MAX_COVER_BYTES = 10 * 1024 * 1024;
const COOKIE = 'sp_admin';
const SESSION_DAYS = 7;

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders },
  });
}

export function missingSetup() {
  const missing = [];
  if (!process.env.BLOB_READ_WRITE_TOKEN) missing.push('BLOB_READ_WRITE_TOKEN');
  if (!process.env.ADMIN_PASSWORD && !process.env.ADMIN_PASSWORD_HASH) missing.push('ADMIN_PASSWORD');
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 24) missing.push('SESSION_SECRET');
  return missing;
}
export function isConfigured() { return missingSetup().length === 0; }

function b64url(buf) { return Buffer.from(buf).toString('base64url'); }
function sign(payload) {
  return createHmac('sha256', process.env.SESSION_SECRET).update(payload).digest('base64url');
}
export function makeSessionCookie() {
  const payload = b64url(JSON.stringify({ sub: 'admin', exp: Date.now() + SESSION_DAYS * 864e5 }));
  const value = payload + '.' + sign(payload);
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}
export function clearSessionCookie() {
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
export function isAuthed(request) {
  if (!process.env.SESSION_SECRET) return false;
  const cookie = request.headers.get('cookie') || '';
  const match = cookie.split(';').map(s => s.trim()).find(s => s.startsWith(COOKIE + '='));
  if (!match) return false;
  const value = match.slice(COOKIE.length + 1);
  const dot = value.lastIndexOf('.');
  if (dot < 1) return false;
  const payload = value.slice(0, dot);
  const sig = value.slice(dot + 1);
  const expected = sign(payload);
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return data.sub === 'admin' && typeof data.exp === 'number' && data.exp > Date.now();
  } catch { return false; }
}

export function checkPassword(password) {
  if (typeof password !== 'string' || !password) return false;
  if (process.env.ADMIN_PASSWORD_HASH) {
    const hash = createHash('sha256').update(password).digest('hex');
    const a = Buffer.from(hash), b = Buffer.from(process.env.ADMIN_PASSWORD_HASH.trim().toLowerCase());
    return a.length === b.length && timingSafeEqual(a, b);
  }
  if (process.env.ADMIN_PASSWORD) {
    // Hash both sides so timingSafeEqual always compares equal-length buffers.
    const a = createHash('sha256').update(password).digest();
    const b = createHash('sha256').update(process.env.ADMIN_PASSWORD).digest();
    return timingSafeEqual(a, b);
  }
  return false;
}
export function adminUsername() { return process.env.ADMIN_USERNAME || 'admin'; }

export function guardAdmin(request) {
  if (!isConfigured()) return json({ error: 'Admin setup is not complete yet.', missing: missingSetup() }, 503);
  if (!isAuthed(request)) return json({ error: 'Please log in again.' }, 401);
  return null;
}
// CSRF guard for mutating admin calls: custom header + same-origin check.
export function guardMutation(request) {
  if (request.headers.get('x-admin-request') !== '1') return json({ error: 'Bad request.' }, 400);
  const origin = request.headers.get('origin');
  if (origin) {
    try {
      if (new URL(origin).host !== new URL(request.url).host) return json({ error: 'Bad origin.' }, 403);
    } catch { return json({ error: 'Bad origin.' }, 403); }
  }
  return null;
}

export async function readJson(request) {
  try { return await request.json(); } catch { return null; }
}

function cleanStr(v, max) { return typeof v === 'string' ? v.trim().slice(0, max) : ''; }

export function sanitizeAlbum(input, existing = {}) {
  const title = cleanStr(input.title, 140);
  if (!title) return { error: 'Album title is required.' };
  const yearRaw = input.year === '' || input.year == null ? null : Number(input.year);
  const year = yearRaw && Number.isInteger(yearRaw) && yearRaw >= 1900 && yearRaw <= 2100 ? yearRaw : null;
  const orderRaw = Number(input.order);
  return {
    album: {
      ...existing,
      title,
      category: cleanStr(input.category, 60),
      year,
      description: cleanStr(input.description, 600),
      visibility: input.visibility === 'private' ? 'private' : 'public',
      featured: input.featured === true,
      order: Number.isFinite(orderRaw) ? Math.max(-999, Math.min(999, Math.trunc(orderRaw))) : 0,
    },
  };
}

export function validBlobUrl(url, prefix) {
  if (typeof url !== 'string') return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname.endsWith('.blob.vercel-storage.com') && u.pathname.startsWith('/' + prefix);
  } catch { return false; }
}
export function validPathname(pathname, prefix) {
  return typeof pathname === 'string' && pathname.startsWith(prefix) && !pathname.includes('..') && pathname.length < 300;
}

export async function listAlbums() {
  const metas = [];
  let cursor;
  do {
    const page = await list({ prefix: META_PREFIX, limit: 100, cursor });
    for (const blob of page.blobs) {
      try {
        const res = await fetch(blob.url, { cache: 'no-store' });
        if (!res.ok) continue;
        const data = await res.json();
        if (data && typeof data.id === 'string' && typeof data.title === 'string') {
          metas.push({ ...data, _metaUrl: blob.url, _metaPathname: blob.pathname });
        }
      } catch { /* skip unreadable metadata */ }
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  metas.sort((a, b) =>
    (b.featured === true) - (a.featured === true) ||
    (a.order || 0) - (b.order || 0) ||
    String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return metas;
}

export async function saveAlbum(album) {
  const { _metaUrl, _metaPathname, ...data } = album;
  const blob = await put(`${META_PREFIX}${data.id}.json`, JSON.stringify(data), {
    access: 'public',
    addRandomSuffix: true,
    contentType: 'application/json',
    cacheControlMaxAge: 60,
  });
  if (_metaUrl && _metaUrl !== blob.url) {
    try { await del(_metaUrl); } catch { /* old metadata cleanup is best-effort */ }
  }
  return { ...data, _metaUrl: blob.url, _metaPathname: blob.pathname };
}

export function publicAlbum(a) {
  return {
    id: a.id, title: a.title, category: a.category || '', year: a.year || null,
    description: a.description || '', coverUrl: a.coverUrl || '', pdfUrl: a.pdfUrl,
    pageCount: a.pageCount || null, featured: a.featured === true,
  };
}
export function adminAlbum(a) {
  const { _metaUrl, _metaPathname, ...rest } = a;
  return rest;
}
export async function deleteBlobs(urls) {
  const clean = [...new Set(urls.filter(u => typeof u === 'string' && u.startsWith('https://')))];
  if (clean.length) await del(clean);
}
