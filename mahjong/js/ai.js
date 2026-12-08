// 電腦玩家：只拿 getView() 的視角（看不到別人的手牌與牌牆）。
import { countsOf, shanten, visibleCounts, isHonor, suitOf, waitsOf, seatWind as _sw } from './engine.js?v=4';

const rand = (rng) => (rng ? rng() : Math.random());

function needSets(view) { return 5 - view.players[view.seat].melds.length; }

// 有效進張：remaining 為每種牌還剩幾張「沒看到」
function ukeire(counts, ns, remaining) {
  const base = shanten(counts, ns);
  let n = 0;
  for (let k = 0; k < 34; k++) {
    if (remaining[k] <= 0) continue;
    counts[k]++;
    if (shanten(counts, ns) < base) n += remaining[k];
    counts[k]--;
  }
  return n;
}

function valueTiles(view) {
  const sw = (view.seat - view.dealer + 4) % 4;
  return new Set([31, 32, 33, 27 + sw, 27 + view.roundWind]);
}

// 對手是否可能聽牌
function threats(view) {
  const out = [];
  for (let s = 0; s < 4; s++) {
    if (s === view.seat) continue;
    const p = view.players[s];
    const open = p.melds.filter((m) => m.type !== 'akong').length;
    let level = 0;
    if (open >= 4) level = 1;
    else if (open >= 3) level = 0.8;
    else if (open >= 2 && p.discards.length >= 7) level = 0.6;
    else if (p.discards.length >= 11) level = 0.45;
    if (view.remaining < 20) level = Math.max(level, 0.5);
    if (level > 0) out.push({ seat: s, level });
  }
  return out;
}

function danger(view, k, vis, th) {
  let d = 0;
  for (const t of th) {
    const p = view.players[t.seat];
    let x;
    if (p.discards.includes(k)) x = 0.15; // 對手自己打過的牌，較少聽
    else if (isHonor(k)) x = vis[k] >= 3 ? 0.05 : vis[k] === 2 ? 0.3 : 0.6;
    else {
      const r = k % 9;
      x = r === 0 || r === 8 ? 0.55 : r === 1 || r === 7 ? 0.75 : 1;
      // 筋：對手打過 k±3 視為稍安全
      if ((r >= 3 && p.discards.includes(k - 3)) || (r <= 5 && p.discards.includes(k + 3))) x *= 0.6;
      if (vis[k] >= 3) x *= 0.5;
    }
    d += x * t.level;
  }
  return d;
}

