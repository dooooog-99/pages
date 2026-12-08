import * as E from './engine.js?v=4';
import { decide, maybeEmote } from './ai.js?v=4';
import { recordHand, evaluate, START_STRENGTH } from './adaptive.js?v=4';
import { timeoutAction } from './timeout.js?v=4';
import { tileSVG } from './tiles.js?v=4';
import * as A from './audio.js?v=4';
import { TAI_TABLE, RULE_NOTES } from './taitable.js?v=4';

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

function save() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(G)); } catch {} }
function loadSave() { try { const g = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); return g && g.state && g.state.v === 1 ? g : null; } catch { return null; } }

// ---------- 版面尺寸 ----------
function layout() {
  const W = window.innerWidth, H = window.innerHeight;
  const portrait = H > W;
  let hw;
  if (portrait) hw = Math.min(64, Math.floor((W - 30) / 9.6));
  else hw = Math.min(96, Math.floor((W - 34) / 18.2), Math.floor((H * 0.19) / 1.33));
  hw = Math.max(28, hw);
  const root = document.documentElement.style;
  root.setProperty('--hw', hw + 'px');
  root.setProperty('--mw', Math.max(22, Math.round(hw * (portrait ? 0.62 : 0.6))) + 'px');
  root.setProperty('--side', portrait ? '1fr' : Math.round(Math.max(118, Math.min(300, W * 0.16))) + 'px');
  root.setProperty('--ow', Math.max(16, Math.min(30, Math.round(Math.min(W, H) / 26))) + 'px');
  requestAnimationFrame(sizeRivers);
}
function sizeRivers() {
  const cell = $('#riversCell');
  if (!cell || $('#game').hidden) return;
  const r = cell.getBoundingClientRect();
  const wide = window.innerWidth > window.innerHeight;
  $('#rivers').classList.toggle('wide', wide);
  // 橫向：5+12+5 個牌寬、高 2.85+6.9+2.85；直向：5+9+5、高 4.2+6.9+4.2
  const cw = wide ? 22 : 19.4, ch = wide ? 12.6 : 15.3;
  const rw = Math.max(11, Math.min(46, Math.floor((r.width - 50) / cw), Math.floor((r.height - 26) / ch)));
  const cur = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--rw'));
  if (cur !== rw) document.documentElement.style.setProperty('--rw', rw + 'px');
  // 河牌太多時縮小，避免最新的牌被擠出框外
  const cap = wide ? [24, 25, 24, 25] : [27, 25, 27, 25];
  for (let seat = 0; seat < 4; seat++) {
    const el = $('#river' + seat);
    if (el) el.classList.toggle('dense', el.children.length > cap[seat]);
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
  $('#levelBadge').innerHTML = G.difficulty === 'auto' ? `電腦強度<br><b>${G.strength}/10</b>` : `電腦<br><b>${LV_ZH[G.difficulty]}</b>`;
  $('#levelBadge').title = G.difficulty === 'auto' ? '自動難度：依你最近的表現調整' : '電腦難度';
  $('#wallInfo').innerHTML = `剩 <b>${Math.max(0, E.wallRemaining(s))}</b> 張`;
  $('#muteBtn').textContent = A.settings.muted ? '🔇' : '🔊';
  const pend = s.phase === 'discard' || s.phase === 'claim' || s.phase === 'robkong' ? E.pendingSeats(s) : [];
  const turnSeat = s.phase === 'discard' ? h.turn : -1;
  for (let seat = 1; seat < 4; seat++) renderOpp(seat, turnSeat);
  for (let seat = 0; seat < 4; seat++) renderRiver(seat);
  renderCenter(turnSeat);
  renderMe(turnSeat, pend);
  sizeRivers();
  $('#rotateHint').classList.toggle('dismissed', !!prefs.hintDismissed);
}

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

function renderOpp(seat, turnSeat) {
  const s = st();
  const p = s.hand.players[seat];
  const el = $('#opp' + seat);
  const reveal = s.phase === 'handEnd' || s.phase === 'gameEnd';
  const ow = 'var(--ow)';
  const backs = Math.min(p.hand.length, 17);
  el.classList.toggle('turn', turnSeat === seat);
  el.innerHTML = `
    <div class="pinfo">${windBadge(seat)}<span class="pname">${esc(nameOf(seat))}</span>${p.declared ? `<span class="ting-tag">${p.declaredFirst ? '地聽' : '聽'}</span>` : ''}</div>
    <div class="pinfo"><span class="chips">💰${s.scores[seat].toLocaleString('zh-TW')}</span><span class="hcount">手牌 ${p.hand.length} 張</span></div>
    ${p.melds.length ? `<div class="melds">${meldsHTML(p, ow, reveal)}</div>` : ''}
    ${p.flowers.length ? `<div class="flowers">${flowersHTML(p, 'calc(var(--ow) * .8)')}</div>` : ''}
    <div class="backs">${reveal ? p.hand.map((t) => tileEl(t, '', 'calc(var(--ow) * .9)')).join('') : Array.from({ length: Math.min(backs, 8) }, () => tileEl(-1, '', 'calc(var(--ow) * .55)')).join('')}</div>`;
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
  const ld = s.hand.lastDiscard;
  let last = '';
  if (ld && (s.phase === 'claim' || s.phase === 'discard')) {
    last = `<div class="c-last">${tileEl(ld.tile)}<span>${esc(SEAT_ZH[ld.seat])}<br>打出</span></div>`;
  }
  let turn = '';
  if (turnSeat === 0) turn = '輪到你了';
  else if (turnSeat > 0) turn = `輪到 ${esc(nameOf(turnSeat))}`;
  else if (s.phase === 'claim' || s.phase === 'robkong') turn = '等待吃碰…';
  $('#center').innerHTML = `<div class="c-round">${E.WIND_ZH[s.roundWind]}風圈</div><div class="c-left">剩 ${Math.max(0, E.wallRemaining(s))} 張</div>${last}<div class="c-turn">${turn}</div>`;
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
  const legalNow = myTurn ? E.legalActions(s, 0) : [];
  const okTiles = new Set(legalNow.filter((a) => a.type === 'discard' && !a.ting).map((a) => a.tile));
  const tingTiles = new Set(legalNow.filter((a) => a.ting).map((a) => a.tile));
  if (!tingTiles.size) tingMode = false;
  $('#myBar').classList.toggle('turn', myTurn);
  $('#myBar').innerHTML = `${windBadge(0)}<span class="pname">${esc(nameOf(0))}</span><span class="chips">💰${s.scores[0].toLocaleString('zh-TW')}</span>
    ${p.flowers.length ? `<span class="flowers">${flowersHTML(p, 'calc(var(--mw) * .8)')}</span>` : ''}
    ${p.melds.length ? `<span class="melds">${meldsHTML(p, 'var(--mw)', true)}</span>` : ''}
    ${p.declared ? `<span class="ting-badge" title="宣告聽牌後手牌鎖定">${p.declaredFirst ? '地聽' : '已聽牌'}</span>` : ''}
    ${p.guoShui ? `<span class="guo-badge" title="能胡沒胡：要打出一張不能胡的牌才可以再胡">過水中</span>` : ''}
    ${waits.length && !myTurn ? `<span class="waits">聽 ${waits.map((k) => tileEl(k)).join('')}</span>` : ''}
    <button class="auto-btn ${autoPlay ? 'on' : ''}" id="autoBtn" aria-pressed="${autoPlay}">${autoPlay ? '自動打牌中… 按這裡收回' : '🤖 自動打牌'}</button>
    <button class="emote-btn" id="emoteBtn">😊 表情</button>`;
  $('#emoteBtn').onclick = toggleEmotes;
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
    const legal = E.legalActions(s, 0);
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
    if (s.config.timeLimit) html = `<span class="timer" id="timer">${s.config.timeLimit}</span>` + html;
  }
  box.innerHTML = html;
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
  return new Set(E.legalActions(st(), 0).filter((a) => a.ting).map((a) => a.tile));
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
    if (!s.config.timeLimit && Date.now() - humanSince > 25000 && slowNagged !== humanKey) {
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
    const v = VOICE[e.seat] || 'f';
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
      case 'chi': pop(e.seat, '吃'); A.voice('chi_' + v); A.sfx('meld'); break;
      case 'pon': pop(e.seat, '碰'); A.voice('pon_' + v); A.sfx('meld'); break;
      case 'kong': pop(e.seat, '槓'); A.voice('kong_' + v); A.sfx('meld'); break;
      case 'tsumo':
        for (const w of e.seats) { pop(w, e.special === 'baxian' ? '八仙過海' : '自摸', 'huge'); A.voice('zimo_' + VOICE[w]); }
        A.sfx('win'); aiEmotes(e.seats, null); break;
      case 'ron':
        for (const w of e.seats) { pop(w, e.special === 'qiqiangyi' ? '七搶一' : '胡', 'huge'); A.voice('hu_' + VOICE[w]); }
        A.sfx('win'); aiEmotes(e.seats, e.loser); break;
      case 'exhausted': pop('center', '流局'); A.voice('draw_f'); A.sfx('draw-game'); break;
    }
  }
}
function aiEmotes(winners, loser) {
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
function openModal(html) { $('#modalBody').innerHTML = html; $('#modal').hidden = false; $('#modal .modal-box').scrollTop = 0; }
function closeModal() { $('#modal').hidden = true; $('#modalBody').innerHTML = ''; }
function rulesHTML() {
  return `<h2>台數表</h2><table class="rules-table"><tr><th>名稱</th><th>台數</th><th>說明</th></tr>${TAI_TABLE.map(([n, t, d]) => `<tr><td>${n}</td><td>${t}</td><td>${d}</td></tr>`).join('')}</table>
  <h2 style="margin-top:16px">規則</h2><ul class="rules-notes">${RULE_NOTES.map((x) => `<li>${x}</li>`).join('')}</ul>`;
}
function showRules(back) {
  openModal(rulesHTML() + `<div class="modal-btns"><button class="btn gold big" id="closeRules">關閉</button></div>`);
  $('#closeRules').onclick = () => (typeof back === 'function' ? back() : closeModal());
}
function showMenu() {
  const html = `<h2>選單</h2>
    <div class="toggle-row">聲音<button class="btn ${A.settings.muted ? '' : 'green'}" id="tMute">${A.settings.muted ? '關' : '開'}</button></div>
    <div class="toggle-row">打牌時唸出牌名<button class="btn ${A.settings.callTiles ? 'green' : ''}" id="tCall">${A.settings.callTiles ? '開' : '關'}</button></div>
    <div class="toggle-row">筒、條角落數字<button class="btn ${prefs.corner ? 'green' : ''}" id="tCorner">${prefs.corner ? '開' : '關'}</button></div>
    <div class="modal-btns"><button class="btn green big" id="mRules">台數表</button><button class="btn red big" id="mQuit">離開牌局</button></div>
    <div class="modal-btns"><button class="btn gold big" id="mClose">回到牌桌</button></div>`;
  openModal(html);
  $('#tMute').onclick = () => { A.settings.muted = !A.settings.muted; prefs.muted = A.settings.muted; savePrefs(); render(); showMenu(); };
  $('#tCall').onclick = () => { A.settings.callTiles = !A.settings.callTiles; prefs.callTiles = A.settings.callTiles; savePrefs(); showMenu(); };
  $('#tCorner').onclick = () => { prefs.corner = !prefs.corner; savePrefs(); render(); showMenu(); };
  $('#mRules').onclick = () => showRules(showMenu);
  $('#mQuit').onclick = () => {
    openModal(`<h2>要離開嗎？</h2><p class="res-who" style="text-align:center">這一場會先存起來，之後可以按「繼續上一場」。</p><div class="modal-btns"><button class="btn red big" id="qYes">離開</button><button class="btn gold big" id="qNo">繼續打</button></div>`);
    $('#qYes').onclick = goHome;
    $('#qNo').onclick = closeModal;
  };
  $('#mClose').onclick = closeModal;
}
$('#menuBtn').onclick = showMenu;
$('#muteBtn').onclick = () => { A.initAudio(); A.settings.muted = !A.settings.muted; prefs.muted = A.settings.muted; savePrefs(); render(); };
$('#rotateHint button').onclick = () => { prefs.hintDismissed = true; savePrefs(); render(); layout(); };

initSetup();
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
window.__mj = { get G() { return G; }, E, render, afterChange, showResult, fastForward };
