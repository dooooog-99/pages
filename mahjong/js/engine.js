// 台灣十六張麻將 — 純邏輯引擎（無 DOM），可在瀏覽器與 Node（未來伺服器）執行。
// 狀態為純 JSON；所有隨機性來自 state.rng（種子決定），同樣種子＋同樣動作＝同樣結果。
// 牌種代碼 kind：0-8 萬、9-17 筒、18-26 條、27-30 東南西北、31-33 中發白、34-41 春夏秋冬梅蘭竹菊。

export const RULES = {
  base: 100,          // 底
  perTai: 50,         // 每台
  startChips: 5000,   // 起始籌碼（虛擬）
  deadWall: 16,       // 海底留牌 16 張（8 墩）不摸
};

export const NUM_ZH = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
export const WIND_ZH = ['東', '南', '西', '北'];
export const FLOWER_ZH = ['春', '夏', '秋', '冬', '梅', '蘭', '竹', '菊'];

export function tileName(k) {
  if (k < 27) return NUM_ZH[k % 9] + ['萬', '筒', '條'][Math.floor(k / 9)];
  if (k < 31) return WIND_ZH[k - 27] + '風';
  if (k < 34) return ['紅中', '青發', '白板'][k - 31];
  return FLOWER_ZH[k - 34];
}
export const isHonor = (k) => k >= 27 && k < 34;
export const isFlower = (k) => k >= 34;
export const suitOf = (k) => (k < 27 ? Math.floor(k / 9) : 3);