export function chooseDiscard(view, level, rng, allowed) {
  const me = view.players[view.seat];
  const hand = me.hand;
  const ns = needSets(view);
  const counts = countsOf(hand);
  let kinds = [...new Set(hand)];
  if (allowed && allowed.length) kinds = kinds.filter((k) => allowed.includes(k));   // 吃碰後不能打同張等限制
  if (level === 'easy') {
    // 大致合法亂打：七成挑孤張，其餘依向聽
    if (rand(rng) < 0.45) {
      const lonely = kinds.filter((k) => counts[k] === 1 && (isHonor(k) || !hand.some((t) => t !== k && suitOf(t) === suitOf(k) && Math.abs(t - k) <= 2)));
      const pool = lonely.length ? lonely : kinds;
      return pool[Math.floor(rand(rng) * pool.length)];
    }
  }
  const vis = visibleCounts(view);
  const remaining = vis.map((v) => 4 - v);
  const vt = valueTiles(view);
  const scored = [];
  for (const k of kinds) {
    counts[k]--;
    const sh = shanten(counts, ns);
    scored.push({ k, sh, uk: 0, d: 0 });
    counts[k]++;
  }
  const minSh = Math.min(...scored.map((x) => x.sh));
  for (const x of scored) {
    if (x.sh > minSh + (level === 'hard' ? 1 : 0)) continue;
    counts[x.k]--;
    x.uk = level === 'normal' ? ukeire(counts, ns, new Array(34).fill(4).map((v, i) => v - counts[i])) : ukeire(counts, ns, remaining);
    counts[x.k]++;
  }
  // 一色傾向（困難）
  let flushSuit = -1;
  if (level === 'hard') {
    const all = [...hand, ...me.melds.flatMap((m) => m.tiles)];
    const bySuit = [0, 1, 2].map((s) => all.filter((t) => suitOf(t) === s).length);
    const honors = all.filter(isHonor).length;
    const top = bySuit.indexOf(Math.max(...bySuit));
    const offOpen = me.melds.some((m) => suitOf(m.tiles[0]) < 3 && suitOf(m.tiles[0]) !== top);
    if (!offOpen && bySuit[top] + honors >= 14) flushSuit = top;
  }
  const th = level === 'hard' ? threats(view) : [];
  const defend = th.length && ((minSh >= 2 && th.some((t) => t.level >= 0.6)) || (minSh >= 1 && th.some((t) => t.level >= 0.8)));
  let best = null;
  for (const x of scored) {
    let score = -x.sh * 1000 + x.uk * 10;
    if (level !== 'easy') {
      // 保留役牌對子、優先丟孤立字牌
      if (vt.has(x.k) && counts[x.k] >= 2) score -= 60;
      if (isHonor(x.k) && counts[x.k] === 1 && !vt.has(x.k)) score += 8;
      if (!isHonor(x.k) && (x.k % 9 === 0 || x.k % 9 === 8)) score += 3;
    }
    if (level === 'hard') {
      if (flushSuit >= 0 && suitOf(x.k) !== flushSuit && !isHonor(x.k)) score += 120;
      if (vt.has(x.k) && counts[x.k] === 1 && remaining[x.k] >= 2 && minSh >= 3) score -= 5;
      if (th.length) {
        x.d = danger(view, x.k, vis, th);
        score -= x.d * (defend ? 1500 : 60);
      }
    }
    if (level === 'easy') score += rand(rng) * 400;
    else score += rand(rng) * 2;
    if (!best || score > best.score) best = { k: x.k, score };
  }
  return best.k;
}

// ---------- 強度 1–10（自動難度用）----------
// 每一次決策依強度混合三種策略：[簡單, 普通, 困難] 的機率。5＝純普通。
export const STRENGTH_MIX = {
  1: [1, 0, 0], 2: [0.8, 0.2, 0], 3: [0.5, 0.5, 0], 4: [0.2, 0.8, 0], 5: [0, 1, 0],
  6: [0, 0.7, 0.3], 7: [0, 0.4, 0.6], 8: [0, 0.2, 0.8], 9: [0, 0.1, 0.9], 10: [0, 0, 1],
};
export function policyForStrength(strength, rng) {
  const s = Math.max(1, Math.min(10, Math.round(strength)));
  const mix = STRENGTH_MIX[s];
  const r = rand(rng);
  return r < mix[0] ? 'easy' : r < mix[0] + mix[1] ? 'normal' : 'hard';
}

