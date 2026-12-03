import { clearSession } from '../lib/auth.js';
import { send } from '../lib/http.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    send(res, 405, { error: 'Method not allowed' });
    return;
  }
  clearSession(res);
  send(res, 200, { ok: true });
}
