(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const ui = name => el('at-'+name);
  const user = () => window.fizaiAuth?.getUser();
  const modal = el('admin-modal'), code = el('admin-modal-password'), message = el('admin-modal-msg');
  const names = {
    dashboard:'Главная', ai:'ИИ-помощник', formulas:'Формулы', calculators:'Калькуляторы',
    quizzes:'Квизы', rating:'Рейтинг', reviews:'Отзывы', play:'Дуэли', pass:'Сезон',
    friends:'Друзья', clans:'Кланы', store:'Магазин', profile:'Профиль'
  };
  const modes = {classic:'Рейтинг', blitz:'Блиц', survival:'Выживание', duo:'2 × 2', war:'Война кланов', cup:'Турнир', friendly:'Игра с другом'};
  const errors = {
    denied:'У этого аккаунта нет прав владельца.', auth:'Войди в аккаунт заново.',
    player:'Выбери игрока ещё раз.', placement:'Для ELO нужно пройти 10 рейтинговых матчей.',
    playing:'Дождись окончания игры или поиска.', item:'Выбери доступную награду.',
    owned:'У игрока уже есть эта награда.', changed:'Данные изменились. Проверь журнал и баланс.',
    amount:'Проверь количество.', busy:'Сервер недоступен. Перед повтором проверь журнал.'
  };
  let owner, session=0, attempt=0, loading=false, sending=false, data;
  const allowed = () => !!owner && owner===user()?.uid;
  const players = new Map(), refs = new Map();
  const label = p => (p.name || 'Игрок')+' · '+p.ref.slice(0,8);
  const time = n => new Date(n).toLocaleTimeString('ru-RU');
  const errorText = e => errors[e.message] || errors.busy;
  async function post(endpoint, body, account=user()) {
    if (!account) throw Error('auth');
    const token = await account.getIdToken();
    const response = await fetch('/.netlify/functions/'+endpoint, {
      method:'POST', headers:{Authorization:'Bearer '+token, 'Content-Type':'application/json'},
      body:JSON.stringify(body), keepalive:body.action==='activity', cache:'no-store',
      signal:AbortSignal.timeout(12000)
    });
    const result = await response.json();
    if (!response.ok || result.error) throw Error(result.error || 'busy');
    return result;
  }
  const admin = cmd => post('academy-admin',cmd);
  function close() {
    attempt++;
    modal.style.display='none';
    code.value='';
    code.hidden=ui('bind').hidden=true;
    message.classList.add('hidden');
    ui('access').textContent='';
  }
  function lock() {
    session++;
    owner=data=null;
    loading=sending=false;
    close();
    players.clear();
    refs.clear();
    for (const key of ['target','online','log','summary','message','count','updated','item','help']) ui(key).replaceChildren();
    ui('form').reset();
    ui('send').disabled=true;
    if (currentTab==='admin') window.switchTab('dashboard');
  }
  function enter(uid) {
    close();
    owner=uid;
    window.switchTab('admin');
  }
  async function open() {
    const account=user();
    if (!account) return window.openAuthModal?.('login');
    close();
    const id=attempt;
    modal.style.display='flex';
    ui('access').textContent='Проверяем аккаунт…';
    try {
      const result=await admin({action:'access'});
      if (attempt!==id || account.uid!==user()?.uid) return;
      if (result.authorized) return enter(account.uid);
      if (!result.setup || (location.origin!=='https://fizai.netlify.app' && location.hostname!=='localhost')) {
        ui('access').textContent='Привязка доступна на fizai.netlify.app.';
        return;
      }
      ui('access').textContent=`Первый вход. Проверь аккаунт ${account.displayName || account.email || ''} (ID ${account.uid}). Вставь код из файла FizAI-owner-code.txt. Только этот аккаунт получит права владельца.`;
      code.hidden=ui('bind').hidden=ui('bind').disabled=false;
      code.focus();
    } catch (e) {
      if (id===attempt) ui('access').textContent=errorText(e);
    }
  }
  async function bind() {
    const uid=user()?.uid, id=attempt;
    if (!uid || code.hidden || ui('bind').disabled) return;
    const value=code.value.trim();
    code.value='';
    ui('bind').disabled=true;
    try {
      const result=await admin({action:'bind',code:value});
      if (id===attempt && uid===user()?.uid && result.authorized) enter(uid);
    } catch (e) {
      if (id!==attempt) return;
      message.textContent=e.message==='denied'?'Неверный код или владелец уже назначен.':errorText(e);
      message.classList.remove('hidden');
      ui('bind').disabled=false;
    }
  }

  // Only a fixed section identifier and the quiz position ever leave this tab.
  const share=ui('share');
  share.checked=false;
  let previous='', sentAt=0, sharing=Promise.resolve();
  function publish(hide=false) {
    const account=user();
    if (!account || (!share.checked && !hide)) return;
    const tab=currentTab==='duels'?window.fizaiDuels.section():currentTab;
    const section=!hide && !document.hidden && Object.hasOwn(names,tab)?tab:null;
    const body={action:'activity',section};
    if (section==='quizzes' && quizCurrent && !quizFinished) body.step=quizPos+1;
    const key=JSON.stringify(body);
    if (previous===key && (!section || Date.now()-sentAt<15000)) return;
    previous=key;
    sentAt=Date.now();
    sharing=sharing.then(()=>{
      if (section && (!share.checked || user()?.uid!==account.uid || previous!==key)) return;
      return post('duels',body,account);
    }).catch(()=>{ previous=''; });
  }
  function stopSharing() {
    if (share.checked) publish(true);
    share.checked=false;
    previous='';
  }
  share.addEventListener('change',()=>{
    if (share.checked) publish();
    else publish(true);
  });
  window.addEventListener('pagehide',()=>{ if (share.checked) publish(true); });
  setInterval(()=>publish(),2000);

  function activity(live) {
    if (!live) return 'В сети · детали скрыты';
    if (live.game) return `${modes[live.game.mode]} · ответов в матче — ${live.game.answered}`;
    if (live.search) return 'Поиск соперника · '+modes[live.search];
    return names[live.section]+(live.step?' · вопрос '+live.step:'');
  }
  function line(parent,tag,text,cls) {
    const node=document.createElement(tag);
    node.textContent=text;
    if (cls) node.className=cls;
    parent.append(node);
    return node;
  }
  function online() {
    const list=ui('online');
    list.replaceChildren();
    if (currentTab!=='admin' || document.hidden) return;
    const active=[...players.values()].filter(p=>p.online);
    ui('count').textContent=active.length;
    ui('updated').textContent='Обновлено в '+time(data.now);
    if (!active.length) line(list,'p','Сейчас никого нет в сети.');
    for (const p of active) {
      const row=line(list,'button','','at-row');
      row.type='button';
      const face=line(row,'span','','at-face');
      window.fizaiPaintAvatar?.(face,p.avatar,p.name || 'Игрок');
      const info=line(row,'span','','at-info');
      line(info,'bdi',label(p));
      line(info,'small',activity(p.live));
      line(row,'span','Выдать →','at-link');
      row.onclick=()=>{
        ui('find').value='';
        targets(p.ref);
        window.adminScrollTo('at-gifts');
        ui('kind').focus({preventScroll:true});
      };
    }
  }
  const kindName = kind => [...ui('kind').options].find(o=>o.value===kind)?.textContent || kind;
  function describe(kind,value) {
    const detail=kind==='item'?data.catalog.find(i=>i.id===value)?.name:value;
    return kindName(kind)+' · '+detail;
  }
  function log() {
    const list=ui('log');
    list.replaceChildren();
    if (!data.log.length) line(list,'p','Выдач пока нет.');
    for (const entry of data.log) {
      const row=line(list,'div','','at-entry');
      line(row,'bdi',label(players.get(entry.recipient) || {ref:entry.recipient}));
      line(row,'span',describe(entry.kind,entry.value)+(entry.bonus?' · +'+entry.bonus+' FizCoins':''));
      line(row,'small',new Date(entry.at).toLocaleString('ru-RU')+' · выдал '+entry.actor.slice(0,8));
    }
  }
  function targets(selected=ui('target').value) {
    const q=ui('find').value.trim().toLowerCase();
    const matches=[...players.values()].filter(p=>[p.name,p.ref,p.uid].some(s=>s?.toLowerCase().includes(q)));
    const select=ui('target');
    const options=[new Option(matches.length?'Выбери игрока':'Игроков не найдено',''),...matches.map(p=>new Option(label(p),p.ref))];
    if (options.length!==select.length || options.some((o,i)=>o.value!==select.options[i].value || o.text!==select.options[i].text)) {
      select.replaceChildren(...options);
    }
    select.value=matches.some(p=>p.ref===selected)?selected:'';
    configure();
  }
  function configure() {
    if (!data) return;
    const p=players.get(ui('target').value), kind=ui('kind').value;
    const amount=ui('amount'), limit=data.limits[kind], item=ui('item');
    const choice=kind==='item' || kind==='medal';
    ui('summary').textContent=p?`${p.coins} FizCoins · ${p.xp} XP · ${p.cups} кубков · ${p.elo==null?'Калибровка':p.elo+' ELO'}`:'';
    ui('number').hidden=amount.disabled=!limit;
    ui('number').querySelector('span').textContent=kind==='level'?'Новый уровень':'Количество';
    amount.min=kind==='level' && p?Math.floor(p.xp/100)+1:1;
    amount.max=limit || '';
    ui('choice').hidden=item.disabled=!choice;
    const available=data.catalog.filter(i=>!p?.owned.includes(i.id));
    const opts=kind==='item'?available:data.medalNames.filter(m=>!p?.medals.includes(m)).map(name=>({name,id:name}));
    if (choice && (opts.length!==item.length || opts.some((o,i)=>item.options[i].value!==o.id))) {
      const old=item.value;
      item.replaceChildren(...opts.map(o=>new Option(o.name,o.id)));
      item.value=opts.some(o=>o.id===old)?old:(opts[0]?.id || '');
    }
    let reason='';
    if (!p) reason='Выбери получателя.';
    else if (kind==='elo' && p.elo==null) reason=errors.placement;
    else if (choice && !opts.length || kind==='collection' && !available.length || kind==='level' && p.xp>=5000) reason='Уже получено всё.';
    else if (choice && !item.value) reason='Выбери награду.';
    ui('send').disabled=!!reason || sending;
    ui('help').textContent=reason || (limit?'От '+amount.min+' до '+limit+(kind==='level'?' · с наградами пропуска':' за раз'):
      kind==='collection'?'Недостающих предметов — '+available.length:'');
  }

  async function display(result,id) {
    const profiles=window.fizaiElo?.getPlayers?.() || [];
    const directory=await Promise.all(profiles.map(async p=>{
      if (!refs.has(p.uid)) refs.set(p.uid,window.fizaiDuels.playerRef(p.uid));
      return {...p,ref:await refs.get(p.uid)};
    }));
    if (session!==id || !allowed()) return;
    data=result;
    players.clear();
    for (const {name,avatar,uid,ref} of directory) {
      players.set(ref,{name,avatar,uid,ref,coins:0,xp:0,cups:0,owned:[],medals:[],version:0});
    }
    for (const p of data.players) players.set(p.ref,{...players.get(p.ref),...p});
    online();
    targets();
    log();
  }
  function failure(e) {
    if (['denied','auth'].includes(e.message)) {
      lock();
      return;
    }
    ui('updated').textContent='Обновление не удалось';
    ui('online').replaceChildren();
    ui('count').textContent='';
    ui('message').textContent=errorText(e);
  }
  async function refresh() {
    if (!allowed() || currentTab!=='admin' || document.hidden || loading || sending) return;
    const id=session;
    loading=true;
    try {
      const result=await admin({action:'read'});
      if (session===id && !sending) await display(result,id);
    } catch (e) {
      if (session===id) failure(e);
    } finally {
      if (session===id) loading=false;
    }
  }
  async function grant(event) {
    event.preventDefault();
    if (!allowed() || sending || ui('send').disabled) return;
    const p=players.get(ui('target').value), kind=ui('kind').value;
    if (!p) return;
    const cmd={action:'grant',kind,ref:p.ref,version:p.version};
    if (p.uid) cmd.uid=p.uid;
    if (data.limits[kind]) cmd.amount=ui('amount').valueAsNumber;
    else if (kind!=='collection') cmd.item=ui('item').value;
    const gift=describe(kind,cmd.amount ?? cmd.item ?? data.catalog.length-p.owned.length);
    if (!window.confirm(`Выдать награду игроку ${label(p)}?\n${gift}`)) return;
    const id=++session;
    sending=true;
    loading=false;
    ui('send').disabled=true;
    ui('message').textContent='Выдаём награду…';
    try {
      const result=await admin(cmd);
      if (id!==session) return;
      await display(result,id);
      if (id===session) ui('message').textContent=`Готово! ${label(p)} · ${gift}`;
    } catch (e) {
      if (id===session) failure(e);
    } finally {
      if (id===session) {
        sending=false;
        configure();
        refresh();
      }
    }
  }
  ui('find').oninput=()=>targets();
  ui('item').onchange=configure;
  ui('target').onchange=()=>{
    configure();
    if (ui('kind').value==='level') ui('amount').value=ui('amount').min;
  };
  ui('kind').onchange=()=>{
    configure();
    ui('amount').value=ui('amount').min;
  };
  ui('form').onsubmit=grant;
  function clearOnline() {
    for (const key of ['online','count','updated']) ui(key).replaceChildren();
  }
  document.addEventListener('visibilitychange',()=>{
    publish();
    if (document.hidden) clearOnline();
    else refresh();
  });
  setInterval(refresh,6000);
  window.fizaiAdmin={
    allowed,open,close,bind,lock,refresh,stopSharing,
    navigate(tab) {
      if (tab!=='admin') clearOnline();
      setTimeout(()=>publish(),0);
    },
    authChanged() {
      share.checked=false;
      previous='';
      lock();
    }
  };
})();
