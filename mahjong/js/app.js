import * as E from './engine.js?v=7';
import { decide, maybeEmote } from './ai.js?v=7';
import { recordHand, evaluate, START_STRENGTH } from './adaptive.js?v=7';
import { timeoutAction } from './timeout.js?v=7';
import { tileSVG } from './tiles.js?v=7';
import * as A from './audio.js?v=7';
import { TAI_TABLE, RULE_NOTES } from './taitable.js?v=7';
import { serverUrl } from './config.js?v=7';
import { viewToLocal, legalToLocal } from './online-view.js?v=7';
import { CHARS, avatarSVG } from './avatars.js?v=7';

const $ = (s) => document.querySelector(s);
const POS = ['bottom', 'right', 'top', 'left'];
const VOICE = ['f', 'm', 'f', 'm'];
const LV_ZH = { easy: '簡單', normal: '普通', hard: '困難', auto: '自動' };
const SEAT_ZH = ['你', '下家', '對家', '上家'];
const AI_NAMES = ['阿福', '美玉', '金水'];
const EMOTES = ['👍', '😂', '😭', '😤', '加油', '快點啦'];
const SAVE_KEY = 'mj16.save.v1';
const PREF_KEY = 'mj16.prefs.v1';

let prefs = { nick: '', rounds: 1, timeLimit: 0, difficulty: 'normal', muted: false, callTiles: true, corner: true, hintDismissed: false };
try {
  const old = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
  // 舊版三個電腦各自的難度 → 若三個一樣就沿用，否則普通
  if (!old.difficulty && old.ai1) old.difficulty = old.ai1 === old.ai2 && old.ai2 === old.ai3 ? old.ai1 : 'normal';
  delete old.ai1; delete old.ai2; delete old.ai3;
  Object.assign(prefs, old);
} catch {}
if (!LV_ZH[prefs.difficulty]) prefs.difficulty = 'normal';
const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch {} };

let G = null;           // { state, difficulty, strength, perf, ... }
let autoPlay = false;   // 「自動打牌」：不存檔，重開一定是關的
let handUsedAuto = false; // 這一局有開過自動打牌（不計入自動難度的評估）
let lastSeq = 0;
let selected = -1;      // 手牌選取（顯示順序索引）
let tingMode = false;   // 按了「聽牌」，等你選要打哪一張
let aiTimer = null;
let resultTimer = null;
let wasTenpai = false;
let humanSince = 0;     // 開始等待自己的時間
let humanKey = '';
let timerIv = null;
let resultShownFor = 0;
let slowNagged = '';
let ON = null;          // 線上模式：{ ws, room, legal, mySeat, key, ... }；單機時是 null
const TOKEN_KEY = 'mj16.online.token';
const wallLeft = (s) => (s.online ? s.remaining : E.wallRemaining(s));
const legal0 = () => (ON ? ON.legal || [] : E.legalActions(st(), 0));
const gSeat = (local) => (ON ? (local + ON.mySeat) % 4 : local);   // 畫面座位 → 伺服器座位
const lSeat = (g) => (ON ? (g - ON.mySeat + 4) % 4 : g);           // 伺服器座位 → 畫面座位
const aiRngState = { s: (Math.random() * 2 ** 31) >>> 0 };
const aiRng = () => E.rngNext(aiRngState);

A.settings.muted = prefs.muted;
A.settings.callTiles = prefs.callTiles;

// ---------- 小工具 ----------
function tileEl(k, cls = '', w) {
  const style = w ? ` style="--w:${w}"` : '';
  return `<span class="tile ${k < 0 ? 'back' : ''} ${cls}"${style}>${tileSVG(k, prefs.corner)}</span>`;
}
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }
const st = () => G.state;
function nameOf(seat) { return st().config.names[seat]; }
function fmt(n) { return (n > 0 ? '+' : '') + n.toLocaleString('zh-TW'); }

// ---------- 設定畫面 ----------
function initSetup() {
  $('#nick').value = prefs.nick;
  const NOTES = { easy: '電腦很少吃碰，出牌比較隨便，適合剛學。', normal: '電腦會算牌效率，吃碰有分寸。', hard: '電腦會記牌、看到有人快聽會防守。', auto: '從 5（普通）開始。每打完一局，看你最近幾局的表現：打得好電腦強一級，打得差就弱一級。' };
  const diffNote = () => { $('#diffNote').textContent = NOTES[prefs.difficulty] || ''; };
  document.querySelectorAll('.seg').forEach((seg) => {
    const name = seg.dataset.name;
    const sync = () => seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', String(prefs[name]) === b.dataset.v));
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      prefs[name] = name === 'rounds' || name === 'timeLimit' ? Number(b.dataset.v) : b.dataset.v;
      sync(); savePrefs(); diffNote();
    });
    sync();
  });
  diffNote();
  $('#startBtn').onclick = () => {
    prefs.nick = ($('#nick').value || '').trim().slice(0, 8);
    if (!prefs.nick) { $('#nick').focus(); $('#nick').placeholder = '請先輸入暱稱'; $('#nick').style.borderColor = '#ff3b30'; return; }
    savePrefs();
    A.initAudio(); A.preload();
    newGame();
  };
  $('#rulesBtn').onclick = showRules;
  const saved = loadSave();
  if (saved && saved.state.phase !== 'gameEnd') {
    $('#resumeBtn').hidden = false;
    $('#resumeBtn').onclick = () => { A.initAudio(); A.preload(); G = saved; enterGame(); };
  }
}

function newGame() {
  const names = [prefs.nick, ...AI_NAMES];
  const state = E.createGame({ rounds: prefs.rounds, timeLimit: prefs.timeLimit, names });
  G = { state, difficulty: prefs.difficulty, strength: START_STRENGTH, perf: [], adaptedHand: 0, lastAdapt: null };
  enterGame();
}

// 電腦目前的強度：固定難度回傳名稱，自動難度回傳 1–10
function aiLevel() { return G.difficulty === 'auto' ? G.strength : G.difficulty; }
function migrate(g) {
  if (!g.difficulty) {
    const l = g.levels || [];
    g.difficulty = l[1] && l[1] === l[2] && l[2] === l[3] ? l[1] : 'normal';
  }
  if (!g.strength) g.strength = START_STRENGTH;
  if (!Array.isArray(g.perf)) g.perf = [];
  delete g.levels;
  // 舊版允許籌碼是負的 → 拉回 0；若那一局結束時有人已經輸光，這場就算結束
  E.fixNegativeScores(g.state);
  E.finalizeBustIfNeeded(g.state);
  return g;
}

function enterGame() {
  migrate(G);
  autoPlay = false; handUsedAuto = false;
  $('#setup').hidden = true;
  $('#game').hidden = false;
  lastSeq = st().seq; // 開局補花不重播
  selected = -1;
  resultShownFor = 0;
  wasTenpai = false;
  closeModal();
  layout();
  save();
  render();
  schedule();
}

function save() { if (ON) return; try { localStorage.setItem(SAVE_KEY, JSON.stringify(G)); } catch {} }
function loadSave() { try { const g = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); return g && g.state && g.state.v === 1 ? g : null; } catch { return null; } }

