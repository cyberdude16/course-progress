import { metric } from '@vercel/functions';
import { normalizeEmail, requireAuth, userIdFor } from './lib/auth.js';
import { readJson, writeJson } from './lib/blob.js';
import { readJson as readBody, send } from './lib/http.js';

const LEGACY_KEY = 'syllabus-progress.json';

function progressKey(userId) {
  return 'u/' + userId + '/progress.json';
}

async function ownerEmail() {
  return normalizeEmail(process.env.REMINDER_TO || '');
}

export default async function handler(req, res) {
  const session = requireAuth(req, res);
  if (!session) return;

  const userId = userIdFor(session.email);
  const key = progressKey(userId);

  try {
    if (req.method === 'GET') {
      let data = await readJson(key);
      if (!data && session.email === await ownerEmail()) {
        const legacy = await readJson(LEGACY_KEY);
        if (legacy && Array.isArray(legacy.courses)) {
          data = { courses: legacy.courses, updatedAt: Number(legacy.updatedAt) || 0 };
          await writeJson(key, data);
        }
      }
      data = data || { courses: [], updatedAt: 0 };
      metric('progress.read', 1, { outcome: 'success' });
      send(res, 200, {
        courses: Array.isArray(data.courses) ? data.courses : [],
        updatedAt: Number(data.updatedAt) || 0
      });
      return;
    }

    if (req.method === 'PUT') {
      const body = await readBody(req);
      if (!Array.isArray(body.courses)) {
        send(res, 400, { error: 'courses must be an array' });
        return;
      }
      if (body.courses.length > 500) {
        send(res, 400, { error: 'too many courses' });
        return;
      }
      const updatedAt = Number(body.updatedAt) || Date.now();
      await writeJson(key, { courses: body.courses, updatedAt });
      metric('progress.saved', 1, { outcome: 'success' });
      send(res, 200, { ok: true, updatedAt });
      return;
    }

    res.setHeader('allow', 'GET, PUT');
    send(res, 405, { error: 'Method not allowed' });
  } catch (error) {
    console.error(error);
    metric(req.method === 'PUT' ? 'progress.saved' : 'progress.read', 1, { outcome: 'error' });
    send(res, 500, { error: 'Storage request failed' });
  }
}
