import { metric } from '@vercel/functions';
import { hashValue, isAllowed, isValidEmail, normalizeEmail, randomToken } from '../lib/auth.js';
import { readJson, removeBlob, writeJson } from '../lib/blob.js';
import { readJson as readBody, send } from '../lib/http.js';

const CODE_TTL_MS = 10 * 60 * 1000;
const MIN_SEND_GAP_MS = 60 * 1000;

export default async function handler(req, res) {
  const startedAt = performance.now();
  try {
    if (req.method !== 'POST') {
      res.setHeader('allow', 'POST');
      send(res, 405, { error: 'Method not allowed' });
      return;
    }

    const body = await readBody(req);
    const email = normalizeEmail(body.email);
    if (!isValidEmail(email) || !isAllowed(email)) {
      metric('auth.magic_link_requested', 1, { outcome: 'rejected' });
      send(res, 200, { ok: true });
      return;
    }

    const rateKey = 'auth/rate/' + hashValue(email) + '.json';
    const rate = await readJson(rateKey, {});
    if (Date.now() - Number(rate.lastSentAt || 0) < MIN_SEND_GAP_MS) {
      metric('auth.magic_link_requested', 1, { outcome: 'throttled' });
      send(res, 200, { ok: true });
      return;
    }

    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.REMINDER_FROM || 'onboarding@resend.dev';
    if (!apiKey) throw new Error('RESEND_API_KEY must be configured');

    const token = randomToken();
    const key = 'auth/links/' + hashValue(token) + '.json';
    await writeJson(key, { email, expiresAt: Date.now() + CODE_TTL_MS });

    const appUrl = (process.env.APP_URL || 'https://course-progress-tau.vercel.app').replace(/\/$/, '');
    const link = appUrl + '/api/auth/consume?token=' + encodeURIComponent(token);
    const text = 'Sign in to Syllabus:\n\n' + link + '\n\nThis link expires in 10 minutes.';
    const html = '<p>Sign in to Syllabus:</p><p><a href="' + link + '">Sign in</a></p><p>This link expires in 10 minutes.</p>';

    const response = await fetch(process.env.RESEND_API_URL || 'https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + apiKey,
        'content-type': 'application/json',
        'idempotency-key': 'signin-' + hashValue(email) + '-' + Math.floor(Date.now() / MIN_SEND_GAP_MS)
      },
      body: JSON.stringify({
        from,
        to: [email],
        subject: 'Sign in to Syllabus',
        text,
        html
      })
    });

    if (!response.ok) {
      await removeBlob(key);
      throw new Error('Resend rejected the sign-in email (' + response.status + ')');
    }

    await writeJson(rateKey, { lastSentAt: Date.now() });
    metric('auth.magic_link_sent', 1, { outcome: 'success' });
    send(res, 200, { ok: true });
  } catch (error) {
    console.error(error);
    metric('auth.magic_link_requested', 1, { outcome: 'error' });
    send(res, 500, { error: 'Could not send sign-in email' });
  } finally {
    metric('auth.magic_link_duration_ms', performance.now() - startedAt);
  }
}
