import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { makeRound } from './questions.mjs';

export const LEVELS = [100, 501, 751, 901, 1051, 1201, 1351, 1531, 1751, 2001];
export const level = elo => LEVELS.filter(min => elo >= min).length;
export function change(elo, other, score) {
  const expected = 1 / (1 + 10 ** ((other - elo) / 400));
  const raw = Math.round(50 * (score - expected));
  const delta = score === 1 ? Math.max(1, raw) : score === 0 ? Math.min(-1, raw) : raw;
  // Keep the floor without creating points when the losing player is at 100.
  return Math.max(100 - elo, Math.min(other - 100, delta));
}

const ROUND_MS = 90_000;
const READY_MS = 5_000;
const LEASE_MS = 18_000;
const RETAIN_MS = 15 * 60_000;
const initial = () => ({ players: {}, queue: {}, games: {}, last: {} });
const blank = name => ({ name, elo: 1000, wins: 0, losses: 0, draws: 0 });
const PLACEMENTS = 10;
// Ranked counters already exclude friendlies and void games, including legacy records.
const played = p => p.wins + p.losses + p.draws;
const placed = p => played(p) >= PLACEMENTS;
function profile(p) {
  const { name, wins, losses, draws } = p;
  const stats = { name, wins, losses, draws, placements: Math.min(played(p), PLACEMENTS) };
  return placed(p) ? { ...stats, elo: p.elo, level: level(p.elo) } : stats;
}
const waitingRange = (item, now) => 150 + Math.floor((now - item.since) / 10_000) * 100;
const score = (game, i) => game.choices[i].reduce((n, option, j) => n + Number(option === game.questions[j].answer), 0);
const other = i => 1 - i;

function finish(db, game, now, quitter = -1) {
  const players = game.ids.map(id => db.players[id]);
  const points = [score(game, 0), score(game, 1)];
  const empty = quitter < 0 && game.choices.every(a => !a.length);
  const winner = quitter >= 0 ? other(quitter) : points[0] === points[1] ? -1 : Number(points[1] > points[0]);
  const delta = game.ranked && !empty
    ? change(players[0].elo, players[1].elo, winner < 0 ? 0.5 : Number(winner === 0)) : 0;
  game.done = { winner, empty, quitter, delta, points, at: now };
  for (const [i, id] of game.ids.entries()) {
    if (game.ranked && !empty) {
      const player = db.players[id];
      player.elo += i ? -delta : delta;
      player[winner < 0 ? 'draws' : winner === i ? 'wins' : 'losses']++;
    }
    db.last[id] = game.id;
  }
}

// A single conditional write commits both players, the queue and the result together.
// No background worker is needed. Any subsequent request settles expired rounds.
function sweep(db, now) {
  for (const [id, entry] of Object.entries(db.queue)) {
    if (now >= entry.lease || now >= entry.expires) delete db.queue[id];
  }
  for (const game of Object.values(db.games)) {
    if (!game.done && now >= game.end) finish(db, game, now);
    if (!game.done) continue;
    if (now >= game.done.at + RETAIN_MS || game.ids.every(id => db.last[id] !== game.id)) {
      for (const id of game.ids) if (db.last[id] === game.id) delete db.last[id];
      delete db.games[game.id];
    }
  }
}

function start(db, uid, peer, now) {
  const slot = db.queue[peer];
  const start = now + READY_MS;
  const ids = [peer, uid];
  const game = {
    id: randomUUID(), ids, grade: slot.grade, ranked: !slot.code,
    start, end: start + ROUND_MS, choices: [[], []],
    players: ids.map(id => profile(db.players[id])),
    questions: makeRound(slot.grade)
  };
  db.games[game.id] = game;
  delete db.queue[peer];
  delete db.queue[uid];
  return game;
}

function pair(db, uid, now) {
  const mine = db.queue[uid];
  const gap = id => Math.abs(db.players[uid].elo - db.players[id].elo);
  const peer = Object.keys(db.queue)
    .filter(id => {
      const slot = db.queue[id];
      return id !== uid && !slot.code && mine.grade === slot.grade &&
        gap(id) <= Math.max(waitingRange(slot, now), waitingRange(mine, now));
    })
    .sort((a,b) => gap(a) - gap(b) || db.queue[a].since - db.queue[b].since)[0];
  return peer ? start(db, uid, peer, now) : null;
}

