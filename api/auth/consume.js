import { metric } from '@vercel/functions';
import { clearSession, hashValue, setSession } from '../lib/auth.js';
import { readJson, removeBlob } from '../lib/blob.js';

export default async function handler(req, res) {
  try {
    if (req.method !== 'GET') {
      res.setHeader('allow', 'GET');
      res.statusCode = 405;
      res.end();
      return;
    }

    const token = new URL(req.url || '/', 'https://localhost').searchParams.get('token') || '';
    const key = token ? 'auth/links/' + hashValue(token) + '.json' : '';
    const link = key ? await readJson(key) : null;
    if (!link || !link.email || Number(link.expiresAt) < Date.now()) {
      clearSession(res);
      res.statusCode = 302;
      res.setHeader('location', '/?auth=expired');
      res.end();
      return;
    }

    await removeBlob(key);
    setSession(res, link.email);
    metric('auth.magic_link_consumed', 1, { outcome: 'success' });
    res.statusCode = 302;
    res.setHeader('location', '/?auth=success');
    res.end();
  } catch (error) {
    console.error(error);
    metric('auth.magic_link_consumed', 1, { outcome: 'error' });
    res.statusCode = 302;
    res.setHeader('location', '/?auth=error');
    res.end();
  }
}