// ---------- 版面尺寸 ----------
function viewMode() {
  const W = document.documentElement.clientWidth || window.innerWidth, H = document.documentElement.clientHeight || window.innerHeight;
  return H > W ? 'port' : (H <= 500 ? 'land' : 'desk');
}
// 大螢幕（比 1366x768 大的桌機）：整個畫面照 1366x768 排，再用 zoom 等比放大，看起來像 1366 畫面放大
function applyStageScale() {
  const W = window.innerWidth, H = window.innerHeight;
  let s = 1;
  if (W > H && H > 500 && (W > 1366 || H > 768)) s = Math.min(W / 1366, H / 768);
  const z = s > 1.001 ? String(Math.round(s * 10000) / 10000) : '';
  if (document.body.style.zoom !== z) document.body.style.zoom = z;
}
function layout() {
  applyStageScale();
  const W = document.documentElement.clientWidth || window.innerWidth, H = document.documentElement.clientHeight || window.innerHeight;
  const mode = viewMode();
  document.body.dataset.vm = mode;
  let hw;
  if (mode === 'port') {
    // 兩排手牌：每排最多 9 張（16 張暗牌＋摸牌＝9＋8），牌寬至少 40（390 寬時 40）
    hw = Math.max(30, Math.min(48, Math.floor((W - 12 - 8 * 2) / 9)));
  } else if (mode === 'land') hw = Math.min(40, Math.floor((W - 20) / 19.5), Math.floor((H * 0.19) / 1.33));
  else hw = Math.min(66, Math.floor((W - 60) / 18.6), Math.floor((H * 0.17) / 1.33));
  hw = Math.max(26, hw);
  const root = document.documentElement.style;
  root.setProperty('--hw', hw + 'px');
  root.setProperty('--mw', Math.max(22, Math.round(hw * (mode === 'port' ? 0.62 : 0.6))) + 'px');
  root.setProperty('--ow', Math.max(16, Math.min(30, Math.round(Math.min(W, H) / 26))) + 'px');
  requestAnimationFrame(() => { sizeRivers(); layoutHand(); });
}
// 牌河：上下家橫排、左右家直排。牌變多時依序：①換欄數（上下家多幾欄、左右家多幾欄）讓牌河變寬變矮
// ②把中間的圓盤縮小 ③整區一起縮小。每一種都會檢查：不超出桌布、牌河互不重疊、不壓到邊緣的蓋牌／花牌／副露與圓盤。
const POND = {
  desk: { tb: [12, 10, 14, 9], side: [4, 3, 5, 6], max: 40 },
  port: { tb: [6, 7, 8, 5, 9], side: [2, 3, 4], max: 34 },
  land: { tb: [12, 14, 10, 16], side: [4, 3, 5, 6], max: 22 },
};
const DIAL = { desk: [104, 88, 72], port: [104, 84, 66, 52], land: [84, 68, 54] };
const rectOf = (e) => e.getBoundingClientRect();
function overlapArea(a, b, pad = 0) {
  const x = Math.min(a.right, b.right + pad) - Math.max(a.left, b.left - pad);
  const y = Math.min(a.bottom, b.bottom + pad) - Math.max(a.top, b.top - pad);
  return x > 1 && y > 1 ? x * y : 0;
}
// 左右兩側蓋著的牌：直排太長時縮小，不要超出桌布上下緣
function fitEdgeBacks() {
  const cell = $('#riversCell');
  const ch = cell.clientHeight;
  for (const pos of ['left', 'right']) {
    const el = $(`#edges .edge-backs.${pos}`);
    if (!el) continue;
    el.style.removeProperty('--bw');
    const n = el.children.length;
    if (!n) continue;
    const base = parseFloat(getComputedStyle(el.querySelector('.tile')).getPropertyValue('--bw')) || el.querySelector('.tile').getBoundingClientRect().height;
    const gap = parseFloat(getComputedStyle(el).rowGap) || 1;
    const fit = Math.floor((ch - 8 - (n - 1) * gap) / n);
    if (fit < base) el.style.setProperty('--bw', Math.max(6, fit) + 'px');
  }
}
function sizeRivers() {
  const cell = $('#riversCell');
  if (!cell || $('#game').hidden || !G) return;
  fitEdgeBacks();
  const mode = viewMode();
  const P = POND[mode];
  const root = document.documentElement.style;
  const rivers = [0, 1, 2, 3].map((i) => $('#river' + i));
  const setCols = (tb, side) => { for (let seat = 0; seat < 4; seat++) rivers[seat].style.setProperty('--pc', (seat === 0 || seat === 2) ? tb : side); };
  const ok = (rw) => {
    root.setProperty('--rw', rw + 'px');
    const cr = rectOf(cell);
    const R = rivers.map(rectOf);
    for (const r of R) if (r.width && (r.left < cr.left + 2 || r.right > cr.right - 2 || r.top < cr.top + 2 || r.bottom > cr.bottom - 2)) return false;
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) if (R[i].width && R[j].width && overlapArea(R[i], R[j], 3)) return false;
    const edges = [...document.querySelectorAll('#edges > div')].map(rectOf);
    for (const r of R) for (const e of edges) if (r.width && e.width && overlapArea(r, e, 2)) return false;
    const dial = $('#center .dial');
    if (dial) { const d = rectOf(dial); for (const r of R) if (r.width && overlapArea(r, d, 2)) return false; }
    return true;
  };
  const dials = DIAL[mode];
  let best = null;
  outer:
  for (let rw = P.max; rw >= 9; rw--) {
    for (const dial of dials) {
      root.setProperty('--dial', dial + 'px');
      for (const tb of P.tb) for (const side of P.side) {
        setCols(tb, side);
        if (ok(rw)) { best = { rw, dial, tb, side }; break outer; }
      }
    }
  }
  if (!best) { best = { rw: 9, dial: dials[dials.length - 1], tb: P.tb[0], side: P.side[0] }; setCols(best.tb, best.side); }
  root.setProperty('--dial', best.dial + 'px');
  root.setProperty('--rw', best.rw + 'px');
  guardDial();
}
// 保險：排好之後再逐張檢查打出的牌有沒有壓到中間圓盤；有的話先縮小牌河，再縮小圓盤，直到不重疊
function guardDial() {
  const dial = $('#center .dial');
  if (!dial) return;
  const root = document.documentElement.style;
  const tiles = () => [...document.querySelectorAll('#rivers .river .tile')];
  const hits = () => { const d = rectOf(dial); return tiles().some((t) => overlapArea(rectOf(t), d, 1)); };
  if (!tiles().length || !hits()) return;
  let rw = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--rw')) || 20;
  let dl = parseFloat(getComputedStyle(dial).width) || 52;
  for (let k = 0; k < 40 && hits(); k++) {
    if (rw > 12) { rw -= 1; root.setProperty('--rw', rw + 'px'); }
    else if (dl > 40) { dl -= 4; root.setProperty('--dial', dl + 'px'); }
    else break;
  }
}
window.addEventListener('resize', () => { if (G) { layout(); render(); } });

// ---------- 畫面 ----------
function render() {
  if (!G) return;
  const s = st();
  const h = s.hand;
  const dealerNo = (s.dealerPasses % 4) + 1;
  $('#roundInfo').innerHTML = `${E.WIND_ZH[s.roundWind]}風圈 第${dealerNo}局` + (s.dealerStreak ? `・連${s.dealerStreak}` : '') + `<span class="extra">・底${s.rules.base} 台${s.rules.perTai}</span>`;
  $('#levelBadge').innerHTML = G.difficulty === 'auto' ? `電腦 <b>${G.strength}/10</b>` : `電腦 <b>${LV_ZH[G.difficulty]}</b>`;
  $('#levelBadge').title = G.difficulty === 'auto' ? '自動難度：依你最近的表現調整' : '電腦難度';
  $('#wallInfo').innerHTML = `剩 <b>${Math.max(0, wallLeft(s))}</b> 張`;
  $('#muteBtn').textContent = A.settings.muted ? '🔇' : '🔊';
  const pend = s.phase === 'discard' || s.phase === 'claim' || s.phase === 'robkong' ? E.pendingSeats(s) : [];
  const turnSeat = s.phase === 'discard' ? h.turn : -1;
  for (let seat = 1; seat < 4; seat++) renderOpp(seat, turnSeat);
  for (let seat = 0; seat < 4; seat++) renderRiver(seat);
  renderEdges();
  renderCenter(turnSeat);
  renderMe(turnSeat, pend);
  sizeRivers();
  layoutHand();
  $('#rotateHint').classList.toggle('dismissed', !!prefs.hintDismissed);
}

function windOf(seat) { return E.WIND_ZH[E.seatWind(st(), seat)]; }
function windBadge(seat) {
  const s = st();
  const w = E.seatWind(s, seat);
  return `<span class="wind ${seat === s.dealer ? 'dealer' : ''}" title="${seat === s.dealer ? '莊家' : ''}">${E.WIND_ZH[w]}</span>`;
}
function meldsHTML(p, w, reveal) {
  return p.melds.map((m) => {
    const tiles = m.type === 'akong' && !reveal ? [-1, m.tiles[0], m.tiles[0], -1] : m.tiles;
    return `<span class="meld">${tiles.map((t) => tileEl(t, '', w)).join('')}</span>`;
  }).join('');
}
function flowersHTML(p, w) { return p.flowers.map((f) => tileEl(f, '', w)).join(''); }

// 線上：每個位子是真人還是電腦
function seatTag(local) {
  if (!ON || !ON.room) return '';
  const g = gSeat(local);
  const x = ON.room.seats[g];
  const crown = x.host ? '👑' : '';
  if (!x.human) return `<span class="who bot">電腦</span>`;
  if (!x.connected) return `<span class="who away">${crown}斷線・電腦代打</span>`;
  if (x.autoPlay) return `<span class="who auto">${crown}真人・自動</span>`;
  return `<span class="who human">${crown}真人</span>`;
}
// 頭像表情：胡牌的人開心、放槍的人驚訝
function exprOf(seat) {
  const s = st();
  const r = s.result;
  if (r && (s.phase === 'handEnd' || s.phase === 'gameEnd')) {
    if (r.type !== 'draw' && (r.winners || []).some((w) => w.seat === seat)) return 'happy';
    if (r.type !== 'draw' && r.loser === seat) return 'surprised';
  }
  return 'normal';
}
function renderOpp(seat, turnSeat) {
  const s = st();
  const p = s.hand.players[seat];
  const el = $('#opp' + seat);
  const reveal = s.phase === 'handEnd' || s.phase === 'gameEnd';
  const wind = windOf(seat);
  const c = CHARS[wind] || CHARS['東'];
  const dealer = seat === s.dealer;
  el.classList.toggle('turn', turnSeat === seat);
  el.style.setProperty('--c', c.color);
  el.style.setProperty('--tint', c.tint);
  el.innerHTML = `
    <div class="avatar">${avatarSVG(wind, exprOf(seat))}</div>
    <div class="plate"><div class="in"><span class="wd ${dealer ? 'dealer' : ''}">${wind}</span><span class="pname">${esc(nameOf(seat))}</span><span class="sc">${s.scores[seat].toLocaleString('zh-TW')}</span>${p.declared ? `<span class="ting-tag">${p.declaredFirst ? '地聽' : '聽'}</span>` : ''}</div></div>
    ${seatTag(seat) ? `<div class="seat-tag">${seatTag(seat)}</div>` : ''}
    ${p.melds.length || p.flowers.length ? `<div class="opp-open${p.melds.length >= 3 ? ' many' : ''}">${p.melds.length ? `<span class="melds">${meldsHTML(p, '', reveal)}</span>` : ''}${p.flowers.length ? `<span class="flowers">${flowersHTML(p, '')}</span>` : ''}</div>` : ''}`;
}

// 對手蓋著的手牌、各家副露與花牌：貼在桌布內側邊緣
function renderEdges() {
  const s = st();
  const reveal = s.phase === 'handEnd' || s.phase === 'gameEnd';
  let layer = $('#edges');
  if (!layer) { layer = document.createElement('div'); layer.id = 'edges'; $('#riversCell').appendChild(layer); }
  let html = '';
  for (let seat = 0; seat < 4; seat++) {
    const p = s.hand.players[seat];
    const pos = POS[seat];
    if (seat !== 0 && !reveal) html += `<div class="edge-backs ${pos}">${Array.from({ length: Math.min(p.hand.length, 17) }, () => tileEl(-1)).join('')}</div>`;
    if (seat !== 0 && reveal) html += `<div class="edge-backs reveal ${pos}">${p.hand.map((t) => tileEl(t)).join('')}</div>`;
    if (seat !== 0) continue;
    if (p.melds.length) html += `<div class="edge-melds ${pos}">${meldsHTML(p, '', true)}</div>`;
    if (p.flowers.length) html += `<div class="edge-flowers ${pos}">${flowersHTML(p, '')}</div>`;
  }
  layer.innerHTML = html;
}

function renderRiver(seat) {
  const s = st();
  const p = s.hand.players[seat];
  const ld = s.hand.lastDiscard;
  const lastIdx = ld && ld.seat === seat && p.discards[p.discards.length - 1] === ld.tile && s.phase !== 'handEnd' ? p.discards.length - 1 : -1;
  $('#river' + seat).innerHTML = p.discards.map((t, i) => tileEl(t, i === lastIdx ? 'last' : '')).join('');
}

