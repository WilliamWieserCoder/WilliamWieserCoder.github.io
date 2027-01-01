// League of Legends Manager 0.6 — versão pública
// Organizações do CBLOL, draft de coach, snake draft de pro players, draft de campeões com
// sinergias conhecidas, overall vivo (forma), liga de 18 rodadas e playoffs com semifinal em MD3 e final em MD5.
// A temporada salva sozinha no navegador.
'use strict';
const ROLES = ['TOP','JUNGLE','MID','ADC','SUP'];
const ROLE_LABEL = {TOP:'Top',JUNGLE:'Jungle',MID:'Mid',ADC:'ADC',SUP:'Suporte'};
const SAVE_KEY = 'league-of-legends-manager-save-v2';
const $app = document.getElementById('app');

const teamById = id => TEAMS.find(t=>t.id===id);
const playerById = id => PLAYERS.find(p=>p.id===id);
const coachById = id => COACHES.find(c=>c.id===id);
const COACH_MENTALITY = {
  criativo:{label:'Criativo de draft', wants:'sinergias e combos conhecidos',
    effect:'Bônus extra de força quando a comp fecha sinergias conhecidas; a IA dele caça combo no draft.'},
  disciplinado:{label:'Disciplinado, scaling', wants:'campeões de late game, peel e frontline',
    effect:'Bônus quando a comp escala para o late; na partida segura o fim de jogo, com abates e gold mais tardios.'},
  objetivos:{label:'Foco em objetivos', wants:'controle de grupo, tanque e teamfight',
    effect:'Bônus com comp de controle; na partida rende mais dragões, Arautos, Barões e torres.'},
  agressivo:{label:'Agressivo, early game', wants:'campeões fortes no começo e engage',
    effect:'Bônus com comp de early e engage; na partida busca first blood e abates cedo.'}
};
const coachMentalityLabel = c => c ? COACH_MENTALITY[c.mentality].label : '';
const champByName = n => CHAMPIONS.find(c=>c.name===n);
const esc = s => String(s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const shuffle = a => { const x=[...a]; for(let i=x.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[x[i],x[j]]=[x[j],x[i]];} return x; };
const avg = a => a.length ? a.reduce((s,v)=>s+v,0)/a.length : 0;
const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
/* ---------- overall vivo (forma) ----------
   O overall base do player nunca muda e é o que aparece no draft de players.
   A forma é um bônus/penalidade temporário, guardado em state.form[playerId],
   que sobe e desce um pouquinho a cada partida conforme o desempenho naquela
   rodada (KDA, participação em abates, dano, MVP, resultado). Amplitude
   meio-termo desta versão: no máximo 4 pontos acima ou abaixo do base.
   A cada partida jogada, 18% da forma acumulada volta em direção ao base
   (retenção de 0,82) antes de somar o desempenho do dia — forma é momento,
   não evolução permanente, e não vira bola de neve. Na virada de temporada
   a forma zera para todo mundo, junto do novo draft de coach e de players. */
const FORM_LIMIT=4, FORM_RETENTION=0.82, FORM_PERF_WEIGHT=0.55;
const FORM_RESULT=0.14, FORM_STOMP=0.07, FORM_MVP=0.30, FORM_CENTER=0.05;
const FORM_KP_EXPECT={TOP:46,JUNGLE:48,MID:53,ADC:55,SUP:40};
function formOf(playerId){
  return state && state.form && typeof state.form[playerId]==='number'
    ? clamp(state.form[playerId],-FORM_LIMIT,FORM_LIMIT) : 0;
}
function currentOverall(p){ return p.overall + formOf(p.id); }
function formDeltaHtml(f){
  if(Math.abs(f)<0.05) return '';
  const up=f>0;
  return ` <span class="form-delta ${up?'up':'down'}" title="Forma atual em relação ao overall base">${up?'▲':'▼'} ${up?'+':'−'}${Math.abs(f).toFixed(1)}</span>`;
}
function ovrHtml(p){
  const f=formOf(p.id);
  const cur=Math.abs(f)<0.05 ? String(p.overall) : currentOverall(p).toFixed(1);
  return `<strong class="ovr-current" title="Overall atual (base ${p.overall})">${cur}</strong>${formDeltaHtml(f)}`;
}
function ovrText(p){
  const f=formOf(p.id);
  return Math.abs(f)<0.05 ? String(p.overall)
    : `${currentOverall(p).toFixed(1)} ${f>0?'▲ +':'▼ −'}${Math.abs(f).toFixed(1)}`;
}

let state = loadSave();
let ui = { tab:'inicio', atMenu:false, selectedOrg:null, speed2x:false,
  pdSearch:'', pdRole:'TODAS', cdSearch:'', cdRole:'TODAS', cdMode:null,
  cdSelected:null, cdPickRole:null, synSearch:'', leagueRound:null, seenOppPick:{} };
let saveTimer = null, aiTimer = null, matchTimer = null, saving = false;

function loadSave(){
  try{
    const raw = localStorage.getItem(SAVE_KEY);
    if(!raw) return null;
    const s = JSON.parse(raw);
    if(!s || s.version!==2 || !Array.isArray(s.teams) || s.teams.length!==10) return null;
    migrateCoachSave(s);
    migrateLegacyPlayers(s);
    migrateFormSave(s);
    return s;
  }catch(e){ return null; }
}
function migrateCoachSave(s){
  // Save de antes dos coaches: ninguém perde temporada nem histórico.
  // Times sem coach recebem, na hora, coaches livres sorteados da pool de 20
  // (sem repetir); o draft de coach de verdade volta na próxima temporada.
  if(!s.coachDraft){
    const order = (s.playerDraft && Array.isArray(s.playerDraft.order) && s.playerDraft.order.length===10)
      ? [...s.playerDraft.order] : TEAMS.map(t=>t.id);
    s.coachDraft = { order, pickIndex:10, log:[], migrated:true };
  }
  const taken = new Set(s.teams.map(t=>t.coachId).filter(id=>id && coachById(id)));
  const free = shuffle(COACHES.filter(c=>!taken.has(c.id)).map(c=>c.id));
  for(const t of s.teams){
    if(!t.coachId || !coachById(t.coachId)) t.coachId = free.shift() || null;
  }
}
function migrateFormSave(s){
  // Save de antes do overall vivo: forma 0 para todo mundo, sem perder
  // temporada nem histórico. Valores fora do limite são aparados.
  if(!s.form || typeof s.form!=='object' || Array.isArray(s.form)) s.form={};
  for(const k of Object.keys(s.form)){
    const v=Number(s.form[k]);
    if(!playerById(k) || !isFinite(v)) delete s.form[k];
    else s.form[k]=Math.round(clamp(v,-FORM_LIMIT,FORM_LIMIT)*100)/100;
  }
}
function migrateLegacyPlayers(s){
  const LEGACY_PLAYERS={
    tockers:{nick:'tockers',role:'MID',overall:87},
    shini:{nick:'Shini',role:'JUNGLE',overall:83},
    smiley:{nick:'Smiley',role:'ADC',overall:85}
  };
  // tockers/Shini/Smiley saíram do pool de players (são coaches). Save antigo
  // com um deles no elenco não quebra nem apaga a temporada: o player é
  // trocado por um nome novo da mesma rota, ainda livre, de overall próximo.
  if(!Array.isArray(s.teams)) return;
  for(const t of s.teams){
    if(!Array.isArray(t.players)) continue;
    t.players=t.players.map(id=>{
      const legacy=LEGACY_PLAYERS[id];
      if(!legacy) return id;
      const taken=new Set(s.teams.flatMap(x=>x.players||[]));
      const candidates=PLAYERS.filter(pl=>pl.role===legacy.role && !taken.has(pl.id))
        .sort((a,b)=>Math.abs(a.overall-legacy.overall)-Math.abs(b.overall-legacy.overall) || b.overall-a.overall);
      const replacement=candidates[0];
      if(!replacement) return id;
      if(s.playerDraft && Array.isArray(s.playerDraft.log)){
        for(const e of s.playerDraft.log) if(e.teamId===t.id && e.playerId===id) e.playerId=replacement.id;
      }
      if(s.form && typeof s.form[id]==='number'){ s.form[replacement.id]=s.form[id]; delete s.form[id]; }
      return replacement.id;
    });
  }
}
function isCoachName(nick){
  const n=String(nick).toLowerCase().replace(/[^a-z0-9]/g,'');
  return COACHES.some(c=>c.name.toLowerCase().replace(/[^a-z0-9]/g,'')===n);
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
  ui.pdSearch=''; ui.pdRole='TODAS'; ui.cdSearch=''; ui.cdRole='TODAS';
  ui.cdMode=null; ui.cdSelected=null; ui.cdPickRole=null; ui.leagueRound=null; ui.seenOppPick={}; ui.speed2x=false;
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
    teams: TEAMS.map(t=>({id:t.id, players:[], coachId:null})),
    coachDraft:{ order:[...order], pickIndex:0, log:[] },
    playerDraft:{ order, pickIndex:0, log:[] },
    schedule: buildSchedule(TEAMS.map(t=>t.id)),
    round:1, results:[], draft:null, pending:null, playoffs:null,
    championId:null, history:history||[], lastRound:null, form:{}
  };
}
function teamState(id){ return state.teams.find(t=>t.id===id); }
function teamCoach(id){ const t=teamState(id); return t && t.coachId ? coachById(t.coachId) : null; }
function coachLine(id){
  const c=teamCoach(id);
  return c ? `<div class="coach-line">Coach: <strong>${esc(c.name)}</strong> · ${c.overall} · ${esc(coachMentalityLabel(c))}</div>`
           : '<div class="coach-line muted">Coach: ainda não escolhido</div>';
}
function teamPlayers(id){ return teamState(id).players.map(playerById).filter(Boolean); }
function teamOverall(id){ const ps=teamPlayers(id); return ps.length?avg(ps.map(currentOverall)):0; }
function teamBaseOverall(id){ const ps=teamPlayers(id); return ps.length?avg(ps.map(p=>p.overall)):0; }
function teamFormAvg(id){ const ps=teamPlayers(id); return ps.length?avg(ps.map(p=>formOf(p.id))):0; }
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
  if(state.coachDraft && state.coachDraft.pickIndex<10) return 'coachDraft';
  if(state.playerDraft && state.playerDraft.pickIndex<50) return 'playerDraft';
  if(state.pending) return 'match';
  if(state.draft) return 'champDraft';
  if(state.championId) return 'champion';
  if(state.playoffs) return 'playoffs';
  return 'league';
}
function busy(){ return ['coachDraft','playerDraft','champDraft','match'].includes(phase()); }

