import { randomBytes, randomUUID, randomInt } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { ref, member, season, getPlayer, socialActions, social, reward, dashboard } from './academy.mjs';
import { makeRound } from './questions.mjs';
import eligible from '../../standings.js';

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
export const blank = () => ({ elo: 1000, wins: 0, losses: 0, draws: 0 });
const PLACEMENTS = 10;
// Ranked counters already exclude friendlies and void games, including legacy records.
const played = p => p.wins + p.losses + p.draws;
export const placed = p => played(p) >= PLACEMENTS;
function profile(p, id) {
  const { wins, losses, draws } = p;
  const stats = { ref: ref(id), wear:p.club?.wear || p.wear || {}, wins, losses, draws, placements: Math.min(played(p), PLACEMENTS) };
  return placed(p) ? { ...stats, elo: p.elo, level: level(p.elo) } : stats;
}
const waitingRange = (item, now) => 150 + Math.floor((now - item.since) / 10_000) * 100;
const score = (game, i) => game.choices[i].reduce((n, option, j) => n + Number(option === game.questions[j].answer), 0);
const other = i => 1 - i;

const modes=['classic','blitz','survival','duo','war','cup'];
const modeOf=s=>s.mode || (s.ranked===false || s.code ? 'friendly':'classic');
const side=(g,i)=>Number(i>=g.ids.length/2);
const retired=(g,i)=>g.retired?.includes(i) || false;
const complete=(g,i)=>retired(g,i) || (g.mode==='survival' && score(g,i)<g.choices[i].length) || g.choices[i].length===g.questions.length;
const eventFor=(db,id)=>Object.values(db.cups).find(c=>c.live.includes(id));
const activeGame=(db,id)=>Object.values(db.games).find(g=>!g.done && g.ids.includes(id));
const required=s=>({duo:4,war:10,cup:s.size})[modeOf(s)] || 2;
function start(db,ids,slot,now,cup) {
  const mode=modeOf(slot);
  const start=now+(cup && cup.rounds.length>1 ? 12000:READY_MS);
  const questions=makeRound(slot.grade);
  if(mode==='blitz') questions.push(...makeRound(slot.grade));
  const game={
    id:randomUUID(),ids,grade:slot.grade,mode,ranked:mode==='classic' && !slot.code,
    private:!!slot.code,cup:cup?.id, start,end:start+(mode==='blitz'?60000:ROUND_MS),
    choices:ids.map(()=>[]),retired:[],times:ids.map(()=>0),
    players:ids.map(id=>profile(db.players[id],id)),questions
  };
  db.games[game.id]=game;
  for(const id of ids) { delete db.queue[id]; delete db.last[id]; }
  return game;
}