// 回傳要執行的動作（discard 階段或 claim 階段）。level：'easy' | 'normal' | 'hard' | 1–10 的數字
export function decide(view, legal, level = 'normal', rng) {
  if (typeof level === 'number') level = policyForStrength(level, rng);
  const me = view.players[view.seat];
  const ns = needSets(view);
  const byType = (t) => legal.filter((a) => a.type === t);
  if (byType('tsumo').length) return byType('tsumo')[0];
  if (byType('hu').length) return byType('hu')[0];
  if (view.phase === 'discard') {
    const discards = byType('discard').filter((a) => !a.ting);
    if (me.declared) {
      // 宣告聽牌後：能補槓就補槓（神來也會自動補槓），否則打出剛摸的牌
      const k = byType('kkong')[0] || byType('akong')[0];
      return k || discards[0];
    }
    const counts = countsOf(me.hand);
    const base = (() => { let b = 99; for (const k of new Set(me.hand)) { counts[k]--; b = Math.min(b, shanten(counts, ns)); counts[k]++; } return b; })();
    for (const a of [...byType('akong'), ...byType('kkong')]) {
      if (level === 'easy' && rand(rng) < 0.5) continue;
      const c = counts.slice();
      if (a.type === 'akong') c[a.tile] -= 4; else c[a.tile] -= 1;
      const ns2 = a.type === 'akong' ? ns - 1 : ns;
      // 槓後補一張，向聽不變差就槓
      let after = 99;
      if (a.type === 'akong') after = shanten(c, ns2) - 0; else after = shanten(c, ns2);
      if (after <= base) return a;
    }
    const allowed = [...new Set(discards.map((a) => a.tile))];
    const tile = chooseDiscard(view, level, rng, allowed);
    const ting = byType('discard').find((a) => a.ting && a.tile === tile);
    if (ting && shouldDeclare(view, tile, level, rng)) return ting;
    return { type: 'discard', seat: view.seat, tile };
  }
  // 吃碰槓判斷
  const claimOpts = legal.filter((a) => a.type === 'pon' || a.type === 'chi' || a.type === 'mkong');
  const pass = legal.find((a) => a.type === 'pass');
  if (!claimOpts.length) return pass;
  const counts = countsOf(me.hand);
  const cur = shanten(counts, ns);
  const vt = valueTiles(view);
  const open = me.melds.filter((m) => m.type !== 'akong').length;
  let best = null;
  for (const a of claimOpts) {
    const c = counts.slice();
    if (a.type === 'chi') { c[a.use[0]]--; c[a.use[1]]--; }
    else if (a.type === 'pon') c[a.tile] -= 2;
    else c[a.tile] -= 3;
    let after;
    if (a.type === 'mkong') after = shanten(c, ns - 1);
    else {
      after = 99;
      for (let k = 0; k < 34; k++) if (c[k] > 0) { c[k]--; after = Math.min(after, shanten(c, ns - 1)); c[k]++; }
    }
    const gain = cur - after;
    let want = false;
    if (level === 'easy') want = gain >= 0 && rand(rng) < (a.type === 'chi' ? 0.08 : 0.2);
    else if (level === 'normal') want = gain > 0 || (a.type !== 'chi' && vt.has(a.tile)) || (a.type === 'mkong' && gain >= 0);
    else {
      if (a.type !== 'chi' && vt.has(a.tile) && gain >= 0) want = true;
      else if (a.type === 'mkong') want = gain >= 0 && open > 0;
      else want = gain > 0;
      // 有人快聽且自己還很遠：不要為了吃碰打亂防守
      if (want && threats(view).some((t) => t.level >= 0.8) && after >= 2 && !vt.has(a.tile)) want = false;
    }
    if (want) {
      const sc = gain * 10 + (a.type === 'chi' ? 0 : 1);
      if (!best || sc > best.sc) best = { a, sc };
    }
  }
  return best ? best.a : pass;
}

// 要不要宣告聽牌：聽的牌還剩幾張「沒看到」夠多才宣告（宣告後手牌鎖死、不能再換牌）。
// 打第一張就聽（地聽 4 台）很划算，困難電腦一定宣告。
export function shouldDeclare(view, tile, level, rng) {
  const me = view.players[view.seat];
  const c = countsOf(me.hand);
  c[tile]--;
  const waits = waitsOf(c, needSets(view));
  if (!waits.length) return false;
  const vis = visibleCounts(view);
  vis[tile]--;  // 打出去的那張還沒進河
  const live = waits.reduce((n, k) => n + Math.max(0, 4 - vis[k] - (k === tile ? 1 : 0)), 0);
  const first = me.discards.length === 0 && me.melds.length === 0;
  if (level === 'easy') return live > 0 && rand(rng) < 0.5;
  if (first) return live >= (level === 'hard' ? 1 : 2);
  if (level === 'hard') return live >= 4 || (live >= 2 && view.remaining < 24);
  return live >= 3;
}

// 偶爾發表情
export function maybeEmote(eventType, mine, rng) {
  const r = rand(rng);
  if (eventType === 'win' && mine && r < 0.6) return ['😂', '👍', '加油'][Math.floor(rand(rng) * 3)];
  if (eventType === 'lose' && mine && r < 0.5) return ['😭', '😤'][Math.floor(rand(rng) * 2)];
  if (eventType === 'slow' && r < 0.5) return '快點啦';
  if (eventType === 'otherWin' && r < 0.15) return '👍';
  return null;
}
