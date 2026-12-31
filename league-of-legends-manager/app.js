// League of Legends Manager 0.2 — versão pública
// Organizações do CBLOL, snake draft de pro players, draft de campeões com
// sinergias conhecidas, liga de 18 rodadas e playoffs em melhor de 3.
// A temporada salva sozinha no navegador.
'use strict';
const ROLES = ['TOP','JUNGLE','MID','ADC','SUP'];
const ROLE_LABEL = {TOP:'Top',JUNGLE:'Jungle',MID:'Mid',ADC:'ADC',SUP:'Suporte'};
const SAVE_KEY = 'league-of-legends-manager-save-v2';
const $app = document.getElementById('app');

const teamById = id => TEAMS.find(t=>t.id===id);
const playerById = id => PLAYERS.find(p=>p.id===id);
const champByName = n => CHAMPIONS.find(c=>c.name===n);
const esc = s => String(s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const shuffle = a => { const x=[...a]; for(let i=x.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[x[i],x[j]]=[x[j],x[i]];} return x; };
const avg = a => a.length ? a.reduce((s,v)=>s+v,0)/a.length : 0;
const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));

let state = loadSave();
let ui = { tab:'inicio', atMenu:false, selectedOrg:null, speed2x:false,
  pdSearch:'', pdRole:'TODAS', cdSearch:'', cdRole:'TODAS', cdMode:null,
  cdSelected:null, cdPickRole:null, synSearch:'', leagueRound:null };
let saveTimer = null, aiTimer = null, matchTimer = null, saving = false;

function loadSave(){
  try{
    const raw = localStorage.getItem(SAVE_KEY);
    if(!raw) return null;
    const s = JSON.parse(raw);
    if(!s || s.version!==2 || !Array.isArray(s.teams) || s.teams.length!==10) return null;
    return s;
  }catch(e){ return null; }
}
function save(){
  if(!state) return;
  saving = true; renderSaveInd();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(()=>{
    try{ localStorage.setItem(SAVE_KEY, JSON.stringify(state)); }catch(e){}
    saving = false; renderSaveInd();
  }, 350);
}
function renderSaveInd(){
  const el = document.getElementById('save-ind');
  if(el) el.textContent = state ? (saving ? 'Salvando…' : 'Temporada salva') : '';
}
function clearSave(){
  state = null;
  try{ localStorage.removeItem(SAVE_KEY); }catch(e){}
  ui.atMenu = false; ui.tab = 'inicio'; ui.selectedOrg = null;
  stopTimers(); render();
}
function stopTimers(){ clearTimeout(aiTimer); clearTimeout(matchTimer); aiTimer=null; matchTimer=null; }

/* ---------- temporada / tabela ---------- */
function buildSchedule(teamIds){
  // turno e returno: 9 rodadas + espelho com lados trocados = 18 rodadas
  const ids=[...teamIds]; const rounds=[];
  const arr=[...ids];
  for(let r=0;r<9;r++){
    const round=[];
    for(let i=0;i<5;i++) round.push({round:r+1, blue:arr[i], red:arr[9-i]});
    rounds.push(round);
    arr.splice(1,0,arr.pop());
  }
  const second = rounds.map((round,r)=>round.map(m=>({round:r+10, blue:m.red, red:m.blue})));
  return [...rounds, ...second].flat();
}
function newSeason(userTeamId, season, history, draftOrder){
  const order = draftOrder && draftOrder.length===10 ? [...draftOrder] : shuffle(TEAMS.map(t=>t.id));
  return {
    version:2, season, userTeamId,
    teams: TEAMS.map(t=>({id:t.id, players:[]})),
    playerDraft:{ order, pickIndex:0, log:[] },
    schedule: buildSchedule(TEAMS.map(t=>t.id)),
    round:1, results:[], draft:null, pending:null, playoffs:null,
    championId:null, history:history||[], lastRound:null
  };
}
function teamState(id){ return state.teams.find(t=>t.id===id); }
function teamPlayers(id){ return teamState(id).players.map(playerById).filter(Boolean); }
function teamOverall(id){ const ps=teamPlayers(id); return ps.length?avg(ps.map(p=>p.overall)):0; }
function playerOfRole(teamId, role){ return teamPlayers(teamId).find(p=>p.role===role)||null; }
function standings(){
  const rows = TEAMS.map(t=>({id:t.id,w:0,l:0,kf:0,ka:0}));
  const byId = Object.fromEntries(rows.map(r=>[r.id,r]));
  for(const r of state.results){
    if(r.playoff) continue;
    const b=byId[r.blue], d=byId[r.red];
    b.kf+=r.blueKills; b.ka+=r.redKills; d.kf+=r.redKills; d.ka+=r.blueKills;
    if(r.winner===r.blue){b.w++;d.l++;}else{d.w++;b.l++;}
  }
  return rows.sort((a,b)=> b.w-a.w || (b.kf-b.ka)-(a.kf-a.ka) || teamOverall(b.id)-teamOverall(a.id));
}
function userFixture(){
  if(state.playoffs) return null;
  return state.schedule.find(m=>m.round===state.round && (m.blue===state.userTeamId||m.red===state.userTeamId))||null;
}
function phase(){
  if(!state) return 'pick';
  if(state.playerDraft && state.playerDraft.pickIndex<50) return 'playerDraft';
  if(state.pending) return 'match';
  if(state.draft) return 'champDraft';
  if(state.championId) return 'champion';
  if(state.playoffs) return 'playoffs';
  return 'league';
}
function busy(){ return ['playerDraft','champDraft','match'].includes(phase()); }

/* ---------- força do draft ---------- */
function synergyPairs(names){
  const set=new Set(names); const out=[];
  for(const s of SYNERGIES) if(set.has(s.a)&&set.has(s.b)) out.push(s);
  return out;
}
function draftStrength(teamId, picks){
  // picks: [{champ, role}]
  const players = teamPlayers(teamId);
  const base = players.length?avg(players.map(p=>p.overall)):80;
  const names = picks.map(p=>p.champ);
  const syn = synergyPairs(names);
  const synBonus = syn.reduce((s,x)=>s+x.bonus,0)*0.55;
  let poolBonus=0, roleBonus=0;
  for(const pk of picks){
    const pl = players.find(p=>p.role===pk.role);
    if(pl && pl.pool.includes(pk.champ)) poolBonus+=1.1;
    const c = champByName(pk.champ);
    if(c) roleBonus += c.roles.includes(pk.role) ? 0.7 : -1.6;
  }
  const tags = picks.flatMap(pk=>(champByName(pk.champ)||{tags:[]}).tags);
  const has = t=>tags.includes(t);
  let comp=0;
  if(has('engage'))comp+=1.2; if(has('tanque'))comp+=1.0; if(has('peel'))comp+=0.9;
  if(has('teamfight'))comp+=0.8; if(has('poke'))comp+=0.5; if(has('controle de grupo'))comp+=0.7;
  const dmgs = picks.map(pk=>(champByName(pk.champ)||{}).damage);
  const hasAD=dmgs.includes('AD')||dmgs.includes('MIX'), hasAP=dmgs.includes('AP')||dmgs.includes('MIX');
  if(picks.length>=4 && hasAD && hasAP) comp+=1.0;
  const early = picks.reduce((s,pk)=>s+((champByName(pk.champ)||{}).early||0),0);
  const late = picks.reduce((s,pk)=>s+((champByName(pk.champ)||{}).late||0),0);
  const warnings=[];
  if(picks.length>=3){
    if(!has('engage')) warnings.push('Sem engage: difícil começar a luta.');
    if(!has('tanque')) warnings.push('Sem frontline: ninguém segura a porrada na frente.');
    if(!has('peel')) warnings.push('Sem peel: teu carry fica vendido.');
    if(picks.length>=4 && !(hasAD&&hasAP)) warnings.push('Dano de um tipo só: o outro lado empilha resistência.');
  }
  return { total: base+synBonus+poolBonus+comp+roleBonus, base, synBonus, poolBonus, comp, roleBonus, early, late, syn, warnings };
}
function winProb(a,b){ return 1/(1+Math.exp(-(a-b)/3.2)); }

