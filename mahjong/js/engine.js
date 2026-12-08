// 台灣十六張麻將 — 純邏輯引擎（無 DOM），可在瀏覽器與 Node（未來伺服器）執行。
// 狀態為純 JSON；所有隨機性來自 state.rng（種子決定），同樣種子＋同樣動作＝同樣結果。
// 牌種代碼 kind：0-8 萬、9-17 筒、18-26 條、27-30 東南西北、31-33 中發白、34-41 春夏秋冬梅蘭竹菊。

export const RULES = {
  base: 100,          // 底
  perTai: 50,         // 每台
  startChips: 5000,   // 起始籌碼（虛擬）
  deadWall: 16,       // 海底留牌 16 張（8 墩）不摸
  kongReserve: 1,     // 每槓一次海底多留一張
  noClaimLast: 3,     // 海底剩三張內不得吃、碰、槓別人的牌
  maxStreak: 9,       // 最多連九莊
  capToZero: true,    // 輸家只能付到 0（贏家只拿到實際付的），有人到 0 這場結束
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

// 和牌：五組（順子或刻子）＋一對。神來也不算嚦咕嚦咕（七對＋一刻），所以這裡也不算。
export function isWinningShape(counts, needSets) {
  return decompositions(counts, needSets).length > 0;
}

// ---------- 向聽數（AI 用；結構 needSets 組 + 1 對） ----------
// 每一門（萬/筒/條 9 種、字牌 7 種）的拆法：用數字編碼（每種牌 0–4 張 → 5 進位）當 Map 的鍵，
// 查表不用組字串、不用 slice，比原本的字串鍵快。內容和原本 suitOptions 遞迴計算完全一樣（用到才算、算過就記住）。
const suitMemo = new Map();
// 去掉被「完全比較好」的拆法（組、搭子、對子都不比較少，而且至少一項比較多）。輸入輸出都是壓成數字的拆法：組*1024 + 搭子*32 + 對子
function prunePacked(list) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const x = list[i], xm = x >> 10, xt = (x >> 5) & 31, xp = x & 31;
    let dominated = false;
    for (let j = 0; j < list.length; j++) {
      if (i === j) continue;
      const y = list[j], ym = y >> 10, yt = (y >> 5) & 31, yp = y & 31;
      if (ym >= xm && yt >= xt && yp >= xp && (ym > xm || yt > xt || yp > xp)) { dominated = true; break; }
    }
    if (!dominated) out.push(x);
  }
  return Int32Array.from(out);
}
const honorMemo = new Map();
const suitSub = new Map();
const ZERO_OPT = new Int32Array([0]);
const honorSub = new Map();
function suitOptions(counts, off, len, isHonorSuit) {
  const memo = isHonorSuit ? honorMemo : suitMemo;
  let key = 0;
  for (let i = 0; i < len; i++) key = key * 5 + counts[off + i];
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  // 動態規劃：從第 i 種牌開始、剩下的牌是什麼 → 後面可以拆出哪些 (組, 搭子, 對子)。
  // 每一步的選擇和原本的遞迴一模一樣，只是同一個狀態只算一次（原本會重複算幾十萬次）。
  const arr = counts.slice(off, off + len);
  const sub = isHonorSuit ? honorSub : suitSub;   // 跨呼叫共用：同一門的子狀態只算一次
  const n = len;
  function skip(a, i) { while (i < n && a[i] === 0) i++; return i; }
  function from(i, a) {
    i = skip(a, i);
    if (i >= n) return ZERO_OPT;
    let k = i * 1953125;   // 5^9，避免不同 i 的狀態撞號
    for (let j = i; j < n; j++) k = k * 5 + a[j];
    const hit = sub.get(k);
    if (hit !== undefined) return hit;
    const res = new Set();
    const add = (dm, dt, dp, ni, na) => {
      for (const v of from(ni, na)) {
        if (dp && (v & 31)) continue;   // 對子（雀頭）只能有一個：和原本 `if (!p)` 一樣
        res.add(v + dm * 1024 + dt * 32 + dp);
      }
    };
    const dec = (idxs) => { const c = a.slice(); for (const j of idxs) c[j]--; return c; };
    if (a[i] >= 3) add(1, 0, 0, i, dec([i, i, i]));                                   // 刻子
    if (!isHonorSuit && i + 2 < n && a[i + 1] && a[i + 2]) add(1, 0, 0, i, dec([i, i + 1, i + 2]));   // 順子
    if (a[i] >= 2) {
      add(0, 0, 1, i, dec([i, i]));                                                  // 對子當雀頭
      add(0, 1, 0, i, dec([i, i]));                                                  // 對子當搭子
    }
    if (!isHonorSuit && i + 1 < n && a[i + 1]) add(0, 1, 0, i, dec([i, i + 1]));      // 兩面／邊張搭子
    if (!isHonorSuit && i + 2 < n && a[i + 2]) add(0, 1, 0, i, dec([i, i + 2]));      // 嵌張搭子
    add(0, 0, 0, i + 1, dec([i]));                                                   // 丟掉這張，看下一種類
    const out = Int32Array.from(res);
    sub.set(k, out);
    return out;
  }
  const list = from(0, arr);
  // 去除被支配的選項
  const pruned = prunePacked(list);
  if (memo.size > 200000) memo.clear();
  memo.set(key, pruned);
  return pruned;
}


