import { metric } from '@vercel/functions';
import { isValidEmail, normalizeEmail, requireAuth, userIdFor } from './lib/auth.js';
import { readJson, writeJson } from './lib/blob.js';
import { readJson as readBody, send } from './lib/http.js';

function settingsKey(userId) {
  return 'u/' + userId + '/settings.json';
}

function defaults(email) {
  return {
    reminderEnabled: true,
    reminderEmail: normalizeEmail(email),
    reminderSubject: 'Your syllabus has pending topics',
    reminderTime: '12:35',
    timezone: 'Africa/Accra'
  };
}

function publicSettings(settings) {
  return {
    reminderEnabled: Boolean(settings.reminderEnabled),
    reminderEmail: settings.reminderEmail,
    reminderSubject: settings.reminderSubject,
    reminderTime: settings.reminderTime,
    timezone: settings.timezone
  };
}

function validTimezone(timezone) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
    return true;
  } catch (error) {
    return false;
  }
}

export default async function handler(req, res) {
  const session = requireAuth(req, res);
  if (!session) return;

  const key = settingsKey(userIdFor(session.email));

  try {
    if (req.method === 'GET') {
      const saved = await readJson(key);
      const settings = { ...defaults(session.email), ...(saved || {}) };
      if (!saved) await writeJson(key, { ...settings, lastSentDate: '' });
      send(res, 200, publicSettings(settings));
      return;
    }

    if (req.method === 'PATCH') {
      const body = await readBody(req);
      const saved = await readJson(key);
      const current = { ...defaults(session.email), ...(saved || {}) };
      const next = { ...current };

      if (typeof body.reminderEnabled === 'boolean') next.reminderEnabled = body.reminderEnabled;
      if (body.reminderEmail !== undefined) {
        const email = normalizeEmail(body.reminderEmail);
        if (!isValidEmail(email)) {
          send(res, 400, { error: 'Invalid reminder email' });
          return;
        }
        next.reminderEmail = email;
      }
      if (body.reminderSubject !== undefined) {
        const subject = String(body.reminderSubject).trim().slice(0, 120);
        if (!subject) {
          send(res, 400, { error: 'Subject cannot be empty' });
          return;
        }
        next.reminderSubject = subject;
      }
      if (body.reminderTime !== undefined) {
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(body.reminderTime))) {
          send(res, 400, { error: 'Invalid reminder time' });
          return;
        }
        next.reminderTime = String(body.reminderTime);
      }
      if (body.timezone !== undefined) {
        if (!validTimezone(String(body.timezone))) {
          send(res, 400, { error: 'Invalid timezone' });
          return;
        }
        next.timezone = String(body.timezone);
      }

      await writeJson(key, { ...next, lastSentDate: current.lastSentDate || '' });
      metric('settings.updated', 1, { outcome: 'success' });
      send(res, 200, publicSettings(next));
      return;
    }

    res.setHeader('allow', 'GET, PATCH');
    send(res, 405, { error: 'Method not allowed' });
  } catch (error) {
    console.error(error);
    metric('settings.updated', 1, { outcome: 'error' });
    send(res, 500, { error: 'Settings request failed' });
  }
}