function snapshot(db, user, game, now, error) {
  const uid = user.id;
  const me = db.players[uid] || blank(user.name);
  const view = { now, me: profile(me), placementTotal: PLACEMENTS, levels: LEVELS, error };
  const slot = db.queue[uid];
  if (slot) {
    view.waiting = { ...slot, range: waitingRange(slot, now) };
    return view;
  }
  if (!game) {
    const ranks = Object.entries(db.players)
      .filter(([,p]) => placed(p))
      .sort(([a,x],[b,y]) => y.elo - x.elo || y.wins - x.wins || a.localeCompare(b));
    view.position = ranks.findIndex(([key]) => key === uid) + 1;
    view.me.challenger = view.me.level === 10 && view.position > 0 && view.position <= 1000;
    view.top = ranks.slice(0, 10).map(([key, p]) => ({ ...profile(p), self: key === uid, challenger: level(p.elo) === 10 }));
    return view;
  }
  const i = game.ids.indexOf(uid);
  const j = other(i);
  const count = game.choices[i].length;
  const info = view.game = {
    id: game.id, start: game.start, end: game.end, grade: game.grade, ranked: game.ranked,
    opponent: profile(game.players[j]), count, theirs: game.choices[j].length, total: game.questions.length
  };
  if (game.done) {
    const { winner, delta, quitter, empty, points } = game.done;
    info.result = {
      status: empty ? 'void' : winner < 0 ? 'draw' : winner === i ? 'win' : 'loss',
      quit: quitter >= 0, mine: points[i], theirs: points[j],
      review: game.questions.map((q, index) => ({ ...q, choice: game.choices[i][index] ?? null }))
    };
    if (game.ranked && !empty && placed(me)) {
      if (!placed(game.players[i])) info.result.placed = true;
      else info.result.delta = i ? -delta : delta;
    }
  } else if (now >= game.start && count < game.questions.length) {
    const { topic, given, find, unit, options } = game.questions[count];
    info.question = { topic, given, find, unit, options };
  }
  return view;
}

export function play(db, user, cmd, now) {
  const uid = user.id;
  sweep(db, now);
  let game = Object.values(db.games).find(g => !g.done && g.ids.includes(uid)) || db.games[db.last[uid]];
  const reply = error => snapshot(db, user, game, now, error);
  const slot = db.queue[uid];

  if (cmd.action === 'dismiss' && game?.done && cmd.game === game.id) {
    delete db.last[uid];
    game = null;
    return reply();
  }
  if (game) {
    if (!game.done && cmd.game === game.id) {
      const i = game.ids.indexOf(uid);
      if (cmd.action === 'forfeit') finish(db, game, now, i);
      if (cmd.action === 'answer' && now >= game.start) {
        const answers = game.choices[i];
        if (cmd.index === answers.length && cmd.index < game.questions.length &&
            Number.isInteger(cmd.choice) && cmd.choice >= 0 && cmd.choice < 4) {
          answers.push(cmd.choice);
          if (game.choices.every(a => a.length === game.questions.length)) finish(db, game, now);
        }
      }
    }
    return reply();
  }
  if (slot) {
    if (cmd.action === 'cancel' && cmd.slot === slot.id) delete db.queue[uid];
    else if (cmd.action === 'state') {
      if (now + LEASE_MS / 2 >= slot.lease) slot.lease = now + LEASE_MS;
      if (!slot.code) game = pair(db, uid, now);
    }
    return reply();
  }
  if (cmd.action === 'state' || cmd.action === 'cancel' || cmd.action === 'dismiss') return reply();
  if (!['join','search','invite'].includes(cmd.action)) return reply('expired');
  let host;
  if (cmd.action === 'join') {
    if (typeof cmd.code !== 'string' || !/^[0-9A-F]{8}$/.test(cmd.code)) return reply('code');
    host = Object.keys(db.queue).find(id => db.queue[id].code === cmd.code && id !== uid);
    if (!host) return reply('code');
  } else if (!Number.isInteger(cmd.grade) || cmd.grade < 7 || cmd.grade > 11) return reply('grade');

  const player = db.players[uid] ??= blank(user.name);
  player.name = user.name;
  if (host) game = start(db, uid, host, now);
  else {
    let code = null;
    if (cmd.action === 'invite') {
      do { code = randomBytes(4).toString('hex').toUpperCase(); }
      while (Object.values(db.queue).some(s => s.code === code));
    }
    db.queue[uid] = {
      id: randomUUID(), grade: cmd.grade, code, since: now, lease: now + LEASE_MS,
      expires: now + (code ? 600_000 : 180_000)
    };
    if (!code) game = pair(db, uid, now);
  }
  return reply();
}

export async function transact(store, user, cmd, clock = Date.now) {
  const key = 'arena-v1';
  for (let attempt = 0; attempt < 10; attempt++) {
    const current = await store.getWithMetadata(key, { type: 'json', consistency: 'strong' });
    const db = current?.data ?? initial();
    const before = JSON.stringify(db);
    const response = play(db, user, cmd, clock());
    if (JSON.stringify(db) === before) return response;
    const condition = current ? { onlyIfMatch: current.etag } : { onlyIfNew: true };
    if ((await store.setJSON(key, db, condition)).modified) return response;
    await delay(12 + Math.random() * 40 * (attempt + 1));
  }
  throw new Error('Busy arena');
}
