// 出牌限時到了要做什麼（純函式，可測試）。
// 規則（老闆指定）：輪到自己出牌 → 從手牌隨機打一張；吃碰槓胡的詢問 → 過；
// 不會自動胡牌，也不會自動打開「自動打牌」。
export function timeoutAction(legal, hand, rand = Math.random) {
  const discards = legal.filter((a) => a.type === 'discard');
  if (discards.length) {
    const t = hand[Math.min(hand.length - 1, Math.floor(rand() * hand.length))];
    return discards.find((a) => a.tile === t) || discards[0];
  }
  return legal.find((a) => a.type === 'pass') || null;
}