// 每一門拆法壓成一個數字：m * 64 + t * 8 + p（m ≤ 5、t ≤ 8、p ≤ 1），合併四門時不用一直拆陣列、不用建閉包。
const suitMemoP = new Map();
const honorMemoP = new Map();
export function shanten(counts, needSets) {
  let best = 2 * needSets + 1;
  const N = needSets;
  for (let pi = 0; pi < 4; pi++) {
    const memo = pi === 3 ? honorMemoP : suitMemoP;
    const off = pi * 9, len = pi === 3 ? 7 : 9;
    let key = 0;
    for (let i = 0; i < len; i++) key = key * 5 + counts[off + i];
    let opts = memo.get(key);
    if (opts === undefined) {
      opts = suitOptions(counts, off, len, pi === 3);
      if (memo.size > 200000) memo.clear();
      memo.set(key, opts);
    }
    if (pi === 0) { g0 = opts; continue; }
    if (pi === 1) {
      n2 = 0;
      for (let i = 0; i < g0.length; i++) for (let j = 0; j < opts.length; j++) {
        const x = g0[i], y = opts[j];
        if ((x & 31) && (y & 31)) continue;
        comb2[n2++] = x + y;
      }
      continue;
    }
    if (pi === 2) {
      n3 = 0;
      for (let i = 0; i < n2; i++) for (let j = 0; j < opts.length; j++) {
        const x = comb2[i], y = opts[j];
        if ((x & 31) && (y & 31)) continue;
        comb3[n3++] = x + y;
      }
      continue;
    }
    for (let i = 0; i < n3; i++) for (let j = 0; j < opts.length; j++) {
      const x = comb3[i], y = opts[j];
      if ((x & 31) && (y & 31)) continue;
      const z = x + y;
      const m = z >> 10, t = (z >> 5) & 31, p = z & 31;
      const mm = m < N ? m : N;
      let tt = t < N - mm ? t : N - mm;
      const s = 2 * N - 2 * mm - tt - p;
      if (s < best) best = s;
    }
  }
  return best; // -1 = 和牌
}
let g0 = new Int32Array(0);
const comb2 = new Int32Array(4096);
const comb3 = new Int32Array(65536);
let n2 = 0, n3 = 0;

