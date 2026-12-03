import { getSession } from '../lib/auth.js';
import { send } from '../lib/http.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('allow', 'GET');
    send(res, 405, { error: 'Method not allowed' });
    return;
  }
  const session = getSession(req);
  if (!session) {
    send(res, 401, { error: 'Not signed in' });
    return;
  }
  send(res, 200, { email: session.email });
}
