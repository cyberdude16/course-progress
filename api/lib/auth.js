import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { send } from './http.js';

const COOKIE = 'cp_session';
const TTL_SECONDS = 30 * 24 * 60 * 60;

function secret() {
  const value = process.env.AUTH_SECRET;
  if (!value) throw new Error('AUTH_SECRET must be configured');
  return value;
}

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ''));
}

export function hashValue(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

export function userIdFor(email) {
  return hashValue(normalizeEmail(email)).slice(0, 32);
}

export function randomToken() {
  return randomBytes(32).toString('base64url');
}

export function isAllowed(email) {
  const allowed = (process.env.ALLOWED_EMAILS || process.env.REMINDER_TO || '')
    .split(',')
    .map(normalizeEmail)
    .filter(Boolean);
  return allowed.length === 0 || allowed.includes(normalizeEmail(email));
}

function signToken(email) {
  const payload = Buffer.from(JSON.stringify({ email: normalizeEmail(email), exp: Math.floor(Date.now() / 1000) + TTL_SECONDS }))
    .toString('base64url');
  const signature = createHmac('sha256', secret()).update(payload).digest('base64url');
  return payload + '.' + signature;
}

function verifyToken(token) {
  const [payload, signature] = String(token || '').split('.');
  if (!payload || !signature) return null;
  const expected = createHmac('sha256', secret()).update(payload).digest('base64url');
  const given = Buffer.from(signature);
  const correct = Buffer.from(expected);
  if (given.length !== correct.length || !timingSafeEqual(given, correct)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.email || !Number(data.exp) || data.exp * 1000 < Date.now()) return null;
    return data;
  } catch (error) {
    return null;
  }
}

function cookies(req) {
  const header = req.headers.cookie || '';
  const result = {};
  header.split(';').forEach(function (part) {
    const index = part.indexOf('=');
    if (index < 0) return;
    result[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  });
  return result;
}

export function getSession(req) {
  const token = cookies(req)[COOKIE];
  return token ? verifyToken(token) : null;
}

export function requireAuth(req, res) {
  const session = getSession(req);
  if (!session) {
    send(res, 401, { error: 'Sign in required' });
    return null;
  }
  return session;
}

export function setSession(res, email) {
  const token = signToken(email);
  res.setHeader('set-cookie', COOKIE + '=' + token + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + TTL_SECONDS);
}

export function clearSession(res) {
  res.setHeader('set-cookie', COOKIE + '=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
}