/* ---------- IA: draft de campeões simulado ---------- */
function aiPickChampion(teamId, enemyId, ownPicks, enemyPicks, unavailable){
  const filled = new Set(ownPicks.map(p=>p.role));
  const openRoles = ROLES.filter(r=>!filled.has(r));
  const ownNames = ownPicks.map(p=>p.champ), enemyNames = enemyPicks.map(p=>p.champ);
  let best=null;
  for(const c of CHAMPIONS){
    if(unavailable.has(c.name)) continue;
    const roles = openRoles.filter(r=>c.roles.includes(r));
    if(!roles.length) continue;
    const role = roles[0];
    let score = Math.random()*2.2;
    const pl = playerOfRole(teamId, role);
    if(pl && pl.pool.includes(c.name)) score+=3.2;
    for(const s of SYNERGIES){
      if(s.a===c.name && ownNames.includes(s.b)) score+=s.bonus*0.9;
      if(s.b===c.name && ownNames.includes(s.a)) score+=s.bonus*0.9;
      if(s.a===c.name && enemyNames.includes(s.b)) score+=s.bonus*0.45;
      if(s.b===c.name && enemyNames.includes(s.a)) score+=s.bonus*0.45;
    }
    if(c.tags.includes('engage')) score+=0.5;
    if(c.tags.includes('teamfight')) score+=0.4;
    if(!best || score>best.score) best={champ:c.name, role, score};
  }
  return best;
}
function aiBanChampion(teamId, enemyId, ownPicks, enemyPicks, unavailable){
  let best=null;
  const enemyPlayers = teamPlayers(enemyId);
  for(const c of CHAMPIONS){
    if(unavailable.has(c.name)) continue;
    let score = Math.random()*1.6;
    for(const pl of enemyPlayers) if(pl.pool.includes(c.name)) score += 2.4 + (pl.overall-80)*0.25;
    const enemyNames = enemyPicks.map(p=>p.champ);
    for(const s of SYNERGIES){
      if(s.a===c.name && enemyNames.includes(s.b)) score+=s.bonus*0.7;
      if(s.b===c.name && enemyNames.includes(s.a)) score+=s.bonus*0.7;
    }
    if(!best || score>best.score) best={champ:c.name, score};
  }
  return best ? best.champ : null;
}
const DRAFT_STEPS = [
  ['ban','blue'],['ban','red'],['ban','blue'],['ban','red'],['ban','blue'],['ban','red'],
  ['pick','blue'],['pick','red'],['pick','red'],['pick','blue'],['pick','blue'],['pick','red'],
  ['ban','red'],['ban','blue'],['ban','red'],['ban','blue'],
  ['pick','red'],['pick','blue'],['pick','blue'],['pick','red']
];
function simulateAiDraft(blueId, redId){
  const picks={blue:[],red:[]}, bans={blue:[],red:[]};
  const unavailable=new Set();
  for(const [type,side] of DRAFT_STEPS){
    const teamId = side==='blue'?blueId:redId, enemyId = side==='blue'?redId:blueId;
    const other = side==='blue'?'red':'blue';
    if(type==='ban'){
      const b = aiBanChampion(teamId, enemyId, picks[side], picks[other], unavailable);
      if(b){ bans[side].push(b); unavailable.add(b); }
    }else{
      const p = aiPickChampion(teamId, enemyId, picks[side], picks[other], unavailable);
      if(p){ picks[side].push({champ:p.champ, role:p.role}); unavailable.add(p.champ); }
    }
  }
  return {picks, bans};
}

/* ---------- partida ---------- */
function generateMatch(blueId, redId, bluePicks, redPicks){
  const sb = draftStrength(blueId, bluePicks), sr = draftStrength(redId, redPicks);
  const pBlue = winProb(sb.total, sr.total);
  const blueWins = Math.random() < pBlue;
  const winner = blueWins?blueId:redId, loser = blueWins?redId:blueId;
  const duration = 24 + Math.floor(Math.random()*19);
  const wKills = 12 + Math.floor(Math.random()*13);
  const lKills = Math.max(3, wKills - 3 - Math.floor(Math.random()*9));
  const blueKills = blueWins?wKills:lKills, redKills = blueWins?lKills:wKills;
  const stats = {
    blue:{kills:blueKills, dragons:0, barons:0, towers:0},
    red:{kills:redKills, dragons:0, barons:0, towers:0}
  };
  const wSide = blueWins?'blue':'red', lSide = blueWins?'red':'blue';
  stats[wSide].dragons = 2+Math.floor(Math.random()*3);
  stats[lSide].dragons = Math.floor(Math.random()*3);
  stats[wSide].barons = Math.random()<0.75?1:0;
  stats[lSide].barons = Math.random()<0.25?1:0;
  stats[wSide].towers = 6+Math.floor(Math.random()*6);
  stats[lSide].towers = 1+Math.floor(Math.random()*5);
  const pickOf = (side,role)=> (side==='blue'?bluePicks:redPicks).find(p=>p.role===role);
  const nickOf = (teamId,role)=>{ const p=playerOfRole(teamId,role); return p?p.nick:''; };
  const events=[];
  const killEvent=(min,side,firstBlood)=>{
    const teamId = side==='blue'?blueId:redId;
    const role = ROLES[Math.floor(Math.random()*5)];
    const pk = pickOf(side,role);
    const verbs=['garante o abate','pega a kill','finaliza a jogada','cobra o erro'];
    events.push({min, side, kill:true, text:(firstBlood?'First blood! ':'')+`${nickOf(teamId,role)} (${pk?pk.champ:''}) ${verbs[Math.floor(Math.random()*verbs.length)]} pela ${teamById(teamId).name}.`});
  };
  const fbSide = Math.random()<pBlue?'blue':'red';
  killEvent(3+Math.floor(Math.random()*4), fbSide, true);
  const obj=(min,side,kind)=>{
    const teamId=side==='blue'?blueId:redId;
    const txt={dragao:`${teamById(teamId).name} faz o dragão.`,arauto:`${teamById(teamId).name} pega o Arauto do Vale.`,torre:`${teamById(teamId).name} derruba uma torre.`,barao:`${teamById(teamId).name} faz o Barão!`,teamfight:`Teamfight no rio: ${teamById(teamId).name} sai por cima.`,ace:`ACE da ${teamById(teamId).name}!`}[kind];
    events.push({min, side, text:txt, obj:kind});
  };
  let dMin=6;
  const dragonSides=[...Array(stats.blue.dragons).fill('blue'),...Array(stats.red.dragons).fill('red')].sort(()=>Math.random()-0.5);
  for(const side of dragonSides){ obj(dMin, side, 'dragao'); dMin+=5+Math.floor(Math.random()*3); }
  obj(9+Math.floor(Math.random()*4), Math.random()<pBlue?'blue':'red','arauto');
  for(let i=0;i<Math.min(4,stats[wSide].towers);i++) obj(12+i*5+Math.floor(Math.random()*3), wSide,'torre');
  if(stats.blue.barons) obj(22+Math.floor(Math.random()*8),'blue','barao');
  if(stats.red.barons) obj(22+Math.floor(Math.random()*8),'red','barao');
  obj(16+Math.floor(Math.random()*8), Math.random()<pBlue?'blue':'red','teamfight');
  if(Math.random()<0.5) obj(duration-4, wSide,'ace');
  const killSides=[...Array(blueKills).fill('blue'),...Array(redKills).fill('red')];
  // remove o first blood da conta
  killSides.splice(killSides.indexOf(fbSide),1);
  for(const side of shuffle(killSides)) killEvent(5+Math.floor(Math.random()*(duration-8)), side, false);
  events.sort((a,b)=>a.min-b.min);
  let cb=0,cr=0;
  for(const e of events){
    if(e.kill){ if(e.side==='blue')cb++;else cr++; }
    e.bk=cb; e.rk=cr;
  }
  events.push({min:duration, side:wSide, bk:blueKills, rk:redKills, text:`Nexus destruído. ${teamById(winner).name} vence a partida!`, obj:'nexus'});
  const mvpRole = ['ADC','MID','JUNGLE','TOP','SUP'][Math.floor(Math.random()*5)];
  const mvpPick = pickOf(wSide,mvpRole);
  return {
    blue:blueId, red:redId, bluePicks, redPicks, winner, loser,
    blueKills, redKills, duration, stats, events, pBlue,
    mvp:{nick:nickOf(winner,mvpRole), champ:mvpPick?mvpPick.champ:'', teamId:winner},
    shown:0, finished:false
  };
}
function simulateAiMatch(blueId, redId){
  const d = simulateAiDraft(blueId, redId);
  const m = generateMatch(blueId, redId, d.picks.blue, d.picks.red);
  return {blue:blueId, red:redId, winner:m.winner, blueKills:m.blueKills, redKills:m.redKills, duration:m.duration};
}

