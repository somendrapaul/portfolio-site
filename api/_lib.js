import { createHmac, createHash, timingSafeEqual } from 'node:crypto';
import { list, put, del } from '@vercel/blob';

export const META_PREFIX = 'albums/meta/';
export const PDF_PREFIX = 'albums/pdf/';
export const COVER_PREFIX = 'albums/cover/';
export const MAX_PDF_BYTES = 250 * 1024 * 1024;
export const MAX_COVER_BYTES = 10 * 1024 * 1024;
const COOKIE = 'sp_admin';
const SESSION_DAYS = 7;

// Vercel Node functions are invoked as (req, res) with plain-object headers,
// not Web Fetch Request/Response. All handlers use these helpers.
export function sendJson(res, data, status = 200, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [key, value] of Object.entries(extraHeaders)) res.setHeader(key, value);
  res.end(body);
}

export function header(req, name) {
  const value = req && req.headers ? req.headers[name.toLowerCase()] : undefined;
  return Array.isArray(value) ? value.join(', ') : (value || '');
}

export function requestUrl(req) {
  return new URL((req && req.url) || '/', `https://${header(req, 'host') || 'localhost'}`);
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
export function isAuthed(req) {
  if (!process.env.SESSION_SECRET) return false;
  const cookie = header(req, 'cookie');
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

// Returns true when the request was denied (response already sent).
export function guardAdmin(req, res) {
  if (!isConfigured()) { sendJson(res, { error: 'Admin setup is not complete yet.', missing: missingSetup() }, 503); return true; }
  if (!isAuthed(req)) { sendJson(res, { error: 'Please log in again.' }, 401); return true; }
  return false;
}
// CSRF guard for mutating admin calls: custom header + same-origin check.
export function guardMutation(req, res) {
  if (header(req, 'x-admin-request') !== '1') { sendJson(res, { error: 'Bad request.' }, 400); return true; }
  const origin = header(req, 'origin');
  if (origin) {
    try {
      if (new URL(origin).host !== requestUrl(req).host) { sendJson(res, { error: 'Bad origin.' }, 403); return true; }
    } catch { sendJson(res, { error: 'Bad origin.' }, 403); return true; }
  }
  return false;
}

export async function readJson(req) {
  try {
    // Vercel's Node runtime pre-parses JSON bodies into req.body.
    if (req.body !== undefined && req.body !== null) {
      if (typeof req.body === 'object') return req.body;
      if (typeof req.body === 'string') return req.body ? JSON.parse(req.body) : null;
      if (Buffer.isBuffer(req.body)) return req.body.length ? JSON.parse(req.body.toString('utf8')) : null;
    }
    // Fallback: read the raw stream (capped; admin payloads are small).
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 256 * 1024) return null;
    }
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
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