function renderCenter(turnSeat) {
  const s = st();
  let turn = '';
  if (turnSeat === 0) turn = '輪到你了';
  else if (turnSeat > 0) turn = `輪到 ${esc(nameOf(turnSeat))}`;
  else if (s.phase === 'claim' || s.phase === 'robkong') turn = '等待吃碰…';
  const streak = s.dealerStreak ? `連${s.dealerStreak}` : '';
  $('#center').innerHTML = `<div class="dial"><div class="big">${E.WIND_ZH[s.roundWind]}</div><div class="sub">剩 ${Math.max(0, wallLeft(s))} 張${streak ? '・' + streak : ''}</div></div>`;
}

function myDisplay() {
  // 手牌排序，剛摸的牌放最右邊
  const p = st().hand.players[0];
  const tiles = p.hand.slice();
  let drawnIdx = -1;
  if (p.drawn != null && st().phase === 'discard' && st().hand.turn === 0) {
    const i = tiles.lastIndexOf(p.drawn);
    if (i >= 0) { tiles.splice(i, 1); tiles.push(p.drawn); drawnIdx = tiles.length - 1; }
  }
  return { tiles, drawnIdx };
}

function renderMe(turnSeat, pend) {
  const s = st();
  const p = s.hand.players[0];
  const myTurn = s.phase === 'discard' && turnSeat === 0;
  const { tiles, drawnIdx } = myDisplay();
  if (selected >= tiles.length) selected = -1;
  const waits = tenpaiWaits();
  const legalNow = myTurn ? legal0() : [];
  const okTiles = new Set(legalNow.filter((a) => a.type === 'discard' && !a.ting).map((a) => a.tile));
  const tingTiles = new Set(legalNow.filter((a) => a.ting).map((a) => a.tile));
  if (!tingTiles.size) tingMode = false;
  $('#myBar').classList.toggle('turn', myTurn);
  const dealer0 = s.dealer === 0;
  $('#myBar').innerHTML = `<span id="myHint">${myHintText(myTurn, pend)}</span>
    <span class="me-plate"><span class="in"><span class="wd">${windOf(0)}</span>${dealer0 ? '<span class="zh">莊</span>' : ''}<span class="pname">${esc(nameOf(0))}</span>${ON && ON.room.hostSeat === ON.mySeat ? '<span class="who host">👑</span>' : ''}<span class="sc">${s.scores[0].toLocaleString('zh-TW')}</span></span></span>
    ${p.declared ? `<span class="ting-badge" title="宣告聽牌後手牌鎖定">${p.declaredFirst ? '地聽' : '已聽牌'}</span>` : ''}
    ${p.guoShui ? `<span class="guo-badge" title="能胡沒胡：要打出一張不能胡的牌才可以再胡">過水中</span>` : ''}
    ${waits.length && !myTurn ? `<span class="waits">聽 ${waits.map((k) => tileEl(k)).join('')}</span>` : ''}
    <button class="auto-btn ${autoPlay ? 'on' : ''}" id="autoBtn" aria-pressed="${autoPlay}">${autoPlay ? '自動打牌中… 按這裡收回' : '🤖 自動打牌'}</button>
    <button class="emote-btn" id="emoteBtn">😊 表情</button>`;
  $('#emoteBtn').onclick = toggleEmotes;
  fitPortHint();
  $('#autoBtn').onclick = () => setAutoPlay(!autoPlay);
  const hand = $('#myHand');
  hand.classList.toggle('can', myTurn && !autoPlay);
  hand.classList.toggle('auto', autoPlay);
  hand.classList.toggle('ting-mode', myTurn && tingMode && !autoPlay);
  hand.innerHTML = tiles.map((t, i) => {
    let cls = '';
    if (myTurn && !autoPlay) {
      if (tingMode) cls = tingTiles.has(t) ? 'tingok' : 'dim';
      else if (!okTiles.has(t)) cls = 'nogo';
    }
    return `<button class="tile ${i === drawnIdx ? 'drawn' : ''} ${i === selected ? 'sel' : ''} ${cls}" data-i="${i}" aria-label="${E.tileName(t)}">${tileSVG(t, prefs.corner)}</button>`;
  }).join('');
  renderActions(myTurn, pend.includes(0) && !autoPlay);
}

// 提示列文字
function myHintText(myTurn, pend) {
  const s = st();
  if (s.phase === 'handEnd' || s.phase === 'gameEnd') return '';
  if (autoPlay) return '自動打牌中';
  const legal = legal0();
  if (pend.includes(0)) {
    if (legal.some((a) => a.type === 'tsumo')) return `摸到${E.tileName(s.hand.players[0].drawn)}，可以自摸`;
    if (legal.some((a) => a.type === 'hu')) { const a = legal.find((x) => x.type === 'hu'); return `${E.tileName(a.tile)}，可以胡`; }
    if (s.phase === 'discard') {
      if (tingMode) return '點一張亮起來的牌，打出就宣告聽牌';
      return selected >= 0 ? '再點一次，或按「打出」' : (viewMode() === 'port' ? '輪到你，請點牌' : '輪到你了，點一張牌');
    }
    const opts = [];
    if (legal.some((a) => a.type === 'pon')) opts.push('碰');
    if (legal.some((a) => a.type === 'chi')) opts.push('吃');
    if (legal.some((a) => a.type === 'mkong')) opts.push('槓');
    return opts.length ? `可以${opts.join('、')}，或按「過」` : '';
  }
  if (s.phase === 'claim' || s.phase === 'robkong') return '等大家決定…';
  const t = s.hand.turn;
  return t > 0 ? `輪到 ${esc(nameOf(t))}` : '';
}

// 手機直向：手牌排兩列（第一列 7～9 張），摸到的牌放第二列最後並隔開
function layoutHand() {
  const hand = $('#myHand');
  if (!hand) return;
  const tiles = [...hand.querySelectorAll('.tile')];
  if (viewMode() !== 'port') {
    hand.style.gridTemplateColumns = '';
    tiles.forEach((t) => { t.style.gridColumn = ''; t.style.gridRow = ''; t.style.marginLeft = ''; });
    return;
  }
  const n = tiles.length;
  const r1 = Math.min(9, Math.ceil(n / 2));
  hand.style.gridTemplateColumns = `repeat(9, var(--hw))`;
  tiles.forEach((t, i) => {
    const row = i < r1 ? 1 : 2;
    const col = (i < r1 ? i : i - r1) + 1;
    t.style.gridColumn = String(col);
    t.style.gridRow = String(row);
    t.style.marginLeft = '';
  });
  // 摸到的牌：若在第二列且前面還有牌，往右隔開一點（用 translate，不影響格子）
  const d = hand.querySelector('.tile.drawn');
  if (d) d.style.marginLeft = '';
}

function tenpaiWaits() {
  const p = st().hand.players[0];
  if (p.declared && p.declaredWaits) return p.declaredWaits;
  if (p.hand.length % 3 !== 1) return [];
  return E.waitsOf(E.countsOf(p.hand), 5 - p.melds.length);
}

function renderActions(myTurn, iPending) {
  const s = st();
  const box = $('#actions');
  let html = '';
  if (iPending) {
    const legal = legal0();
    if (s.phase === 'discard') {
      const me = s.hand.players[0];
      for (const a of legal) {
        if (a.type === 'tsumo') html += `<button class="act hu" data-a='${JSON.stringify(a)}'>自摸</button>`;
        if (a.type === 'akong') html += `<button class="act kong" data-a='${JSON.stringify(a)}'>暗槓 ${tileEl(a.tile)}</button>`;
        if (a.type === 'kkong') html += `<button class="act kong" data-a='${JSON.stringify(a)}'>加槓 ${tileEl(a.tile)}</button>`;
      }
      const tingTiles = [...new Set(legal.filter((a) => a.ting).map((a) => a.tile))];
      const sel = selected >= 0 ? myDisplay().tiles[selected] : null;
      if (me.declared) {
        const d = legal.find((a) => a.type === 'discard');
        if (d) html += `<button class="act discard" data-a='${JSON.stringify(d)}'>打出 ${tileEl(d.tile)}</button>`;
        html += `<span class="hint">已宣告聽牌：手牌不能換</span>`;
      } else if (tingMode) {
        html += sel != null && tingTiles.includes(sel)
          ? `<button class="act ting" id="tingGo">打出並聽牌</button>`
          : `<span class="hint big">點一張亮起來的牌，打出就宣告聽牌</span>`;
        html += `<button class="act pass" id="tingCancel">不聽了</button>`;
      } else {
        if (tingTiles.length) {
          const one = tingTiles.length === 1 ? ` <small>打</small>${tileEl(tingTiles[0])}` : '';
          html += `<button class="act ting" id="tingBtn" title="宣告聽牌：胡了多 1 台，手牌會鎖定">聽牌${one}</button>`;
        }
        html += selected >= 0
          ? `<button class="act discard" id="discardBtn">打出</button>`
          : `<span class="hint">點一張牌，再點一次就打出</span>`;
      }
    } else {
      for (const a of legal) {
        if (a.type === 'hu') html += `<button class="act hu" data-a='${JSON.stringify(a)}'>胡 ${tileEl(a.tile)}</button>`;
        if (a.type === 'mkong') html += `<button class="act kong" data-a='${JSON.stringify(a)}'>槓</button>`;
        if (a.type === 'pon') html += `<button class="act pon" data-a='${JSON.stringify(a)}'>碰</button>`;
        if (a.type === 'chi') html += `<button class="act chi" data-a='${JSON.stringify(a)}'>吃 ${[...a.use, a.tile].sort((x, y) => x - y).map((t) => tileEl(t, t === a.tile ? '' : '')).join('')}</button>`;
      }
      html += `<button class="act pass" data-a='${JSON.stringify({ type: 'pass', seat: 0 })}'>過</button>`;
    }
    if (s.config.timeLimit && (!ON || ON.deadlineAt)) html = `<span class="timer" id="timer">${s.config.timeLimit}</span>` + html;
    if (ON && !legal0().length) html = '';
  }
  box.innerHTML = html;
  const meEl = $('#me');
  meEl.classList.toggle('has-acts', !!html);
  // 直向手機：動作列只有「點一張牌…」提示時不另外佔一列（上方提示已經說明）
  meEl.classList.toggle('acts-hint-only', !!html && !box.querySelector('.act, .timer') && viewMode() === 'port');
  const pass = box.querySelector('.act.pass');
  if (pass) box.insertBefore(pass, null);   // 「過」永遠排最後（最右邊）
  box.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => humanAct(JSON.parse(b.dataset.a))));
  const db = $('#discardBtn');
  if (db) db.onclick = () => discardSelected();
  const tb = $('#tingBtn');
  if (tb) tb.onclick = () => startTing();
  const tg = $('#tingGo');
  if (tg) tg.onclick = () => discardSelected(true);
  const tc = $('#tingCancel');
  if (tc) tc.onclick = () => { tingMode = false; selected = -1; render(); };
  updateTimer();
}