/* ---------- fluxo do jogo ---------- */
function startSeason(userTeamId){
  state = newSeason(userTeamId, 1, [], null);
  ui.atMenu=false; ui.tab='inicio';
  save(); render(); scheduleAi();
}
function snakeTeamAt(order, pickIndex){
  const round = Math.floor(pickIndex/10);
  const pos = pickIndex%10;
  return round%2===0 ? order[pos] : order[9-pos];
}
function draftedPlayerIds(){ return new Set(state.teams.flatMap(t=>t.players)); }
function aiPlayerPick(teamId){
  const taken = draftedPlayerIds();
  const haveRoles = new Set(teamPlayers(teamId).map(p=>p.role));
  const userNeeds = new Set(ROLES.filter(r=>!teamPlayers(state.userTeamId).some(p=>p.role===r)));
  let best=null;
  for(const p of PLAYERS){
    if(taken.has(p.id) || haveRoles.has(p.role)) continue;
    let score = p.overall + Math.random()*2.5;
    // escassez da rota: poucos craques restantes valorizam a escolha
    const remainingTop = PLAYERS.filter(q=>q.role===p.role && !taken.has(q.id) && q.overall>=86).length;
    if(p.overall>=86 && remainingTop<=3) score+=1.5;
    // negação: roubar quem o usuário precisa
    if(teamId!==state.userTeamId && userNeeds.has(p.role)) score+=0.8;
    if(!best || score>best.score) best={player:p, score};
  }
  return best ? best.player : null;
}
function applyPlayerPick(teamId, playerId){
  teamState(teamId).players.push(playerId);
  state.playerDraft.log.push({pick:state.playerDraft.pickIndex+1, round:Math.floor(state.playerDraft.pickIndex/10)+1, teamId, playerId});
  state.playerDraft.pickIndex++;
  save();
}
function scheduleAi(){
  clearTimeout(aiTimer);
  if(!state || ui.atMenu) return;
  const ph = phase();
  if(ph==='playerDraft'){
    const teamId = snakeTeamAt(state.playerDraft.order, state.playerDraft.pickIndex);
    if(teamId===state.userTeamId) return;
    aiTimer=setTimeout(()=>{
      const p = aiPlayerPick(teamId);
      if(p) applyPlayerPick(teamId, p.id);
      render(); scheduleAi();
    }, ui.speed2x?375:750);
  }else if(ph==='champDraft'){
    const d=state.draft;
    const [type,side]=DRAFT_STEPS[d.step];
    const teamId = side==='blue'?d.blue:d.red;
    if(teamId===state.userTeamId) return;
    aiTimer=setTimeout(()=>{ aiDraftStep(); render(); scheduleAi(); }, ui.speed2x?375:750);
  }else if(ph==='match'){
    scheduleMatchTick();
  }
}
function startChampDraft(blueId, redId, context){
  state.draft = { blue:blueId, red:redId, step:0, picks:{blue:[],red:[]}, bans:{blue:[],red:[]}, context, lastAction:null };
  ui.cdSelected=null; ui.cdPickRole=null; ui.cdMode=null; ui.cdSearch=''; ui.cdRole='TODAS';
  ui.atMenu=false;
  save(); render(); scheduleAi();
}
function draftUnavailable(){
  const d=state.draft;
  return new Set([...d.bans.blue,...d.bans.red,...d.picks.blue.map(p=>p.champ),...d.picks.red.map(p=>p.champ)]);
}
function aiDraftStep(){
  const d=state.draft;
  const [type,side]=DRAFT_STEPS[d.step];
  const teamId=side==='blue'?d.blue:d.red, enemyId=side==='blue'?d.red:d.blue;
  const other=side==='blue'?'red':'blue';
  const un=draftUnavailable();
  if(type==='ban'){
    const b=aiBanChampion(teamId,enemyId,d.picks[side],d.picks[other],un);
    if(b){ d.bans[side].push(b); d.lastAction=`${teamById(teamId).name} baniu ${b}.`; }
  }else{
    const p=aiPickChampion(teamId,enemyId,d.picks[side],d.picks[other],un);
    if(p){ d.picks[side].push({champ:p.champ,role:p.role}); d.lastAction=`${teamById(teamId).name} pickou ${p.champ} (${ROLE_LABEL[p.role]}).`; }
  }
  d.step++;
  finishDraftIfDone();
  save();
}
function finishDraftIfDone(){
  const d=state.draft;
  if(!d || d.step<20) return;
  const m = generateMatch(d.blue, d.red, d.picks.blue, d.picks.red);
  m.context = d.context;
  state.pending = m;
  state.draft = null;
  ui.atMenu=false;
}
function scheduleMatchTick(){
  clearTimeout(matchTimer);
  if(!state || !state.pending || ui.atMenu) return;
  const m=state.pending;
  if(m.finished) return;
  matchTimer=setTimeout(()=>{
    m.shown++;
    if(m.shown>=m.events.length){ m.finished=true; }
    save(); render(); scheduleMatchTick();
  }, ui.speed2x?550:1100);
}
function applyPendingResult(){
  const m=state.pending;
  if(!m) return;
  const ctx=m.context||{type:'league'};
  state.pending=null;
  if(ctx.type==='league'){
    const round=state.round;
    const results=[{round, blue:m.blue, red:m.red, winner:m.winner, blueKills:m.blueKills, redKills:m.redKills, duration:m.duration}];
    for(const fx of state.schedule.filter(x=>x.round===round && x.blue!==m.blue && x.red!==m.red && !(x.blue===m.red&&x.red===m.blue))){
      if(fx.blue===state.userTeamId||fx.red===state.userTeamId) continue;
      const r=simulateAiMatch(fx.blue,fx.red);
      results.push({round, ...r});
    }
    state.results.push(...results);
    state.lastRound=round;
    if(round>=18){ startPlayoffs(); }
    else state.round=round+1;
  }else if(ctx.type==='playoff'){
    const s=state.playoffs.series[ctx.seriesIndex];
    s.games.push({blue:m.blue, red:m.red, winner:m.winner, blueKills:m.blueKills, redKills:m.redKills, duration:m.duration, playoff:true});
    state.results.push({round:0, playoff:true, blue:m.blue, red:m.red, winner:m.winner, blueKills:m.blueKills, redKills:m.redKills, duration:m.duration});
    const winsA=s.games.filter(g=>g.winner===s.a).length, winsB=s.games.filter(g=>g.winner===s.b).length;
    if(winsA>=2||winsB>=2){
      s.winner = winsA>=2?s.a:s.b;
      advancePlayoffs();
    }
  }
  ui.atMenu=false; ui.tab='inicio';
  save(); render();
}
function startPlayoffs(){
  const top=standings().slice(0,4).map(r=>r.id);
  state.playoffs={
    stage:'semi',
    series:[
      {name:'Semifinal 1', a:top[0], b:top[3], games:[], winner:null},
      {name:'Semifinal 2', a:top[1], b:top[2], games:[], winner:null}
    ]
  };
}
function advancePlayoffs(){
  const p=state.playoffs;
  if(p.stage==='semi' && p.series.every(s=>s.winner)){
    p.stage='final';
    p.series.push({name:'Final', a:p.series[0].winner, b:p.series[1].winner, games:[], winner:null});
  }else if(p.stage==='final'){
    const final=p.series[2];
    if(final.winner){
      state.championId=final.winner;
      const placement = placementOfUser();
      state.history.push({season:state.season, championId:final.winner, userTeamId:state.userTeamId, placement});
    }
  }
}
function placementOfUser(){
  if(state.championId===state.userTeamId) return 'Campeão';
  const p=state.playoffs;
  if(p && p.series[2] && (p.series[2].a===state.userTeamId||p.series[2].b===state.userTeamId)) return 'Vice-campeão';
  const idx=standings().findIndex(r=>r.id===state.userTeamId);
  if(idx<4) return 'Semifinalista';
  return (idx+1)+'º lugar';
}
function simulateAiSeries(series){
  while(!series.winner){
    const gameNo=series.games.length;
    const blue = gameNo%2===0?series.a:series.b, red = gameNo%2===0?series.b:series.a;
    const r=simulateAiMatch(blue,red);
    series.games.push({...r, playoff:true});
    state.results.push({round:0, playoff:true, ...r});
    const winsA=series.games.filter(g=>g.winner===series.a).length;
    const winsB=series.games.filter(g=>g.winner===series.b).length;
    if(winsA>=2||winsB>=2) series.winner=winsA>=2?series.a:series.b;
  }
  advancePlayoffs();
}
function nextUserPlayoffSeries(){
  if(!state.playoffs) return null;
  const idx=state.playoffs.series.findIndex(s=>!s.winner && (s.a===state.userTeamId||s.b===state.userTeamId));
  return idx>=0?{series:state.playoffs.series[idx], index:idx}:null;
}
function newSeasonFromChampion(){
  const table=standings();
  const order=[...table].reverse().map(r=>r.id); // último colocado escolhe primeiro
  const season=state.season+1, history=state.history, userTeamId=state.userTeamId;
  state=newSeason(userTeamId, season, history, order);
  ui.atMenu=false; ui.tab='inicio';
  save(); render(); scheduleAi();
}

