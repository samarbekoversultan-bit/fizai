import { createHash, timingSafeEqual } from 'node:crypto';
import { getStore } from '@netlify/blobs';
import { verifyFirebaseToken, sanitizeUid } from '../lib/firebase.mjs';
import { ownerFingerprint } from '../lib/owner-key.mjs';
import { identify } from './duels.mjs';
import { updateArena, blank, placed, expireActivity } from '../lib/arena.mjs';
import { ref, catalog, member, medalNames, season, getPlayer, progress, publicCard } from '../lib/academy.mjs';

const reply=(body,status=200)=>Response.json(body,{status,headers:{
  'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'
}});
const fail=(error,status=400)=>({error,status});
const limits={coins:100000,xp:5000,level:50,cups:100,elo:1000};
function validCode(value, fingerprint) {
  if(typeof value!=='string' || !/^[a-f0-9]{48}$/.test(value)) return false;
  return timingSafeEqual(createHash('sha256').update(value).digest(),Buffer.from(fingerprint,'hex'));
}
function inspect(db,now) {
  const playing=new Map();
  for(const g of Object.values(db.games)) {
    if(g.done || g.end<=now) continue;
    g.ids.forEach((id,i)=>playing.set(id,{mode:g.mode||'classic',answered:g.choices[i].length}));
  }
  return {now,catalog,medalNames,limits,log:db.grants||[],players:Object.entries(db.players).map(([id,p])=>{
    const c=p.club;
    const live=p.live && {...p.live};
    if(live?.section==='play') {
      if(playing.has(id)) live.game=playing.get(id);
      else if(db.queue[id]?.lease>now) live.search=db.queue[id].mode||'classic';
    }
    return {ref:ref(id),live,online:c?.seen!=null && now-c.seen<60000,version:p.giftVersion||0,
      coins:c?.balance||0,xp:c?.xp||0,cups:c?.cups||0,owned:c?.owned||[],
      medals:publicCard(db,id).medals,elo:placed(p)?p.elo:null};
  })};
}
function give(db,actor,cmd,now) {
  const {kind,amount,item,version}=cmd;
  if(typeof cmd.ref!=='string' || !/^[a-f0-9]{24}$/.test(cmd.ref)) return fail('player');
  let id=getPlayer(db,cmd.ref);
  if(!id && sanitizeUid(cmd.uid)) {
    id=identify(sanitizeUid(cmd.uid)).id;
    if(ref(id)!==cmd.ref) return fail('player');
  }
  if(!id) return fail('player');
  const p=structuredClone(db.players[id]||blank()), c=member(p);
  if(version!==(p.giftVersion||0)) return fail('changed',409);
  if(Object.hasOwn(limits,kind) && (!Number.isSafeInteger(amount)||amount<1||amount>limits[kind])) return fail('amount');
  let value=amount, bonus=0;
  switch(kind) {
    case 'coins': c.balance+=amount; break;
    case 'xp': bonus=progress(c,amount); break;
    case 'level':
      if(amount*100<=c.xp) return fail('owned');
      bonus=progress(c,amount*100-c.xp); break;
    case 'cups': c.cups+=amount; break;
    case 'elo':
      if(!placed(p)) return fail('placement');
      if(db.queue[id] || Object.values(db.games).some(g=>!g.done && g.ids.includes(id)) ||
         Object.values(db.cups||{}).some(cup=>cup.live.includes(id))) return fail('playing');
      p.elo+=amount; break;
    case 'item':
      if(!catalog.some(x=>x.id===item)) return fail('item');
      if(c.owned.includes(item)) return fail('owned');
      c.owned.push(item); value=item; break;
    case 'collection': {
      const missing=catalog.filter(x=>!c.owned.includes(x.id));
      if(!missing.length) return fail('owned');
      c.owned.push(...missing.map(x=>x.id)); value=missing.length; break;
    }
    case 'medal':
      if(!medalNames.includes(item)) return fail('item');
      if(db.players[id] && publicCard(db,id).medals.includes(item)) return fail('owned');
      (c.giftMedals??=[]).push(item); value=item; break;
    default: return fail('kind');
  }
  p.giftVersion=version+1;
  db.players[id]=p;
  (db.grants??=[]).unshift({at:now,actor:ref(actor),recipient:ref(id),kind,value,bonus});
  db.grants.length=Math.min(db.grants.length,100);
  return null;
}

// actor and override come exclusively from the verified token and server configuration.
export function administer(db,actor,cmd,now,fingerprint,override) {
  const owner=override || db.owner;
  if(!owner) {
    if(cmd.action==='access') return {setup:true};
    if(cmd.action!=='bind' || !validCode(cmd.code,fingerprint)) return fail('denied',403);
    db.owner=actor;
  } else if(owner!==actor || cmd.action==='bind') return fail('denied',403);
  if(override) db.owner=override;
  if(cmd.action==='access' || cmd.action==='bind') return {authorized:true};
  if(!['read','grant'].includes(cmd.action)) return fail('action');
  season(db,now);
  expireActivity(db,now);
  if(cmd.action==='grant') {
    const error=give(db,actor,cmd,now);
    if(error) return error;
  }
  return inspect(db,now);
}
export default async function handler(request) {
  if(request.method!=='POST') return reply({error:'method'},405);
  const token=/^Bearer (\S+)$/i.exec(request.headers.get('authorization')||'')?.[1];
  if(!token) return reply({error:'auth'},401);
  let uid,cmd;
  try {uid=await verifyFirebaseToken(token)} catch {return reply({error:'auth'},401)}
  try {
    const raw=await request.text();
    if(raw.length>1024) return reply({error:'size'},413);
    cmd=JSON.parse(raw);
    if(typeof cmd?.action!=='string') return reply({error:'action'},400);
  } catch {return reply({error:'payload'},400)}
  try {
    const configured=process.env.FIZAI_ADMIN_UID?.trim();
    if(configured && !sanitizeUid(configured)) return reply({error:'denied'},403);
    const override=configured?identify(configured).id:null;
    const actor=identify(uid).id;
    const store=getStore({name:'fizai-duels',consistency:'strong'});
    const result=await updateArena(store,db=>administer(db,actor,cmd,Date.now(),ownerFingerprint,override));
    return reply(result,result.status||200);
  } catch {return reply({error:'busy'},503)}
}
