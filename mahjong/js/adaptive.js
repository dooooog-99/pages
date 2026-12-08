// 自動難度：依玩家最近幾局的表現，每局結束後把電腦強度（1–10）上調或下調 1 級。
// 純函式，沒有畫面也沒有隨機，可在 Node 測試。
export const WINDOW = 4;        // 看最近幾局
export const MIN_HANDS = 2;     // 至少打了幾局才開始調整
export const START_STRENGTH = 5;

// 記一局：win 是否胡牌；dealIn 是否放槍；delta 該局籌碼增減
// lv：這一局電腦用的強度（調整後只看「新強度之後」的局，避免同一批結果重複算）
export function recordHand(perf, h, lv = START_STRENGTH) {
  perf.push({ win: !!h.win, dealIn: !!h.dealIn, delta: h.delta | 0, lv });
  while (perf.length > 40) perf.shift();
  return perf;
}

// 回傳 { strength, change(-1/0/+1), reason, stats }
export function evaluate(perf, strength, rules = { base: 100, perTai: 50 }) {
  const w = [];
  for (let i = perf.length - 1; i >= 0 && w.length < WINDOW && perf[i].lv === strength; i--) w.unshift(perf[i]);
  const n = w.length;
  const stats = { n, wins: w.filter((x) => x.win).length, dealIns: w.filter((x) => x.dealIn).length, delta: w.reduce((a, x) => a + x.delta, 0) };
  if (n < MIN_HANDS) return { strength, change: 0, reason: '局數還不夠', stats };
  const unit = rules.base + 2 * rules.perTai;        // 約一把 2 台的錢
  const net = stats.wins - stats.dealIns;
  // 明顯打得好：贏的比放槍多很多，或贏兩局以上又賺錢、放槍不多
  const good = net >= 2 || (stats.delta >= 5 * unit && net >= 1);
  // 明顯打得差：放槍比贏的多很多，或一局都沒贏又輸很多
  const bad = net <= -2 || (stats.delta <= -3 * unit && net <= -1);
  let change = good && !bad ? 1 : bad && !good ? -1 : 0;
  const next = Math.max(1, Math.min(10, strength + change));
  if (next === strength) change = 0;
  return { strength: next, change, reason: change > 0 ? '你最近打得很好' : change < 0 ? '你最近比較辛苦' : '維持不變', stats };
}