/* ---------- render: peças ---------- */
function teamTag(id, big){
  const t=teamById(id);
  return `<span class="team-tag${big?' big':''}"><span class="frame" style="border-color:${t.color}"><img src="${TEAM_LOGOS[id]}" alt="Logo ${esc(t.name)}"></span><span>${esc(t.name)}</span></span>`;
}
function champIcon(name, cls, banned){
  return `<img class="champ-ic ${cls||''}${banned?' banned':''}" src="${CHAMP_ART[name]||''}" alt="${esc(name)}" title="${esc(name)}">`;
}
function poolIcons(pool){ return `<span class="pool">${pool.map(c=>champIcon(c,'sm')).join('')}<span class="small muted">${pool.map(esc).join(' · ')}</span></span>`; }
function footer(){
  return `<div class="footer"><div class="sig">Criado por WilliamWieserCoder</div>
  <div>League of Legends Manager 0.2 · CBLOL · campeões do patch 16.24.1 · projeto de fã, sem afiliação com a Riot Games</div></div>`;
}
function header(){
  return `<div class="topbar"><h1>League of Legends Manager</h1>
  <span class="sub">${state?`Temporada ${state.season} · ${esc(teamById(state.userTeamId).name)}`:'CBLOL'}</span>
  <span class="save-ind" id="save-ind">${state?(saving?'Salvando…':'Temporada salva'):''}</span></div>`;
}
function tabs(){
  const items=[['inicio','Início'],['liga','Liga'],['elenco','Elenco'],['sinergias','Sinergias'],['patch','Patch Notes']];
  return `<nav class="tabs">${items.map(([id,label])=>`<button data-action="tab" data-tab="${id}" class="${ui.tab===id&&!busy()||ui.tab===id&&ui.atMenu?'on':''}">${label}</button>`).join('')}</nav>`;
}
function menuBar(){
  if(!busy() || ui.atMenu) return '';
  return `<div class="menu-bar"><button data-action="menu">← Menu principal</button></div>`;
}
function continueCard(){
  if(!busy()) return '';
  const ph=phase();
  const label = ph==='playerDraft' ? 'Continuar o draft de players' : ph==='champDraft' ? 'Continuar o draft de campeões' : 'Continuar a partida';
  const what = ph==='playerDraft' ? 'Draft de players em andamento' : ph==='champDraft' ? 'Draft de campeões em andamento' : 'Partida em andamento';
  return `<section class="panel turn-glow"><h2>${what}</h2><p class="muted">Nada se perdeu: volta exatamente de onde parou.</p>
  <button class="btn" data-action="continue">${label}</button></section>`;
}
function standingsTable(compact){
  const rows=standings();
  const list=compact?rows.slice(0,10):rows;
  return `<table><thead><tr><th>#</th><th>Time</th><th class="num">V</th><th class="num">D</th><th class="num">Saldo de abates</th><th class="num">Overall</th></tr></thead><tbody>
  ${list.map((r,i)=>`<tr class="${r.id===state.userTeamId?'me':''} ${i<4?'top4':''}"><td>${i+1}</td><td>${teamTag(r.id)}</td><td class="num">${r.w}</td><td class="num">${r.l}</td><td class="num">${r.kf-r.ka>0?'+':''}${r.kf-r.ka}</td><td class="num">${teamOverall(r.id)?teamOverall(r.id).toFixed(1):'—'}</td></tr>`).join('')}
  </tbody></table><p class="small muted">Os 4 primeiros vão ao playoff. Desempate: saldo de abates.</p>`;
}
function fixtureRow(m, result){
  const res = result || state.results.find(r=>!r.playoff && r.round===m.round && r.blue===m.blue && r.red===m.red);
  return `<div class="fixture"><span>${teamTag(m.blue)}</span>
  <span class="raj" style="font-weight:700">${res?`${res.blueKills} × ${res.redKills}`:'vs'}</span>
  <span>${teamTag(m.red)}</span>${res?`<span class="small muted">${esc(teamById(res.winner).name)} venceu</span>`:''}</div>`;
}

