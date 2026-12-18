import { createHash } from 'node:crypto';
import { getStore } from '@netlify/blobs';
import { verifyFirebaseToken } from '../lib/firebase.mjs';
import { transact } from '../lib/arena.mjs';

const verbs = new Set(['state', 'search', 'invite', 'join', 'answer', 'cancel', 'forfeit', 'dismiss']);
const json = (body, status = 200) => Response.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
});

// A stable public alias avoids exposing a student's email or full Google name.
export function identify(uid) {
  const id = createHash('sha256').update('fizai-duel:' + uid).digest('hex');
  const names = ['Photon','Quark','Proton','Pulsar','Boson','Nova','Ion','Orbit','Atom','Vega','Helix','Lumen'];
  return { id, name: names[parseInt(id.slice(0, 2), 16) % names.length] + ' ' + id.slice(2, 6).toUpperCase() };
}

export default async function handler(request) {
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  const token = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') || '')?.[1];
  if (!token) return json({ error: 'auth' }, 401);
  let cmd;
  try {
    const raw = await request.text();
    if (raw.length > 512) return json({ error: 'payload' }, 413);
    cmd = JSON.parse(raw);
    if (!verbs.has(cmd?.action)) return json({ error: 'action' }, 400);
  } catch { return json({ error: 'payload' }, 400); }
  let uid;
  try { uid = await verifyFirebaseToken(token); }
  catch { return json({ error: 'auth' }, 401); }
  try {
    const store = getStore({ name: 'fizai-duels', consistency: 'strong' });
    return json(await transact(store, identify(uid), cmd));
  } catch (err) {
    console.error('Duel storage unavailable', err.name);
    return json({ error: 'busy' }, 503);
  }
}
