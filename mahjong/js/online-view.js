// 把伺服器給的「我的視角」轉成單機版畫面用的狀態格式：自己永遠是座位 0（下方）。
export function makeRot(me) {
  const R = (s) => (typeof s === 'number' && s >= 0 ? (s - me + 4) % 4 : s);
  const rot4 = (a) => (Array.isArray(a) && a.length === 4 ? [0, 1, 2, 3].map((i) => a[(i + me) % 4]) : a);
  return { R, rot4 };
}

function rotMeld(m, R) { return { ...m, tiles: m.tiles.slice(), from: typeof m.from === 'number' ? R(m.from) : m.from }; }

export function rotEvent(e, R) {
  const o = { ...e };
  for (const k of ['seat', 'loser', 'from', 'dealer']) if (typeof o[k] === 'number') o[k] = R(o[k]);
  if (Array.isArray(o.seats)) o.seats = o.seats.map(R);
  return o;
}

export function rotResult(r, R, rot4) {
  if (!r) return r;
  const o = JSON.parse(JSON.stringify(r));
  if (o.payments) o.payments = rot4(o.payments);
  if (o.scores) o.scores = rot4(o.scores);
  if (typeof o.loser === 'number') o.loser = R(o.loser);
  if (Array.isArray(o.bust)) o.bust = o.bust.map(R);
  if (Array.isArray(o.capped)) o.capped = o.capped.map((c) => ({ ...c, seat: R(c.seat), winner: R(c.winner) }));
  if (o.prev && typeof o.prev.dealer === 'number') o.prev.dealer = R(o.prev.dealer);
  if (Array.isArray(o.winners)) {
    o.winners = o.winners.map((w) => ({
      ...w,
      seat: R(w.seat),
      blocked: (w.blocked || []).map(R),
      perPayer: (w.perPayer || []).map((p) => ({ ...p, seat: R(p.seat) })),
      melds: (w.melds || []).map((m) => rotMeld(m, R)),
      robbed: typeof w.robbed === 'number' ? R(w.robbed) : w.robbed,
    }));
  }
  return o;
}

export function viewToLocal(view, events, me) {
  const { R, rot4 } = makeRot(me);
  const players = rot4(view.players).map((p, i) => ({
    hand: p.hand ? p.hand.slice() : new Array(p.handCount).fill(-1),
    drawn: i === 0 ? p.drawn : null,
    melds: p.melds.map((m) => rotMeld(m, R)),
    flowers: p.flowers.slice(),
    discards: p.discards.slice(),
    declared: p.declared,
    declaredFirst: p.diTing,
    declaredWaits: i === 0 ? p.declaredWaits || null : null,
    guoShui: i === 0 ? !!p.guoShui : false,
    noTsumo: i === 0 ? !!p.noTsumo : false,
  }));
  const c = view.claim;
  const claim = c ? { kind: c.kind, tile: c.tile, from: R(c.from), options: c.myOptions && !c.responded ? { 0: c.myOptions } : {}, responses: {} } : null;
  return {
    v: 1,
    online: true,
    phase: view.phase,
    rules: view.rules,
    config: { ...view.config, names: rot4(view.config.names) },
    scores: rot4(view.scores),
    dealer: R(view.dealer),
    dealerStreak: view.dealerStreak,
    dealerPasses: view.dealerPasses || 0,
    roundWind: view.roundWind,
    handNo: view.handNo,
    seq: view.seq || 0,
    remaining: view.remaining,
    result: rotResult(view.result, R, rot4),
    events: (events || []).map((e) => rotEvent(e, R)),
    hand: {
      players,
      turn: R(view.turn),
      lastDiscard: view.lastDiscard ? { ...view.lastDiscard, seat: R(view.lastDiscard.seat) } : null,
      discardCount: view.discardCount,
      claim,
    },
  };
}

// 伺服器給的合法動作：座位換成 0
export function legalToLocal(legal) { return (legal || []).map((a) => ({ ...a, seat: 0 })); }