/* ---------- telas ---------- */
function pickTeamScreen(){
  const sel=ui.selectedOrg;
  return `${header()}
  <section class="panel"><h2>Escolha uma organização</h2>
  <p class="muted">Tu comanda a organização no snake draft de players e monta o elenco da temporada. Liga de 10 times, turno e returno, os 4 primeiros ao playoff.</p>
  <div class="grid org-grid">
  ${TEAMS.map(t=>`<button class="org-card ${sel===t.id?'sel':''}" data-action="select-org" data-id="${t.id}" style="border-top:3px solid ${t.color}">
    <img src="${TEAM_LOGOS[t.id]}" alt="Logo ${esc(t.name)}"><div class="nm">${esc(t.name)}</div><div class="tg">${t.tag}</div></button>`).join('')}
  </div>
  <div class="sticky-cta"><button class="btn" data-action="start-season" ${sel?'':'disabled'}>${sel?`Comandar o ${esc(teamById(sel).name)} e ir pro draft de players`:'Escolha uma organização'}</button></div>
  </section>${footer()}`;
}
function playerDraftScreen(){
  const pd=state.playerDraft;
  const teamId=snakeTeamAt(pd.order, pd.pickIndex);
  const round=Math.floor(pd.pickIndex/10)+1;
  const myTurn=teamId===state.userTeamId;
  const taken=draftedPlayerIds();
  const myRoles=new Set(teamPlayers(state.userTeamId).map(p=>p.role));
  const next=[];
  for(let i=pd.pickIndex;i<Math.min(50,pd.pickIndex+10);i++) next.push(snakeTeamAt(pd.order,i));
  let available=PLAYERS.filter(p=>!taken.has(p.id));
  if(ui.pdRole!=='TODAS') available=available.filter(p=>p.role===ui.pdRole);
  if(ui.pdSearch) available=available.filter(p=>p.nick.toLowerCase().includes(ui.pdSearch.toLowerCase()));
  available.sort((a,b)=>b.overall-a.overall);
  return `${header()}${tabs()}
  <section class="panel ${myTurn?'turn-glow':''}"><h2>Draft de players — pick ${pd.pickIndex+1} de 50</h2>
  <p>${myTurn?'<strong>Tua vez!</strong> Escolhe um player para o teu elenco.':`${teamTag(teamId)} está escolhendo…`}</p>
  <p class="small muted">Rodada ${round} do snake draft (a ordem inverte a cada rodada). Cada time monta 5 players, um por rota.</p>
  <div class="order-strip">${next.map((id,i)=>`<span class="slot ${i===0?'now':''}"><img src="${TEAM_LOGOS[id]}" alt="">${teamById(id).tag}</span>`).join('')}</div>
  <div class="filters">
    <input id="pd-search" type="search" placeholder="Buscar player…" value="${esc(ui.pdSearch)}">
    ${['TODAS',...ROLES].map(r=>`<button class="chip ${ui.pdRole===r?'on':''}" data-action="pd-role" data-role="${r}">${r==='TODAS'?'Todas as rotas':ROLE_LABEL[r]}</button>`).join('')}
    <button class="btn ghost sm" data-action="speed">${ui.speed2x?'Velocidade normal':'Velocidade 2x'}</button>
  </div>
  <div class="grid player-grid">
  ${available.map(p=>{
    const roleFilled=myRoles.has(p.role);
    const disabled=!myTurn||roleFilled;
    return `<button class="player-card" data-action="pick-player" data-id="${p.id}" ${disabled?'disabled':''}>
      <span class="role">${ROLE_LABEL[p.role]}</span>${!roleFilled?'<span class="need-dot" title="Rota que tu precisa"></span>':''}
      <div class="nick">${esc(p.nick)}</div><span class="ovr">${p.overall}</span>
      ${poolIcons(p.pool)}</button>`;
  }).join('')||'<p class="muted">Nenhum player encontrado.</p>'}
  </div></section>
  <section class="panel"><h2>Elencos</h2><div class="grid roster-board">
  ${TEAMS.map(t=>{
    const ps=teamPlayers(t.id);
    return `<div class="roster-card ${t.id===state.userTeamId?'me':''}">${teamTag(t.id)}<ul>
    ${ROLES.map(r=>{const p=ps.find(x=>x.role===r);return `<li><span class="muted">${ROLE_LABEL[r]}</span><span>${p?`${esc(p.nick)} · ${p.overall}`:'—'}</span></li>`;}).join('')}
    </ul></div>`;
  }).join('')}
  </div></section>${footer()}${menuBar()}`;
}
function homeScreen(){
  const fx=userFixture();
  const oppId=fx?(fx.blue===state.userTeamId?fx.red:fx.blue):null;
  const lastResults=state.lastRound?state.results.filter(r=>!r.playoff&&r.round===state.lastRound):[];
  const np=nextUserPlayoffSeries();
  return `${header()}${tabs()}${continueCard()}
  ${state.championId?`<section class="panel result-banner"><div class="big ${state.championId===state.userTeamId?'win':''}">${teamTag(state.championId,true)}</div>
    <h2>Campeão da temporada ${state.season}</h2><p class="muted">Tua colocação: ${esc(placementOfUser())}</p>
    <button class="btn" data-action="new-season">Começar nova temporada</button>
    <p class="small muted">Novo snake draft de players — o último colocado escolhe primeiro.</p></section>`:''}
  <section class="panel"><h2>Teu elenco — ${esc(teamById(state.userTeamId).name)}</h2>
  ${teamPlayers(state.userTeamId).length?`<table><thead><tr><th>Rota</th><th>Player</th><th class="num">Overall</th><th>Pool</th></tr></thead><tbody>
  ${ROLES.map(r=>{const p=playerOfRole(state.userTeamId,r);return `<tr><td>${ROLE_LABEL[r]}</td><td><strong>${p?esc(p.nick):'—'}</strong></td><td class="num">${p?p.overall:'—'}</td><td>${p?poolIcons(p.pool):''}</td></tr>`;}).join('')}
  </tbody></table><p class="small muted">Overall do time: <strong>${teamOverall(state.userTeamId).toFixed(1)}</strong> (média dos 5 players). Campeão não tem overall: vale sinergia, pool e matchup.</p>`
  :'<p class="muted">Elenco ainda vazio: o draft de players monta teu time.</p>'}
  </section>
  ${fx&&!busy()?`<section class="panel"><h2>Próxima partida — rodada ${state.round} de 18</h2>
    <div class="scoreboard"><div>${teamTag(fx.blue,true)}</div><div class="raj" style="font-size:24px;color:var(--gold)">VS</div><div>${teamTag(fx.red,true)}</div></div>
    <h3>Pool do adversário — ${esc(teamById(oppId).name)}</h3>
    ${ROLES.map(r=>{const p=playerOfRole(oppId,r);return p?`<div class="fixture"><span><strong>${esc(p.nick)}</strong> <span class="muted">${ROLE_LABEL[r]} · ${p.overall}</span></span>${poolIcons(p.pool)}</div>`:'';}).join('')}
    <p style="text-align:center;margin-top:14px"><button class="btn" data-action="start-draft">Ir pro draft de campeões</button></p></section>`:''}
  ${state.playoffs&&!state.championId?playoffPanel():''}
  <section class="panel"><h2>Classificação</h2>${standingsTable(true)}</section>
  ${lastResults.length?`<section class="panel"><h2>Resultados da rodada ${state.lastRound}</h2>
    ${lastResults.map(r=>fixtureRow({round:r.round,blue:r.blue,red:r.red},r)).join('')}</section>`:''}
  ${state.history.length?`<section class="panel"><h2>Histórico</h2>
    ${[...state.history].reverse().map(h=>`<div class="fixture"><span>Temporada ${h.season}</span><span>${teamTag(h.championId)}</span><span class="muted">Tua colocação: ${esc(h.placement)}</span></div>`).join('')}
    </section>`:''}
  ${footer()}`;
}
function playoffPanel(){
  const p=state.playoffs;
  const np=nextUserPlayoffSeries();
  return `<section class="panel"><h2>Playoffs — melhor de 3</h2>
  ${p.series.map((s,i)=>{
    const wa=s.games.filter(g=>g.winner===s.a).length, wb=s.games.filter(g=>g.winner===s.b).length;
    const mine=s.a===state.userTeamId||s.b===state.userTeamId;
    return `<h3>${esc(s.name)}</h3>
    <div class="fixture"><span>${teamTag(s.a)}</span><span class="raj" style="font-weight:700;font-size:20px">${wa} × ${wb}</span><span>${teamTag(s.b)}</span>
    ${s.winner?`<span class="small muted">${esc(teamById(s.winner).name)} avançou</span>`:''}</div>
    ${s.games.map((g,gi)=>`<div class="fixture small"><span class="muted">Jogo ${gi+1}</span><span>${esc(teamById(g.blue).name)} ${g.blueKills} × ${g.redKills} ${esc(teamById(g.red).name)}</span><span class="muted">${esc(teamById(g.winner).name)} venceu</span></div>`).join('')}
    ${!s.winner&&!busy()?(mine
      ?`<p style="text-align:center"><button class="btn" data-action="start-playoff-draft" data-index="${i}">Draft do jogo ${s.games.length+1}</button></p>`
      :`<p style="text-align:center"><button class="btn ghost" data-action="sim-series" data-index="${i}">Simular série</button></p>`):''}`;
  }).join('')}
  ${np?'<p class="small muted">Draft novo a cada jogo da série: adapta, bane o que te ganhou e vira a série. Lados alternam a cada jogo.</p>':''}
  </section>`;
}
function leagueScreen(){
  const round=ui.leagueRound||Math.min(state.round,18);
  const fixtures=state.schedule.filter(m=>m.round===round);
  return `${header()}${tabs()}${continueCard()}
  <section class="panel"><h2>Classificação — temporada ${state.season}</h2>${standingsTable(false)}</section>
  ${state.playoffs?playoffPanel():''}
  <section class="panel"><h2>Rodadas</h2>
  <div class="filters"><select id="league-round">${Array.from({length:18},(_,i)=>`<option value="${i+1}" ${round===i+1?'selected':''}>Rodada ${i+1}</option>`).join('')}</select></div>
  ${fixtures.map(m=>fixtureRow(m)).join('')}
  </section>${footer()}`;
}
function rosterScreen(){
  return `${header()}${tabs()}${continueCard()}
  <section class="panel"><h2>Elencos da liga</h2><div class="grid roster-board">
  ${TEAMS.map(t=>{
    const ps=teamPlayers(t.id);
    return `<div class="roster-card ${t.id===state.userTeamId?'me':''}">${teamTag(t.id)}
    <div class="small muted">Overall médio: ${ps.length?teamOverall(t.id).toFixed(1):'—'}</div><ul>
    ${ROLES.map(r=>{const p=ps.find(x=>x.role===r);return `<li><span class="muted">${ROLE_LABEL[r]}</span><span>${p?`${esc(p.nick)} · ${p.overall}`:'—'}</span></li>`;}).join('')}
    </ul>${ps.map(p=>`<div class="small" style="margin-top:5px"><strong>${esc(p.nick)}</strong> ${poolIcons(p.pool)}</div>`).join('')}
    </div>`;
  }).join('')}
  </div></section>${footer()}`;
}
function synergiesScreen(){
  let list=SYNERGIES;
  if(ui.synSearch){
    const q=ui.synSearch.toLowerCase();
    list=list.filter(s=>s.a.toLowerCase().includes(q)||s.b.toLowerCase().includes(q)||s.label.toLowerCase().includes(q));
  }
  return `${header()}${tabs()}${continueCard()}
  <section class="panel"><h2>Sinergias conhecidas (${SYNERGIES.length})</h2>
  <p class="muted">Combos clássicos que valem bônus de força no draft. Campeão não tem overall: é a sinergia, o pool do player e o matchup que decidem.</p>
  <div class="filters"><input id="syn-search" type="search" placeholder="Buscar campeão ou combo…" value="${esc(ui.synSearch)}"></div>
  ${list.map(s=>`<div class="syn-row">${champIcon(s.a)}<strong>${esc(s.a)}</strong><span class="muted">+</span>${champIcon(s.b)}<strong>${esc(s.b)}</strong>
    <span class="badge syn">⚡ +${s.bonus}</span><span class="muted small">${esc(s.label)}</span></div>`).join('')||'<p class="muted">Nenhuma sinergia encontrada.</p>'}
  </section>${footer()}`;
}
function patchScreen(){
  return `${header()}${tabs()}${continueCard()}
  <section class="panel"><h2>Patch Notes — 0.2</h2>
  <h3>Organizações e players</h3>
  <ul>
    <li>10 organizações do CBLOL com as logos oficiais: LOUD, paiN Gaming, FURIA, RED Canids, Vivo Keyd Stars, Fluxo W7M, LØS, KaBuM! Esports, INTZ e Liberty.</li>
    <li>Pool de 100 pro players conhecidos do cenário brasileiro, 20 por rota, cada um com overall e pool de 3 campeões.</li>
    <li>Snake draft de players no início de cada temporada: tu escolhe na tua vez e a IA monta os outros 9 elencos competindo — pode roubar o player que tu queria. Temporada nova tem draft novo, com o último colocado escolhendo primeiro.</li>
  </ul>
  <h3>Draft de campeões</h3>
  <ul>
    <li>173 campeões do patch 16.24.1, todos com mini-arte. Campeão não tem overall: a força vem do player, da sinergia, da composição e do matchup.</li>
    <li>Draft competitivo em 20 passos: bans e picks alternados, lado azul e lado vermelho.</li>
    <li>${SYNERGIES.length} sinergias conhecidas valendo bônus, com avisos de composição e decomposição da força dos dois lados.</li>
  </ul>
  <h3>Liga e playoffs</h3>
  <ul>
    <li>Liga de 10 times em turno e returno: 18 rodadas.</li>
    <li>Os 4 primeiros vão ao playoff em melhor de 3, com draft novo a cada jogo.</li>
    <li>Histórico de temporadas preservado. A temporada salva sozinha no navegador, até no meio do draft.</li>
  </ul>
  <h3>Interface</h3>
  <ul>
    <li>Tema escuro, tela de escolha de organização compacta e botão “← Menu principal” nos drafts e na partida.</li>
    <li>Velocidade normal ou 2x no draft de players e na partida.</li>
    <li>No draft de campeões, o quadro dos dois elencos — quem pickou e quem baniu quem — fica no topo da tela, visível de cara.</li>
  </ul>
  <h3>Recomeçar</h3>
  <p class="muted">Apaga a temporada salva neste navegador e volta para a escolha da organização.</p>
  <button class="btn danger" data-action="restart">Reiniciar o jogo</button>
  </section>${footer()}`;
}
function champDraftScreen(){
  const d=state.draft;
  const [type,side]=DRAFT_STEPS[d.step];
  const turnTeam=side==='blue'?d.blue:d.red;
  const myTurn=turnTeam===state.userTeamId;
  const mySide=d.blue===state.userTeamId?'blue':'red';
  const enemySide=mySide==='blue'?'red':'blue';
  const enemyId=mySide==='blue'?d.red:d.blue;
  const un=draftUnavailable();
  const sb=draftStrength(d.blue,d.picks.blue), sr=draftStrength(d.red,d.picks.red);
  const pBlue=winProb(sb.total,sr.total);
  const myPicks=d.picks[mySide], enemyPicks=d.picks[enemySide];
  const myNames=myPicks.map(p=>p.champ), enemyNames=enemyPicks.map(p=>p.champ);
  const openRoles=ROLES.filter(r=>!myPicks.some(p=>p.role===r));
  const relevance=c=>{
    let s=0;
    for(const syn of SYNERGIES){
      if(syn.a===c.name&&myNames.includes(syn.b))s+=syn.bonus*3;
      if(syn.b===c.name&&myNames.includes(syn.a))s+=syn.bonus*3;
      if(syn.a===c.name&&enemyNames.includes(syn.b))s+=syn.bonus*1.6;
      if(syn.b===c.name&&enemyNames.includes(syn.a))s+=syn.bonus*1.6;
    }
    for(const r of openRoles){ const pl=playerOfRole(state.userTeamId,r); if(pl&&pl.pool.includes(c.name))s+=7; }
    if(c.roles.some(r=>openRoles.includes(r)))s+=3;
    return s;
  };
  let grid=CHAMPIONS.filter(c=>!un.has(c.name));
  if(ui.cdMode==='combo'){
    const partners=new Set();
    for(const syn of SYNERGIES){
      if(myNames.includes(syn.a))partners.add(syn.b);
      if(myNames.includes(syn.b))partners.add(syn.a);
    }
    grid=grid.filter(c=>partners.has(c.name));
  }else if(ui.cdMode==='break'){
    const partners=new Set();
    for(const syn of SYNERGIES){
      if(enemyNames.includes(syn.a))partners.add(syn.b);
      if(enemyNames.includes(syn.b))partners.add(syn.a);
    }
    grid=grid.filter(c=>partners.has(c.name));
  }
  if(ui.cdRole!=='TODAS') grid=grid.filter(c=>c.roles.includes(ui.cdRole));
  if(ui.cdSearch) grid=grid.filter(c=>c.name.toLowerCase().includes(ui.cdSearch.toLowerCase()));
  grid=grid.map(c=>({c,s:relevance(c)})).sort((a,b)=>b.s-a.s||a.c.name.localeCompare(b.c.name)).slice(0,60).map(x=>x.c);
  const sideCol=(s)=>{
    const teamId=s==='blue'?d.blue:d.red;
    const picks=d.picks[s], bans=d.bans[s];
    const totalBans=s==='blue'?5:5;
    return `<div class="side-col ${s}"><div>${teamTag(teamId)} <span class="small muted">lado ${s==='blue'?'azul':'vermelho'}</span></div>
    <div class="bans-row">${Array.from({length:totalBans},(_,i)=>bans[i]
      ?`<span class="ban-slot" title="Banido: ${esc(bans[i])}"><img class="champ-ic banned" src="${CHAMP_ART[bans[i]]}" alt="${esc(bans[i])}"><span class="x">✕</span></span>`
      :'<span class="ban-slot">ban</span>').join('')}</div>
    ${ROLES.map(r=>{
      const pk=picks.find(p=>p.role===r);
      const pl=playerOfRole(teamId,r);
      return `<div class="pick-row"><span class="rl">${ROLE_LABEL[r]}</span>
      ${pk?`${champIcon(pk.champ)}<span><strong>${esc(pk.champ)}</strong>${pl&&pl.pool.includes(pk.champ)?' <span class="badge pool">★ pool</span>':''}<br><span class="small muted">${pl?esc(pl.nick)+' · '+pl.overall:''}</span></span>`
          :`<span class="muted small">${pl?esc(pl.nick)+' · '+pl.overall:''}</span>`}
      </div>`;
    }).join('')}
    </div>`;
  };
  const sel=ui.cdSelected?champByName(ui.cdSelected):null;
  const selRoles=sel?openRoles.filter(r=>sel.roles.includes(r)):[];
  const pickRole=ui.cdPickRole&&openRoles.includes(ui.cdPickRole)?ui.cdPickRole:(selRoles[0]||openRoles[0]);
  const myStrength=mySide==='blue'?sb:sr;
  return `${header()}${tabs()}
  <section class="panel ${myTurn?'turn-glow':''}"><h2>Draft de campeões — passo ${d.step+1} de 20</h2>
  <p>${myTurn?`<strong>Tua vez de ${type==='ban'?'banir':'pickar'}!</strong>`:`${teamTag(turnTeam)} está ${type==='ban'?'banindo':'pickando'}…`}</p>
  ${d.lastAction?`<p class="small muted">${esc(d.lastAction)}</p>`:''}
  <div class="draft-cols draft-board-top">${sideCol('blue')}${sideCol('red')}</div>
  <div class="strength"><div class="bar"><div class="fill" style="width:${Math.round(pBlue*100)}%"></div></div>
  <div class="lbls"><span style="color:var(--blue)">${esc(teamById(d.blue).name)} ${Math.round(pBlue*100)}%</span>
  <span class="muted small">chance de vitória</span>
  <span style="color:var(--red)">${Math.round((1-pBlue)*100)}% ${esc(teamById(d.red).name)}</span></div>
  <div class="decomp">
    <div><strong>Players</strong><br>${sb.base.toFixed(1)} × ${sr.base.toFixed(1)}</div>
    <div><strong>Sinergia</strong><br>+${sb.synBonus.toFixed(1)} × +${sr.synBonus.toFixed(1)}</div>
    <div><strong>Pool</strong><br>+${sb.poolBonus.toFixed(1)} × +${sr.poolBonus.toFixed(1)}</div>
    <div><strong>Comp</strong><br>+${sb.comp.toFixed(1)} × +${sr.comp.toFixed(1)}</div>
    <div><strong>Rotas</strong><br>${sb.roleBonus>=0?'+':''}${sb.roleBonus.toFixed(1)} × ${sr.roleBonus>=0?'+':''}${sr.roleBonus.toFixed(1)}</div>
    <div><strong>Early / Late</strong><br>${sb.early}/${sb.late} × ${sr.early}/${sr.late}</div>
  </div>
  ${myStrength.warnings.map(w=>`<p class="warn">⚠ ${esc(w)}</p>`).join('')}
  ${myStrength.syn.length?`<p class="small">Sinergias ativas: ${myStrength.syn.map(s=>`<span class="badge syn">⚡ ${esc(s.a)} + ${esc(s.b)}</span>`).join(' ')}</p>`:''}
  </div>
  <div class="filters">
    <input id="cd-search" type="search" placeholder="Buscar campeão…" value="${esc(ui.cdSearch)}">
    ${['TODAS',...ROLES].map(r=>`<button class="chip ${ui.cdRole===r?'on':''}" data-action="cd-role" data-role="${r}">${r==='TODAS'?'Todas':ROLE_LABEL[r]}</button>`).join('')}
    <button class="chip ${ui.cdMode==='combo'?'on':''}" data-action="cd-mode" data-mode="combo">Combo aberto</button>
    <button class="chip ${ui.cdMode==='break'?'on':''}" data-action="cd-mode" data-mode="break">Quebre o combo</button>
    <button class="btn ghost sm" data-action="speed">${ui.speed2x?'Velocidade normal':'Velocidade 2x'}</button>
  </div>
  <div class="grid champ-grid">
  ${grid.map(c=>{
    const synBonus=SYNERGIES.filter(s=>(s.a===c.name&&myNames.includes(s.b))||(s.b===c.name&&myNames.includes(s.a))).reduce((sum,s)=>sum+s.bonus,0);
    const breaks=SYNERGIES.some(s=>(s.a===c.name&&enemyNames.includes(s.b))||(s.b===c.name&&enemyNames.includes(s.a)));
    const myPool=openRoles.some(r=>{const pl=playerOfRole(state.userTeamId,r);return pl&&pl.pool.includes(c.name);});
    const enemyPool=ROLES.some(r=>{const pl=playerOfRole(enemyId,r);return pl&&pl.pool.includes(c.name);});
    return `<button class="champ-card ${ui.cdSelected===c.name?'sel':''}" data-action="cd-select" data-name="${esc(c.name)}" ${myTurn?'':'disabled'}>
      ${champIcon(c.name,'lg')}<div class="nm">${esc(c.name)}</div>
      <div>${synBonus?`<span class="badge syn">⚡ +${synBonus}</span>`:''}${breaks?'<span class="badge break">quebra combo</span>':''}${myPool?'<span class="badge pool">★ seu pool</span>':''}${enemyPool&&!myPool?'<span class="badge">pool deles</span>':''}</div>
      <div class="small muted">${c.roles.map(r=>ROLE_LABEL[r]).join(' · ')}</div>
    </button>`;
  }).join('')||'<p class="muted">Nenhum campeão nesse filtro.</p>'}
  </div></section>${footer()}${menuBar()}
  ${myTurn&&sel?`<div class="confirm-bar"><div class="inner">${champIcon(sel.name,'lg')}
    <span><strong class="raj" style="font-size:18px">${esc(sel.name)}</strong><br>
    <span class="small muted">${sel.tags.join(' · ')} · dano ${sel.damage} · ${sel.roles.map(r=>ROLE_LABEL[r]).join(' · ')}</span></span>
    ${type==='pick'?`<span>${openRoles.map(r=>`<button class="chip ${pickRole===r?'on':''}" data-action="cd-pick-role" data-role="${r}">${ROLE_LABEL[r]}</button>`).join(' ')}</span>`:''}
    <button class="btn" data-action="cd-confirm" data-role="${pickRole||''}">${type==='ban'?'Banir':'Pickar'} ${esc(sel.name)}</button>
  </div></div>`:''}`;
}
function matchScreen(){
  const m=state.pending;
  const shown=m.events.slice(0,m.shown);
  const last=shown[shown.length-1];
  const bk=m.finished?m.blueKills:(last?last.bk:0), rk=m.finished?m.redKills:(last?last.rk:0);
  const clock=m.finished?m.duration:(last?last.min:0);
  const goldAdv=Math.round((bk-rk)*0.35 + (m.winner===m.blue?1:-1)*(clock/Math.max(m.duration,1))*2.4);
  const picksCol=(side)=>{
    const teamId=side==='blue'?m.blue:m.red;
    const picks=side==='blue'?m.bluePicks:m.redPicks;
    const syn=synergyPairs(picks.map(p=>p.champ));
    return `<div class="side-col ${side}"><div>${teamTag(teamId)}</div>
    ${ROLES.map(r=>{const pk=picks.find(p=>p.role===r);const pl=playerOfRole(teamId,r);
      return `<div class="pick-row"><span class="rl">${ROLE_LABEL[r]}</span>${pk?`${champIcon(pk.champ)}<span><strong>${esc(pk.champ)}</strong><br><span class="small muted">${pl?esc(pl.nick):''}</span></span>`:''}</div>`;}).join('')}
    ${syn.length?`<p class="small">${syn.map(s=>`<span class="badge syn">⚡ ${esc(s.a)} + ${esc(s.b)}</span>`).join(' ')}</p>`:''}
    </div>`;
  };
  const userWon=m.winner===state.userTeamId;
  return `${header()}${tabs()}
  <section class="panel"><h2>${m.context&&m.context.type==='playoff'?'Partida de playoff':'Partida da rodada '+state.round}</h2>
  <div class="scoreboard">
    <div>${teamTag(m.blue,true)}<div class="kills" style="color:var(--blue)">${bk}</div></div>
    <div><div class="clock">${clock}:00</div><div class="small muted">vantagem de ouro: ${goldAdv===0?'empatado':(goldAdv>0?esc(teamById(m.blue).name):esc(teamById(m.red).name))+' +'+Math.abs(goldAdv).toFixed(1)+'k'}</div>
    <div class="small muted">pré-jogo: ${esc(teamById(m.blue).name)} ${Math.round(m.pBlue*100)}% × ${Math.round((1-m.pBlue)*100)}% ${esc(teamById(m.red).name)}</div></div>
    <div>${teamTag(m.red,true)}<div class="kills" style="color:var(--red)">${rk}</div></div>
  </div>
  ${!m.finished?`<p style="text-align:center"><button class="btn ghost sm" data-action="speed">${ui.speed2x?'Velocidade normal':'Velocidade 2x'}</button>
  <button class="btn ghost sm" data-action="skip-match">Pular pro resultado</button></p>`:''}
  <div class="draft-cols">${picksCol('blue')}${picksCol('red')}</div>
  <h3>Eventos</h3>
  <div class="events">${[...shown].reverse().map(e=>`<div class="event"><span class="min">${e.min}′</span><span>${esc(e.text)}</span><span class="muted small" style="margin-left:auto">${e.bk} × ${e.rk}</span></div>`).join('')||'<p class="muted">A partida vai começar…</p>'}</div>
  ${m.finished?`<div class="result-banner"><div class="big ${userWon?'win':'loss'}">${userWon?'Vitória':'Derrota'}</div>
    <p>${teamTag(m.blue)} <strong>${m.blueKills} × ${m.redKills}</strong> ${teamTag(m.red)}</p>
    <p class="muted">Dragões ${m.stats.blue.dragons} × ${m.stats.red.dragons} · Barões ${m.stats.blue.barons} × ${m.stats.red.barons} · Torres ${m.stats.blue.towers} × ${m.stats.red.towers} · ${m.duration} minutos</p>
    <p>MVP: <strong>${esc(m.mvp.nick)}</strong> (${esc(m.mvp.champ)}) — ${esc(teamById(m.mvp.teamId).name)}</p>
    <button class="btn" data-action="apply-result">Continuar</button></div>`:''}
  </section>${footer()}${menuBar()}`;
}