/* ---------- força do draft ---------- */
function synergyPairs(names){
  const set=new Set(names); const out=[];
  for(const s of SYNERGIES) if(set.has(s.a)&&set.has(s.b)) out.push(s);
  return out;
}
function coachFit(teamId, picks, syn){
  // Quanto a composição combina com a mentalidade do coach.
  // Bônus pequeno (máx. +0,9) e sempre mostrado na decomposição da força.
  const coach = teamCoach(teamId);
  if(!coach || !picks.length) return {coach, bonus:0, seal:false, detail:''};
  const champs = picks.map(pk=>champByName(pk.champ)).filter(Boolean);
  const countTag = t => champs.filter(c=>c.tags.includes(t)).length;
  let points=0, detail='';
  if(coach.mentality==='agressivo'){
    const earlyN = champs.filter(c=>c.early>0).length;
    points = earlyN + (countTag('engage')?1:0) + (countTag('assassino')?1:0);
    detail = `${earlyN} campeão(ões) de early${countTag('engage')?' + engage':''}${countTag('assassino')?' + assassino':''}`;
  }else if(coach.mentality==='disciplinado'){
    const lateN = champs.filter(c=>c.late>0).length;
    points = lateN + (countTag('peel')?1:0) + (countTag('tanque')?1:0) + (countTag('utilidade')?1:0);
    detail = `${lateN} campeão(ões) de late${countTag('peel')?' + peel':''}${countTag('tanque')?' + frontline':''}${countTag('utilidade')?' + utilidade':''}`;
  }else if(coach.mentality==='objetivos'){
    const cc = countTag('controle de grupo');
    points = (cc>=3?2:cc>=2?1:0) + (countTag('tanque')?1:0) + (countTag('teamfight')?1:0);
    detail = `${cc} fonte(s) de controle${countTag('tanque')?' + tanque':''}${countTag('teamfight')?' + teamfight':''}`;
  }else{ // criativo
    const pairs = syn ? syn.length : synergyPairs(picks.map(p=>p.champ)).length;
    points = Math.min(4, pairs);
    detail = pairs ? `${pairs} sinergia(s) ativa(s)` : 'nenhuma sinergia ativa ainda';
  }
  const perPoint = (coach.mentality==='agressivo'||coach.mentality==='disciplinado') ? 0.18 : 0.15;
  const bonus = Math.round(Math.min(0.9, points*perPoint)*100)/100;
  const seal = coach.mentality==='criativo' ? points>=2 : bonus>=0.45;
  return {coach, bonus, seal, detail};
}
function coachOverallBonus(teamId){
  const coach = teamCoach(teamId);
  return coach ? (coach.overall-85)*0.12 : 0;
}
function draftStrength(teamId, picks){
  // picks: [{champ, role}]
  const players = teamPlayers(teamId);
  const base = players.length?avg(players.map(p=>p.overall)):80;
  const formBonus = players.length?avg(players.map(p=>formOf(p.id))):0;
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
  const fit = coachFit(teamId, picks, syn);
  const coachBonus = coachOverallBonus(teamId) + fit.bonus;
  return { total: base+formBonus+synBonus+poolBonus+comp+roleBonus+coachBonus, base, formBonus, synBonus, poolBonus, comp, roleBonus, early, late, syn, warnings, coachBonus, coachFit:fit };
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
    const synWeight = (teamCoach(teamId) && teamCoach(teamId).mentality==='criativo') ? 1.0 : 0.9;
    for(const s of SYNERGIES){
      if(s.a===c.name && ownNames.includes(s.b)) score+=s.bonus*synWeight;
      if(s.b===c.name && ownNames.includes(s.a)) score+=s.bonus*synWeight;
      if(s.a===c.name && enemyNames.includes(s.b)) score+=s.bonus*0.45;
      if(s.b===c.name && enemyNames.includes(s.a)) score+=s.bonus*0.45;
    }
    if(c.tags.includes('engage')) score+=0.5;
    if(c.tags.includes('teamfight')) score+=0.4;
    const coach = teamCoach(teamId);
    if(coach){
      if(coach.mentality==='agressivo'){ if(c.early>0)score+=0.8; if(c.tags.includes('engage'))score+=0.6; if(c.tags.includes('assassino'))score+=0.4; }
      else if(coach.mentality==='disciplinado'){ if(c.late>0)score+=0.8; if(c.tags.includes('peel'))score+=0.7; if(c.tags.includes('tanque'))score+=0.4; }
      else if(coach.mentality==='objetivos'){ if(c.tags.includes('controle de grupo'))score+=0.5; if(c.tags.includes('tanque'))score+=0.5; if(c.tags.includes('teamfight'))score+=0.5; }
      else if(coach.mentality==='criativo'){ score += 0; } // sinergia já pesa mais abaixo
    }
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
    for(const pl of enemyPlayers) if(pl.pool.includes(c.name)) score += 2.4 + (currentOverall(pl)-80)*0.25;
    const enemyNames = enemyPicks.map(p=>p.champ);
    const banSynWeight = (teamCoach(teamId) && teamCoach(teamId).mentality==='criativo') ? 0.9 : 0.7;
    for(const s of SYNERGIES){
      if(s.a===c.name && enemyNames.includes(s.b)) score+=s.bonus*banSynWeight;
      if(s.b===c.name && enemyNames.includes(s.a)) score+=s.bonus*banSynWeight;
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
const ROLE_CS_RATE={TOP:8.4,JUNGLE:6.1,MID:9.0,ADC:9.6,SUP:1.6};
const ROLE_GOLD_SHARE={TOP:0.205,JUNGLE:0.185,MID:0.215,ADC:0.235,SUP:0.16};
const ROLE_DMG_RATE={TOP:520,JUNGLE:430,MID:680,ADC:760,SUP:300};
function fmtGold(n){ return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g,'.'); }
function wSideOf(blueWins){ return blueWins?'blue':'red'; }
function generateMatch(blueId, redId, bluePicks, redPicks){
  const sb = draftStrength(blueId, bluePicks), sr = draftStrength(redId, redPicks);
  const pBlue = winProb(sb.total, sr.total);
  const blueWins = Math.random() < pBlue;
  const winner = blueWins?blueId:redId, loser = blueWins?redId:blueId;
  const coachBlue = teamCoach(blueId), coachRed = teamCoach(redId);
  const mentalityOf = side => { const c = side==='blue'?coachBlue:coachRed; return c ? c.mentality : null; };
  let duration = 24 + Math.floor(Math.random()*19);
  // scaling segura o late: vitória de time disciplinado tende a demorar mais;
  // agressivo fecha (ou cai) mais cedo
  if(mentalityOf(wSideOf(blueWins))==='disciplinado') duration += 2;
  if(mentalityOf(wSideOf(blueWins))==='agressivo') duration = Math.max(22, duration-2);
  const wKills = 12 + Math.floor(Math.random()*13);
  const lKills = Math.max(3, wKills - 3 - Math.floor(Math.random()*9));
  const blueKills = blueWins?wKills:lKills, redKills = blueWins?lKills:wKills;
  const wSide = blueWins?'blue':'red', lSide = blueWins?'red':'blue';
  const stats = {
    blue:{kills:blueKills, deaths:redKills, assists:0, dragons:0, heralds:0, barons:0, towers:0, inhibitors:0, gold:0, cs:0, damage:0},
    red:{kills:redKills, deaths:blueKills, assists:0, dragons:0, heralds:0, barons:0, towers:0, inhibitors:0, gold:0, cs:0, damage:0}
  };
  stats[wSide].dragons = 2+Math.floor(Math.random()*3);
  stats[lSide].dragons = Math.floor(Math.random()*3);
  const baronChance = side => (side===wSide?0.75:0.25) + (mentalityOf(side)==='objetivos'?0.15:0);
  stats[wSide].barons = Math.random()<baronChance(wSide)?1:0;
  stats[lSide].barons = Math.random()<baronChance(lSide)?1:0;
  stats[wSide].towers = 6+Math.floor(Math.random()*6);
  stats[lSide].towers = 1+Math.floor(Math.random()*5);
  // foco em objetivos rende dragão e torre extra com frequência
  for(const side of ['blue','red']){
    if(mentalityOf(side)==='objetivos'){
      if(Math.random()<0.45) stats[side].dragons = Math.min(5, stats[side].dragons+1);
      if(Math.random()<0.5) stats[side].towers += 1;
    }
  }
  stats[wSide].inhibitors = stats[wSide].towers>=9?2+Math.floor(Math.random()*2):1;
  stats[lSide].inhibitors = stats[lSide].towers>=6&&Math.random()<0.4?1:0;
  // Arautos: dois nascem na partida; quem leva é sorteado pela força
  const heraldP = clamp(pBlue + (mentalityOf('blue')==='objetivos'?0.08:0) - (mentalityOf('red')==='objetivos'?0.08:0), 0.05, 0.95);
  for(let i=0;i<2;i++){ stats[Math.random()<heraldP?'blue':'red'].heralds++; }
  const pickOf = (side,role)=> (side==='blue'?bluePicks:redPicks).find(p=>p.role===role);
  const nickOf = (teamId,role)=>{ const p=playerOfRole(teamId,role); return p?p.nick:''; };
  // linhas por jogador (KDA acumulado dos eventos; CS/gold/dano fechados no fim)
  const lines={blue:{},red:{}};
  for(const side of ['blue','red']){
    const teamId=side==='blue'?blueId:redId;
    for(const role of ROLES){
      const pk=pickOf(side,role);
      const pl=playerOfRole(teamId,role);
      lines[side][role]={role, playerId:pl?pl.id:null, nick:nickOf(teamId,role), champ:pk?pk.champ:'', kills:0, deaths:0, assists:0, cs:0, gold:0, damage:0, kp:0};
    }
  }
  // economia: gold inicial + farm/passivo por minuto (taxa por time) + eventos
  const econ={
    startGold:2500,
    blueRate: Math.round(1265 + (sb.total-sr.total)*5 + (Math.random()*60-30) + (blueWins?14:-6)
      + (mentalityOf('blue')==='agressivo'?5:0) + (mentalityOf('blue')==='disciplinado'?7:0)),
    redRate: Math.round(1265 + (sr.total-sb.total)*5 + (Math.random()*60-30) + (blueWins?-6:14)
      + (mentalityOf('red')==='agressivo'?5:0) + (mentalityOf('red')==='disciplinado'?7:0))
  };
  const events=[];
  const weightedRole=(weights)=>{
    let r=Math.random()*weights.reduce((s,w)=>s+w[1],0);
    for(const [role,w] of weights){ r-=w; if(r<=0) return role; }
    return weights[weights.length-1][0];
  };
  const killEvent=(min,side,firstBlood)=>{
    const teamId = side==='blue'?blueId:redId;
    const enemySide = side==='blue'?'red':'blue';
    const role = weightedRole([['ADC',30],['MID',27],['JUNGLE',20],['TOP',16],['SUP',7]]);
    const victimRole = weightedRole([['SUP',26],['ADC',24],['MID',20],['JUNGLE',16],['TOP',14]]);
    const pk = pickOf(side,role);
    const nAssists = Math.random()<0.18?0:Math.random()<0.55?1:Math.random()<0.85?2:3;
    const assistRoles = shuffle(ROLES.filter(r=>r!==role)).slice(0,nAssists);
    const shutdown = !firstBlood && Math.random()<0.12;
    const killGold = 300 + (firstBlood?100:0) + (shutdown?150+Math.floor(Math.random()*4)*50:0);
    const assistGold = nAssists?150:0;
    lines[side][role].kills++;
    lines[enemySide][victimRole].deaths++;
    for(const r of assistRoles) lines[side][r].assists++;
    stats[side].assists += nAssists;
    const verbs=['garante o abate','pega a kill','finaliza a jogada','cobra o erro'];
    events.push({min, side, kill:true, killerRole:role, victimRole, assistRoles, gold:killGold+assistGold,
      text:(firstBlood?'First blood! ':'')+(shutdown?'Shutdown! ':'')+`${nickOf(teamId,role)} (${pk?pk.champ:''}) ${verbs[Math.floor(Math.random()*verbs.length)]} pela ${teamById(teamId).name}.`});
  };
  const fbP = clamp(pBlue + (mentalityOf('blue')==='agressivo'?0.07:0) - (mentalityOf('red')==='agressivo'?0.07:0), 0.05, 0.95);
  const fbSide = Math.random()<fbP?'blue':'red';
  killEvent(mentalityOf(fbSide)==='agressivo' ? 2+Math.floor(Math.random()*3) : 3+Math.floor(Math.random()*4), fbSide, true);
  const OBJ_GOLD={dragao:125, arauto:200, torre:450, inibidor:250, barao:1500, teamfight:0, ace:0};
  const obj=(min,side,kind)=>{
    const teamId=side==='blue'?blueId:redId;
    const txt={dragao:`${teamById(teamId).name} faz o dragão.`,arauto:`${teamById(teamId).name} pega o Arauto do Vale.`,torre:`${teamById(teamId).name} derruba uma torre.`,inibidor:`${teamById(teamId).name} derruba um inibidor!`,barao:`${teamById(teamId).name} faz o Barão!`,teamfight:`Teamfight no rio: ${teamById(teamId).name} sai por cima.`,ace:`ACE da ${teamById(teamId).name}!`}[kind];
    events.push({min, side, text:txt, obj:kind, gold:OBJ_GOLD[kind]||0});
  };
  let dMin=6;
  const dragonSides=[...Array(stats.blue.dragons).fill('blue'),...Array(stats.red.dragons).fill('red')].sort(()=>Math.random()-0.5);
  for(const side of dragonSides){ obj(dMin, side, 'dragao'); dMin+=5+Math.floor(Math.random()*3); }
  const heraldSides=[...Array(stats.blue.heralds).fill('blue'),...Array(stats.red.heralds).fill('red')];
  heraldSides.forEach((side,i)=>obj(i===0?9+Math.floor(Math.random()*4):14+Math.floor(Math.random()*4), side, 'arauto'));
  for(const side of ['blue','red']){
    const n=stats[side].towers;
    for(let i=0;i<n;i++){
      const frac=n===1?0.55:i/(n-1);
      obj(Math.min(duration-2, Math.round(11+frac*(duration-14)+Math.random()*2)), side, 'torre');
    }
    for(let i=0;i<stats[side].inhibitors;i++) obj(Math.min(duration-1, duration-6+i*2+Math.floor(Math.random()*2)), side, 'inibidor');
  }
  if(stats.blue.barons) obj(22+Math.floor(Math.random()*Math.max(1,duration-24)),'blue','barao');
  if(stats.red.barons) obj(22+Math.floor(Math.random()*Math.max(1,duration-24)),'red','barao');
  obj(16+Math.floor(Math.random()*8), Math.random()<pBlue?'blue':'red','teamfight');
  if(Math.random()<0.5) obj(duration-4, wSide,'ace');
  const killSides=[...Array(blueKills).fill('blue'),...Array(redKills).fill('red')];
  killSides.splice(killSides.indexOf(fbSide),1);
  const killMinute = side => {
    // agressivo concentra abates cedo; scaling, tarde
    const exp = mentalityOf(side)==='agressivo' ? 1.35 : mentalityOf(side)==='disciplinado' ? 0.8 : 1;
    return 5+Math.floor(Math.pow(Math.random(),exp)*(duration-8));
  };
  for(const side of shuffle(killSides)) killEvent(killMinute(side), side, false);
  events.sort((a,b)=>a.min-b.min);
  // snapshots de gold/placar/objetivos evento a evento: farm acumula com o tempo,
  // abates e objetivos entram no minuto em que acontecem
  let cb=0,cr=0,eventGold={blue:0,red:0};
  const objCount={blue:{dragons:0,heralds:0,barons:0,towers:0,inhibitors:0},red:{dragons:0,heralds:0,barons:0,towers:0,inhibitors:0}};
  const objKey={dragao:'dragons',arauto:'heralds',barao:'barons',torre:'towers',inibidor:'inhibitors'};
  for(const e of events){
    if(e.kill){ if(e.side==='blue')cb++;else cr++; }
    if(e.obj&&objKey[e.obj]) objCount[e.side][objKey[e.obj]]++;
    eventGold[e.side]+=e.gold||0;
    e.bk=cb; e.rk=cr;
    e.bg=Math.round(econ.startGold+econ.blueRate*e.min+eventGold.blue);
    e.rg=Math.round(econ.startGold+econ.redRate*e.min+eventGold.red);
    e.ob={...objCount.blue}; e.or={...objCount.red};
  }
  const finalGold={
    blue:Math.round(econ.startGold+econ.blueRate*duration+eventGold.blue),
    red:Math.round(econ.startGold+econ.redRate*duration+eventGold.red)
  };
  stats.blue.gold=finalGold.blue; stats.red.gold=finalGold.red;
  events.push({min:duration, side:wSide, bk:blueKills, rk:redKills, bg:finalGold.blue, rg:finalGold.red,
    ob:{...objCount.blue}, or:{...objCount.red},
    text:`Nexus destruído. ${teamById(winner).name} vence a partida!`, obj:'nexus', gold:0});
  // CS, gold e dano por jogador, somando exatamente o total do time
  for(const side of ['blue','red']){
    const teamKills=side==='blue'?blueKills:redKills;
    const farmFactor=(side===wSide?1.04:0.97);
    let csTotal=0, dmgTotal=0;
    for(const role of ROLES){
      const ln=lines[side][role];
      ln.cs=Math.round(ROLE_CS_RATE[role]*duration*farmFactor*(0.92+Math.random()*0.16));
      ln.damage=Math.round(ROLE_DMG_RATE[role]*duration*farmFactor*(0.75+Math.random()*0.55)*(1+(ln.kills+ln.assists)*0.012));
      ln.kp=teamKills?Math.round((ln.kills+ln.assists)/teamKills*100):0;
      csTotal+=ln.cs; dmgTotal+=ln.damage;
    }
    stats[side].cs=csTotal; stats[side].damage=dmgTotal;
    let assigned=0;
    ROLES.forEach((role,i)=>{
      const ln=lines[side][role];
      if(i===ROLES.length-1){ ln.gold=stats[side].gold-assigned; }
      else{
        ln.gold=Math.round(stats[side].gold*ROLE_GOLD_SHARE[role]*(0.94+Math.random()*0.12)+ln.kills*140+ln.assists*55);
        assigned+=ln.gold;
      }
    });
  }
  const playerStats={blue:ROLES.map(r=>lines.blue[r]), red:ROLES.map(r=>lines.red[r])};
  // MVP pela linha estatística do time vencedor: KDA, participação, dano e gold
  let mvpLine=null, mvpScore=-1;
  for(const ln of playerStats[wSide]){
    const score=ln.kills*3+ln.assists*1.6-ln.deaths*1.4+ln.kp*0.06+ln.damage/4000+ln.gold/6000;
    if(score>mvpScore){ mvpScore=score; mvpLine=ln; }
  }
  return {
    blue:blueId, red:redId, bluePicks, redPicks, winner, loser,
    blueKills, redKills, duration, stats, events, pBlue, econ, playerStats,
    mvp:{playerId:mvpLine.playerId||null, nick:mvpLine.nick, champ:mvpLine.champ, teamId:winner, kills:mvpLine.kills, deaths:mvpLine.deaths, assists:mvpLine.assists, cs:mvpLine.cs, gold:mvpLine.gold, damage:mvpLine.damage, kp:mvpLine.kp},
    shown:0, finished:false,
    coaches:{ blue:coachBlue?{id:coachBlue.id,name:coachBlue.name,overall:coachBlue.overall,mentality:coachBlue.mentality}:null,
              red:coachRed?{id:coachRed.id,name:coachRed.name,overall:coachRed.overall,mentality:coachRed.mentality}:null }
  };
}
function formPerfScore(ln, duration){
  // Desempenho individual da partida, de -1 (apagado) a +1 (brilhante):
  // KDA, participação em abates (centrada no esperado da rota) e dano por
  // minuto (centrado no ritmo típico da rota).
  const kda=(ln.kills+ln.assists)/Math.max(1,ln.deaths);
  const kdaC=clamp((kda-2.4)/2.4,-1,1);
  const kpC=clamp(((ln.kp||0)-(FORM_KP_EXPECT[ln.role]||50))/32,-1,1);
  const dmgRatio=duration>0 ? (ln.damage/duration)/(ROLE_DMG_RATE[ln.role]||500) : 1;
  const dmgC=clamp((dmgRatio-1.07)/0.38,-1,1);
  return 0.42*kdaC + 0.28*kpC + 0.30*dmgC;
}
function applyMatchForm(m){
  // Roda uma única vez por partida concluída, para os 10 players dos dois
  // times — inclusive nos jogos simulados IA×IA e nos playoffs.
  if(!state || !m || !m.playerStats) return;
  if(!state.form || typeof state.form!=='object') state.form={};
  const killDiff=Math.abs(m.blueKills-m.redKills);
  for(const side of ['blue','red']){
    const teamId=side==='blue'?m.blue:m.red;
    const won=m.winner===teamId;
    for(const ln of (m.playerStats[side]||[])){
      const pl=ln.playerId ? playerById(ln.playerId) : playerOfRole(teamId,ln.role);
      if(!pl) continue;
      // FORM_CENTER compensa a assimetria natural (MVP só sai do vencedor,
      // KDA de quem vence satura para cima) e mantém a forma média da liga
      // perto de zero: para cada setinha verde existe uma vermelha.
      let delta=FORM_PERF_WEIGHT*formPerfScore(ln,m.duration) + (won?FORM_RESULT:-FORM_RESULT) - FORM_CENTER;
      if(killDiff>=10) delta+=won?FORM_STOMP:-FORM_STOMP; // goleada pesa um pouco mais
      const isMvp=m.mvp && ((m.mvp.playerId && m.mvp.playerId===pl.id)
        || (!m.mvp.playerId && m.mvp.teamId===teamId && m.mvp.nick===pl.nick));
      if(isMvp) delta+=FORM_MVP;
      delta=clamp(delta,-1,1.15);
      const next=clamp(formOf(pl.id)*FORM_RETENTION+delta,-FORM_LIMIT,FORM_LIMIT);
      state.form[pl.id]=Math.round(next*100)/100;
    }
  }
}
function simulateAiMatch(blueId, redId){
  const d = simulateAiDraft(blueId, redId);
  const m = generateMatch(blueId, redId, d.picks.blue, d.picks.red);
  applyMatchForm(m);
  return {blue:blueId, red:redId, winner:m.winner, blueKills:m.blueKills, redKills:m.redKills, duration:m.duration};
}

/* ---------- fluxo do jogo ---------- */
function startSeason(userTeamId){
  ui.speed2x=false; ui.seenOppPick={};
  state = newSeason(userTeamId, 1, [], null);
  ui.atMenu=false; ui.tab='inicio';
  save(); render(); scheduleAi();
}
function draftedCoachIds(){ return new Set(state.teams.map(t=>t.coachId).filter(Boolean)); }
function aiCoachPick(teamId){
  const taken = draftedCoachIds();
  let best=null;
  for(const c of COACHES){
    if(taken.has(c.id)) continue;
    // IA prefere overall alto, com variação suficiente para roubar (e às vezes deixar passar)
    const score = c.overall + Math.random()*5;
    if(!best || score>best.score) best={coach:c, score};
  }
  return best ? best.coach : null;
}
function applyCoachPick(teamId, coachId){
  teamState(teamId).coachId = coachId;
  state.coachDraft.log.push({pick:state.coachDraft.pickIndex+1, teamId, coachId});
  state.coachDraft.pickIndex++;
  save();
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
    if(taken.has(p.id) || haveRoles.has(p.role) || isCoachName(p.nick)) continue;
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
  if(ph==='coachDraft'){
    const teamId = state.coachDraft.order[state.coachDraft.pickIndex];
    if(teamId===state.userTeamId) return;
    aiTimer=setTimeout(()=>{
      const c = aiCoachPick(teamId);
      if(c) applyCoachPick(teamId, c.id);
      render(); scheduleAi();
    }, ui.speed2x?375:750);
  }else if(ph==='playerDraft'){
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
  ui.speed2x=false;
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
  ui.speed2x=false;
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
  applyMatchForm(m);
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
    const needed=seriesWinsNeeded(s);
    if(winsA>=needed||winsB>=needed){
      s.winner = winsA>=needed?s.a:s.b;
      advancePlayoffs();
    }
  }
  ui.atMenu=false; ui.tab='inicio';
  save(); render();
}
function seriesWinsNeeded(series){ return ((series.bestOf||(series.name==='Final'?5:3))===5)?3:2; }
function startPlayoffs(){
  const top=standings().slice(0,4).map(r=>r.id);
  state.playoffs={
    stage:'semi',
    series:[
      {name:'Semifinal 1', bestOf:3, a:top[0], b:top[3], games:[], winner:null},
      {name:'Semifinal 2', bestOf:3, a:top[1], b:top[2], games:[], winner:null}
    ]
  };
}
function advancePlayoffs(){
  const p=state.playoffs;
  if(p.stage==='semi' && p.series.every(s=>s.winner)){
    p.stage='final';
    p.series.push({name:'Final', bestOf:5, a:p.series[0].winner, b:p.series[1].winner, games:[], winner:null});
  }else if(p.stage==='final'){
    const final=p.series[2];
    if(final.winner){
      state.championId=final.winner;
      const placement = placementOfUser();
      const champCoach = teamCoach(final.winner);
      state.history.push({season:state.season, championId:final.winner, userTeamId:state.userTeamId, placement,
        championCoach: champCoach ? {id:champCoach.id, name:champCoach.name, overall:champCoach.overall, mentality:champCoach.mentality} : null});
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
    const needed=seriesWinsNeeded(series);
    if(winsA>=needed||winsB>=needed) series.winner=winsA>=needed?series.a:series.b;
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
  ui.speed2x=false; ui.seenOppPick={};
  ui.atMenu=false; ui.tab='inicio';
  save(); render(); scheduleAi();
}

/* ---------- render: peças ---------- */
function teamTag(id, big){
  const t=teamById(id);
  return `<span class="team-tag${big?' big':''}"><span class="frame" style="border-color:${t.color}"><img src="${TEAM_LOGOS[id]}" alt="Logo ${esc(t.name)}"></span><span>${esc(t.name)}</span></span>`;
}
/* ---------- destaque dos picks adversários (draft de coach/players) ---------- */
function opponentPickEntries(kind){
  const log = kind==='coach' ? (state.coachDraft.log||[]) : (state.playerDraft.log||[]);
  return log.filter(e=>e.teamId!==state.userTeamId).map(e=>{
    if(kind==='coach'){
      const c=coachById(e.coachId); if(!c) return null;
      return {key:'coach-'+e.pick, pick:e.pick, teamId:e.teamId, name:c.name, overall:c.overall,
        detail:coachMentalityLabel(c), kindLabel:'coach'};
    }
    const pl=playerById(e.playerId); if(!pl) return null;
    return {key:'player-'+e.pick, pick:e.pick, teamId:e.teamId, name:pl.nick, overall:pl.overall,
      detail:ROLE_LABEL[pl.role], kindLabel:'player'};
  }).filter(Boolean);
}
function opponentPicksHtml(kind){
  const entries=opponentPickEntries(kind);
  if(!entries.length){
    return `<div class="opp-picks empty" aria-live="polite"><span class="opp-picks-title">Picks dos adversários</span><span class="muted small">Nenhum adversário pickou ainda — quando pickarem, aparece aqui em destaque.</span></div>`;
  }
  const latest=entries[entries.length-1];
  const fresh = ui.seenOppPick[kind]!==latest.key;
  if(fresh) ui.seenOppPick[kind]=latest.key;
  const recent=[...entries].reverse().slice(0,6);
  const t=teamById(latest.teamId);
  return `<div class="opp-picks" aria-live="polite">
    <div class="opp-pick-banner${fresh?' fresh':''}" style="border-color:${t.color}">
      <span class="opp-pick-logo"><img src="${TEAM_LOGOS[latest.teamId]}" alt="Logo ${esc(t.name)}"></span>
      <span class="opp-pick-main"><span class="opp-pick-kicker">Pick adversário · nº ${latest.pick}</span>
      <strong>${esc(t.name)} pickou ${esc(latest.name)}</strong>
      <span class="opp-pick-meta">${esc(latest.detail)} · overall ${latest.overall}</span></span>
      <span class="opp-pick-ovr">${latest.overall}</span>
    </div>
    <div class="opp-pick-feed"><span class="opp-picks-title">Últimos picks dos adversários</span>
    ${recent.map((e,i)=>`<span class="opp-pick-chip${i===0?' latest':''}"><img src="${TEAM_LOGOS[e.teamId]}" alt=""><span><strong>${esc(teamById(e.teamId).tag)}</strong> · ${esc(e.name)} <span class="muted">${esc(e.detail)} · ${e.overall}</span></span></span>`).join('')}
    </div>
  </div>`;
}
function latestOpponentTeamId(kind){
  const entries=opponentPickEntries(kind);
  return entries.length ? entries[entries.length-1].teamId : null;
}
function champIcon(name, cls, banned){
  return `<img class="champ-ic ${cls||''}${banned?' banned':''}" src="${CHAMP_ART[name]||''}" alt="${esc(name)}" title="${esc(name)}">`;
}
function poolIcons(pool){ return `<span class="pool">${pool.map(c=>champIcon(c,'sm')).join('')}<span class="small muted">${pool.map(esc).join(' · ')}</span></span>`; }
function footer(){
  return `<div class="footer"><div class="sig">Criado por WilliamWieserCoder</div>
  <div>League of Legends Manager 0.6 · CBLOL · campeões do patch 16.24.1 · projeto de fã, sem afiliação com a Riot Games</div></div>`;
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
  const label = ph==='coachDraft' ? 'Continuar o draft de coach' : ph==='playerDraft' ? 'Continuar o draft de players' : ph==='champDraft' ? 'Continuar o draft de campeões' : 'Continuar a partida';
  const what = ph==='coachDraft' ? 'Draft de coach em andamento' : ph==='playerDraft' ? 'Draft de players em andamento' : ph==='champDraft' ? 'Draft de campeões em andamento' : 'Partida em andamento';
  return `<section class="panel turn-glow"><h2>${what}</h2><p class="muted">Nada se perdeu: volta exatamente de onde parou.</p>
  <button class="btn" data-action="continue">${label}</button></section>`;
}
function careerPanel(){
  if(!state) return '';
  return `<section class="panel"><h2>Carreira</h2>
  <p class="muted">Tu está comandando o <strong>${esc(teamById(state.userTeamId).name)}</strong> na temporada ${state.season}.${teamCoach(state.userTeamId)?` Teu coach é <strong>${esc(teamCoach(state.userTeamId).name)}</strong> (${teamCoach(state.userTeamId).overall} · ${esc(coachMentalityLabel(teamCoach(state.userTeamId)))}).`:''} Para começar do zero com outra organização, encerra esta carreira e volta para a escolha do time.</p>
  <button class="btn danger" data-action="end-career">Encerrar carreira e escolher outro time</button>
  </section>`;
}
function standingsTable(compact){
  const rows=standings();
  const list=compact?rows.slice(0,10):rows;
  return `<table><thead><tr><th>#</th><th>Time</th><th class="num">V</th><th class="num">D</th><th class="num">Saldo de abates</th><th class="num">Overall atual</th></tr></thead><tbody>
  ${list.map((r,i)=>`<tr class="${r.id===state.userTeamId?'me':''} ${i<4?'top4':''}"><td>${i+1}</td><td>${teamTag(r.id)}</td><td class="num">${r.w}</td><td class="num">${r.l}</td><td class="num">${r.kf-r.ka>0?'+':''}${r.kf-r.ka}</td><td class="num">${teamOverall(r.id)?teamOverall(r.id).toFixed(1)+formDeltaHtml(teamFormAvg(r.id)):'—'}</td></tr>`).join('')}
  </tbody></table><p class="small muted">Os 4 primeiros vão ao playoff. Desempate: saldo de abates. O overall atual já inclui a forma dos players (▲/▼ é a forma média do time em relação ao base).</p>`;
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
  <p class="muted">Primeiro tu escolhe o <strong>coach</strong> no draft de coaches, depois monta o elenco no snake draft de players. Liga de 10 times, turno e returno, os 4 primeiros ao playoff. E o overall é <strong>vivo</strong>: a forma de cada player sobe e desce com o desempenho a cada partida (▲/▼ em relação ao base).</p>
  <div class="grid org-grid">
  ${TEAMS.map(t=>`<button class="org-card ${sel===t.id?'sel':''}" data-action="select-org" data-id="${t.id}" style="border-top:3px solid ${t.color}">
    <img src="${TEAM_LOGOS[t.id]}" alt="Logo ${esc(t.name)}"><div class="nm">${esc(t.name)}</div><div class="tg">${t.tag}</div></button>`).join('')}
  </div>
  <div class="sticky-cta"><button class="btn" data-action="start-season" ${sel?'':'disabled'}>${sel?`Comandar o ${esc(teamById(sel).name)} e ir pro draft de coach`:'Escolha uma organização'}</button></div>
  </section>${footer()}`;
}
function coachDraftScreen(){
  const cd=state.coachDraft;
  const teamId=cd.order[cd.pickIndex];
  const myTurn=teamId===state.userTeamId;
  const taken=draftedCoachIds();
  const available=COACHES.filter(c=>!taken.has(c.id)).sort((a,b)=>b.overall-a.overall);
  return `${header()}${tabs()}
  <section class="panel ${myTurn?'turn-glow':''}"><h2>Draft de coach — pick ${cd.pickIndex+1} de 10</h2>
  <p>${myTurn?'<strong>Tua vez!</strong> Escolhe o coach que vai comandar teu time a temporada inteira.':`${teamTag(teamId)} está escolhendo o coach…`}</p>
  ${opponentPicksHtml('coach')}
  <p class="small muted">O coach é a <strong>primeira escolha</strong> da temporada: uma rodada só, na ordem inicial, sem inverter. Depois vem o snake draft de players. A IA dos outros 9 times compete pelos mesmos nomes — pode roubar o coach que tu quer.</p>
  <p class="small muted">O overall do coach entra na força do time (componente “Coach” na decomposição do draft de campeões) e a mentalidade dele pesa no draft e na partida, como explicado em cada card.</p>
  <div class="order-strip">${cd.order.map((id,i)=>`<span class="slot ${i===cd.pickIndex?'now':''}"><img src="${TEAM_LOGOS[id]}" alt="">${teamById(id).tag}${i<cd.pickIndex?' ✓':''}</span>`).join('')}</div>
  <div class="filters"><button class="btn ghost sm" data-action="speed">${ui.speed2x?'Velocidade: 2x · tocar p/ normal (1x)':'Velocidade: normal (1x) · tocar p/ 2x'}</button></div>
  <div class="grid coach-grid">
  ${available.map(c=>`<button class="coach-card" data-action="pick-coach" data-id="${c.id}" ${myTurn?'':'disabled'}>
    <span class="mentality">${esc(coachMentalityLabel(c))}</span>
    <div class="nick">${esc(c.name)}</div><span class="ovr">${c.overall}</span>
    <div class="small muted">${esc(c.note)}</div>
    <div class="small coach-effect">${esc(COACH_MENTALITY[c.mentality].effect)}</div>
  </button>`).join('')}
  </div></section>
  <section class="panel"><h2>Coaches já escolhidos</h2><div class="grid roster-board">
  ${TEAMS.map(t=>`<div class="roster-card ${t.id===state.userTeamId?'me':''} ${t.id===latestOpponentTeamId('coach')?'recent-pick-team':''}">${teamTag(t.id)}${coachLine(t.id)}</div>`).join('')}
  </div></section>${footer()}${menuBar()}`;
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
  let available=PLAYERS.filter(p=>!taken.has(p.id) && !isCoachName(p.nick));
  if(ui.pdRole!=='TODAS') available=available.filter(p=>p.role===ui.pdRole);
  if(ui.pdSearch) available=available.filter(p=>p.nick.toLowerCase().includes(ui.pdSearch.toLowerCase()));
  available.sort((a,b)=>b.overall-a.overall);
  return `${header()}${tabs()}
  <section class="panel ${myTurn?'turn-glow':''}"><h2>Draft de players — pick ${pd.pickIndex+1} de 50</h2>
  <p>${myTurn?'<strong>Tua vez!</strong> Escolhe um player para o teu elenco.':`${teamTag(teamId)} está escolhendo…`}</p>
  ${opponentPicksHtml('player')}
  <p class="small muted">Rodada ${round} do snake draft (a ordem inverte a cada rodada). Cada time monta 5 players, um por rota. O overall aqui é o <strong>base</strong> do player: a forma começa zerada e passa a mexer (▲/▼) depois das partidas.${teamCoach(state.userTeamId)?` Teu coach: <strong>${esc(teamCoach(state.userTeamId).name)}</strong> (${teamCoach(state.userTeamId).overall} · ${esc(coachMentalityLabel(teamCoach(state.userTeamId)))}).`:''}</p>
  <div class="order-strip">${next.map((id,i)=>`<span class="slot ${i===0?'now':''}"><img src="${TEAM_LOGOS[id]}" alt="">${teamById(id).tag}</span>`).join('')}</div>
  <div class="filters">
    <input id="pd-search" type="search" placeholder="Buscar player…" value="${esc(ui.pdSearch)}">
    ${['TODAS',...ROLES].map(r=>`<button class="chip ${ui.pdRole===r?'on':''}" data-action="pd-role" data-role="${r}">${r==='TODAS'?'Todas as rotas':ROLE_LABEL[r]}</button>`).join('')}
    <button class="btn ghost sm" data-action="speed">${ui.speed2x?'Velocidade: 2x · tocar p/ normal (1x)':'Velocidade: normal (1x) · tocar p/ 2x'}</button>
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
    return `<div class="roster-card ${t.id===state.userTeamId?'me':''} ${t.id===latestOpponentTeamId('player')?'recent-pick-team':''}">${teamTag(t.id)}${coachLine(t.id)}<ul>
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
    <h2>Campeão da temporada ${state.season}</h2>
    ${teamCoach(state.championId)?`<p class="muted">Coach campeão: <strong>${esc(teamCoach(state.championId).name)}</strong> (${teamCoach(state.championId).overall} · ${esc(coachMentalityLabel(teamCoach(state.championId)))})</p>`:''}
    <p class="muted">Tua colocação: ${esc(placementOfUser())}</p>
    <button class="btn" data-action="new-season">Começar nova temporada</button>
    <p class="small muted">Novo draft de coach e novo snake draft de players — o último colocado escolhe primeiro.</p></section>`:''}
  <section class="panel"><h2>Teu elenco — ${esc(teamById(state.userTeamId).name)}</h2>${coachLine(state.userTeamId)}
  ${teamCoach(state.userTeamId)?`<p class="small muted">${esc(COACH_MENTALITY[teamCoach(state.userTeamId).mentality].effect)}</p>`:''}
  ${teamPlayers(state.userTeamId).length?`<table><thead><tr><th>Rota</th><th>Player</th><th class="num">Overall atual</th><th>Pool</th></tr></thead><tbody>
  ${ROLES.map(r=>{const p=playerOfRole(state.userTeamId,r);return `<tr><td>${ROLE_LABEL[r]}</td><td><strong>${p?esc(p.nick):'—'}</strong></td><td class="num">${p?ovrHtml(p):'—'}</td><td>${p?poolIcons(p.pool):''}</td></tr>`;}).join('')}
  </tbody></table><p class="small muted">Overall atual do time: <strong>${teamOverall(state.userTeamId).toFixed(1)}</strong>${formDeltaHtml(teamFormAvg(state.userTeamId))} (base ${teamBaseOverall(state.userTeamId).toFixed(1)}; média dos 5 players). O overall é vivo: a forma (▲/▼, no máximo ±4 do base) sobe e desce com o desempenho a cada partida e é ela que vale na força do time. Campeão não tem overall: vale sinergia, pool e matchup.</p>`
  :'<p class="muted">Elenco ainda vazio: o draft de players monta teu time.</p>'}
  </section>
  ${fx&&!busy()?`<section class="panel"><h2>Próxima partida — rodada ${state.round} de 18</h2>
    <div class="scoreboard"><div>${teamTag(fx.blue,true)}</div><div class="raj" style="font-size:24px;color:var(--gold)">VS</div><div>${teamTag(fx.red,true)}</div></div>
    <h3>Pool do adversário — ${esc(teamById(oppId).name)}</h3>${coachLine(oppId)}
    ${ROLES.map(r=>{const p=playerOfRole(oppId,r);return p?`<div class="fixture"><span><strong>${esc(p.nick)}</strong> <span class="muted">${ROLE_LABEL[r]} · ${ovrHtml(p)}</span></span>${poolIcons(p.pool)}</div>`:'';}).join('')}
    <p style="text-align:center;margin-top:14px"><button class="btn" data-action="start-draft">Ir pro draft de campeões</button></p></section>`:''}
  ${state.playoffs&&!state.championId?playoffPanel():''}
  <section class="panel"><h2>Classificação</h2>${standingsTable(true)}</section>
  ${lastResults.length?`<section class="panel"><h2>Resultados da rodada ${state.lastRound}</h2>
    ${lastResults.map(r=>fixtureRow({round:r.round,blue:r.blue,red:r.red},r)).join('')}</section>`:''}
  ${state.history.length?`<section class="panel"><h2>Histórico</h2>
    ${[...state.history].reverse().map(h=>`<div class="fixture"><span>Temporada ${h.season}</span><span>${teamTag(h.championId)}</span>${h.championCoach?`<span class="muted">Coach campeão: ${esc(h.championCoach.name)} (${h.championCoach.overall} · ${esc(COACH_MENTALITY[h.championCoach.mentality]?COACH_MENTALITY[h.championCoach.mentality].label:'')})</span>`:''}<span class="muted">Tua colocação: ${esc(h.placement)}</span></div>`).join('')}
    </section>`:''}
  ${careerPanel()}
  ${footer()}`;
}
function playoffPanel(){
  const p=state.playoffs;
  const np=nextUserPlayoffSeries();
  return `<section class="panel"><h2>Playoffs — semifinal MD3, final MD5</h2>
  ${p.series.map((s,i)=>{
    const wa=s.games.filter(g=>g.winner===s.a).length, wb=s.games.filter(g=>g.winner===s.b).length;
    const mine=s.a===state.userTeamId||s.b===state.userTeamId;
    return `<h3>${esc(s.name)} <span class="small muted">— MD${(s.bestOf||(s.name==='Final'?5:3))}</span></h3>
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
    return `<div class="roster-card ${t.id===state.userTeamId?'me':''}">${teamTag(t.id)}${coachLine(t.id)}
    <div class="small muted">Overall atual médio: ${ps.length?teamOverall(t.id).toFixed(1)+formDeltaHtml(teamFormAvg(t.id)):'—'}${ps.length?` <span>(base ${teamBaseOverall(t.id).toFixed(1)})</span>`:''}</div><ul>
    ${ROLES.map(r=>{const p=ps.find(x=>x.role===r);return `<li><span class="muted">${ROLE_LABEL[r]}</span><span>${p?`${esc(p.nick)} · ${ovrHtml(p)}`:'—'}</span></li>`;}).join('')}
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
  <section class="panel"><h2>Patch Notes — 0.6</h2>
  <h3>Refino de fidelidade dos pools</h3>
  <ul>
    <li><strong>O pool de cada player agora é o que ele realmente joga.</strong> Os 3 campeões de cada um dos 115 pro players foram conferidos nas estatísticas oficiais da Leaguepedia (jogos de CBLOL/LTA South, academy e internacionais, na rota dele): o pool virou os <strong>3 campeões mais jogados da carreira</strong> de cada player, com desempate por vitórias. Foram <strong>114 pools corrigidos</strong> — saiu o campeão genérico da rota, entrou o assinatura de verdade.</li>
    <li>Exemplos: <strong>Robo</strong> virou Renekton, Gnar e Jax; <strong>tinowns</strong>, Azir, Taliyah e LeBlanc; <strong>brTT</strong>, Ezreal, Lucian e Kai'Sa; <strong>TitaN</strong>, Ezreal, Xayah e Kalista; <strong>Tatu</strong>, Wukong, Xin Zhao e Sejuani; <strong>Revolta</strong>, Lee Sin, Elise e Rek'Sai; <strong>Jockster</strong>, Braum, Thresh e Alistar; <strong>RedBert</strong>, Braum, Alistar e Nautilus.</li>
    <li>Nada mais mudou: overall, rota, peso do bônus de pool e as regras do draft seguem os mesmos. Save antigo continua valendo — só os campeões do pool de cada player foram trocados pelos de verdade.</li>
  </ul>
  <h2 style="margin-top:22px">Patch Notes — 0.5</h2>
  <h3>Picks dos adversários em destaque</h3>
  <ul>
    <li>No <strong>draft de coach</strong> e no <strong>snake draft de players</strong>, cada pick da IA agora aparece em destaque na hora: faixa com a logo do time, quem foi pickado, rota (ou mentalidade, no coach) e overall, com realce no momento do pick.</li>
    <li>Logo abaixo fica o registro dos <strong>últimos picks dos adversários</strong>, para acompanhar quem cada um pegou sem caçar no quadro de elencos — sem esconder a tua vez nem a lista de disponíveis.</li>
    <li><strong>Velocidade padrão normal (1x)</strong> ao abrir draft e partida. O botão mostra a velocidade atual e alterna para 2x quando tu quiser.</li>
    <li><strong>Coach não é player.</strong> O tockers saiu do pool de players — ele é coach hoje em dia, e fica só como coach. Na conferência, Shini e Smiley também estavam nos dois pools e saíram do lado dos players. Por regra, quem está no pool de coaches nunca aparece como player disponível no draft.</li>
    <li>Pool de players maior: <strong>115 nomes, 23 por rota</strong>, com 18 jogadores novos do cenário — Zest, HiRit e SkyBart (top); Goot, Seize, Drakehero e Curse (jungle); Namiru, Kaze, NOsFerus e Krastyel (mid); Trigo, Rabelo, Flare e Celo (ADC); Ackerman, Zay e Kabbie (suporte). Save antigo com tockers, Shini ou Smiley no elenco não quebra: o player é trocado por um nome novo da mesma rota, sem apagar a temporada.</li>
  </ul>
  <h2 style="margin-top:22px">Patch Notes — 0.4</h2>
  <h3>Overall vivo (forma)</h3>
  <ul>
    <li><strong>O overall agora é vivo.</strong> O overall base do player não muda — é o número que aparece no draft de players —, mas durante a temporada cada player tem uma <strong>forma</strong> que sobe e desce um pouquinho a cada partida conforme o desempenho naquela rodada. Na tela, o overall atual aparece em destaque com a setinha: <span class="form-delta up">▲ +1.6</span> é forma boa, <span class="form-delta down">▼ −0.8</span> é fase ruim (a seta mostra quanto ele está acima ou abaixo do base).</li>
    <li><strong>Amplitude meio-termo: no máximo 4 pontos acima ou abaixo do base</strong> (um 88 pode virar no máximo 92 em fase iluminada, ou cair a 84 em fase péssima). É forma, não evolução permanente. Se quiser mais suave ou mais viva, é só pedir que a gente ajusta o limite.</li>
    <li>Como a forma mexe: depois de cada partida, KDA, participação em abates e dano contam a favor ou contra, <strong>MVP ganha um empurrão extra</strong>, vitória ajuda e derrota pesada (goleada nos abates) derruba um pouco mais. Partida apagada desce, partida brilhante sobe — tipicamente algumas décimas por jogo, no máximo cerca de 1 ponto numa atuação excepcional. E a forma tem memória curta: a cada partida, 18% do que estava acumulado volta em direção ao base, então ninguém fica eternamente no teto nem no fundo.</li>
    <li>Vale para <strong>todos os 10 times</strong>, inclusive nos jogos simulados IA×IA e nos jogos de playoff — dá para ver a forma de todo mundo na aba Elenco, na classificação e nos quadros do draft de campeões.</li>
    <li>No jogo, vale o <strong>overall atual</strong>: a força do time usa base + forma, e na decomposição do draft de campeões a forma aparece como componente próprio (“Forma”), para tu ver exatamente quanto ela está pesando. A IA também sente: bane pool de quem está em forma.</li>
    <li>Virada de temporada <strong>zera a forma</strong> de todo mundo: novo draft de coach e de players começam todo mundo no base.</li>
    <li>Save antigo sem forma não quebra: todo mundo entra com forma 0 e a temporada continua de onde estava.</li>
  </ul>
  <h2 style="margin-top:22px">Patch Notes — 0.3</h2>
  <h3>Coaches</h3>
  <ul>
    <li><strong>O coach é a primeira escolha do draft</strong> (decisão desta versão — se quiser mudar a ordem, é só pedir): antes das 5 rodadas do snake draft de players, uma rodada de coach na ordem inicial, sem inverter. Cada um dos 10 times escolhe 1 coach, e a IA compete e pode roubar o nome que tu queria. Temporada nova tem draft de coach de novo, junto do draft de players.</li>
    <li>Pool de <strong>20 coaches reais do cenário brasileiro/CBLOL</strong>, cada um com overall e mentalidade: Stardust (92), Peter Dun (91), Xero (90), Abaxial (90), Maestro (88), Raise (87), Turtle (87), Sarkis (86), Von (86), Aoshi (85), Sephis (85), Enatron (85), tockers (84), Coelho (84), Thinkcard (84), Smiley (83), Shini (82), furyz (82), Samyy (81) e Kalec (80).</li>
    <li>Quatro mentalidades: <strong>Criativo de draft</strong> (bônus com sinergias), <strong>Disciplinado, scaling</strong> (bônus com late/peel, segura o fim de jogo), <strong>Foco em objetivos</strong> (bônus com controle, rende dragões/Arautos/Barões/torres) e <strong>Agressivo, early game</strong> (bônus com early/engage, busca first blood e abates cedo).</li>
    <li>Efeito transparente: o overall do coach entra na força do time como componente “Coach” na decomposição do draft de campeões, e quando a comp combina com o estilo dele aparece o <strong>selo do coach</strong> com o bônus exato. A IA também usa o coach dela nos drafts e nas partidas simuladas.</li>
    <li>O coach aparece no draft de players, no draft de campeões, na aba Elenco, na partida, no painel Carreira e no histórico (coach campeão de cada temporada).</li>
    <li>Save antigo sem coach não quebra: os times recebem coaches livres da pool na hora, sem apagar temporada nem histórico; o draft de coach de verdade volta na próxima temporada.</li>
  </ul>
  <h2 style="margin-top:22px">Patch Notes — 0.2</h2>
  <h3>Organizações e players</h3>
  <ul>
    <li>10 organizações do CBLOL com as logos oficiais: LOUD, paiN Gaming, FURIA, RED Canids, Vivo Keyd Stars, Fluxo W7M, LØS, KaBuM! Esports, INTZ e Liberty.</li>
    <li>Pool de 115 pro players conhecidos do cenário brasileiro, 23 por rota, cada um com overall e pool de 3 campeões.</li>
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
    <li>Os 4 primeiros vão ao playoff: semifinal em MD3 (melhor de 3) e final em MD5 (melhor de 5), com draft novo a cada jogo da série.</li>
    <li>Estatísticas detalhadas nas partidas: gold total de cada time e diferença de gold exata em destaque, gráfico da diferença ao longo do jogo, K/D/A, CS, gold, dano e participação por jogador, dragões, Arautos, Barões, torres e inibidores — tudo amarrado aos eventos da partida.</li>
    <li>Histórico de temporadas preservado. A temporada salva sozinha no navegador, até no meio do draft.</li>
  </ul>
  <h3>Interface</h3>
  <ul>
    <li>Tema escuro, tela de escolha de organização compacta e botão “← Menu principal” nos drafts e na partida.</li>
    <li>Velocidade normal ou 2x no draft de players e na partida.</li>
    <li>No draft de campeões, o quadro dos dois elencos — quem pickou e quem baniu quem — fica no topo da tela, visível de cara.</li>
    <li>Botão “Encerrar carreira e escolher outro time” no menu principal (Início) e aqui nas Patch Notes: pede confirmação, apaga a carreira salva e volta para a escolha da organização, que nem no Mini Manager.</li>
  </ul>
  <h3>Encerrar carreira</h3>
  <p class="muted">Encerra a carreira atual, apaga a temporada e o histórico salvos neste navegador e volta para a escolha da organização, para começar do zero com outro time. Pede confirmação antes de apagar.</p>
  <button class="btn danger" data-action="end-career">Encerrar carreira e escolher outro time</button>
  </section>${footer()}`;
}
function coachLikesChamp(c){
  const coach=teamCoach(state.userTeamId);
  if(!coach) return false;
  if(coach.mentality==='agressivo') return c.early>0 || c.tags.includes('engage');
  if(coach.mentality==='disciplinado') return c.late>0 || c.tags.includes('peel');
  if(coach.mentality==='objetivos') return c.tags.includes('controle de grupo') && (c.tags.includes('tanque')||c.tags.includes('teamfight'));
  return false; // criativo: o selo é a sinergia, já marcada com ⚡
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
    return `<div class="side-col ${s}"><div>${teamTag(teamId)} <span class="small muted">lado ${s==='blue'?'azul':'vermelho'}</span></div>${coachLine(teamId)}
    <div class="bans-row">${Array.from({length:totalBans},(_,i)=>bans[i]
      ?`<span class="ban-slot" title="Banido: ${esc(bans[i])}"><img class="champ-ic banned" src="${CHAMP_ART[bans[i]]}" alt="${esc(bans[i])}"><span class="x">✕</span></span>`
      :'<span class="ban-slot">ban</span>').join('')}</div>
    ${ROLES.map(r=>{
      const pk=picks.find(p=>p.role===r);
      const pl=playerOfRole(teamId,r);
      return `<div class="pick-row"><span class="rl">${ROLE_LABEL[r]}</span>
      ${pk?`${champIcon(pk.champ)}<span><strong>${esc(pk.champ)}</strong>${pl&&pl.pool.includes(pk.champ)?' <span class="badge pool">★ pool</span>':''}<br><span class="small muted">${pl?esc(pl.nick)+' · '+ovrHtml(pl):''}</span></span>`
          :`<span class="muted small">${pl?esc(pl.nick)+' · '+ovrHtml(pl):''}</span>`}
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
    <div><strong>Players (base)</strong><br>${sb.base.toFixed(1)} × ${sr.base.toFixed(1)}</div>
    <div><strong>Forma</strong><br>${sb.formBonus>=0?'+':''}${sb.formBonus.toFixed(1)} × ${sr.formBonus>=0?'+':''}${sr.formBonus.toFixed(1)}</div>
    <div><strong>Sinergia</strong><br>+${sb.synBonus.toFixed(1)} × +${sr.synBonus.toFixed(1)}</div>
    <div><strong>Pool</strong><br>+${sb.poolBonus.toFixed(1)} × +${sr.poolBonus.toFixed(1)}</div>
    <div><strong>Comp</strong><br>+${sb.comp.toFixed(1)} × +${sr.comp.toFixed(1)}</div>
    <div><strong>Rotas</strong><br>${sb.roleBonus>=0?'+':''}${sb.roleBonus.toFixed(1)} × ${sr.roleBonus>=0?'+':''}${sr.roleBonus.toFixed(1)}</div>
    <div><strong>Coach</strong><br>${sb.coachBonus>=0?'+':''}${sb.coachBonus.toFixed(1)} × ${sr.coachBonus>=0?'+':''}${sr.coachBonus.toFixed(1)}</div>
    <div><strong>Early / Late</strong><br>${sb.early}/${sb.late} × ${sr.early}/${sr.late}</div>
  </div>
  ${[sb,sr].map((st,i)=>{
      const f=st.coachFit; if(!f||!f.coach) return '';
      const teamName=teamById(i===0?d.blue:d.red).name;
      return f.seal
        ? `<p class="coach-seal">🧠 Selo do coach: a comp da ${esc(teamName)} combina com ${esc(f.coach.name)} (${esc(coachMentalityLabel(f.coach))}) — ${esc(f.detail)} · bônus +${f.bonus.toFixed(2)} de força.</p>`
        : `<p class="small muted">Coach da ${esc(teamName)}: ${esc(f.coach.name)} (${esc(coachMentalityLabel(f.coach))}) quer ${esc(COACH_MENTALITY[f.coach.mentality].wants)} — por enquanto: ${esc(f.detail||'comp ainda vazia')} (bônus +${f.bonus.toFixed(2)}).</p>`;
    }).join('')}
  ${myStrength.warnings.map(w=>`<p class="warn">⚠ ${esc(w)}</p>`).join('')}
  ${myStrength.syn.length?`<p class="small">Sinergias ativas: ${myStrength.syn.map(s=>`<span class="badge syn">⚡ ${esc(s.a)} + ${esc(s.b)}</span>`).join(' ')}</p>`:''}
  </div>
  <div class="filters">
    <input id="cd-search" type="search" placeholder="Buscar campeão…" value="${esc(ui.cdSearch)}">
    ${['TODAS',...ROLES].map(r=>`<button class="chip ${ui.cdRole===r?'on':''}" data-action="cd-role" data-role="${r}">${r==='TODAS'?'Todas':ROLE_LABEL[r]}</button>`).join('')}
    <button class="chip ${ui.cdMode==='combo'?'on':''}" data-action="cd-mode" data-mode="combo">Combo aberto</button>
    <button class="chip ${ui.cdMode==='break'?'on':''}" data-action="cd-mode" data-mode="break">Quebre o combo</button>
    <button class="btn ghost sm" data-action="speed">${ui.speed2x?'Velocidade: 2x · tocar p/ normal (1x)':'Velocidade: normal (1x) · tocar p/ 2x'}</button>
  </div>
  <div class="grid champ-grid">
  ${grid.map(c=>{
    const synBonus=SYNERGIES.filter(s=>(s.a===c.name&&myNames.includes(s.b))||(s.b===c.name&&myNames.includes(s.a))).reduce((sum,s)=>sum+s.bonus,0);
    const breaks=SYNERGIES.some(s=>(s.a===c.name&&enemyNames.includes(s.b))||(s.b===c.name&&enemyNames.includes(s.a)));
    const myPool=openRoles.some(r=>{const pl=playerOfRole(state.userTeamId,r);return pl&&pl.pool.includes(c.name);});
    const enemyPool=ROLES.some(r=>{const pl=playerOfRole(enemyId,r);return pl&&pl.pool.includes(c.name);});
    return `<button class="champ-card ${ui.cdSelected===c.name?'sel':''}" data-action="cd-select" data-name="${esc(c.name)}" ${myTurn?'':'disabled'}>
      ${champIcon(c.name,'lg')}<div class="nm">${esc(c.name)}</div>
      <div>${synBonus?`<span class="badge syn">⚡ +${synBonus}</span>`:''}${breaks?'<span class="badge break">quebra combo</span>':''}${myPool?'<span class="badge pool">★ seu pool</span>':''}${enemyPool&&!myPool?'<span class="badge">pool deles</span>':''}${coachLikesChamp(c)?'<span class="badge coach">🧠 estilo do coach</span>':''}</div>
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

/* ---------- estatísticas da partida (gold preciso) ---------- */
function matchSnapshot(m, shownEvents){
  // Deriva o estado estatístico dos eventos já mostrados; partidas salvas de
  // versões anteriores (sem econ) ganham uma economia equivalente na hora.
  const econ=m.econ||{startGold:2500,blueRate:1330,redRate:1330};
  const last=shownEvents[shownEvents.length-1];
  const clock=m.finished?m.duration:(last?last.min:0);
  let eventGold={blue:0,red:0};
  const counts={blue:{kills:0,deaths:0,assists:0,dragons:0,heralds:0,barons:0,towers:0,inhibitors:0},
                red:{kills:0,deaths:0,assists:0,dragons:0,heralds:0,barons:0,towers:0,inhibitors:0}};
  const objKey={dragao:'dragons',arauto:'heralds',barao:'barons',torre:'towers',inibidor:'inhibitors'};
  const objGold={dragao:125,arauto:200,torre:450,inibidor:250,barao:1500};
  const kda={blue:{},red:{}};
  for(const side of ['blue','red']) for(const r of ROLES) kda[side][r]={kills:0,deaths:0,assists:0};
  for(const e of shownEvents){
    const g=(e.gold!=null)?e.gold:(e.kill?450:(objGold[e.obj]||0));
    eventGold[e.side]+=g;
    if(e.kill){
      counts[e.side].kills++; counts[e.side==='blue'?'red':'blue'].deaths++;
      if(e.killerRole){ kda[e.side][e.killerRole].kills++; }
      if(e.victimRole){ kda[e.side==='blue'?'red':'blue'][e.victimRole].deaths++; }
      for(const r of (e.assistRoles||[])){ kda[e.side][r].assists++; counts[e.side].assists++; }
    }
    if(e.obj&&objKey[e.obj]) counts[e.side][objKey[e.obj]]++;
  }
  if(m.finished&&m.stats){
    for(const side of ['blue','red']){
      counts[side].assists=m.stats[side].assists||counts[side].assists;
      counts[side].heralds=(m.stats[side].heralds!=null)?m.stats[side].heralds:counts[side].heralds;
      counts[side].inhibitors=(m.stats[side].inhibitors!=null)?m.stats[side].inhibitors:counts[side].inhibitors;
    }
  }
  const gold={
    blue:(m.finished&&m.stats&&m.stats.blue.gold)?m.stats.blue.gold:Math.round(econ.startGold+econ.blueRate*clock+eventGold.blue),
    red:(m.finished&&m.stats&&m.stats.red.gold)?m.stats.red.gold:Math.round(econ.startGold+econ.redRate*clock+eventGold.red)
  };
  // CS/dano/gold por jogador: final exato; ao vivo, proporcional ao relógio
  const frac=m.duration?Math.min(1,clock/m.duration):0;
  const players={blue:[],red:[]};
  for(const side of ['blue','red']){
    const teamId=side==='blue'?m.blue:m.red;
    const picks=side==='blue'?m.bluePicks:m.redPicks;
    const finalLines=(m.playerStats&&m.playerStats[side])||null;
    players[side]=ROLES.map(role=>{
      const pk=picks.find(p=>p.role===role);
      const pl=playerOfRole(teamId,role);
      const fin=finalLines?finalLines.find(l=>l.role===role):null;
      const live=kda[side][role];
      const teamKills=counts[side].kills;
      const k=m.finished&&fin?fin.kills:live.kills;
      const d=m.finished&&fin?fin.deaths:live.deaths;
      const a=m.finished&&fin?fin.assists:live.assists;
      return {role, nick:pl?pl.nick:(fin?fin.nick:''), champ:pk?pk.champ:(fin?fin.champ:''),
        kills:k, deaths:d, assists:a,
        cs:fin?Math.round(fin.cs*(m.finished?1:frac)):Math.round(ROLE_CS_RATE[role]*clock),
        gold:fin?(m.finished?fin.gold:Math.round(gold[side]*ROLE_GOLD_SHARE[role])):Math.round(gold[side]*ROLE_GOLD_SHARE[role]),
        damage:fin?Math.round(fin.damage*(m.finished?1:frac)):Math.round(ROLE_DMG_RATE[role]*clock),
        kp:teamKills?Math.round((k+a)/teamKills*100):0};
    });
  }
  const totals={
    blue:{...counts.blue, gold:gold.blue, cs:players.blue.reduce((s,p)=>s+p.cs,0), damage:players.blue.reduce((s,p)=>s+p.damage,0)},
    red:{...counts.red, gold:gold.red, cs:players.red.reduce((s,p)=>s+p.cs,0), damage:players.red.reduce((s,p)=>s+p.damage,0)}
  };
  if(m.finished&&m.stats){
    for(const side of ['blue','red']){
      if(m.stats[side].cs) totals[side].cs=m.stats[side].cs;
      if(m.stats[side].damage) totals[side].damage=m.stats[side].damage;
    }
  }
  return {clock, gold, diff:gold.blue-gold.red, totals, players};
}
function goldGraph(m, shownEvents){
  const econ=m.econ||{startGold:2500,blueRate:1330,redRate:1330};
  const pts=[{min:0,diff:0}];
  let eg={blue:0,red:0};
  const objGold={dragao:125,arauto:200,torre:450,inibidor:250,barao:1500};
  for(const e of shownEvents){
    if(e.obj==='nexus') continue;
    eg[e.side]+=(e.gold!=null)?e.gold:(e.kill?450:(objGold[e.obj]||0));
    const bg=(e.bg!=null)?e.bg:Math.round(econ.startGold+econ.blueRate*e.min+eg.blue);
    const rg=(e.rg!=null)?e.rg:Math.round(econ.startGold+econ.redRate*e.min+eg.red);
    pts.push({min:e.min,diff:bg-rg});
  }
  if(m.finished&&m.stats&&m.stats.blue.gold) pts.push({min:m.duration,diff:m.stats.blue.gold-m.stats.red.gold});
  const W=640,H=110,PAD=8;
  const maxAbs=Math.max(1000,...pts.map(p=>Math.abs(p.diff)));
  const x=min=>PAD+(min/Math.max(m.duration,1))*(W-2*PAD);
  const y=diff=>H/2-(diff/maxAbs)*(H/2-PAD);
  const line=pts.map(p=>`${x(p.min).toFixed(1)},${y(p.diff).toFixed(1)}`).join(' ');
  const area=`${x(0).toFixed(1)},${(H/2).toFixed(1)} ${line} ${x(pts[pts.length-1].min).toFixed(1)},${(H/2).toFixed(1)}`;
  const lastDiff=pts[pts.length-1].diff;
  return `<div class="gold-graph"><div class="small muted">Diferença de gold ao longo da partida — acima da linha, vantagem da ${esc(teamById(m.blue).name)}; abaixo, da ${esc(teamById(m.red).name)}. Pico: ${fmtGold(maxAbs)} de gold.</div>
  <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Gráfico da diferença de gold">
    <polygon points="${area}" fill="${lastDiff>=0?'rgba(10,200,185,.18)':'rgba(232,64,87,.18)'}"></polygon>
    <line x1="${PAD}" y1="${H/2}" x2="${W-PAD}" y2="${H/2}" stroke="#3a4a68" stroke-width="1"></line>
    <polyline points="${line}" fill="none" stroke="${lastDiff>=0?'#0ac8b9':'#e84057'}" stroke-width="2.5"></polyline>
  </svg></div>`;
}
function matchStatsHtml(m, snap){
  const b=snap.totals.blue, r=snap.totals.red;
  const row=(label,bv,rv,fmt)=>`<tr><td class="num ${bv>rv?'stat-lead-b':''}">${fmt?fmt(bv):bv}</td><td class="stat-label">${label}</td><td class="num ${rv>bv?'stat-lead-r':''}">${fmt?fmt(rv):rv}</td></tr>`;
  const playerTable=(side)=>{
    const teamId=side==='blue'?m.blue:m.red;
    return `<div class="side-col ${side}"><div>${teamTag(teamId)}</div>
    <div class="table-scroll"><table class="player-stats"><thead><tr><th>Jogador</th><th class="num">K/D/A</th><th class="num">CS</th><th class="num">Gold</th><th class="num">Dano</th><th class="num">KP</th></tr></thead>
    <tbody>${snap.players[side].map(p=>{const pl=playerOfRole(teamId,p.role);return `<tr><td>${champIcon(p.champ,'sm')} <strong>${esc(p.nick)}</strong><br><span class="small muted">${esc(p.champ)} · ${ROLE_LABEL[p.role]}${pl?' · '+ovrHtml(pl):''}</span></td>
      <td class="num">${p.kills}/${p.deaths}/${p.assists}</td><td class="num">${p.cs}</td><td class="num">${fmtGold(p.gold)}</td><td class="num">${fmtGold(p.damage)}</td><td class="num">${p.kp}%</td></tr>`;}).join('')}</tbody></table></div></div>`;
  };
  return `<h3>Estatísticas ${m.finished?'finais':'da partida'}</h3>
  <table class="team-stats"><tbody>
    ${row('Gold total',b.gold,r.gold,fmtGold)}
    ${row('Abates',b.kills,r.kills)}
    ${row('Mortes',b.deaths,r.deaths)}
    ${row('Assistências',b.assists,r.assists)}
    ${row('Dragões',b.dragons,r.dragons)}
    ${row('Arautos',b.heralds,r.heralds)}
    ${row('Barões',b.barons,r.barons)}
    ${row('Torres',b.towers,r.towers)}
    ${row('Inibidores',b.inhibitors,r.inhibitors)}
    ${row('CS (farm)',b.cs,r.cs,fmtGold)}
    ${row('Dano a campeões',b.damage,r.damage,fmtGold)}
  </tbody></table>
  <div class="draft-cols" style="margin-top:10px">${playerTable('blue')}${playerTable('red')}</div>`;
}
function matchScreen(){
  const m=state.pending;
  const shown=m.events.slice(0,m.shown);
  const last=shown[shown.length-1];
  const bk=m.finished?m.blueKills:(last?last.bk:0), rk=m.finished?m.redKills:(last?last.rk:0);
  const clock=m.finished?m.duration:(last?last.min:0);
  const snap=matchSnapshot(m, shown);
  const goldDiff=snap.diff;
  const diffLabel=goldDiff===0?'Gold empatado':`Diferença de gold: ${esc(teamById(goldDiff>0?m.blue:m.red).name)} +${fmtGold(Math.abs(goldDiff))}`;
  const picksCol=(side)=>{
    const teamId=side==='blue'?m.blue:m.red;
    const picks=side==='blue'?m.bluePicks:m.redPicks;
    const syn=synergyPairs(picks.map(p=>p.champ));
    return `<div class="side-col ${side}"><div>${teamTag(teamId)}</div>${coachLine(teamId)}
    ${ROLES.map(r=>{const pk=picks.find(p=>p.role===r);const pl=playerOfRole(teamId,r);
      return `<div class="pick-row"><span class="rl">${ROLE_LABEL[r]}</span>${pk?`${champIcon(pk.champ)}<span><strong>${esc(pk.champ)}</strong><br><span class="small muted">${pl?esc(pl.nick)+' · '+ovrHtml(pl):''}</span></span>`:''}</div>`;}).join('')}
    ${syn.length?`<p class="small">${syn.map(s=>`<span class="badge syn">⚡ ${esc(s.a)} + ${esc(s.b)}</span>`).join(' ')}</p>`:''}
    </div>`;
  };
  const userWon=m.winner===state.userTeamId;
  return `${header()}${tabs()}
  <section class="panel"><h2>${m.context&&m.context.type==='playoff'?'Partida de playoff':'Partida da rodada '+state.round}</h2>
  <div class="scoreboard">
    <div>${teamTag(m.blue,true)}<div class="kills" style="color:var(--blue)">${bk}</div><div class="team-gold" style="color:var(--blue)">${fmtGold(snap.gold.blue)} de gold</div></div>
    <div><div class="clock">${clock}:00</div><div class="gold-diff">${diffLabel}</div>
    <div class="small muted">pré-jogo: ${esc(teamById(m.blue).name)} ${Math.round(m.pBlue*100)}% × ${Math.round((1-m.pBlue)*100)}% ${esc(teamById(m.red).name)}</div></div>
    <div>${teamTag(m.red,true)}<div class="kills" style="color:var(--red)">${rk}</div><div class="team-gold" style="color:var(--red)">${fmtGold(snap.gold.red)} de gold</div></div>
  </div>
  ${!m.finished?`<p style="text-align:center"><button class="btn ghost sm" data-action="speed">${ui.speed2x?'Velocidade: 2x · tocar p/ normal (1x)':'Velocidade: normal (1x) · tocar p/ 2x'}</button>
  <button class="btn ghost sm" data-action="skip-match">Pular pro resultado</button></p>`:''}
  <div class="draft-cols">${picksCol('blue')}${picksCol('red')}</div>
  ${goldGraph(m, shown)}
  ${matchStatsHtml(m, snap)}
  <h3>Eventos</h3>
  <div class="events">${[...shown].reverse().map(e=>`<div class="event"><span class="min">${e.min}′</span><span>${esc(e.text)}</span><span class="muted small" style="margin-left:auto">${e.bk} × ${e.rk}${(e.bg!=null&&e.rg!=null)?` · gold ${e.bg===e.rg?'empatado':(e.bg>e.rg?'+':'−')+fmtGold(Math.abs(e.bg-e.rg))+' '+(e.bg>e.rg?esc(teamById(m.blue).name):esc(teamById(m.red).name))}`:''}</span></div>`).join('')||'<p class="muted">A partida vai começar…</p>'}</div>
  ${m.finished?`<div class="result-banner"><div class="big ${userWon?'win':'loss'}">${userWon?'Vitória':'Derrota'}</div>
    <p>${teamTag(m.blue)} <strong>${m.blueKills} × ${m.redKills}</strong> ${teamTag(m.red)}</p>
    <p class="gold-diff">${diffLabel}</p>
    <p class="muted">Gold ${fmtGold(snap.gold.blue)} × ${fmtGold(snap.gold.red)} · Dragões ${snap.totals.blue.dragons} × ${snap.totals.red.dragons} · Arautos ${snap.totals.blue.heralds} × ${snap.totals.red.heralds} · Barões ${snap.totals.blue.barons} × ${snap.totals.red.barons} · Torres ${snap.totals.blue.towers} × ${snap.totals.red.towers} · Inibidores ${snap.totals.blue.inhibitors} × ${snap.totals.red.inhibitors} · ${m.duration} minutos</p>
    ${teamCoach(m.winner)?`<p class="muted">Coach vencedor: <strong>${esc(teamCoach(m.winner).name)}</strong> (${teamCoach(m.winner).overall} · ${esc(coachMentalityLabel(teamCoach(m.winner)))})</p>`:''}
    <p>MVP: <strong>${esc(m.mvp.nick)}</strong> (${esc(m.mvp.champ)}) — ${esc(teamById(m.mvp.teamId).name)}${m.mvp.kills!=null?` · ${m.mvp.kills}/${m.mvp.deaths}/${m.mvp.assists} · ${m.mvp.cs} de CS · ${fmtGold(m.mvp.gold)} de gold · ${fmtGold(m.mvp.damage)} de dano · ${m.mvp.kp}% de participação`:''}</p>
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
    html = ph==='coachDraft' ? coachDraftScreen() : ph==='playerDraft' ? playerDraftScreen() : ph==='champDraft' ? champDraftScreen() : matchScreen();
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
  return `<section class="panel"><h2>Patch Notes — 0.6</h2>
  <p>Novidade: <strong>refino de fidelidade dos pools</strong> — os 3 campeões de cada um dos 115 pro players foram conferidos nas estatísticas oficiais da Leaguepedia e viraram os <strong>3 campeões mais jogados da carreira</strong> de cada um na rota dele (114 pools corrigidos: Robo de Renekton/Gnar/Jax, tinowns de Azir/Taliyah/LeBlanc, brTT de Ezreal/Lucian/Kai'Sa, TitaN de Ezreal/Xayah/Kalista). Overall, rota e bônus de pool não mudaram, e o save antigo continua valendo.</p>
  <p>Da 0.5: <strong>picks dos adversários em destaque</strong> no draft de coach e no snake draft de players — faixa com logo do time, nome, rota/mentalidade e overall a cada pick da IA, mais o registro dos últimos picks adversários, sem esconder a tua vez nem os disponíveis. E a <strong>velocidade padrão é normal (1x)</strong> ao abrir draft e partida; o botão mostra a velocidade atual e alterna para 2x. <strong>Coach não é player:</strong> tockers, Shini e Smiley saíram do pool de players e ficam só como coaches, e o pool cresceu para 115 nomes (23 por rota) com 18 jogadores novos do cenário.</p>
  <p>Da 0.4: <strong>overall vivo (forma)</strong>. O overall base não muda e é o que aparece no draft de players, mas a forma de cada player sobe e desce um pouquinho a cada partida conforme o desempenho (KDA, participação em abates, dano, MVP; partida apagada e derrota pesada derrubam), no máximo <strong>4 pontos acima ou abaixo do base</strong> — amplitude meio-termo, dá para deixar mais suave ou mais viva se quiser. O overall atual aparece em destaque com setinha verde/vermelha (▲/▼) no elenco, na classificação e nos quadros do draft, vale na força do time para todos os 10 times (inclusive IA×IA e playoffs) e zera na virada de temporada. Save antigo entra com forma 0, sem quebrar.</p>
  <p>Da 0.3: <strong>coaches</strong>. O coach é a primeira escolha do draft — uma rodada antes do snake draft de players, na ordem inicial, sem inverter (decisão desta versão; dá para mudar se quiser). Pool de 20 coaches reais do cenário brasileiro/CBLOL com overall e mentalidade (criativo de draft, disciplinado/scaling, foco em objetivos ou agressivo/early game), efeito visível na força do time, selo quando a comp combina com o estilo do coach e impacto nas estatísticas da partida.</p>
  <p>10 organizações do CBLOL com logos oficiais, pool de 115 pro players com overall, snake draft de players, 173 campeões do patch 16.24.1 sem overall, ${SYNERGIES.length} sinergias conhecidas, liga de 18 rodadas e playoffs com semifinal MD3 e final MD5, draft novo a cada jogo. A temporada salva sozinha no navegador.</p>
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
  else if(a==='pick-coach'){
    const teamId=state.coachDraft.order[state.coachDraft.pickIndex];
    if(teamId!==state.userTeamId) return;
    if(draftedCoachIds().has(btn.dataset.id)) return;
    applyCoachPick(teamId, btn.dataset.id);
    render(); scheduleAi();
  }
  else if(a==='pick-player'){
    const teamId=snakeTeamAt(state.playerDraft.order,state.playerDraft.pickIndex);
    if(teamId!==state.userTeamId) return;
    const chosen=playerById(btn.dataset.id);
    if(!chosen || isCoachName(chosen.nick)) return;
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
  else if(a==='end-career' || a==='restart'){
    const teamName = state ? teamById(state.userTeamId).name : '';
    const season = state ? state.season : '';
    if(confirm(`Encerrar a carreira no ${teamName}?\n\nA temporada ${season}, o elenco e o histórico salvos neste navegador serão apagados, e tu volta para a escolha da organização para começar uma carreira nova com outro time.`)) clearSave();
  }
});

/* ---------- início ---------- */
render();
if(state && busy() && !ui.atMenu) scheduleAi();