// ---------- 自己的操作 ----------
$('#myHand').addEventListener('click', (e) => {
  const b = e.target.closest('.tile');
  if (!b || !G) return;
  const s = st();
  if (!(s.phase === 'discard' && s.hand.turn === 0) || autoPlay) return;
  A.initAudio();
  const i = Number(b.dataset.i);
  const t = myDisplay().tiles[i];
  if (tingMode) {
    // 聽牌模式：點亮起來的牌就直接打出並宣告
    if (tingTileSet().has(t)) { selected = i; discardSelected(true); }
    else pop(0, '這張打了不會聽', 'small');
    return;
  }
  if (selected === i) { discardSelected(); return; }
  selected = i;
  A.sfx('select');
  render();
});
function tingTileSet() {
  return new Set(legal0().filter((a) => a.ting).map((a) => a.tile));
}
function startTing() {
  A.initAudio();
  const set = tingTileSet();
  if (!set.size) return;
  const sel = selected >= 0 ? myDisplay().tiles[selected] : null;
  if (sel != null && set.has(sel)) { discardSelected(true); return; }
  if (set.size === 1) { humanAct({ type: 'discard', seat: 0, tile: [...set][0], ting: true }); return; }
  tingMode = true;
  selected = -1;
  render();
}
document.addEventListener('keydown', (e) => {
  if (!G || $('#game').hidden || !$('#modal').hidden) return;
  const s = st();
  if (!(s.phase === 'discard' && s.hand.turn === 0) || autoPlay) return;
  const n = myDisplay().tiles.length;
  if (e.key === 'ArrowLeft') { selected = selected <= 0 ? n - 1 : selected - 1; render(); e.preventDefault(); }
  else if (e.key === 'ArrowRight') { selected = selected < 0 || selected >= n - 1 ? 0 : selected + 1; render(); e.preventDefault(); }
  else if ((e.key === 'Enter' || e.key === ' ') && selected >= 0) { discardSelected(tingMode); e.preventDefault(); }
});

function discardSelected(ting = false) {
  const { tiles } = myDisplay();
  if (selected < 0 || selected >= tiles.length) return;
  const t = tiles[selected];
  selected = -1;
  humanAct(ting ? { type: 'discard', seat: 0, tile: t, ting: true } : { type: 'discard', seat: 0, tile: t });
}

function humanAct(a) {
  if (!G) return;
  A.initAudio();
  if (ON) {
    onlineSend({ type: 'act', action: { ...a, seat: undefined } });
    ON.legal = [];            // 等伺服器回覆前不要重複按
    tingMode = false;
    selected = -1;
    render();
    return;
  }
  try {
    E.applyAction(st(), { ...a, seat: 0 });
  } catch (err) {
    console.warn(err);
    if (a.type === 'discard') { pop(0, st().hand.players[0].declared ? '聽牌後只能打摸進來的牌' : '這張現在不能打', 'small'); render(); }
    return;
  }
  tingMode = false;
  if (a.type === 'pass' || a.type !== 'discard') selected = -1;
  afterChange();
}

// ---------- 流程 ----------
function afterChange() {
  processEvents();
  save();
  render();
  schedule();
}

function schedule() {
  clearTimeout(aiTimer);
  const s = st();
  if (ON) return onlineSchedule();
  if (s.phase === 'handEnd' || s.phase === 'gameEnd') {
    if (resultShownFor !== s.handNo) {
      resultShownFor = s.handNo;
      adaptAfterHand();
      clearTimeout(resultTimer);
      resultTimer = setTimeout(showResult, 1700);
    }
    stopTimer();
    return;
  }
  const pend = E.pendingSeats(s);
  const ai = pend.filter((x) => x !== 0 || autoPlay);
  const humanPending = pend.includes(0) && !autoPlay;
  const key = s.phase + ':' + s.seq;
  if (humanPending && humanKey !== key) { humanKey = key; humanSince = Date.now(); startTimer(); }
  if (!humanPending) stopTimer();
  // 宣告聽牌後：能補槓就自動補槓；不能胡也不能暗槓時，摸進來的牌自動打出
  if (humanPending && s.phase === 'discard' && s.hand.players[0].declared) {
    const legal = E.legalActions(s, 0);
    const kk = legal.find((a) => a.type === 'kkong');
    const canChoose = legal.some((a) => a.type === 'tsumo' || a.type === 'akong');
    const auto = kk || (!canChoose && legal.find((a) => a.type === 'discard'));
    if (auto) {
      aiTimer = setTimeout(() => {
        const cur = st();
        if (cur.phase !== 'discard' || cur.hand.turn !== 0 || autoPlay) return;
        humanAct(auto);
      }, 800);
      return;
    }
  }
  if (!ai.length) return;
  const delay = s.phase === 'discard' ? 650 + Math.random() * 450 : 300;
  aiTimer = setTimeout(() => {
    for (const seat of ai) {
      const cur = st();
      if (!E.pendingSeats(cur).includes(seat)) continue;
      if (seat === 0 && !autoPlay) continue;   // 已經收回控制權
      const view = E.getView(cur, seat);
      const legal = E.legalActions(cur, seat);
      const a = decide(view, legal, seat === 0 ? 'normal' : aiLevel(), aiRng);
      try { E.applyAction(cur, { ...a, seat }); } catch (err) { console.error(err); E.applyAction(cur, legal.find((x) => x.type === 'pass') || legal.find((x) => x.type === 'discard')); }
      if (cur.phase !== 'claim' && cur.phase !== 'robkong') break;
    }
    afterChange();
  }, delay);
}

function startTimer() {
  stopTimer();
  timerIv = setInterval(() => {
    updateTimer();
    const s = st();
    if (!ON && !s.config.timeLimit && Date.now() - humanSince > 25000 && slowNagged !== humanKey) {
      slowNagged = humanKey;
      const seat = 1 + Math.floor(Math.random() * 3);
      const em = maybeEmote('slow', true, aiRng);
      if (em) showEmote(seat, em);
    }
  }, 250);
}
function stopTimer() { clearInterval(timerIv); timerIv = null; }
function updateTimer() {
  const el = $('#timer');
  const s = G && st();
  if (!el || !s || !s.config.timeLimit) return;
  if (ON) {
    if (!ON.deadlineAt) return;
    const left = Math.max(0, Math.ceil((ON.deadlineAt - Date.now()) / 1000));
    if (el.textContent !== String(left)) { el.textContent = left; if (left <= 5 && left > 0) A.sfx('tick'); }
    el.classList.toggle('urgent', left <= 5);
    return;   // 時間到了由伺服器處理
  }
  if (humanKey !== s.phase + ':' + s.seq) { el.textContent = s.config.timeLimit; return; }
  const left = Math.max(0, Math.ceil(s.config.timeLimit - (Date.now() - humanSince) / 1000));
  if (el.textContent !== String(left)) { el.textContent = left; if (left <= 5 && left > 0) A.sfx('tick'); }
  el.classList.toggle('urgent', left <= 5);
  if (left <= 0) autoAct();
}
// 出牌限時到了：輪到自己出牌就從手牌隨機打一張；吃碰槓胡詢問一律「過」。不會自動胡牌，也不會自動開啟自動打牌。
function autoAct() {
  const s = st();
  if (autoPlay) return;
  const legal = E.legalActions(s, 0);
  if (!legal.length) return;
  const a = timeoutAction(legal, s.hand.players[0].hand);
  if (!a) return;
  selected = -1;
  humanAct({ ...a, seat: 0 });
}

// ---------- 自動難度 ----------
function adaptAfterHand() {
  if (ON) return;   // 線上由伺服器調整
  const s = st();
  const r = s.result;
  if (!r || G.adaptedHand === s.handNo) return;
  G.adaptedHand = s.handNo;
  G.lastAdapt = null;
  if (G.difficulty !== 'auto') { save(); return; }
  if (handUsedAuto) { G.lastAdapt = { skipped: true, from: G.strength, to: G.strength, change: 0 }; save(); return; }
  recordHand(G.perf, {
    win: r.type === 'win' && r.winners.some((w) => w.seat === 0),
    dealIn: r.type === 'win' && r.loser === 0 && !r.winners[0].special,
    delta: r.payments[0],
  }, G.strength);
  const ev = evaluate(G.perf, G.strength, s.rules);
  G.lastAdapt = { from: G.strength, to: ev.strength, change: ev.change, reason: ev.reason };
  G.strength = ev.strength;   // 下一局才會用到新強度
  save();
}

// ---------- 自動打牌 ----------
function setAutoPlay(on) {
  if (!G || autoPlay === on) return;
  A.initAudio();
  if (ON) { autoPlay = on; selected = -1; tingMode = false; onlineSend({ type: 'autoplay', on }); render(); return; }
  autoPlay = on;
  if (on) { handUsedAuto = true; selected = -1; stopTimer(); }
  else humanKey = '';                      // 收回後重新計時
  render();
  schedule();
}