/* ---------- render principal ---------- */
function render(){
  let html;
  if(!state){
    html = ui.tab==='sinergias' ? `${header()}${tabs()}${synergiesScreenBody()}` :
           ui.tab==='patch' ? `${header()}${tabs()}${patchScreenBody()}` : pickTeamScreen();
    // telas sem temporada: sinergias/patch usam corpo próprio abaixo
    $app.innerHTML=html;
    bindInputs();
    return;
  }
  const ph=phase();
  if(busy() && !ui.atMenu){
    html = ph==='playerDraft' ? playerDraftScreen() : ph==='champDraft' ? champDraftScreen() : matchScreen();
  }else{
    html = ui.tab==='liga' ? leagueScreen() :
           ui.tab==='elenco' ? rosterScreen() :
           ui.tab==='sinergias' ? synergiesScreen() :
           ui.tab==='patch' ? patchScreen() : homeScreen();
  }
  $app.innerHTML=html;
  bindInputs();
}
function synergiesScreenBody(){
  // versão sem temporada (antes de escolher a organização)
  let list=SYNERGIES;
  if(ui.synSearch){const q=ui.synSearch.toLowerCase();list=list.filter(s=>s.a.toLowerCase().includes(q)||s.b.toLowerCase().includes(q)||s.label.toLowerCase().includes(q));}
  return `<section class="panel"><h2>Sinergias conhecidas (${SYNERGIES.length})</h2>
  <div class="filters"><input id="syn-search" type="search" placeholder="Buscar campeão ou combo…" value="${esc(ui.synSearch)}"></div>
  ${list.map(s=>`<div class="syn-row">${champIcon(s.a)}<strong>${esc(s.a)}</strong><span class="muted">+</span>${champIcon(s.b)}<strong>${esc(s.b)}</strong>
  <span class="badge syn">⚡ +${s.bonus}</span><span class="muted small">${esc(s.label)}</span></div>`).join('')}
  </section>${footer()}`;
}
function patchScreenBody(){
  return `<section class="panel"><h2>Patch Notes — 0.2</h2>
  <p>10 organizações do CBLOL com logos oficiais, pool de 100 pro players com overall, snake draft de players, 173 campeões do patch 16.24.1 sem overall, ${SYNERGIES.length} sinergias conhecidas, liga de 18 rodadas e playoffs em melhor de 3 com draft novo a cada jogo. A temporada salva sozinha no navegador.</p>
  </section>${footer()}`;
}
function bindInputs(){
  const pd=document.getElementById('pd-search');
  if(pd) pd.addEventListener('input',e=>{ui.pdSearch=e.target.value;const v=e.target.value;render();const n=document.getElementById('pd-search');if(n){n.focus();n.setSelectionRange(v.length,v.length);}});
  const cd=document.getElementById('cd-search');
  if(cd) cd.addEventListener('input',e=>{ui.cdSearch=e.target.value;const v=e.target.value;render();const n=document.getElementById('cd-search');if(n){n.focus();n.setSelectionRange(v.length,v.length);}});
  const syn=document.getElementById('syn-search');
  if(syn) syn.addEventListener('input',e=>{ui.synSearch=e.target.value;const v=e.target.value;render();const n=document.getElementById('syn-search');if(n){n.focus();n.setSelectionRange(v.length,v.length);}});
  const lr=document.getElementById('league-round');
  if(lr) lr.addEventListener('change',e=>{ui.leagueRound=Number(e.target.value);render();});
}