// ---------- 亂數（mulberry32，可序列化） ----------
export function rngNext(state) {
  let t = (state.rng = (state.rng + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// ---------- 和牌結構分析 ----------
export function countsOf(tiles) {
  const c = new Array(34).fill(0);
  for (const t of tiles) if (t < 34) c[t]++;
  return c;
}

// 列出所有拆法：sets 為 {t:'chow'|'pung', k}，pair 為 kind。needSets 組 + 1 對。
export function decompositions(counts, needSets) {
  const res = [];
  const c = counts.slice();
  const sets = [];
  function rec(start, pair) {
    let i = start;
    while (i < 34 && c[i] === 0) i++;
    if (i === 34) {
      if (pair !== -1 && sets.length === needSets) res.push({ sets: sets.slice(), pair });
      return;
    }
    if (pair === -1 && c[i] >= 2) {
      c[i] -= 2; rec(i, i); c[i] += 2;
    }
    if (c[i] >= 3 && sets.length < needSets) {
      c[i] -= 3; sets.push({ t: 'pung', k: i }); rec(i, pair); sets.pop(); c[i] += 3;
    }
    if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0 && sets.length < needSets) {
      c[i]--; c[i + 1]--; c[i + 2]--; sets.push({ t: 'chow', k: i });
      rec(i, pair);
      sets.pop(); c[i]++; c[i + 1]++; c[i + 2]++;
    }
  }
  rec(0, -1);
  return res;
}

// 嚦咕嚦咕：七對＋一刻（門清 17 張）
export function isLiguLigu(counts) {
  let pairs = 0, trip = 0, total = 0;
  for (let i = 0; i < 34; i++) {
    const n = counts[i];
    total += n;
    if (n === 2) pairs++;
    else if (n === 3) trip++;
    else if (n === 4) pairs += 2;
    else if (n === 1) return false;
  }
  return total === 17 && pairs === 7 && trip === 1;
}

export function isWinningShape(counts, needSets, allowLigu) {
  if (allowLigu && isLiguLigu(counts)) return true;
  return decompositions(counts, needSets).length > 0;
}

// ---------- 向聽數（AI 用；結構 needSets 組 + 1 對） ----------
const suitMemo = new Map();
function suitOptions(arr, isHonorSuit) {
  const key = (isHonorSuit ? 'h' : 's') + arr.join('');
  const hit = suitMemo.get(key);
  if (hit) return hit;
  const out = new Map(); // "m,t,p" -> [m,t,p]
  const a = arr.slice();
  const n = a.length;
  function rec(i, m, t, p) {
    while (i < n && a[i] === 0) i++;
    if (i >= n) { out.set(m + ',' + t + ',' + p, [m, t, p]); return; }
    if (a[i] >= 3) { a[i] -= 3; rec(i, m + 1, t, p); a[i] += 3; }
    if (!isHonorSuit && i + 2 < n && a[i + 1] && a[i + 2]) { a[i]--; a[i + 1]--; a[i + 2]--; rec(i, m + 1, t, p); a[i]++; a[i + 1]++; a[i + 2]++; }
    if (a[i] >= 2) {
      if (!p) { a[i] -= 2; rec(i, m, t, 1); a[i] += 2; }
      a[i] -= 2; rec(i, m, t + 1, p); a[i] += 2;
    }
    if (!isHonorSuit && i + 1 < n && a[i + 1]) { a[i]--; a[i + 1]--; rec(i, m, t + 1, p); a[i]++; a[i + 1]++; }
    if (!isHonorSuit && i + 2 < n && a[i + 2]) { a[i]--; a[i + 2]--; rec(i, m, t + 1, p); a[i]++; a[i + 2]++; }
    a[i]--; rec(i + 1, m, t, p); a[i]++;
  }
  rec(0, 0, 0, 0);
  // 去除被支配的選項
  const list = [...out.values()];
  const pruned = list.filter((x) => !list.some((y) => y !== x && y[0] >= x[0] && y[1] >= x[1] && y[2] >= x[2] && (y[0] > x[0] || y[1] > x[1] || y[2] > x[2])));
  if (suitMemo.size > 200000) suitMemo.clear();
  suitMemo.set(key, pruned);
  return pruned;
}

export function shanten(counts, needSets) {
  const groups = [
    suitOptions(counts.slice(0, 9), false),
    suitOptions(counts.slice(9, 18), false),
    suitOptions(counts.slice(18, 27), false),
    suitOptions(counts.slice(27, 34), true),
  ];
  let best = 99;
  const N = needSets;
  function rec(g, m, t, p) {
    if (g === 4) {
      const tt = Math.min(t, N - Math.min(m, N));
      const mm = Math.min(m, N);
      const s = 2 * N - 2 * mm - tt - p;
      if (s < best) best = s;
      return;
    }
    for (const [om, ot, op] of groups[g]) {
      if (p && op) continue;
      rec(g + 1, m + om, t + ot, p | op);
    }
  }
  rec(0, 0, 0, 0);
  return best; // -1 = 和牌
}

// 聽哪些牌（結構上，不管剩幾張）
export function waitsOf(counts, needSets, allowLigu) {
  const w = [];
  for (let k = 0; k < 34; k++) {
    if (counts[k] >= 4) continue;
    counts[k]++;
    if (isWinningShape(counts, needSets, allowLigu)) w.push(k);
    counts[k]--;
  }
  return w;
}

// ---------- 遊戲建立 ----------
export function createGame(opts = {}) {
  const seed = (opts.seed ?? Math.floor(Math.random() * 2 ** 31)) >>> 0;
  const state = {
    v: 1,
    rules: { ...RULES, ...(opts.rules || {}) },
    config: {
      rounds: opts.rounds || 1, // 1=一圈 2=兩圈 4=一將
      timeLimit: opts.timeLimit || 0,
      names: opts.names || ['玩家', '電腦一', '電腦二', '電腦三'],
    },
    rng: seed,
    seed,
    scores: [0, 1, 2, 3].map(() => (opts.rules?.startChips ?? RULES.startChips)),
    dealer: 0,
    dealerStreak: 0,
    dealerPasses: 0,
    roundWind: 0,
    handNo: 0,
    seq: 0,
    events: [],
    history: [],
    phase: 'init',
    hand: null,
    result: null,
  };
  // 擲骰決定起莊
  state.dealer = Math.floor(rngNext(state) * 4);
  startHand(state);
  return state;
}

function ev(state, e) {
  e.seq = ++state.seq;
  state.events.push(e);
  if (state.events.length > 80) state.events.splice(0, state.events.length - 80);
}

export function seatWind(state, seat) {
  return (seat - state.dealer + 4) % 4;
}

function newPlayer() {
  return { hand: [], melds: [], flowers: [], discards: [], drawn: null, claimedFrom: 0 };
}

export function startHand(state) {
  const wall = [];
  for (let k = 0; k < 34; k++) for (let i = 0; i < 4; i++) wall.push(k);
  for (let k = 34; k < 42; k++) wall.push(k);
  for (let i = wall.length - 1; i > 0; i--) {
    const j = Math.floor(rngNext(state) * (i + 1));
    [wall[i], wall[j]] = [wall[j], wall[i]];
  }
  state.handNo++;
  state.result = null;
  const h = {
    wall,
    front: 0,
    back: wall.length,
    players: [0, 1, 2, 3].map(newPlayer),
    turn: state.dealer,
    claim: null,
    lastDiscard: null,
    firstRound: true,          // 尚無人吃碰槓且未過第一巡
    discardCount: 0,
    lastDrawFromBack: false,   // 槓上開花判定
    lastDrawWasKong: false,
    haidi: false,              // 剛摸到最後一張可摸的牌
    turnStartedAt: 0,
  };
  state.hand = h;
  state.phase = 'discard';
  ev(state, { type: 'handStart', dealer: state.dealer, roundWind: state.roundWind, streak: state.dealerStreak });
  // 發牌：每人 16 張，莊家第 17 張
  for (let r = 0; r < 16; r++) for (let s = 0; s < 4; s++) h.players[(state.dealer + s) % 4].hand.push(h.wall[h.front++]);
  h.players[state.dealer].hand.push(h.wall[h.front++]);
  h.players[state.dealer].drawn = h.players[state.dealer].hand[16];
  // 補花：由莊家開始依序
  let changed = true;
  while (changed) {
    changed = false;
    for (let s = 0; s < 4; s++) {
      const seat = (state.dealer + s) % 4;
      const p = h.players[seat];
      for (let i = 0; i < p.hand.length; i++) {
        if (isFlower(p.hand[i])) {
          const f = p.hand[i];
          p.flowers.push(f);
          const nt = h.wall[--h.back];
          p.hand[i] = nt;
          if (seat === state.dealer && p.drawn === f) p.drawn = nt;
          ev(state, { type: 'flower', seat, tile: f, initial: true });
          changed = true;
          i--;
        }
      }
    }
  }
  sortHands(h);
  for (let s = 0; s < 4; s++) if (checkFlowerWin(state, (state.dealer + s) % 4)) return;
  h.turnStartedAt = state.seq;
}

function sortHands(h) {
  for (const p of h.players) p.hand.sort((a, b) => a - b);
}

export function wallRemaining(state) {
  const h = state.hand;
  return h ? h.back - h.front - state.rules.deadWall : 0;
}

// 摸牌（front=true 一般摸牌；false 從牌尾補牌）。回傳 false 表示流局。
function drawTile(state, seat, fromBack) {
  const h = state.hand;
  const p = h.players[seat];
  for (;;) {
    if (h.back - h.front <= state.rules.deadWall) {
      endDraw(state);
      return false;
    }
    const t = fromBack ? h.wall[--h.back] : h.wall[h.front++];
    h.haidi = h.back - h.front === state.rules.deadWall;
    if (isFlower(t)) {
      p.flowers.push(t);
      ev(state, { type: 'flower', seat, tile: t });
      if (checkFlowerWin(state, seat)) return false;
      fromBack = true;
      continue;
    }
    p.hand.push(t);
    p.drawn = t;
    p.hand.sort((a, b) => a - b);
    h.lastDrawFromBack = fromBack;
    ev(state, { type: 'draw', seat, tile: seat === -1 ? null : t, back: fromBack, remaining: wallRemaining(state) });
    return true;
  }
}

// 八仙過海 / 七搶一
function checkFlowerWin(state, seat) {
  const h = state.hand;
  const mine = h.players[seat].flowers.length;
  if (mine === 8) {
    settleWin(state, [{ seat, special: 'baxian' }], null, true);
    return true;
  }
  if (mine === 7) {
    const other = h.players.findIndex((p, i) => i !== seat && p.flowers.length === 1);
    if (other >= 0) {
      settleWin(state, [{ seat, special: 'qiqiangyi' }], other, false);
      return true;
    }
  }
  return false;
}

function endDraw(state) {
  state.phase = 'handEnd';
  state.result = { type: 'draw', winners: [], payments: [0, 0, 0, 0] };
  ev(state, { type: 'exhausted' });
  advanceDealer(state, true);
}

// ---------- 合法動作 ----------
function needSetsOf(p) { return 5 - p.melds.length; }

function canWinWith(p, extraTile) {
  const c = countsOf(p.hand);
  if (extraTile != null) c[extraTile]++;
  return isWinningShape(c, needSetsOf(p), p.melds.length === 0);
}

export function legalActions(state, seat) {
  const h = state.hand;
  const acts = [];
  if (!h) return acts;
  if (state.phase === 'discard' && h.turn === seat) {
    const p = h.players[seat];
    if (p.drawn !== null && canWinWith(p, null)) acts.push({ type: 'tsumo', seat });
    const c = countsOf(p.hand);
    const enoughWall = h.back - h.front > state.rules.deadWall;
    if (enoughWall) {
      for (let k = 0; k < 34; k++) if (c[k] === 4) acts.push({ type: 'akong', seat, tile: k });
      for (const m of p.melds) if (m.type === 'pon' && c[m.tiles[0]] > 0) acts.push({ type: 'kkong', seat, tile: m.tiles[0] });
    }
    const seen = new Set();
    for (const t of p.hand) if (!seen.has(t)) { seen.add(t); acts.push({ type: 'discard', seat, tile: t }); }
  } else if ((state.phase === 'claim' || state.phase === 'robkong') && h.claim) {
    const opts = h.claim.options[seat];
    if (opts && h.claim.responses[seat] === undefined) {
      for (const o of opts) acts.push({ ...o, seat });
      acts.push({ type: 'pass', seat });
    }
  } else if (state.phase === 'handEnd' || state.phase === 'gameEnd') {
    if (state.phase === 'handEnd') acts.push({ type: 'next', seat });
  }
  return acts;
}

// 目前需要誰行動
export function pendingSeats(state) {
  const h = state.hand;
  if (state.phase === 'discard') return [h.turn];
  if (state.phase === 'claim' || state.phase === 'robkong') {
    return Object.keys(h.claim.options).map(Number).filter((s) => h.claim.responses[s] === undefined);
  }
  return [];
}

function claimOptionsFor(state, seat, tile, from) {
  const h = state.hand;
  const p = h.players[seat];
  const opts = [];
  if (canWinWith(p, tile)) opts.push({ type: 'hu', tile });
  const c = countsOf(p.hand);
  const enoughWall = h.back - h.front > state.rules.deadWall;
  if (c[tile] >= 3 && enoughWall) opts.push({ type: 'mkong', tile });
  if (c[tile] >= 2) opts.push({ type: 'pon', tile });
  if ((from + 1) % 4 === seat && tile < 27) {
    const r = tile % 9;
    const combos = [];
    if (r >= 2 && c[tile - 2] && c[tile - 1]) combos.push([tile - 2, tile - 1]);
    if (r >= 1 && r <= 7 && c[tile - 1] && c[tile + 1]) combos.push([tile - 1, tile + 1]);
    if (r <= 6 && c[tile + 1] && c[tile + 2]) combos.push([tile + 1, tile + 2]);
    for (const u of combos) opts.push({ type: 'chi', tile, use: u });
  }
  return opts;
}

// ---------- 套用動作 ----------
export function applyAction(state, a) {
  const legal = legalActions(state, a.seat);
  const ok = legal.find((x) => x.type === a.type && (x.tile === undefined || x.tile === a.tile) &&
    (a.type !== 'chi' || (a.use && x.use && x.use[0] === a.use[0] && x.use[1] === a.use[1])));
  if (!ok) throw new Error('illegal action ' + JSON.stringify(a) + ' phase=' + state.phase);
  const h = state.hand;
  switch (a.type) {
    case 'discard': return doDiscard(state, a.seat, a.tile);
    case 'tsumo': return settleWin(state, [{ seat: a.seat }], null, true);
    case 'akong': return doAkong(state, a.seat, a.tile);
    case 'kkong': return doKkong(state, a.seat, a.tile);
    case 'next': return nextHand(state);
    default: {
      h.claim.responses[a.seat] = ok.type === 'pass' ? { type: 'pass' } : { ...ok, seat: a.seat };
      if (pendingSeats(state).length === 0) resolveClaim(state);
      return state;
    }
  }
}

function doDiscard(state, seat, tile) {
  const h = state.hand;
  const p = h.players[seat];
  p.hand.splice(p.hand.indexOf(tile), 1);
  p.discards.push(tile);
  p.drawn = null;
  h.lastDiscard = { seat, tile };
  h.discardCount++;
  h.lastDrawFromBack = false;
  ev(state, { type: 'discard', seat, tile });
  const options = {};
  for (let s = 0; s < 4; s++) {
    if (s === seat) continue;
    const o = claimOptionsFor(state, s, tile, seat);
    if (o.length) options[s] = o;
  }
  if (Object.keys(options).length) {
    h.claim = { kind: 'discard', tile, from: seat, options, responses: {} };
    state.phase = 'claim';
  } else {
    proceedToNext(state, seat);
  }
  return state;
}

function proceedToNext(state, fromSeat) {
  const h = state.hand;
  h.claim = null;
  const nxt = (fromSeat + 1) % 4;
  if (h.firstRound && nxt === state.dealer) h.firstRound = false;
  h.turn = nxt;
  state.phase = 'discard';
  if (drawTile(state, nxt, false)) h.turnStartedAt = state.seq;
}

const PRIO = { hu: 3, mkong: 2, pon: 2, chi: 1 };

function resolveClaim(state) {
  const h = state.hand;
  const cl = h.claim;
  const resp = Object.entries(cl.responses).map(([s, r]) => ({ ...r, seat: Number(s) })).filter((r) => r.type !== 'pass');
  if (!resp.length) {
    if (cl.kind === 'robkong') return finishKkong(state, cl.from, cl.tile);
    return proceedToNext(state, cl.from);
  }
  // 依優先：胡 > 槓/碰 > 吃；同優先（一炮多響）取放槍者下家起最近者（截胡）
  const dist = (s) => (s - cl.from + 4) % 4;
  resp.sort((x, y) => PRIO[y.type] - PRIO[x.type] || dist(x.seat) - dist(y.seat));
  const r = resp[0];
  if (r.type === 'hu') {
    const others = resp.filter((x) => x.type === 'hu' && x.seat !== r.seat).map((x) => x.seat);
    return settleWin(state, [{ seat: r.seat, robKong: cl.kind === 'robkong', blocked: others }], cl.from, false);
  }
  const p = h.players[r.seat];
  const from = cl.from;
  h.players[from].discards.pop(); // 被吃碰槓的牌從河裡拿走
  h.firstRound = false;
  h.claim = null;
  h.turn = r.seat;
  state.phase = 'discard';
  if (r.type === 'chi') {
    for (const u of r.use) p.hand.splice(p.hand.indexOf(u), 1);
    const tiles = [cl.tile, ...r.use].sort((a, b) => a - b);
    p.melds.push({ type: 'chi', tiles, from, claimed: cl.tile });
    ev(state, { type: 'chi', seat: r.seat, tile: cl.tile, tiles, from });
  } else if (r.type === 'pon') {
    for (let i = 0; i < 2; i++) p.hand.splice(p.hand.indexOf(cl.tile), 1);
    p.melds.push({ type: 'pon', tiles: [cl.tile, cl.tile, cl.tile], from, claimed: cl.tile });
    ev(state, { type: 'pon', seat: r.seat, tile: cl.tile, from });
  } else if (r.type === 'mkong') {
    for (let i = 0; i < 3; i++) p.hand.splice(p.hand.indexOf(cl.tile), 1);
    p.melds.push({ type: 'mkong', tiles: [cl.tile, cl.tile, cl.tile, cl.tile], from, claimed: cl.tile });
    ev(state, { type: 'kong', kind: 'mkong', seat: r.seat, tile: cl.tile, from });
    p.drawn = null;
    if (drawTile(state, r.seat, true)) { h.lastDrawWasKong = true; h.turnStartedAt = state.seq; }
    return;
  }
  p.drawn = null;
  h.lastDrawWasKong = false;
  h.turnStartedAt = state.seq;
}

function doAkong(state, seat, tile) {
  const h = state.hand;
  const p = h.players[seat];
  for (let i = 0; i < 4; i++) p.hand.splice(p.hand.indexOf(tile), 1);
  p.melds.push({ type: 'akong', tiles: [tile, tile, tile, tile] });
  p.drawn = null;
  ev(state, { type: 'kong', kind: 'akong', seat, tile });
  if (drawTile(state, seat, true)) { h.lastDrawWasKong = true; h.turnStartedAt = state.seq; }
  return state;
}

function doKkong(state, seat, tile) {
  const h = state.hand;
  // 搶槓：其他人可胡這張
  const options = {};
  for (let s = 0; s < 4; s++) {
    if (s === seat) continue;
    if (canWinWith(h.players[s], tile)) options[s] = [{ type: 'hu', tile }];
  }
  ev(state, { type: 'kongAttempt', seat, tile });
  if (Object.keys(options).length) {
    h.claim = { kind: 'robkong', tile, from: seat, options, responses: {} };
    state.phase = 'robkong';
    // 先把牌從手上拿出
    const p = h.players[seat];
    p.hand.splice(p.hand.indexOf(tile), 1);
    p.pendingKkong = tile;
    return state;
  }
  const p = h.players[seat];
  p.hand.splice(p.hand.indexOf(tile), 1);
  return finishKkong(state, seat, tile);
}

function finishKkong(state, seat, tile) {
  const h = state.hand;
  const p = h.players[seat];
  delete p.pendingKkong;
  h.claim = null;
  state.phase = 'discard';
  h.turn = seat;
  const m = p.melds.find((x) => x.type === 'pon' && x.tiles[0] === tile);
  m.type = 'kkong';
  m.tiles.push(tile);
  p.drawn = null;
  ev(state, { type: 'kong', kind: 'kkong', seat, tile });
  if (drawTile(state, seat, true)) { h.lastDrawWasKong = true; h.turnStartedAt = state.seq; }
  return state;
}

// ---------- 計台 ----------
export function flowerSeatMatch(f, sw) {
  // 春夏秋冬 / 梅蘭竹菊 依序對應 東南西北
  return (f - 34) % 4 === sw;
}

// ctx: {hand(含和牌), melds, flowers, winTile, selfDraw, seatWind, roundWind, flags}
export function scoreHand(ctx) {
  const items = [];
  const add = (name, tai) => items.push({ name, tai });
  const { melds, flowers, winTile, selfDraw, seatWind: sw, roundWind: rw, flags = {} } = ctx;
  const counts = countsOf(ctx.hand);
  const needSets = 5 - melds.length;
  const exposed = melds.filter((m) => m.type !== 'akong');
  const closed = exposed.length === 0;
  const allKinds = [...ctx.hand, ...melds.flatMap((m) => m.tiles)];

  if (flags.special === 'baxian') { add('八仙過海', 8); return finalize(items); }
  if (flags.special === 'qiqiangyi') { add('七搶一', 8); return finalize(items); }

  // 門清 / 自摸 / 不求人
  if (flags.tenhou) add('天胡', 16);
  else if (flags.chiho) add('地胡', 16);
  else if (flags.renho) add('人胡', 8);
  if (!flags.tenhou && !flags.chiho) {
    if (closed && selfDraw) add('不求人（門清自摸）', 3);
    else if (closed) add('門清', 1);
    else if (selfDraw) add('自摸', 1);
  }

  // 花牌
  const fl = [0, 1].map((g) => flowers.filter((f) => Math.floor((f - 34) / 4) === g));
  for (let g = 0; g < 2; g++) {
    if (fl[g].length === 4) add(g === 0 ? '花槓（春夏秋冬）' : '花槓（梅蘭竹菊）', 2);
    else for (const f of fl[g]) if (flowerSeatMatch(f, sw)) add('正花（' + FLOWER_ZH[f - 34] + '）', 1);
  }

  // 一色
  const suits = new Set(allKinds.map(suitOf));
  const hasHonor = suits.has(3);
  const numSuits = [...suits].filter((s) => s < 3).length;
  if (!numSuits) add('字一色', 16);
  else if (numSuits === 1 && hasHonor) add('混一色', 4);
  else if (numSuits === 1) add('清一色', 8);

  if (flags.haidi) add('海底撈月', 1);
  if (flags.hedi) add('河底撈魚', 1);
  if (flags.kongBloom) add('槓上開花', 1);
  if (flags.robKong) add('搶槓', 1);

  const baseItems = items.slice();
  // 嚦咕嚦咕
  let best = null;
  if (melds.length === 0 && isLiguLigu(counts)) {
    best = finalize([...baseItems, { name: '嚦咕嚦咕', tai: 8 }]);
  }
  const waits = flags.waits || [];
  const single = waits.length === 1;
  for (const d of decompositions(counts, needSets)) {
    const it = baseItems.slice();
    const a = (name, tai) => it.push({ name, tai });
    // 組合：meld 視為組
    const groups = [
      ...melds.map((m) => ({ t: m.type === 'chi' ? 'chow' : 'pung', k: m.tiles[0], concealed: m.type === 'akong', kong: m.type.includes('kong') })),
      ...d.sets.map((s) => ({ ...s, concealed: true })),
    ];
    // 放槍時，和牌那張若只能補進刻子，該刻子不算暗刻
    if (!selfDraw) {
      const inChowOrPair = d.pair === winTile || d.sets.some((s) => s.t === 'chow' && winTile >= s.k && winTile <= s.k + 2);
      if (!inChowOrPair) {
        const g = groups.find((x) => x.t === 'pung' && x.k === winTile && x.concealed && !x.kong);
        if (g) g.concealed = false;
      }
    }
    const pungs = groups.filter((g) => g.t === 'pung');
    if (pungs.length === 5) a('碰碰胡', 4);
    const anke = pungs.filter((g) => g.concealed).length;
    if (anke >= 5) a('五暗刻', 8); else if (anke === 4) a('四暗刻', 5); else if (anke === 3) a('三暗刻', 2);
    // 三元
    const dragonP = pungs.filter((g) => g.k >= 31).length;
    const dragonPair = d.pair >= 31;
    if (dragonP === 3) a('大三元', 8);
    else if (dragonP === 2 && dragonPair) a('小三元', 4);
    else for (const g of pungs) if (g.k >= 31) a(['紅中', '青發', '白板'][g.k - 31] + '刻', 1);
    // 風
    const windP = pungs.filter((g) => g.k >= 27 && g.k <= 30);
    const windPair = d.pair >= 27 && d.pair <= 30;
    if (windP.length === 4) a('大四喜', 16);
    else if (windP.length === 3 && windPair) a('小四喜', 8);
    else {
      for (const g of windP) {
        if (g.k - 27 === rw) a('圈風刻（' + WIND_ZH[rw] + '）', 1);
        if (g.k - 27 === sw) a('門風刻（' + WIND_ZH[sw] + '）', 1);
      }
    }
    // 平胡：無花、無字、五組順子、非自摸、非獨聽、和牌不在對子
    const allChow = groups.every((g) => g.t === 'chow');
    if (allChow && !hasHonor && flowers.length === 0 && !selfDraw && !single && d.pair !== winTile) a('平胡', 2);
    // 全求人：五組都是明的、放槍單吊
    const quanqiu = exposed.length === 5 && !selfDraw;
    if (quanqiu) a('全求人', 2);
    // 獨聽（邊張、中洞、單吊）
    if (single && !quanqiu && !flags.tenhou) a('獨聽', 1);
    const f = finalize(it);
    if (!best || f.total > best.total) best = f;
  }
  return best;
}

function finalize(items) {
  return { items, total: items.reduce((s, x) => s + x.tai, 0) };
}

// 莊家相關台數（依付款人）
export function dealerItems(state, winner, payer) {
  const n = state.dealerStreak;
  const items = [];
  if (winner === state.dealer || payer === state.dealer) {
    items.push({ name: '莊家', tai: 1 });
    if (n > 0) items.push({ name: `連${n}拉${n}`, tai: 2 * n });
  }
  return items;
}

function settleWin(state, winners, loser, selfDraw) {
  const h = state.hand;
  const payments = [0, 0, 0, 0];
  const out = [];
  for (const w of winners) {
    const p = h.players[w.seat];
    let winTile = null;
    let handTiles = p.hand.slice();
    if (!selfDraw && !w.special) {
      winTile = h.claim.tile;
      handTiles.push(winTile);
    } else if (selfDraw && !w.special) {
      winTile = p.drawn;
    }
    const sw = seatWind(state, w.seat);
    const flags = { special: w.special };
    if (!w.special) {
      const before = handTiles.slice();
      before.splice(before.indexOf(winTile), 1);
      flags.waits = waitsOf(countsOf(before), 5 - p.melds.length, p.melds.length === 0);
      const noClaimsYet = h.firstRound && h.players.every((q) => q.melds.length === 0);
      if (selfDraw && w.seat === state.dealer && h.discardCount === 0 && noClaimsYet) flags.tenhou = true;
      else if (selfDraw && noClaimsYet && p.discards.length === 0) flags.chiho = true;
      else if (!selfDraw && noClaimsYet && p.discards.length === 0 && h.discardCount === 1) flags.renho = true;
      if (selfDraw && h.haidi) flags.haidi = true;
      if (!selfDraw && h.haidi && !w.robKong) flags.hedi = true;
      if (selfDraw && h.lastDrawWasKong && h.lastDrawFromBack) flags.kongBloom = true;
      if (w.robKong) flags.robKong = true;
    }
    const sc = scoreHand({ hand: handTiles, melds: p.melds, flowers: p.flowers, winTile, selfDraw, seatWind: sw, roundWind: state.roundWind, flags });
    const payers = selfDraw ? [0, 1, 2, 3].filter((s) => s !== w.seat) : [loser];
    const perPayer = [];
    for (const py of payers) {
      const di = dealerItems(state, w.seat, py);
      const tai = sc.total + di.reduce((s, x) => s + x.tai, 0);
      const amt = state.rules.base + state.rules.perTai * tai;
      payments[py] -= amt;
      payments[w.seat] += amt;
      perPayer.push({ seat: py, dealerItems: di, tai, amount: amt });
    }
    out.push({ seat: w.seat, items: sc.items, tai: sc.total, perPayer, hand: handTiles.slice().sort((a, b) => a - b), melds: p.melds, flowers: p.flowers, winTile, special: w.special || null, blocked: w.blocked || [] });
  }
  for (let s = 0; s < 4; s++) state.scores[s] += payments[s];
  state.phase = 'handEnd';
  state.result = { type: 'win', selfDraw, loser, winners: out, payments };
  if (h.claim) h.claim = null;
  ev(state, { type: selfDraw ? 'tsumo' : 'ron', seats: out.map((x) => x.seat), loser, tile: out[0].winTile, special: out[0].special });
  advanceDealer(state, winners.some((w) => w.seat === state.dealer));
  return state;
}

function advanceDealer(state, dealerKeeps) {
  const prev = { dealer: state.dealer, roundWind: state.roundWind, streak: state.dealerStreak };
  state.result.handNo = state.handNo;
  state.result.prev = prev;
  state.result.scores = state.scores.slice();
  state.history.push({ handNo: state.handNo, roundWind: prev.roundWind, dealer: prev.dealer, type: state.result.type, winners: state.result.winners.map((w) => ({ seat: w.seat, tai: w.tai })), payments: state.result.payments.slice() });
  if (dealerKeeps) {
    state.dealerStreak++;
  } else {
    state.dealerStreak = 0;
    state.dealer = (state.dealer + 1) % 4;
    state.dealerPasses++;
    state.roundWind = Math.floor(state.dealerPasses / 4) % 4;
  }
  if (state.dealerPasses >= 4 * state.config.rounds) {
    state.phase = 'gameEnd';
    state.result.gameOver = true;
    ev(state, { type: 'gameEnd' });
  }
}

function nextHand(state) {
  startHand(state);
  return state;
}

// ---------- 視角（只露出該座位能看到的資訊） ----------
export function getView(state, seat) {
  const h = state.hand;
  const v = {
    seat,
    phase: state.phase,
    rules: state.rules,
    config: state.config,
    scores: state.scores.slice(),
    dealer: state.dealer,
    dealerStreak: state.dealerStreak,
    roundWind: state.roundWind,
    handNo: state.handNo,
    result: state.result,
    remaining: wallRemaining(state),
    turn: h.turn,
    lastDiscard: h.lastDiscard,
    discardCount: h.discardCount,
    players: h.players.map((p, i) => ({
      hand: i === seat || state.phase === 'handEnd' || state.phase === 'gameEnd' ? p.hand.slice() : null,
      handCount: p.hand.length,
      drawn: i === seat ? p.drawn : null,
      melds: p.melds.map((m) => (m.type === 'akong' && i !== seat && state.phase !== 'handEnd' && state.phase !== 'gameEnd' ? { type: 'akong', tiles: [-1, -1, -1, -1] } : { ...m, tiles: m.tiles.slice() })),
      flowers: p.flowers.slice(),
      discards: p.discards.slice(),
    })),
    claim: h.claim ? { kind: h.claim.kind, tile: h.claim.tile, from: h.claim.from, myOptions: h.claim.options[seat] || null, responded: h.claim.responses[seat] !== undefined } : null,
  };
  return v;
}

// 由視角算出「該座位看得到的牌」張數（AI 記牌用）
export function visibleCounts(view) {
  const c = new Array(34).fill(0);
  const me = view.players[view.seat];
  for (const t of me.hand || []) c[t]++;
  for (const p of view.players) {
    for (const t of p.discards) c[t]++;
    for (const m of p.melds) for (const t of m.tiles) if (t >= 0) c[t]++;
  }
  return c;
}

export function cloneState(s) {
  return JSON.parse(JSON.stringify(s));
}

// 事件也要依座位遮蔽（未來伺服器用）
export function eventsFor(state, seat, sinceSeq = 0) {
  return state.events.filter((e) => e.seq > sinceSeq).map((e) => (e.type === 'draw' && e.seat !== seat ? { ...e, tile: null } : e));
}