// ---------- 事件：聲音與動畫 ----------
function processEvents() {
  const s = st();
  for (const e of s.events) {
    if (e.seq <= lastSeq) continue;
    lastSeq = e.seq;
    const v = VOICE[gSeat(e.seat)] || 'f';
    switch (e.type) {
      case 'handStart': wasTenpai = false; break;
      case 'discard':
        A.sfx('discard');
        if (A.settings.callTiles) A.voice(`t${e.tile}_${v}`);
        break;
      case 'ting': pop(e.seat, e.diTing ? '地聽！' : '聽牌！', 'huge'); A.voice('ting_' + v); break;
      case 'guoShui': if (e.seat === 0) pop(0, '過水', 'small'); break;
      case 'flowerWait': pop(e.seat, '配牌花胡！輪到摸牌就胡', 'small'); break;
      case 'draw': if (e.seat === 0) A.sfx('draw'); break;
      case 'flower': if (!e.initial) { pop(e.seat, '補花', 'small'); A.voice('flower_' + v, 0.8); } break;
      case 'chi': stamp(e.seat, '吃'); A.voice('chi_' + v); A.sfx('meld'); break;
      case 'pon': stamp(e.seat, '碰'); A.voice('pon_' + v); A.sfx('meld'); break;
      case 'kong': stamp(e.seat, '槓'); A.voice('kong_' + v); A.sfx('meld'); break;
      case 'tsumo':
        for (const w of e.seats) { celebrate(w, true, e.special === 'baxian' ? '八仙過海' : '自摸'); A.voice('zimo_' + VOICE[gSeat(w)]); }
        A.sfx('win'); aiEmotes(e.seats, null); break;
      case 'ron':
        for (const w of e.seats) { celebrate(w, false, e.special === 'qiqiangyi' ? '七搶一' : '胡'); A.voice('hu_' + VOICE[gSeat(w)]); }
        A.sfx('win'); aiEmotes(e.seats, e.loser); break;
      case 'exhausted': pop('center', '流局'); A.voice('draw_f'); A.sfx('draw-game'); break;
    }
  }
}
function aiEmotes(winners, loser) {
  if (ON) return;
  setTimeout(() => {
    for (let seat = 1; seat < 4; seat++) {
      let em = null;
      if (winners.includes(seat)) em = maybeEmote('win', true, aiRng);
      else if (seat === loser) em = maybeEmote('lose', true, aiRng);
      else em = maybeEmote('otherWin', false, aiRng);
      if (em) { showEmote(seat, em); break; }
    }
  }, 900);
}
// 吃／碰／槓：在該家頭像旁蓋一個該角色顏色的圓章（不閃爍）
function stamp(seat, text) {
  const d = document.createElement('div');
  d.className = 'stamp';
  const wind = windOf(seat);
  const c = CHARS[wind] || CHARS['東'];
  d.style.setProperty('--c', c.dark || c.color);
  d.style.setProperty('--tint', c.tint);
  d.textContent = text + '！';
  const mode = viewMode();
  const size = mode === 'desk' ? 104 : mode === 'land' ? 64 : 70;
  d.style.width = d.style.height = size + 'px';
  d.style.fontSize = Math.round(size * 0.36) + 'px';
  let r;
  if (seat === 0) r = $('#myBar .me-plate').getBoundingClientRect();
  else { const a = $('#opp' + seat + ' .avatar'); r = a ? a.getBoundingClientRect() : $('#opp' + seat).getBoundingClientRect(); }
  let x = r.right + size * 0.35, y = r.top + r.height * 0.35;
  if (seat === 0 && mode === 'desk') {
    // 桌機：印章放在桌布左下角自己花牌的右邊，不蓋到花牌
    const cell = $('#riversCell').getBoundingClientRect();
    const fl = $('#edges .edge-flowers.bottom');
    const fr = fl ? fl.getBoundingClientRect() : null;
    x = (fr && fr.width ? fr.right : cell.left + 6) + size * 0.5 + 14;
    y = cell.bottom - size * 0.5 - 8;
  } else if (seat === 0 && mode !== 'land') {
    // 自己：印章放在名牌正上方，不要蓋住名字
    const m = $('#me').getBoundingClientRect();
    x = Math.min(Math.max(r.left + r.width / 2, m.left + size / 2 + 4), m.right - size / 2 - 4);
    y = r.top - size * 0.55;
  } else if (seat === 0) {
    // 橫式手機：名牌在左邊，印章放名牌右側的桌布角落
    const t = $('#table').getBoundingClientRect();
    // 放在自己手牌左段的上方，不壓到名牌與「自動打牌」
    const hd = $('#myHand').getBoundingClientRect();
    x = hd.left + (hd.right - hd.left) * 0.2;
    y = t.bottom - size * 0.5;
  }
  // 避開頭像與名牌：在右、左、下、上四個位置裡挑第一個不壓到任何頭像／名牌／按鈕的位置
  if (seat !== 0) {
    const blocks = [...document.querySelectorAll('#opps .avatar, #opps .plate, .me-plate, #topbar .chip, #topbar > *')]
      .map((e) => e.getBoundingClientRect()).filter((q) => q.width && q.height);
    const pl = $('#opp' + seat + ' .plate');
    const pr = pl ? pl.getBoundingClientRect() : r;
    const cands = [
      [r.right + size * 0.55, r.top + r.height * 0.35],
      [r.left - size * 0.55, r.top + r.height * 0.35],
      [pr.left + pr.width / 2, pr.bottom + size * 0.55],
      [r.left + r.width / 2, r.top - size * 0.55],
      [r.right + size * 0.55, r.bottom + size * 0.3],
      [r.left - size * 0.55, r.bottom + size * 0.3],
    ];
    const W = document.documentElement.clientWidth, H = document.documentElement.clientHeight;
    const ok = ([cx, cy]) => cx - size / 2 >= 2 && cx + size / 2 <= W - 2 && cy - size / 2 >= 2 && cy + size / 2 <= H - 2
      && !blocks.some((q) => cx + size / 2 > q.left && cx - size / 2 < q.right && cy + size / 2 > q.top && cy - size / 2 < q.bottom);
    let pick = cands.find(ok);
    if (!pick && mode === 'land' && seat === 2) {
      const tb = $('#table').getBoundingClientRect();
      pick = [r.left + r.width / 2, tb.top + size * 0.5];
    }
    if (!pick && mode === 'port') {
      // 直式手機上方很擠：放在這一家頭像的正下方（桌布上緣），寧可蓋到一點背面牌也不蓋名字
      const tb = $('#table').getBoundingClientRect();
      pick = [Math.min(Math.max(r.left + r.width / 2, size / 2 + 4), document.documentElement.clientWidth - size / 2 - 4), tb.top + size * 0.42];
    }
    if (pick) [x, y] = pick;
  }
  if (x + size / 2 > window.innerWidth - 4) x = r.left - size * 0.35;
  if (y - size / 2 < 4) y = size / 2 + 4;
  d.style.left = x + 'px'; d.style.top = y + 'px';
  document.body.appendChild(d);
  setTimeout(() => d.classList.add('out'), 1500);
  setTimeout(() => d.remove(), 1950);
}

// 胡／自摸慶祝：彩帶紙花；自摸加金色光芒。自己贏用「你贏了！」，別家贏顯示贏家頭像。
function celebrate(seat, zimo, label) {
  const fx = $('#fx');
  fx.innerHTML = '';
  const mode = viewMode();
  const W = window.innerWidth, H = window.innerHeight;
  const me = seat === 0;
  const wind = windOf(seat);
  const c = CHARS[wind] || CHARS['東'];
  const el = document.createElement('div');
  el.className = 'cele' + (zimo ? ' zimo' : '');
  let html = '<div class="veil"></div>';
  if (zimo) html += '<div class="rays"></div>';
  const cols = ['#FF6B6B', '#FFC83D', '#4FB3FF', '#4FB39A', '#F28CA6', '#9B8CFF', '#FF9F43'];
  const n = mode === 'desk' ? 70 : 40;
  for (let i = 0; i < n; i++) {
    const x = Math.random() * W, dly = Math.random() * 0.6, dur = 2.2 + Math.random() * 1.2;
    const w = 8 + Math.random() * 8, h = w * (0.5 + Math.random());
    html += `<i class="piece" style="left:${x.toFixed(0)}px;width:${w.toFixed(0)}px;height:${h.toFixed(0)}px;background:${cols[i % cols.length]};animation-delay:${dly.toFixed(2)}s;animation-duration:${dur.toFixed(2)}s"></i>`;
  }
  if (zimo) {
    html += `<i class="ribbon" style="left:6%;top:22%;background:#4FB3FF"></i><i class="ribbon" style="right:6%;top:22%;background:#F28CA6"></i>`;
  }
  const big = mode === 'desk' ? 170 : mode === 'land' ? 100 : 120;
  const badgeFs = mode === 'desk' ? 40 : 28;
  const resFs = mode === 'desk' ? 32 : 22;
  // 放在牌桌中央
  const cell = $('#riversCell').getBoundingClientRect();
  const cy = cell.top + cell.height / 2;
  const who = me ? '你贏了！' : `${esc(nameOf(seat))} ${zimo ? '自摸' : '胡牌'}！`;
  if (!me) html += `<div class="win-av" style="--c:${c.color};--tint:${c.tint};top:${cy - big * 1.25}px">${avatarSVG(wind, 'happy')}</div>`;
  if (!zimo) {
    html += `<div class="badge" style="top:${cy - big * (me ? 0.95 : 0.05)}px;font-size:${badgeFs}px">${who}</div>`;
    html += `<div class="big-t" style="top:${cy - big * (me ? 0.5 : 0.0) + (me ? 0 : badgeFs * 1.6)}px;font-size:${big}px">${label}！</div>`;
  } else {
    html += `<div class="rib" style="top:${cy - big * 0.55}px;height:${big * 0.75}px;width:${Math.min(W - 40, big * 3.2)}px;font-size:${big * 0.62}px">${label}！</div>`;
    html += `<div class="badge" style="top:${cy + big * 0.35}px;font-size:${badgeFs}px">${who}</div>`;
  }
  el.innerHTML = html;
  fx.appendChild(el);
  const life = 2600;
  setTimeout(() => el.classList.add('out'), life);
  setTimeout(() => { if (el.parentNode) el.remove(); }, life + 400);
}