/* ---------- ações ---------- */
document.addEventListener('click', e=>{
  const btn=e.target.closest('[data-action]');
  if(!btn) return;
  const a=btn.dataset.action;
  if(a==='tab'){ ui.tab=btn.dataset.tab; if(busy()) ui.atMenu=true; stopTimers(); render(); }
  else if(a==='select-org'){ ui.selectedOrg=btn.dataset.id; render(); }
  else if(a==='start-season'){ if(ui.selectedOrg) startSeason(ui.selectedOrg); }
  else if(a==='speed'){ ui.speed2x=!ui.speed2x; render(); scheduleAi(); }
  else if(a==='menu'){ ui.atMenu=true; ui.tab='inicio'; stopTimers(); render(); }
  else if(a==='continue'){ ui.atMenu=false; render(); scheduleAi(); }
  else if(a==='pd-role'){ ui.pdRole=btn.dataset.role; render(); }
  else if(a==='pick-player'){
    const teamId=snakeTeamAt(state.playerDraft.order,state.playerDraft.pickIndex);
    if(teamId!==state.userTeamId) return;
    applyPlayerPick(teamId, btn.dataset.id);
    render(); scheduleAi();
  }
  else if(a==='start-draft'){
    const fx=userFixture(); if(fx) startChampDraft(fx.blue, fx.red, {type:'league'});
  }
  else if(a==='start-playoff-draft'){
    const idx=Number(btn.dataset.index); const s=state.playoffs.series[idx];
    const gameNo=s.games.length;
    const blue=gameNo%2===0?s.a:s.b, red=gameNo%2===0?s.b:s.a;
    startChampDraft(blue, red, {type:'playoff', seriesIndex:idx});
  }
  else if(a==='sim-series'){
    const s=state.playoffs.series[Number(btn.dataset.index)];
    simulateAiSeries(s); save(); render();
  }
  else if(a==='cd-role'){ ui.cdRole=btn.dataset.role; render(); }
  else if(a==='cd-mode'){ ui.cdMode=ui.cdMode===btn.dataset.mode?null:btn.dataset.mode; render(); }
  else if(a==='cd-select'){ ui.cdSelected=btn.dataset.name; ui.cdPickRole=null; render(); }
  else if(a==='cd-pick-role'){ ui.cdPickRole=btn.dataset.role; render(); }
  else if(a==='cd-confirm'){
    const d=state.draft; const [type,side]=DRAFT_STEPS[d.step];
    const teamId=side==='blue'?d.blue:d.red;
    if(teamId!==state.userTeamId || !ui.cdSelected) return;
    if(type==='ban'){ d.bans[side].push(ui.cdSelected); d.lastAction=`Tu baniu ${ui.cdSelected}.`; }
    else{
      const role=btn.dataset.role || ROLES.find(r=>!d.picks[side].some(p=>p.role===r));
      d.picks[side].push({champ:ui.cdSelected, role});
      d.lastAction=`Tu pickou ${ui.cdSelected} (${ROLE_LABEL[role]}).`;
    }
    d.step++; ui.cdSelected=null; ui.cdPickRole=null;
    finishDraftIfDone(); save(); render(); scheduleAi();
  }
  else if(a==='skip-match'){
    const m=state.pending; m.shown=m.events.length; m.finished=true; save(); render();
  }
  else if(a==='apply-result'){ applyPendingResult(); }
  else if(a==='new-season'){ newSeasonFromChampion(); }
  else if(a==='restart'){
    if(confirm('Reiniciar o jogo? A temporada salva neste navegador será apagada.')) clearSave();
  }
});

/* ---------- início ---------- */
render();
if(state && busy() && !ui.atMenu) scheduleAi();