// 聽哪些牌（結構上，不管剩幾張）
export function waitsOf(counts, needSets) {
  const w = [];
  for (let k = 0; k < 34; k++) {
    if (counts[k] >= 4) continue;
    counts[k]++;
    if (isWinningShape(counts, needSets)) w.push(k);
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
  return {
    hand: [], melds: [], flowers: [], discards: [], drawn: null, claimedFrom: 0,
    declared: false,      // 已宣告聽牌（手牌鎖定）
    declaredFirst: false, // 打第一張牌就宣告（地聽）
    diTingLost: false,    // 宣告後曾過水 → 不計地聽
    declaredWaits: null,
    guoShui: false,       // 過水：能胡不胡，要打出一張「不能胡的牌」才解除
    guoPon: [],           // 過水碰：這一巡放棄碰的牌，輪到自己之前不能再碰
    noTsumo: false,       // 明槓補牌（含其後補花再摸）不可自摸
    forbid: null,         // 吃碰後不得打出的牌
  };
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
    kongs: 0,                  // 每槓一次海底多留一張
    afterClaim: false,         // 剛吃／碰：這一手不能接著開槓
    lastDrawFromBack: false,   // 槓上開花判定（開槓或補花後從牌尾補的牌）
    lastDrawWasKong: false,
    haidi: false,              // 剛摸到最後一張可摸的牌
    peiPai: null,              // 配牌花胡：等輪到該家摸第一張牌才胡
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
  // 配牌花胡：起手就八花，或七花＋別家一花 → 等輪到自己摸第一張牌（手牌 17 張）才胡
  h.peiPai = findPeiPai(h.players);
  if (h.peiPai) ev(state, { type: 'flowerWait', seat: h.peiPai.seat, kind: h.peiPai.kind });
  if (h.peiPai && h.peiPai.seat === state.dealer) { resolvePeiPai(state); return; }  // 莊家起手就是 17 張，輪到他了
  h.turnStartedAt = state.seq;
}

export function findPeiPai(players) {
  for (let s = 0; s < 4; s++) {
    const n = players[s].flowers.length;
    if (n === 8) return { seat: s, kind: 'baxian', robbed: null };
    if (n === 7) {
      const o = players.findIndex((q, i) => i !== s && q.flowers.length === 1);
      if (o >= 0) return { seat: s, kind: 'qiqiangyi', robbed: o };
    }
  }
  return null;
}

function sortHands(h) {
  for (const p of h.players) p.hand.sort((a, b) => a - b);
}

// 海底要留的張數：16 張＋每槓一次多留一張
export function reserveOf(state) {
  const h = state.hand;
  return state.rules.deadWall + (h ? (h.kongs || 0) * (state.rules.kongReserve ?? 1) : 0);
}
export function wallRemaining(state) {
  const h = state.hand;
  return h ? h.back - h.front - reserveOf(state) : 0;
}

// 摸牌（front=true 一般摸牌；false 從牌尾補牌）。回傳 false 表示這一局已結束（流局或花胡）。
function drawTile(state, seat, fromBack) {
  const h = state.hand;
  const p = h.players[seat];
  for (;;) {
    if (h.back - h.front <= reserveOf(state)) {
      endDraw(state);
      return false;
    }
    const t = fromBack ? h.wall[--h.back] : h.wall[h.front++];
    h.haidi = h.back - h.front === reserveOf(state);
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
    ev(state, { type: 'draw', seat, tile: t, back: fromBack, remaining: wallRemaining(state) });
    return true;
  }
}

// 從牌尾補一張（花胡後補牌用；這時八張花都已出現，不會再補到花）。沒牌可補回傳 false。
function drawReplacement(state, seat) {
  const h = state.hand;
  const p = h.players[seat];
  while (h.back - h.front > reserveOf(state)) {
    const t = h.wall[--h.back];
    h.haidi = h.back - h.front === reserveOf(state);
    if (isFlower(t)) { p.flowers.push(t); ev(state, { type: 'flower', seat, tile: t }); continue; }
    p.hand.push(t);
    p.drawn = t;
    p.hand.sort((a, b) => a - b);
    h.lastDrawFromBack = true;
    ev(state, { type: 'draw', seat, tile: t, back: true, remaining: wallRemaining(state) });
    return true;
  }
  return false;
}

// 牌局中的八仙過海／七搶一（seat 剛摸到一張花）
function checkFlowerWin(state, seat) {
  const h = state.hand;
  const mine = h.players[seat].flowers.length;
  if (mine === 8) {
    // 八仙過海：補一張牌，若手牌也胡，手牌台數照算加上
    const replaced = drawReplacement(state, seat);
    settleFlowerWin(state, { seat, kind: 'baxian', robbed: null, replaced, mode: 'self' });
    return true;
  }
  if (mine === 7) {
    // 七搶一（2）：本家原有 6 花、別家 1 花，本家摸到第 8 支花 → 搶那一花並補牌
    const other = h.players.findIndex((q, i) => i !== seat && q.flowers.length === 1);
    if (other >= 0) {
      moveFlower(h, other, seat);
      const replaced = drawReplacement(state, seat);
      settleFlowerWin(state, { seat, kind: 'qiqiangyi', robbed: other, replaced, mode: 'self' });
      return true;
    }
  }
  if (mine === 1) {
    // 七搶一（1）：別家已有 7 花，本家摸到第 8 支花要補牌時被搶
    const x = h.players.findIndex((q, i) => i !== seat && q.flowers.length === 7);
    if (x >= 0) {
      moveFlower(h, seat, x);
      const replaced = drawReplacement(state, x);
      settleFlowerWin(state, { seat: x, kind: 'qiqiangyi', robbed: seat, replaced, mode: 'robbed' });
      return true;
    }
  }
  return false;
}

function moveFlower(h, from, to) {
  const f = h.players[from].flowers.pop();
  h.players[to].flowers.push(f);
}

// 配牌花胡：輪到該家摸第一張牌（手牌 17 張）時胡
function resolvePeiPai(state) {
  const h = state.hand;
  const pp = h.peiPai;
  h.peiPai = null;
  if (pp.kind === 'qiqiangyi') moveFlower(h, pp.robbed, pp.seat);
  settleFlowerWin(state, { seat: pp.seat, kind: pp.kind, robbed: pp.robbed, replaced: false, mode: 'self', initial: true });
}

// 輪到某家（摸完牌或吃碰之後）：檢查配牌花胡。回傳 true 表示這一局結束了。
function turnStart(state, seat) {
  const h = state.hand;
  h.players[seat].guoPon = [];
  if (h.peiPai && h.peiPai.seat === seat) { resolvePeiPai(state); return true; }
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
  return isWinningShape(c, needSetsOf(p));
}

// 打出 tile 之後是否聽牌（回傳聽的牌；沒聽回傳 null）
function tenpaiAfter(p, tile) {
  const c = countsOf(p.hand);
  c[tile]--;
  const ns = needSetsOf(p);
  if (shanten(c, ns) !== 0) return null;
  const w = waitsOf(c, ns);
  return w.length ? w : null;
}

const sameArr = (a, b) => a && b && a.length === b.length && a.every((x, i) => x === b[i]);

export function legalActions(state, seat) {
  const h = state.hand;
  const acts = [];
  if (!h) return acts;
  if (state.phase === 'discard' && h.turn === seat) {
    const p = h.players[seat];
    if (p.drawn !== null && !p.guoShui && !p.noTsumo && canWinWith(p, null)) acts.push({ type: 'tsumo', seat });
    const c = countsOf(p.hand);
    // 開槓：吃碰後不得接著開槓；牌牆要夠（槓了要多留一張，還要能補一張）
    if (!h.afterClaim && wallRemaining(state) >= 2) {
      for (let k = 0; k < 34; k++) {
        if (c[k] !== 4) continue;
        if (p.declared) {
          const c2 = c.slice(); c2[k] = 0;
          if (!sameArr(waitsOf(c2, needSetsOf(p) - 1), p.declaredWaits)) continue;
        }
        acts.push({ type: 'akong', seat, tile: k });
      }
      for (const m of p.melds) {
        if (m.type !== 'pon' || c[m.tiles[0]] === 0) continue;
        if (p.declared && m.tiles[0] !== p.drawn) continue;
        acts.push({ type: 'kkong', seat, tile: m.tiles[0] });
      }
    }
    if (p.declared && p.drawn !== null) {
      // 宣告聽牌後手牌鎖定：只能打出剛摸進來的牌
      acts.push({ type: 'discard', seat, tile: p.drawn });
    } else {
      let kinds = [...new Set(p.hand)];
      if (p.forbid && p.forbid.length) {
        const ok = kinds.filter((t) => !p.forbid.includes(t));
        if (ok.length) kinds = ok;
      }
      for (const t of kinds) acts.push({ type: 'discard', seat, tile: t });
      if (!p.declared) for (const t of kinds) if (tenpaiAfter(p, t)) acts.push({ type: 'discard', seat, tile: t, ting: true });
    }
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
  if (!p.guoShui && canWinWith(p, tile)) opts.push({ type: 'hu', tile });
  if (p.declared) return opts;                       // 宣告聽牌後只能胡
  const left = wallRemaining(state);
  if (left <= (state.rules.noClaimLast ?? 3)) return opts; // 海底剩三張內不得吃、碰、槓
  const c = countsOf(p.hand);
  const upper = (from + 1) % 4 === seat;             // 放牌的人是我的上家
  if (c[tile] >= 3 && left >= 2 && !upper) opts.push({ type: 'mkong', tile }); // 上家打的牌不得明槓
  if (c[tile] >= 2 && !(p.guoPon || []).includes(tile)) opts.push({ type: 'pon', tile });
  if (upper && tile < 27) {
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
    (a.type !== 'discard' || !!x.ting === !!a.ting) &&
    (a.type !== 'chi' || (a.use && x.use && x.use[0] === a.use[0] && x.use[1] === a.use[1])));
  if (!ok) throw new Error('illegal action ' + JSON.stringify(a) + ' phase=' + state.phase);
  const h = state.hand;
  // 過水：能胡（自摸或胡別人的牌）卻選了別的動作
  if (h && a.type !== 'tsumo' && a.type !== 'hu' && a.type !== 'next' && legal.some((x) => x.type === 'tsumo' || x.type === 'hu')) {
    const p = h.players[a.seat];
    p.guoShui = true;
    if (p.declared) p.diTingLost = true;
    ev(state, { type: 'guoShui', seat: a.seat });
  }
  // 過水碰：放棄碰，這一巡（輪到自己之前）不能再碰這張
  if (h && (a.type === 'pass' || a.type === 'chi') && state.phase === 'claim') {
    const pon = legal.find((x) => x.type === 'pon');
    if (pon) h.players[a.seat].guoPon.push(pon.tile);
  }
  switch (a.type) {
    case 'discard': return doDiscard(state, a.seat, a.tile, !!a.ting);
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

function doDiscard(state, seat, tile, ting) {
  const h = state.hand;
  const p = h.players[seat];
  if (ting) {
    p.declared = true;
    p.declaredFirst = p.discards.length === 0 && p.melds.length === 0;
    p.declaredWaits = tenpaiAfter(p, tile);
  }
  p.hand.splice(p.hand.indexOf(tile), 1);
  p.discards.push(tile);
  p.drawn = null;
  p.noTsumo = false;
  p.forbid = null;
  h.afterClaim = false;
  h.lastDiscard = { seat, tile };
  h.discardCount++;
  h.lastDrawFromBack = false;
  h.lastDrawWasKong = false;
  // 過水解除：打出一張「不能胡的牌」
  if (p.guoShui && !canWinWith(p, tile)) { p.guoShui = false; ev(state, { type: 'guoShuiEnd', seat }); }
  ev(state, { type: 'discard', seat, tile, ting: ting || undefined });
  if (ting) ev(state, { type: 'ting', seat, diTing: p.declaredFirst });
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
  if (drawTile(state, nxt, false)) {
    if (turnStart(state, nxt)) return;
    h.turnStartedAt = state.seq;
  }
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
    // 吃進的牌不得打出同張，也不得打出「絡」牌（例：45 吃 3，不能打 3 或 6）
    const lo = tiles[0], fb = [cl.tile];
    if (cl.tile === lo && lo % 9 <= 5) fb.push(lo + 3);
    if (cl.tile === lo + 2 && lo % 9 >= 1) fb.push(lo - 1);
    p.forbid = fb;
    ev(state, { type: 'chi', seat: r.seat, tile: cl.tile, tiles, from });
  } else if (r.type === 'pon') {
    for (let i = 0; i < 2; i++) p.hand.splice(p.hand.indexOf(cl.tile), 1);
    p.melds.push({ type: 'pon', tiles: [cl.tile, cl.tile, cl.tile], from, claimed: cl.tile });
    p.forbid = [cl.tile];   // 碰牌時不得打出同牌
    ev(state, { type: 'pon', seat: r.seat, tile: cl.tile, from });
  } else if (r.type === 'mkong') {
    for (let i = 0; i < 3; i++) p.hand.splice(p.hand.indexOf(cl.tile), 1);
    p.melds.push({ type: 'mkong', tiles: [cl.tile, cl.tile, cl.tile, cl.tile], from, claimed: cl.tile });
    h.kongs = (h.kongs || 0) + 1;
    ev(state, { type: 'kong', kind: 'mkong', seat: r.seat, tile: cl.tile, from });
    p.drawn = null;
    p.noTsumo = true;   // 明槓補牌不可自摸（補到花再摸也一樣）
    if (drawTile(state, r.seat, true)) {
      h.lastDrawWasKong = true;
      if (turnStart(state, r.seat)) return;
      h.turnStartedAt = state.seq;
    }
    return;
  }
  p.drawn = null;
  h.afterClaim = true;
  h.lastDrawWasKong = false;
  if (turnStart(state, r.seat)) return;
  h.turnStartedAt = state.seq;
}

function doAkong(state, seat, tile) {
  const h = state.hand;
  const p = h.players[seat];
  for (let i = 0; i < 4; i++) p.hand.splice(p.hand.indexOf(tile), 1);
  p.melds.push({ type: 'akong', tiles: [tile, tile, tile, tile] });
  p.drawn = null;
  h.kongs = (h.kongs || 0) + 1;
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
    if (!h.players[s].guoShui && canWinWith(h.players[s], tile)) options[s] = [{ type: 'hu', tile }];
  }
  ev(state, { type: 'kongAttempt', seat, tile });
  const p = h.players[seat];
  if (Object.keys(options).length) {
    h.claim = { kind: 'robkong', tile, from: seat, options, responses: {} };
    state.phase = 'robkong';
    // 先把牌從手上拿出
    p.hand.splice(p.hand.indexOf(tile), 1);
    p.pendingKkong = tile;
    return state;
  }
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
  h.kongs = (h.kongs || 0) + 1;
  ev(state, { type: 'kong', kind: 'kkong', seat, tile });
  if (drawTile(state, seat, true)) { h.lastDrawWasKong = true; h.turnStartedAt = state.seq; }
  return state;
}

// ---------- 計台 ----------
// 正花：東家 春、梅；南家 夏、蘭；西家 秋、菊；北家 冬、竹（神來也規則）
// 牌種 34-41 依序為 春夏秋冬梅蘭竹菊，所以竹對北(3)、菊對西(2)。
export const FLOWER_SEAT = [0, 1, 2, 3, 0, 1, 3, 2];
export function flowerSeatMatch(f, sw) {
  return FLOWER_SEAT[f - 34] === sw;
}
export function flowerItems(flowers, sw) {
  const items = [];
  const fl = [0, 1].map((g) => flowers.filter((f) => Math.floor((f - 34) / 4) === g));
  for (let g = 0; g < 2; g++) {
    if (fl[g].length === 4) items.push({ name: g === 0 ? '花槓（春夏秋冬）' : '花槓（梅蘭竹菊）', tai: 2 });
    else for (const f of fl[g].slice().sort((a, b) => FLOWER_SEAT[a - 34] - FLOWER_SEAT[b - 34])) if (flowerSeatMatch(f, sw)) items.push({ name: '正花（' + FLOWER_ZH[f - 34] + '）', tai: 1 });
  }
  return items;
}

// ctx: {hand(含和牌), melds, flowers, winTile, selfDraw, seatWind, roundWind, flags}
// flags: waits, tenhou, chiho, renho, declared, diTing, haidi, kongBloom, robKong,
//        noFlowerTai（花胡時花牌另計）, noZimoTai（七搶一(1)：視同放槍，不計自摸台）
export function scoreHand(ctx) {
  const items = [];
  const add = (name, tai) => items.push({ name, tai });
  const { melds, flowers, winTile, selfDraw, seatWind: sw, roundWind: rw, flags = {} } = ctx;
  const counts = countsOf(ctx.hand);
  const needSets = 5 - melds.length;
  const exposed = melds.filter((m) => m.type !== 'akong');
  const closed = exposed.length === 0;
  const allKinds = [...ctx.hand, ...melds.flatMap((m) => m.tiles)];
  const zimoTai = selfDraw && !flags.noZimoTai;

  if (flags.tenhou) { add('天胡', 24); add('自摸', 1); }
  else if (flags.chiho) add('地胡', 16);
  else if (flags.renho) add('人胡', 8);
  if (!flags.tenhou && !flags.chiho) {
    if (flags.diTing) {
      // 地聽不計門清及聽牌台數；自摸算不求人扣掉門清＝2 台
      add('地聽', 4);
      if (zimoTai) add('自摸（地聽）', 2);
    } else {
      if (flags.declared) add('宣告聽牌', 1);
      if (closed && zimoTai) add('不求人（門清自摸）', 3);
      else if (closed) add('門清', 1);
      else if (zimoTai) add('自摸', 1);
    }
  }

  // 花牌
  if (!flags.noFlowerTai) for (const it of flowerItems(flowers, sw)) items.push(it);

  // 一色
  const suits = new Set(allKinds.map(suitOf));
  const hasHonor = suits.has(3);
  const numSuits = [...suits].filter((s) => s < 3).length;
  const ziyise = !numSuits;
  if (ziyise) add('字一色', 8);
  else if (numSuits === 1 && hasHonor) add('混一色', 4);
  else if (numSuits === 1) add('清一色', 8);

  if (flags.haidi) add('海底撈月', 1);
  if (flags.kongBloom) add('槓上開花', 1);
  if (flags.robKong) add('搶槓', 1);

  const baseItems = items.slice();
  let best = null;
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
    if (pungs.length === 5 && !ziyise) a('碰碰胡', 4);   // 字一色不計碰碰胡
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
    else if (windP.length === 3 && windPair) {
      a('小四喜', 8);
      // 合圈序加 1、合開門序加 1（看刻子）
      if (windP.some((g) => g.k - 27 === rw)) a('小四喜合圈風（' + WIND_ZH[rw] + '）', 1);
      if (windP.some((g) => g.k - 27 === sw)) a('小四喜合門風（' + WIND_ZH[sw] + '）', 1);
    } else {
      for (const g of windP) {
        if (g.k - 27 === rw) a('圈風刻（' + WIND_ZH[rw] + '）', 1);
        if (g.k - 27 === sw) a('門風刻（' + WIND_ZH[sw] + '）', 1);
      }
    }
    // 平胡：無花、無字、五組順子、非自摸、非獨聽、和牌不在對子
    const allChow = groups.every((g) => g.t === 'chow');
    if (allChow && !hasHonor && flowers.length === 0 && !selfDraw && !single && d.pair !== winTile) a('平胡', 2);
    // 全求人：五組都吃碰明槓出來、別人放槍；半求人：同樣但自己摸到（都不計單釣）
    const quanqiu = exposed.length === 5 && !selfDraw;
    const banqiu = exposed.length === 5 && selfDraw;
    if (quanqiu) a('全求人', 2);
    if (banqiu) a('半求人', 1);
    // 獨聽（邊張、中洞、單吊）
    if (single && !quanqiu && !banqiu && !flags.tenhou) a('獨聽', 1);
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

// 一般胡牌的特殊條件
function winFlags(state, seat, selfDraw, loser, robKong) {
  const h = state.hand;
  const p = h.players[seat];
  const flags = {};
  if (selfDraw && seat === state.dealer && h.discardCount === 0 && p.melds.length === 0) flags.tenhou = true;
  // 地胡：閒家第一輪摸牌就自摸，不論別人吃碰與否
  else if (selfDraw && seat !== state.dealer && p.discards.length === 0 && p.melds.length === 0) flags.chiho = true;
  // 人胡：第一輪、之前沒人吃碰，放槍的人打出的是他這一局的第一張牌
  else if (!selfDraw && !robKong && loser != null && h.firstRound && h.players.every((q) => q.melds.length === 0) && h.players[loser].discards.length === 1) flags.renho = true;
  if (p.declared) {
    flags.declared = true;
    if (p.declaredFirst && !p.diTingLost && !flags.renho) flags.diTing = true;   // 人胡不計地聽
  }
  if (h.haidi && !robKong) flags.haidi = true;          // 海底撈月：胡最後一張（自摸或放槍）
  if (selfDraw && h.lastDrawFromBack && !flags.tenhou) flags.kongBloom = true; // 開槓或補花後補牌自摸
  if (robKong) flags.robKong = true;
  return flags;
}

function settleWin(state, winners, loser, selfDraw) {
  const h = state.hand;
  const payments = [0, 0, 0, 0];
  const out = [];
  for (const w of winners) {
    const p = h.players[w.seat];
    let winTile = null;
    const handTiles = p.hand.slice();
    if (!selfDraw) {
      winTile = h.claim.tile;
      handTiles.push(winTile);
    } else {
      winTile = p.drawn;
    }
    const sw = seatWind(state, w.seat);
    const flags = winFlags(state, w.seat, selfDraw, loser, w.robKong);
    const before = handTiles.slice();
    before.splice(before.indexOf(winTile), 1);
    flags.waits = waitsOf(countsOf(before), 5 - p.melds.length);
    const sc = scoreHand({ hand: handTiles, melds: p.melds, flowers: p.flowers, winTile, selfDraw, seatWind: sw, roundWind: state.roundWind, flags });
    const payers = selfDraw ? [0, 1, 2, 3].filter((s) => s !== w.seat) : [loser];
    const perPayer = [];
    for (const py of payers) {
      const di = dealerItems(state, w.seat, py);
      const tai = sc.total + di.reduce((s, x) => s + x.tai, 0);
      const amt = state.rules.base + state.rules.perTai * tai;
      payments[py] -= amt;
      payments[w.seat] += amt;
      perPayer.push({ seat: py, dealerItems: di, extraItems: [], tai, amount: amt });
    }
    out.push({ seat: w.seat, items: sc.items, tai: sc.total, perPayer, hand: handTiles.slice().sort((a, b) => a - b), melds: p.melds, flowers: p.flowers, winTile, special: null, blocked: w.blocked || [] });
  }
  return finishWin(state, { type: 'win', selfDraw, loser, winners: out, payments }, winners.map((w) => w.seat));
}

// 花胡（八仙過海／七搶一，含配牌花胡）
// mode: 'self'＝自己摸到花（或配牌輪到自己）；'robbed'＝七搶一(1)：搶別人剛摸到的第 8 支花，視同被搶者放槍
function settleFlowerWin(state, w) {
  const h = state.hand;
  const p = h.players[w.seat];
  const sw = seatWind(state, w.seat);
  const special = [{ name: w.kind === 'baxian' ? '八仙過海' : '七搶一', tai: 8 }];
  if (w.initial) special.push({ name: '配牌花胡', tai: 4 });
  const specialTai = special.reduce((s, x) => s + x.tai, 0);
  const handWin = p.hand.length % 3 === 2 && canWinWith(p, null);
  let hs = null;
  const winTile = handWin ? p.drawn : null;
  if (handWin) {
    const flags = winFlags(state, w.seat, true, null, false);
    if (!w.initial) { delete flags.tenhou; delete flags.chiho; }
    Object.assign(flags, { noFlowerTai: true, kongBloom: !w.initial && !!w.replaced, noZimoTai: w.mode === 'robbed' });
    const before = p.hand.slice();
    if (winTile != null) before.splice(before.indexOf(winTile), 1);
    flags.waits = winTile != null ? waitsOf(countsOf(before), 5 - p.melds.length) : [];
    hs = scoreHand({ hand: p.hand.slice(), melds: p.melds, flowers: p.flowers, winTile, selfDraw: true, seatWind: sw, roundWind: state.roundWind, flags });
  }
  const payments = [0, 0, 0, 0];
  const perPayer = [];
  const pay = (py, tai, extraItems, withBase = true) => {
    const di = dealerItems(state, w.seat, py);
    const total = tai + di.reduce((s, x) => s + x.tai, 0);
    const amt = (withBase ? state.rules.base : 0) + state.rules.perTai * total;
    payments[py] -= amt; payments[w.seat] += amt;
    perPayer.push({ seat: py, dealerItems: di, extraItems, tai: total, amount: amt });
  };
  let items, tai, selfDraw, loser;
  const handTai = hs ? hs.total : 0;
  if (w.kind === 'baxian') {
    // 三家付：八仙 8（＋配牌 4）＋手牌台數（手牌也胡的話）
    items = [...special, ...(hs ? hs.items : [])];
    tai = specialTai + handTai;
    for (let s = 0; s < 4; s++) if (s !== w.seat) pay(s, tai, []);
    selfDraw = true; loser = null;
  } else if (w.mode === 'robbed' || !hs) {
    // 七搶一(1)，或手牌沒胡：被搶花的人一人付（1 底）
    items = [...special, ...(hs ? hs.items : [])];
    tai = specialTai + handTai;
    pay(w.robbed, tai, []);
    selfDraw = false; loser = w.robbed;
  } else {
    // 七搶一(2)＋手牌也胡：視同自摸，三家付手牌台數（不含花）；被搶者另付七搶一，另兩家另付花牌台
    const ownFlowers = p.flowers.slice(0, -1);   // 最後一張是搶來的
    const fItems = flowerItems(ownFlowers, sw);
    const fTai = fItems.reduce((s, x) => s + x.tai, 0);
    items = hs.items.slice();
    tai = handTai;
    for (let s = 0; s < 4; s++) {
      if (s === w.seat) continue;
      if (s === w.robbed) pay(s, handTai + specialTai, special);
      else pay(s, handTai + fTai, fItems);
    }
    selfDraw = true; loser = w.robbed;
  }
  const out = [{ seat: w.seat, items, tai, perPayer, hand: p.hand.slice().sort((a, b) => a - b), melds: p.melds, flowers: p.flowers, winTile, special: w.kind, initial: !!w.initial, handWin, blocked: [] }];
  return finishWin(state, { type: 'win', selfDraw, loser, winners: out, payments }, [w.seat]);
}

// 付款人只能付到籌碼 0（神來也「其它重要事項」：贏家只能拿取輸家剩下的所有金額扣至零為止）。
// 自摸時每一家分開算：各自付 min(應付, 自己的籌碼)。
function capPayments(state, result) {
  const capped = [];
  for (const w of result.winners) {
    for (const pp of w.perPayer) {
      const have = Math.max(0, state.scores[pp.seat]);   // 這一局付款前的籌碼（result.payments 還沒加進 scores）
      const paid = Math.max(0, Math.min(pp.amount, have));
      pp.owed = pp.amount;
      pp.amount = paid;
      pp.capped = paid < pp.owed;
      pp.paidStart = have;   // 這一局付款前，付款人剩多少籌碼
      if (pp.capped) {
        const diff = pp.owed - paid;
        result.payments[pp.seat] += diff;
        result.payments[w.seat] -= diff;
        capped.push({ seat: pp.seat, winner: w.seat, owed: pp.owed, paid, remaining: have });
      }
    }
  }
  result.capped = capped;
  result.cappedTotal = capped.reduce((a, c) => a + (c.owed - c.paid), 0);
}

// 舊版存檔可能有負的籌碼：讀檔時拉回 0
export function fixNegativeScores(state) {
  let changed = false;
  for (let s = 0; s < 4; s++) if (state.scores[s] < 0) { state.scores[s] = 0; changed = true; }
  return changed;
}

// 存檔在結算畫面、而且有人已經輸光 → 這場其實已經結束
export function finalizeBustIfNeeded(state) {
  if (state.rules.capToZero === false) return false;
  if (state.phase !== 'handEnd' && state.phase !== 'gameEnd') return false;
  const bust = [0, 1, 2, 3].filter((x) => state.scores[x] <= 0);
  if (!bust.length) return false;
  if (state.result) state.result.bust = state.result.bust || bust;
  if (state.phase !== 'gameEnd') {
    state.phase = 'gameEnd';
    if (state.result) state.result.gameOver = true;
  }
  return true;
}

function finishWin(state, result, winnerSeats) {
  const h = state.hand;
  // 輸到 0 為止（神來也）：付款人的籌碼不夠時，只付到 0；贏家只拿到實際付的總額
  if (state.rules.capToZero !== false) capPayments(state, result);
  for (let s = 0; s < 4; s++) state.scores[s] += result.payments[s];
  state.phase = 'handEnd';
  state.result = result;
  if (h.claim) h.claim = null;
  const w0 = result.winners[0];
  ev(state, { type: result.selfDraw ? 'tsumo' : 'ron', seats: winnerSeats, loser: result.loser, tile: w0.winTile, special: w0.special });
  advanceDealer(state, winnerSeats.includes(state.dealer));
  return state;
}

function advanceDealer(state, dealerKeeps) {
  const prev = { dealer: state.dealer, roundWind: state.roundWind, streak: state.dealerStreak };
  state.result.handNo = state.handNo;
  state.result.prev = prev;
  state.result.scores = state.scores.slice();
  state.history.push({ handNo: state.handNo, roundWind: prev.roundWind, dealer: prev.dealer, type: state.result.type, winners: state.result.winners.map((w) => ({ seat: w.seat, tai: w.tai })), payments: state.result.payments.slice() });
  // 最多連九莊：已經連 9 次，再連就強制下莊
  if (dealerKeeps && state.dealerStreak >= (state.rules.maxStreak ?? 9)) {
    dealerKeeps = false;
    state.result.forcedPass = true;
  }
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
  // 有人籌碼輸光（0）→ 這場結束
  const bust = [0, 1, 2, 3].filter((x) => state.scores[x] <= 0);
  if (bust.length) {
    state.result.bust = bust;
    if (state.result.gameOver) state.result.gameOverByRounds = true;   // 本來就打完圈數
    if (state.phase !== 'gameEnd') { state.phase = 'gameEnd'; state.result.gameOver = true; }
    ev(state, { type: 'bust', seats: bust });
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
    dealerPasses: state.dealerPasses,
    roundWind: state.roundWind,
    handNo: state.handNo,
    seq: state.seq,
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
      declared: !!p.declared,               // 宣告聽牌是公開的
      diTing: !!(p.declared && p.declaredFirst),
      guoShui: i === seat ? !!p.guoShui : undefined,
      noTsumo: i === seat ? !!p.noTsumo : undefined,
      declaredWaits: i === seat && p.declaredWaits ? p.declaredWaits.slice() : undefined,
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
// 別人摸到的牌、別人暗槓的牌（牌局進行中）、別人「過水」都是不公開的
export function eventsFor(state, seat, sinceSeq = 0) {
  const ended = state.phase === 'handEnd' || state.phase === 'gameEnd';
  return state.events
    .filter((e) => e.seq > sinceSeq && !((e.type === 'guoShui' || e.type === 'guoShuiEnd') && e.seat !== seat))
    .map((e) => {
      if (e.type === 'draw' && e.seat !== seat) return { ...e, tile: null };
      if (e.type === 'kong' && e.kind === 'akong' && e.seat !== seat && !ended) return { ...e, tile: null };
      return e;
    });
}