// Preliminary round gives byes to fill a power-of-two bracket.
function nextRound(db,cup,now) {
  const ids=cup.live;
  const n=ids.length, base=2**Math.floor(Math.log2(n));
  const count=n===base?n/2:n-base;
  const matches=[];
  cup.rounds.push(matches);
  for(let i=0;i<count;i++) {
    const pair=ids.slice(2*i,2*i+2);
    const g=start(db,pair,{mode:'cup',grade:cup.grade},now,cup);
    matches.push({ids:pair,game:g.id});
  }
  for(const id of ids.slice(count*2)) matches.push({ids:[id],winner:id});
}
function advanceCup(db,g,now) {
  const cup=db.cups[g.cup], round=cup.rounds.at(-1);
  const match=round.find(m=>m.game===g.id);
  match.winner=g.done.empty?null:g.ids[g.done.winner];
  match.score=g.done.points;
  cup.live=cup.live.filter(id=>!g.ids.includes(id) || id===match.winner);
  if(round.some(m=>m.winner===undefined)) return;
  cup.live=round.map(m=>m.winner).filter(Boolean);
  if(cup.live.length>1) return nextRound(db,cup,now);
  cup.champion=cup.live[0] || null;
  if(cup.champion) member(db.players[cup.champion]).cups++;
  cup.live=[]; cup.ended=now;
}
function cupInfo(cup,uid) {
  return {size:cup.size,grade:cup.grade,playing:cup.live.includes(uid),
    champion:cup.champion && ref(cup.champion),ended:cup.ended,
    rounds:cup.rounds.map(round=>round.map(m=>({
      refs:m.ids.map(ref),winner:m.winner && ref(m.winner),score:m.score
    })))};
}
function finish(db,g,now,quitter=-1) {
  if(g.done) return;
  const players=g.ids.map(id=>db.players[id]), points=[0,0];
  g.ids.forEach((_,i)=>{ points[side(g,i)]+=score(g,i); });
  const empty=quitter<0 && g.choices.every(a=>!a.length);
  let winner=quitter>=0 ? other(side(g,quitter)) : points[0]===points[1] ? -1 : Number(points[1]>points[0]);
  if(g.cup && !empty && winner<0) {
    const [a,b]=g.times.map(t=>t||Infinity);
    winner=a===b ? randomBytes(1)[0]%2 : Number(b<a);
  }
  const delta=g.ranked && !empty ? change(players[0].elo,players[1].elo,winner<0?0.5:Number(winner===0)):0;
  g.done={winner,empty,quitter,delta,points,at:now,awards:[]};
  for(const [i,id] of g.ids.entries()) {
    const me=players[i], team=side(g,i);
    if(!empty) {
      const status=winner<0?'draw':winner===team?'win':'loss';
      if(g.ranked) {
        me.elo+=i?-delta:delta;
        me[status==='draw'?'draws':status==='win'?'wins':'losses']++;
      }
      g.done.awards[i]=reward(db,g,i,status,now,[points[team],points[other(team)]]);
    }
    db.last[id]=g.id;
  }
  if(g.mode==='war' && winner>=0 && !empty) {
    const clan=db.clans[players[winner*5].club.clan];
    if(clan) clan.wins++;
  }
  if(g.cup) advanceCup(db,g,now);
}
function sweep(db,now) {
  for(const [id,entry] of Object.entries(db.queue)) {
    if(now>=entry.lease || now>=entry.expires) delete db.queue[id];
  }
  for(const g of Object.values(db.games)) {
    if(!g.done && now>=g.end) finish(db,g,now);
    if(!g.done) continue;
    if(now>=g.done.at+RETAIN_MS || g.ids.every(id=>db.last[id]!==g.id)) {
      for(const id of g.ids) if(db.last[id]===g.id) delete db.last[id];
      delete db.games[g.id];
    }
  }
  for(const cup of Object.values(db.cups)) if(cup.ended && now-cup.ended>=RETAIN_MS) delete db.cups[cup.id];
}
function candidates(db,s) {
  return Object.keys(db.queue).filter(id=>{
    const q=db.queue[id];
    return !q.code && modeOf(q)===modeOf(s) && q.grade===s.grade && q.size===s.size;
  }).sort((a,b)=>db.queue[a].since-db.queue[b].since);
}
function pair(db,uid,now) {
  const s=db.queue[uid], mode=modeOf(s);
  let ids=candidates(db,s);
  if(ids.length<required(s)) return;
  if(mode==='classic') {
    const gap=id=>Math.abs(db.players[uid].elo-db.players[id].elo);
    const peer=ids.filter(id=>id!==uid && gap(id)<=Math.max(waitingRange(db.queue[id],now),waitingRange(s,now)))
      .sort((a,b)=>gap(a)-gap(b))[0];
    if(peer) start(db,[peer,uid],s,now);
    return;
  }
  if(mode==='war') {
    const groups=new Map();
    for(const id of ids) {
      const key=db.players[id].club.clan;
      if(!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(id);
    }
    const teams=[...groups.values()].filter(a=>a.length>=5);
    if(teams.length<2) return;
    ids=teams[0].slice(0,5).concat(teams[1].slice(0,5));
  } else ids=ids.slice(0,required(s));
  if(mode==='cup') {
    for(const id of ids) delete db.queue[id];
    for(let i=ids.length-1;i>0;i--) {
      const k=randomInt(i+1);
      [ids[i],ids[k]]=[ids[k],ids[i]];
    }
    const cup={id:randomUUID(),size:ids.length,grade:s.grade,live:ids,rounds:[]};
    db.cups[cup.id]=cup;
    nextRound(db,cup,now);
  } else start(db,ids,s,now);
}
function snapshot(db, user, game, now, error, cmd) {
  const uid = user.id;
  const me = db.players[uid] || blank();
  const view = { now, me: profile(me, uid), placementTotal: PLACEMENTS, levels: LEVELS, error };
  const cup=eventFor(db,uid) || db.cups[game?.cup];
  if(cup) view.cup=cupInfo(cup,uid);
  const slot = db.queue[uid];
  if (slot) {
    const group=candidates(db,slot);
    view.waiting = { ...slot, range: waitingRange(slot, now),needed:required(slot),joined:group.length,
      allies:slot.mode==='war'?group.filter(id=>db.players[id].club.clan===me.club.clan).length:undefined };
    return view;
  }
  if (!game) {
    if(cup?.live.includes(uid)) return view;
    view.academy=dashboard(db,uid,now,cmd.action==='inspect'?cmd.ref:null);
    const ranks = Object.entries(db.players)
      .filter(([id,p]) => eligible(id) && placed(p))
      .sort(([a,x],[b,y]) => y.elo - x.elo || y.wins - x.wins || a.localeCompare(b));
    view.position = ranks.findIndex(([key]) => key === uid) + 1;
    view.me.challenger = view.me.level === 10 && view.position > 0 && view.position <= 1000;
    view.top = ranks.slice(0, 10).map(([key, p]) => ({ ...profile(p, key), self: key === uid, challenger: level(p.elo) === 10 }));
    return view;
  }
  const i = game.ids.indexOf(uid);
  const team=side(game,i), rival=other(team);
  const j=(i+game.ids.length/2)%game.ids.length;
  const count = game.choices[i].length;
  const info = view.game = {
    id: game.id, mode:modeOf(game), stopped:complete(game,i), start: game.start, end: game.end, grade: game.grade, ranked: game.ranked,
    opponent: profile(game.players[j], game.ids[j]), count, theirs: game.choices[j].length, total: game.questions.length
  };
  if(game.ids.length>2) {
    info.teams=[team,rival].map(t=>game.ids.flatMap((id,k)=>side(game,k)===t?
      [{ref:ref(id),wear:game.players[k].wear,count:game.choices[k].length,me:k===i,retired:retired(game,k)}]:[]));
  }
  if (game.done) {
    const { winner, delta, quitter, empty, points } = game.done;
    info.result = {
      status: empty ? 'void' : winner < 0 ? 'draw' : winner === team ? 'win' : 'loss',
      quit: quitter >= 0, mine: points[team], theirs: points[rival], award:game.done.awards?.[i], champion:cup?.champion===uid,
      review: game.questions.slice(0,game.mode==='survival'?count:game.questions.length).map((q, index) => ({ ...q, choice: game.choices[i][index] ?? null }))
    };
    if (game.ranked && !empty && placed(me)) {
      if (!placed(game.players[i])) info.result.placed = true;
      else info.result.delta = i ? -delta : delta;
    }
  } else if (now >= game.start && !info.stopped) {
    const { topic, given, find, unit, options } = game.questions[count];
    info.question = { topic, given, find, unit, options };
  }
  return view;
}

const sections = new Set(['dashboard','formulas','calculators','ai','quizzes','rating','reviews','play','pass','friends','clans','profile','store']);
export function expireActivity(db,now) {
  for(const p of Object.values(db.players)) if(p.live && now-p.live.at>=45000) delete p.live;
}
export function play(db,user,cmd,now) {
  const uid=user.id;
  season(db,now);
  db.cups ??= {};
  const player=db.players[uid] ??= blank();
  const c=member(player);
  expireActivity(db,now);
  if(cmd.action==='activity') {
    if(!sections.has(cmd.section)) {
      delete player.live;
    } else {
      player.live={section:cmd.section,at:now};
      if(cmd.section==='quizzes' && Number.isInteger(cmd.step) && cmd.step>=1 && cmd.step<=100) player.live.step=cmd.step;
      c.seen=now;
    }
    return {ok:true};
  }
  if(c.seen==null || now-c.seen>=25000) c.seen=now;
  sweep(db,now);
  if(cmd.action==='presence') return {
    requests:c.incoming.length,
    invites:Object.values(db.queue).filter(s=>s.target===ref(uid)).length,
    playing:!!(activeGame(db,uid)||eventFor(db,uid))
  };
  const current=()=>activeGame(db,uid) || db.games[db.last[uid]];
  const reply=error=>snapshot(db,user,current(),now,error,cmd);
  const slot=db.queue[uid], g=current();
  if(g?.done && cmd.game===g.id && cmd.action==='dismiss') {
    delete db.last[uid]; return reply();
  }
  if(g && !g.done) {
    if(cmd.game===g.id) {
      const i=g.ids.indexOf(uid);
      if(cmd.action==='forfeit' && !retired(g,i)) {
        if(g.ids.length===2) finish(db,g,now,i);
        else {
          g.retired.push(i);
          if(g.ids.every((_,k)=>side(g,k)!==side(g,i)||retired(g,k))) finish(db,g,now,i);
        }
      }
      if(cmd.action==='answer' && now>=g.start && !complete(g,i)) {
        const answers=g.choices[i];
        if(cmd.index===answers.length && Number.isInteger(cmd.choice) && cmd.choice>=0 && cmd.choice<4) {
          answers.push(cmd.choice);
          (g.times ??= [0,0])[i]=now;
          if(g.mode==='survival' && answers.length===g.questions.length && score(g,i)===answers.length)
            g.questions.push(...makeRound(g.grade));
        }
      }
      if(!g.done && g.ids.every((_,k)=>complete(g,k))) finish(db,g,now);
    }
    return reply();
  }
  if(eventFor(db,uid)) return reply();
  if(slot) {
    if(cmd.action==='cancel' && cmd.slot===slot.id) delete db.queue[uid];
    else if(cmd.action==='state') {
      if(now+LEASE_MS/2>=slot.lease) slot.lease=now+LEASE_MS;
      if(!slot.code) pair(db,uid,now);
    }
    return reply();
  }
  if(g && cmd.action!=='rematch') return reply();
  if(['state','cancel','dismiss'].includes(cmd.action)) return reply();
  if(socialActions.includes(cmd.action)) return reply(social(db,uid,cmd,now));
  if(!['search','invite','join','rematch','challenge'].includes(cmd.action)) return reply('expired');
  let mode=cmd.mode??'classic', grade=cmd.grade, target, size;
  if(cmd.action==='rematch') {
    if(!g?.done || g.id!==cmd.game || g.ids.length!==2 || g.cup) return reply('expired');
    target=ref(g.ids.find(k=>k!==uid)); grade=g.grade;
    mode=['blitz','survival'].includes(g.mode)?g.mode:'friendly';
  } else if(cmd.action==='challenge') {
    if(!c.friends.includes(cmd.ref)) return reply('missing');
    target=cmd.ref; mode='friendly';
  }
  if(cmd.action==='join') {
    if(typeof cmd.code!=='string'||!/^[0-9A-F]{8}$/.test(cmd.code)) return reply('code');
    const host=Object.keys(db.queue).find(id=>id!==uid && db.queue[id].code===cmd.code);
    if(!host || (db.queue[host].target && db.queue[host].target!==ref(uid))) return reply('code');
    start(db,[host,uid],db.queue[host],now); return reply();
  }
  if(!Number.isInteger(grade)||grade<7||grade>11) return reply('grade');
  if(target) {
    const peer=getPlayer(db,target);
    if(!peer || eventFor(db,peer) || activeGame(db,peer)) return reply('busy');
    if(db.queue[peer]?.target===ref(uid)) {
      start(db,[peer,uid],db.queue[peer],now); return reply();
    }
    if(db.queue[peer]) return reply('busy');
    delete db.last[uid];
  }
  let code=null;
  if(cmd.action!=='search') {
    if(!['survival','blitz'].includes(mode)) mode='friendly';
    do { code=randomBytes(4).toString('hex').toUpperCase(); }
    while(Object.values(db.queue).some(s=>s.code===code));
  } else {
    if(!modes.includes(mode)) return reply('mode');
    if(mode==='war' && !c.clan) return reply('clan');
    if(mode==='cup') {
      size=cmd.size;
      if(!Number.isInteger(size)||size<8||size>16) return reply('mode');
    }
  }
  db.queue[uid]={id:randomUUID(),grade,code,mode,size,target,since:now,lease:now+LEASE_MS,
    expires:now+(code||required({mode,size})>2?600000:180000)};
  if(!code) pair(db,uid,now);
  return reply();
}

export async function transact(store, user, cmd, clock = Date.now) {
  return updateArena(store,db=>play(db,user,cmd,clock()));
}

export async function updateArena(store, run) {
  const key = 'arena-v1';
  for (let attempt = 0; attempt < 10; attempt++) {
    const current = await store.getWithMetadata(key, { type: 'json', consistency: 'strong' });
    const db = current?.data ?? initial();
    const before = JSON.stringify(db);
    const response = run(db);
    if (JSON.stringify(db) === before) return response;
    const condition = current ? { onlyIfMatch: current.etag } : { onlyIfNew: true };
    if ((await store.setJSON(key, db, condition)).modified) return response;
    await delay(12 + Math.random() * 40 * (attempt + 1));
  }
  throw new Error('Busy arena');
}
