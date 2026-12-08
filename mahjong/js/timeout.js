// 出牌限時到了要做什麼（純函式，可測試）。
// 規則（老闆指定）：輪到自己出牌 → 從手牌隨機打一張；吃碰槓胡的詢問 → 過；
// 不會自動胡牌，也不會自動打開「自動打牌」。
export function timeoutAction(legal, hand, rand = Math.random) {
  const discards = legal.filter((a) => a.type === 'discard' && !a.ting);   // 超時不會幫你宣告聽牌
  if (discards.length) {
    // 從手牌裡「可以打的牌」隨機挑一張（宣告聽牌後只能打剛摸的牌；吃碰後不能打同張）
    const ok = new Set(discards.map((a) => a.tile));
    const pool = hand.filter((t) => ok.has(t));
    const list = pool.length ? pool : hand;
    const t = list[Math.min(list.length - 1, Math.floor(rand() * list.length))];
    return discards.find((a) => a.tile === t) || discards[0];
  }
  return legal.find((a) => a.type === 'pass') || null;
}