function pop(seat, text, cls = '') {
  const d = document.createElement('div');
  d.className = 'pop ' + cls;
  d.dataset.pos = typeof seat === 'number' ? POS[seat] : seat;
  d.textContent = text;
  $('#pops').appendChild(d);
  setTimeout(() => d.remove(), 2000);
}

// ---------- 表情 ----------
function toggleEmotes() {
  const tray = $('#emoteTray');
  if (!tray.hidden) { tray.hidden = true; return; }
  tray.innerHTML = EMOTES.map((e) => `<button>${e}</button>`).join('');
  tray.hidden = false;
  tray.querySelectorAll('button').forEach((b) => b.onclick = () => {
    tray.hidden = true;
    if (ON) { onlineSend({ type: 'emote', text: b.textContent }); return; }
    showEmote(0, b.textContent);
    // 電腦偶爾回應
    if (Math.random() < 0.35) setTimeout(() => showEmote(1 + Math.floor(Math.random() * 3), ['👍', '😂', '加油', '😤'][Math.floor(Math.random() * 4)]), 1200);
  });
}
function showEmote(seat, text) {
  const host = seat === 0 ? $('#myBar') : $('#opp' + seat);
  if (!host) return;
  const b = document.createElement('div');
  b.className = 'bubble';
  b.textContent = text;
  if (seat === 0) { b.style.left = '40%'; b.style.bottom = '100%'; }
  else { b.style.left = '50%'; b.style.top = '30%'; b.style.transform = 'translateX(-50%)'; }
  // 掛在 body 上避免被裁切
  const r = host.getBoundingClientRect();
  b.style.position = 'fixed';
  b.style.left = Math.min(window.innerWidth - 160, Math.max(10, r.left + r.width / 2 - 50)) + 'px';
  b.style.top = Math.max(4, (seat === 0 ? r.top - 56 : r.top + 10)) + 'px';
  b.style.bottom = 'auto';
  document.body.appendChild(b);
  A.sfx('emote');
  setTimeout(() => b.remove(), 2700);
}

// ---------- 結算 ----------
function handTilesHTML(w) {
  let html = '';
  for (const m of w.melds) html += m.tiles.map((t) => tileEl(t)).join('') + '<span class="gap"></span>';
  const hand = w.hand.slice();
  let winMarked = false;
  html += hand.map((t) => { const isWin = !winMarked && t === w.winTile; if (isWin) winMarked = true; return tileEl(t, isWin ? 'win' : ''); }).join('');
  if (w.flowers.length) html += '<span class="gap"></span>' + w.flowers.map((f) => tileEl(f, 'flw')).join('');
  return html;
}
function showResult() {
  const s = st();
  const r = s.result;
  if (!r) return;
  const bustMsg = (r.bust && r.bust.length) ? `${r.bust.map((x) => esc(nameOf(x))).join('、')} 籌碼輸光了，這場結束` : '';
  let html = '';
  if (bustMsg) html += `<p class="bust-note">💸 ${bustMsg}${r.gameOverByRounds ? '（圈數也打完了）' : ''}</p>`;
  if (r.type === 'draw') {
    html += `<h2>流局</h2><p class="res-who" style="text-align:center">牌摸完了，沒有人胡。莊家連莊。</p>`;
  } else {
    html += `<h2>${r.selfDraw ? '自摸！' : '胡牌！'}</h2>`;
    for (const w of r.winners) {
      const who = `${esc(nameOf(w.seat))}（${SEAT_ZH[w.seat]}）`;
      const pre = w.initial ? '配牌花胡・' : '';
      const how = w.special === 'baxian' ? `${pre}八仙過海${w.handWin ? '（手牌也胡）' : ''}` : w.special === 'qiqiangyi' ? `${pre}七搶一，搶 ${esc(nameOf(r.loser))} 的花${w.handWin ? '（手牌也胡）' : ''}` : r.selfDraw ? '自摸' : `胡 ${esc(nameOf(r.loser))} 打的 ${E.tileName(w.winTile)}`;
      html += `<div class="res-win"><div class="res-who">🎉 ${who} ${how}</div>`;
      if (w.blocked.length) html += `<div class="res-who" style="font-size:20px">（${w.blocked.map((x) => esc(nameOf(x))).join('、')} 也能胡這張，被截胡）</div>`;
      html += `<div class="res-tiles">${handTilesHTML(w)}</div>`;
      html += `<div class="tai-list">${w.items.map((it) => `<div><span>${esc(it.name)}</span><b>${it.tai} 台</b></div>`).join('')}`;
      const dItems = w.perPayer.find((x) => x.dealerItems.length);
      if (dItems) html += dItems.dealerItems.map((it) => `<div><span>${it.name}${w.seat === s.result.prev.dealer ? '' : '（莊家付）'}</span><b>${it.tai} 台</b></div>`).join('');
      html += `</div>`;
      const extras = w.perPayer.filter((x) => x.extraItems && x.extraItems.length);
      if (extras.length) html += `<div class="tai-list">${extras.map((x) => x.extraItems.map((it) => `<div><span>${esc(it.name)}（${esc(nameOf(x.seat))}付）</span><b>${it.tai} 台</b></div>`).join('')).join('')}</div>`;
      const amts = [...new Set(w.perPayer.map((x) => x.tai))];
      const anyCap = w.perPayer.some((x) => x.capped);
      const paidTxt = (x) => x.capped
        ? `<span class="cap-note">${esc(nameOf(x.seat))}${x.paidStart > 0 ? ` 只剩 ${x.paidStart.toLocaleString('zh-TW')}` : ' 沒有籌碼'}，付到 0（原本要付 ${x.owed.toLocaleString('zh-TW')}）</span>`
        : `${esc(nameOf(x.seat))}付 ${x.amount.toLocaleString('zh-TW')}`;
      if (amts.length === 1 && !anyCap) {
        const t = amts[0];
        html += `<div class="tai-total">共 ${t} 台：底 ${s.rules.base} ＋ ${t} 台 × ${s.rules.perTai} ＝ ${(s.rules.base + t * s.rules.perTai).toLocaleString('zh-TW')}${w.perPayer.length > 1 ? '，三家各付' : ''}</div></div>`;
      } else if (!anyCap) {
        html += `<div class="tai-total">${w.perPayer.map((x) => `${esc(nameOf(x.seat))}付 ${x.tai} 台＝${x.amount.toLocaleString('zh-TW')}`).join('；')}</div></div>`;
      } else {
        const t0 = w.perPayer[0];
        const got = w.perPayer.reduce((a, x) => a + x.amount, 0);
        html += `<div class="tai-total">${amts.length === 1 ? `每家應付 底 ${s.rules.base} ＋ ${t0.tai} 台 × ${s.rules.perTai} ＝ ${(s.rules.base + t0.tai * s.rules.perTai).toLocaleString('zh-TW')}。` : ''}${w.perPayer.map(paidTxt).join('<span class="sep">；</span>')}<span class="sep">。</span>${esc(nameOf(w.seat))} 共拿到 ${got.toLocaleString('zh-TW')}</div></div>`;
      }
    }
  }
  if (r.forcedPass) html += `<p class="adapt-note">莊家已經連莊 9 次，依規定換下一家當莊。</p>`;

  html += `<div class="pay-grid">${[0, 1, 2, 3].map((i) => `<div>${esc(nameOf(i))}<br><span class="${r.payments[i] > 0 ? 'plus' : r.payments[i] < 0 ? 'minus' : ''}">${r.payments[i] ? fmt(r.payments[i]) : '±0'}</span><br>💰${s.scores[i].toLocaleString('zh-TW')}</div>`).join('')}</div>`;
  const over = s.phase === 'gameEnd';
  const ad = G.lastAdapt;
  if (G.difficulty === 'auto' && ad) {
    if (ad.skipped) html += `<p class="adapt-note">這一局有用自動打牌，不列入電腦強度的調整（目前 ${G.strength}/10）。</p>`;
    else if (ad.change) html += `<p class="adapt-note">電腦強度 ${ad.from} → ${ad.to}（${ad.reason}）</p>`;
    else html += `<p class="adapt-note">電腦強度維持 ${ad.to}/10</p>`;
  }
  html += `<div class="modal-btns"><button class="btn gold big" id="nextBtn">${over ? '看總成績' : '下一局'}</button></div>`;
  openModal(html);
  modalKind = 'result';
  if (ON) return onlineResultButtons(over);
  let auto = s.config.timeLimit ? 15 : 0;
  const nb = $('#nextBtn');
  let iv = null;
  if (auto && !over) {
    nb.textContent = `下一局（${auto}）`;
    iv = setInterval(() => { auto--; if (!document.body.contains(nb)) { clearInterval(iv); return; } nb.textContent = `下一局（${auto}）`; if (auto <= 0) { clearInterval(iv); nb.click(); } }, 1000);
  }
  nb.onclick = () => {
    clearInterval(iv);
    closeModal();
    if (over) return showStandings();
    E.applyAction(st(), { type: 'next', seat: 0 });
    lastSeq = st().seq;
    selected = -1;
    handUsedAuto = autoPlay;
    save(); render(); schedule();
  };
}
function showStandings() {
  const s = st();
  const order = [0, 1, 2, 3].sort((a, b) => s.scores[b] - s.scores[a]);
  const medal = ['👑', '🥈', '🥉', '4'];
  const bust = s.result && s.result.bust;
  let html = `<h2>總成績</h2>${bust && bust.length ? `<p class="bust-note">💸 ${bust.map((x) => esc(nameOf(x))).join('、')} 籌碼輸光了，這場結束</p>` : ''}<div class="stand">${order.map((seat, i) => `<div><span class="rk">${medal[i]}</span><span class="nm">${esc(nameOf(seat))}${seat === 0 ? '（你）' : ''}</span><span class="${s.scores[seat] - s.rules.startChips >= 0 ? 'plus' : 'minus'}">${fmt(s.scores[seat] - s.rules.startChips)}</span><span>💰${s.scores[seat].toLocaleString('zh-TW')}</span></div>`).join('')}</div>`;
  html += `<p style="text-align:center;font-size:20px">共打了 ${s.handNo} 局</p><div class="modal-btns"><button class="btn gold big" id="againBtn">再玩一場</button><button class="btn green big" id="homeBtn">回到設定</button></div>`;
  openModal(html);
  modalKind = 'result';
  if (ON) {
    const host = ON.room.hostSeat === ON.mySeat;
    $('#againBtn').textContent = host ? '再玩一場' : '等主人決定…';
    $('#againBtn').disabled = !host;
    $('#homeBtn').textContent = '離開房間';
    $('#againBtn').onclick = () => onlineSend({ type: 'restart' });
    $('#homeBtn').onclick = () => onlineLeave();
    return;
  }
  $('#againBtn').onclick = () => { closeModal(); newGame(); };
  $('#homeBtn').onclick = () => goHome();
}
function goHome() {
  closeModal();
  clearTimeout(aiTimer); clearTimeout(resultTimer); stopTimer();
  autoPlay = false;
  $('#game').hidden = true; $('#setup').hidden = false;
  const saved = loadSave();
  $('#resumeBtn').hidden = !(saved && saved.state.phase !== 'gameEnd');
  $('#resumeBtn').onclick = () => { G = loadSave(); enterGame(); };
}

// ---------- 視窗 ----------
let modalKind = '';
function openModal(html) { modalKind = ''; _openModal(html); }
function _openModal(html) { $('#modal .modal-box').classList.remove('menu-box'); $('#modalBody').innerHTML = html; $('#modal').hidden = false; $('#modal .modal-box').scrollTop = 0; }
function closeModal() { modalKind = ''; $('#modal').hidden = true; $('#modalBody').innerHTML = ''; }
function rulesHTML() {
  return `<h2>台數表</h2><table class="rules-table"><tr><th>名稱</th><th>台數</th><th>說明</th></tr>${TAI_TABLE.map(([n, t, d]) => `<tr><td>${n}</td><td>${t}</td><td>${d}</td></tr>`).join('')}</table>
  <h2 style="margin-top:16px">規則</h2><ul class="rules-notes">${RULE_NOTES.map((x) => `<li>${x}</li>`).join('')}</ul>`;
}
function showRules(back) {
  openModal(rulesHTML() + `<div class="modal-btns"><button class="btn gold big" id="closeRules">關閉</button></div>`);
  $('#closeRules').onclick = () => (typeof back === 'function' ? back() : closeModal());
}
function showMenu() {
  const st_ = (on) => `<span class="st ${on ? '' : 'off'}">${on ? '開' : '關'}</span>`;
  const html = `<h2>選單</h2>
    <div class="menu-list">
      <button class="mi" id="mRules"><span>台數表</span><span>›</span></button>
      <button class="mi" id="tMute"><span>音效</span>${st_(!A.settings.muted)}</button>
      <button class="mi" id="tCall"><span>打牌時唸出牌名</span>${st_(A.settings.callTiles)}</button>
      <button class="mi" id="tCorner"><span>筒、條角落數字</span>${st_(prefs.corner)}</button>
      <button class="mi quit" id="mQuit"><span>離開牌局</span><span>›</span></button>
      <button class="mi close" id="mClose">關閉選單</button>
    </div>`;
  openModal(html);
  $('#modal .modal-box').classList.add('menu-box');
  $('#tMute').onclick = () => { A.settings.muted = !A.settings.muted; prefs.muted = A.settings.muted; savePrefs(); render(); showMenu(); };
  $('#tCall').onclick = () => { A.settings.callTiles = !A.settings.callTiles; prefs.callTiles = A.settings.callTiles; savePrefs(); showMenu(); };
  $('#tCorner').onclick = () => { prefs.corner = !prefs.corner; savePrefs(); render(); showMenu(); };
  $('#mRules').onclick = () => showRules(showMenu);
  $('#mQuit').onclick = () => {
    if (ON) {
      openModal(`<h2>要離開房間嗎？</h2><p class="res-who" style="text-align:center">你的位子會換電腦打。</p><div class="modal-btns"><button class="btn red big" id="qYes">離開</button><button class="btn gold big" id="qNo">繼續打</button></div>`);
      $('#qYes').onclick = onlineLeave;
      $('#qNo').onclick = closeModal;
      return;
    }
    openModal(`<h2>要離開嗎？</h2><p class="res-who" style="text-align:center">這一場會先存起來，之後可以按「繼續上一場」。</p><div class="modal-btns"><button class="btn red big" id="qYes">離開</button><button class="btn gold big" id="qNo">繼續打</button></div>`);
    $('#qYes').onclick = goHome;
    $('#qNo').onclick = closeModal;
  };
  $('#mClose').onclick = closeModal;
}
$('#menuBtn').onclick = showMenu;
$('#muteBtn').onclick = () => { A.initAudio(); A.settings.muted = !A.settings.muted; prefs.muted = A.settings.muted; savePrefs(); render(); };
$('#rotateHint button').onclick = () => { prefs.hintDismissed = true; savePrefs(); render(); layout(); };

// ================= 線上家族牌桌 =================
// 網址 …/mahjong/#<房間密碼>：有 # 就連線上房間；沒有 # 就是原本的單機版。
const ROOM_HASH = (location.hash || '').slice(1);

function bootOnline() {
  if (!ROOM_HASH) return;
  $('#setup').hidden = true;
  let key = '';
  try { key = decodeURIComponent(ROOM_HASH).trim(); } catch { key = ''; }
  ON = { ws: null, room: null, legal: [], mySeat: 0, key, final: '', retry: 0, ping: null, deadlineAt: 0, nextHandAt: 0 };
  if (!serverUrl()) return showOnlineCard('closed');
  if (!key) return showOnlineCard('badkey');
  if (!prefs.nick) return showOnlineCard('nick');
  onlineConnect();
}

function onlineConnect() {
  if (!ON) return;
  clearInterval(ON.ping);
  if (!ON.room) showOnlineCard('connecting');
  let ws;
  try { ws = new WebSocket(serverUrl()); } catch { return onlineRetry(); }
  ON.ws = ws;
  ws.onopen = () => {
    ON.retry = 0;
    let token = '';
    try { token = localStorage.getItem(TOKEN_KEY) || ''; } catch {}
    ws.send(JSON.stringify({ type: 'hello', key: ON.key, token, name: prefs.nick }));
    ON.ping = setInterval(() => { if (ws.readyState === 1) ws.send('ping'); }, 15000);
  };
  ws.onmessage = (ev) => {
    if (ev.data === 'pong' || !ON || ws !== ON.ws) return;
    let m;
    try { m = JSON.parse(ev.data); } catch { return; }
    switch (m.type) {
      case 'welcome':
        try { localStorage.setItem(TOKEN_KEY, m.token); } catch {}
        ON.mySeat = m.seat;
        $('#netBanner').hidden = true;
        break;
      case 'state': $('#netBanner').hidden = true; onState(m); break;
      case 'toast': showToast(m.text); break;
      case 'emote': if (G && !$('#game').hidden) showEmote(lSeat(m.seat), m.text); break;
      case 'error': pop(0, m.text, 'small'); break;
      case 'badkey': ON.final = 'badkey'; showOnlineCard('badkey'); break;
      case 'full': ON.final = 'full'; showOnlineCard('full'); break;
      case 'ended': ON.final = 'ended'; showOnlineCard('left'); break;
    }
  };
  ws.onclose = (ev) => {
    if (!ON || ws !== ON.ws) return;
    clearInterval(ON.ping);
    if (ev.code === 4002) ON.final = 'replaced';
    if (ev.code === 4005 && !ON.final) ON.final = 'left';
    // 伺服器因太久沒心跳關掉連線（4003）：大廳裡位子已換回電腦，但這台手機可能只是暫時沒網路，重新連上就拿回位子
    if (ev.code === 4003) ON.retry = Math.max(ON.retry, 2);
    if (ON.final) {
      if (ON.final === 'replaced') showOnlineCard('replaced');
      else if (ON.final === 'left') showOnlineCard('left');
      return;
    }
    onlineRetry();
  };
}
function onlineRetry() {
  if (!ON || ON.final) return;
  if (!$('#game').hidden) $('#netBanner').hidden = false;
  else showOnlineCard('connecting');
  const wait = Math.min(8000, 1000 * 2 ** ON.retry++);
  clearTimeout(ON.retryTimer);
  ON.retryTimer = setTimeout(onlineConnect, wait);
}
document.addEventListener('visibilitychange', () => {
  if (!ON || ON.final || document.hidden) return;
  if (!ON.ws || ON.ws.readyState > 1) { clearTimeout(ON.retryTimer); ON.retry = 0; onlineConnect(); }
});
function onlineSend(o) { if (ON && ON.ws && ON.ws.readyState === 1) ON.ws.send(JSON.stringify(o)); }

function onlineLeave() {
  if (!ON) return;
  ON.final = 'left';
  onlineSend({ type: 'leave' });
  try { localStorage.removeItem(TOKEN_KEY); } catch {}
  setTimeout(() => { try { ON.ws.close(1000); } catch {} }, 300);
  closeModal();
  showOnlineCard('left');
}

function goSolo() {
  if (ON) { ON.final = 'solo'; try { ON.ws && ON.ws.close(1000); } catch {} clearInterval(ON.ping); clearTimeout(ON.retryTimer); }
  ON = null; G = null;
  try { history.replaceState(null, '', location.pathname + location.search); } catch {}
  closeModal();
  $('#netBanner').hidden = true;
  $('#online').hidden = true; $('#game').hidden = true;
  goHome();
}

// 收到伺服器的完整畫面
function onState(m) {
  ON.room = m.room;
  ON.mySeat = m.room.mySeat;
  if (m.room.status !== 'playing' || !m.view) {
    if (!$('#game').hidden) { $('#game').hidden = true; closeModal(); clearTimeout(resultTimer); stopTimer(); }
    G = null;
    return renderLobby();
  }
  const s = viewToLocal(m.view, m.events, ON.mySeat);
  ON.legal = legalToLocal(m.legal);
  ON.deadlineAt = m.room.deadlineIn ? Date.now() + m.room.deadlineIn : 0;
  ON.nextHandAt = m.room.nextHandIn ? Date.now() + m.room.nextHandIn : 0;
  autoPlay = !!m.room.seats[ON.mySeat].autoPlay;
  const first = !G || $('#game').hidden;
  const prev = G && G.state;
  G = { state: s, difficulty: m.room.config.difficulty, strength: m.room.strength, lastAdapt: m.room.lastAdapt, online: true };
  if (first) {
    $('#online').hidden = true; $('#setup').hidden = true; $('#game').hidden = false;
    lastSeq = s.seq; selected = -1; tingMode = false;
    resultShownFor = s.phase === 'handEnd' || s.phase === 'gameEnd' ? 0 : s.handNo;
    closeModal();
    layout();
  } else if (prev && (prev.handNo !== s.handNo || s.seq < lastSeq)) {
    if (s.seq < lastSeq) lastSeq = 0;
    if (modalKind === 'result') closeModal();
    selected = -1; tingMode = false;
  }
  if (prev && prev.phase !== s.phase && (s.phase === 'discard' || s.phase === 'claim') && modalKind === 'result') closeModal();
  processEvents();
  render();
  schedule();
}

function onlineSchedule() {
  const s = st();
  if (s.phase === 'handEnd' || s.phase === 'gameEnd') {
    stopTimer();
    if (resultShownFor !== s.handNo) {
      resultShownFor = s.handNo;
      clearTimeout(resultTimer);
      resultTimer = setTimeout(showResult, 1700);
    } else if (modalKind === 'result' && $('#nextBtn')) updateNextBtn();
    return;
  }
  const mine = legal0().length > 0;
  if (mine) startTimer(); else stopTimer();
}

function onlineResultButtons(over) {
  const nb = $('#nextBtn');
  if (over) { nb.onclick = () => { closeModal(); showStandings(); }; return; }
  nb.onclick = () => { onlineSend({ type: 'next' }); nb.dataset.sent = '1'; updateNextBtn(); };
  updateNextBtn();
  const iv = setInterval(() => { if (!document.body.contains(nb)) return clearInterval(iv); updateNextBtn(); }, 500);
}
function updateNextBtn() {
  const nb = $('#nextBtn');
  if (!nb || !ON || !ON.room) return;
  const left = ON.nextHandAt ? Math.max(0, Math.ceil((ON.nextHandAt - Date.now()) / 1000)) : 0;
  const waiting = ON.room.seats.map((x, i) => (x.human && x.connected && !x.autoPlay && !ON.room.ready[i] ? x.name : null)).filter(Boolean);
  if (nb.dataset.sent || ON.room.ready[ON.mySeat]) {
    nb.disabled = true;
    nb.textContent = waiting.length ? `等 ${waiting.join('、')}…（${left}）` : '馬上開始…';
  } else nb.textContent = `下一局（${left}）`;
}

// ---------- 大廳與訊息畫面 ----------
const WIND4 = ['東', '南', '西', '北'];
function showOnlineCard(kind) {
  $('#setup').hidden = true; $('#game').hidden = true; $('#online').hidden = false;
  closeModal();
  $('#netBanner').hidden = true;
  const solo = `<button class="btn green big" id="soloBtn">自己玩（單機）</button>`;
  const T = {
    connecting: `<p class="big-msg">連線中…</p><p class="sub-msg">正在進入家族牌桌</p>`,
    closed: `<p class="big-msg">線上牌桌還沒開放</p><p class="sub-msg">可以先自己跟電腦玩</p><div class="setup-btns">${solo}</div>`,
    badkey: `<p class="big-msg">連結不完整，請跟家人要完整的連結</p><div class="setup-btns">${solo}</div>`,
    full: `<p class="big-msg">房間滿了</p><p class="sub-msg">已經有 4 個人在打，等一下再來</p><div class="setup-btns"><button class="btn gold big" id="retryBtn">再試一次</button>${solo}</div>`,
    left: `<p class="big-msg">你已經離開牌桌</p><div class="setup-btns"><button class="btn gold big" id="retryBtn">回到牌桌</button>${solo}</div>`,
    replaced: `<p class="big-msg">你在別的視窗打開了牌桌</p><div class="setup-btns"><button class="btn gold big" id="retryBtn">在這裡打</button>${solo}</div>`,
    nick: `<label class="row"><span class="lbl">你的暱稱</span><input id="onick" maxlength="8" placeholder="輸入暱稱" autocomplete="off"></label><div class="setup-btns"><button class="btn gold big" id="enterBtn">進入牌桌</button>${solo}</div>`,
  };
  $('#onlineCard').innerHTML = T[kind] || '';
  $('#onlineDock').hidden = true; $('#onlineDock').innerHTML = '';
  const sb = $('#soloBtn'); if (sb) sb.onclick = goSolo;
  const rb = $('#retryBtn'); if (rb) rb.onclick = () => { ON.final = ''; ON.retry = 0; ON.room = null; onlineConnect(); };
  const eb = $('#enterBtn');
  if (eb) eb.onclick = () => {
    const n = ($('#onick').value || '').trim().slice(0, 8);
    if (!n) { $('#onick').focus(); $('#onick').style.borderColor = '#ff3b30'; return; }
    prefs.nick = n; savePrefs(); A.initAudio(); A.preload(); onlineConnect();
  };
}

function renderLobby() {
  $('#setup').hidden = true; $('#game').hidden = true; $('#online').hidden = false;
  const r = ON.room;
  const host = r.hostSeat === ON.mySeat;
  const hostName = r.hostSeat != null ? r.seats[r.hostSeat].name : '';
  const seats = r.seats.map((x, i) => `<div class="lob-seat ${x.human ? 'human' : 'bot'} ${i === ON.mySeat ? 'me' : ''}">
      <span class="lob-wind">${WIND4[i]}</span><span class="lob-name">${esc(x.name)}${i === ON.mySeat ? '（你）' : ''}</span>
      <span class="who ${x.human ? (x.connected ? 'human' : 'away') : 'bot'}">${x.host ? '👑' : ''}${x.human ? (x.connected ? '真人' : '斷線中') : '電腦'}</span></div>`).join('');
  const c = r.config;
  const seg = (name, opts) => `<div class="seg ${host ? '' : 'ro'}" data-name="${name}">${opts.map(([v, t]) => `<button data-v="${v}" class="${String(c[name]) === String(v) ? 'on' : ''}" ${host ? '' : 'disabled'}>${t}</button>`).join('')}</div>`;
  $('#onlineCard').innerHTML = `
    <p class="lob-title">家族牌桌</p>
    <div class="lob-seats">${seats}</div>
    <div class="row"><span class="lbl">打幾圈</span>${seg('rounds', [[1, '一圈'], [2, '兩圈'], [4, '一將']])}</div>
    <div class="row"><span class="lbl">出牌限時</span>${seg('timeLimit', [[0, '不限'], [15, '15 秒'], [30, '30 秒']])}</div>
    <div class="row"><span class="lbl">電腦強度</span>${seg('difficulty', [['easy', '簡單'], ['normal', '普通'], ['hard', '困難'], ['auto', '自動']])}</div>
    ${host ? `<p class="sub-msg">沒到的位子由電腦打。家人隨時可以用同一個連結加入，接手電腦的位子。</p>`
    : `<p class="big-msg wait">等 ${esc(hostName)} 開始…</p>`}
    <div class="setup-btns"><button class="btn plain" id="lobLeave">離開牌桌</button><button class="btn plain" id="lobRules">看台數表</button></div>
`;
  const dock = $('#onlineDock');
  dock.innerHTML = host ? `<button class="btn gold big" id="lobStart">開始打牌</button>` : '';
  dock.hidden = !host;
  if (host) {
    $('#onlineCard').querySelectorAll('.seg').forEach((sg) => sg.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const name = sg.dataset.name;
      const v = name === 'difficulty' ? b.dataset.v : Number(b.dataset.v);
      const cfg = { ...ON.room.config, [name]: v };
      prefs[name] = v; savePrefs();
      ON.room.config = cfg; renderLobby();
      onlineSend({ type: 'config', config: cfg });
    }));
    $('#lobStart').onclick = () => { A.initAudio(); A.preload(); onlineSend({ type: 'start', config: ON.room.config }); };
  }
  $('#lobLeave').onclick = onlineLeave;
  $('#lobRules').onclick = () => showRules();
}

function showToast(text) {
  const box = $('#toasts');
  const d = document.createElement('div');
  d.className = 'toast';
  d.textContent = text;
  box.appendChild(d);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => d.remove(), 4000);
}

initSetup();
bootOnline();
// 測試用掛勾
// 測試用：快轉 n 步（全部用電腦決策），不影響一般遊玩
function fastForward(n, stopBeforeEnd = true) {
  for (let i = 0; i < n; i++) {
    const cur = st();
    const pend = E.pendingSeats(cur);
    if (!pend.length) break;
    const seat = pend[0];
    const legal = E.legalActions(cur, seat);
    let a = decide(E.getView(cur, seat), legal, seat === 0 ? 'normal' : aiLevel(), aiRng);
    if (stopBeforeEnd && (a.type === 'hu' || a.type === 'tsumo')) a = legal.find((x) => x.type === 'pass') || legal.find((x) => x.type === 'discard');
    if (stopBeforeEnd && E.wallRemaining(cur) <= 1 && cur.phase === 'discard') break;
    E.applyAction(cur, { ...a, seat });
  }
  lastSeq = st().seq;
  save(); render(); schedule();
}
window.__mj = { get G() { return G; }, get ON() { return ON; }, E, render, afterChange, showResult, fastForward };

// 直向手機：提示框最多可以寬到自己名牌的左邊（留 8px），長提示才不會擠成很多行
function fitPortHint() {
  const hint = $('#myHint'), me = $('#me'), plate = $('#myBar .me-plate');
  if (!hint || !me || !plate) return;
  if (viewMode() !== 'port') { hint.style.removeProperty('--hintMax'); return; }
  const mr = me.getBoundingClientRect(), pr = plate.getBoundingClientRect();
  const pl = parseFloat(getComputedStyle(me).paddingLeft) || 0;
  hint.style.setProperty('--hintMax', Math.max(80, Math.floor(pr.left - mr.left - pl - 8)) + 'px');
}
window.addEventListener('resize', () => requestAnimationFrame(fitPortHint));
