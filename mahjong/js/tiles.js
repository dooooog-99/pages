// 原創麻將牌面（SVG 自繪）。viewBox 60x80。
const FONT = `'Noto Serif TC','Noto Serif CJK TC','Source Han Serif TC','PMingLiU','MingLiU','Songti TC','Microsoft JhengHei',serif`;
const NUM = '一二三四五六七八九';
// 花牌角落數字＝對應的座位（1東 2南 3西 4北）：春1 夏2 秋3 冬4、梅1 蘭2 菊3 竹4
export const FLOWER_NUM = [1, 2, 3, 4, 1, 2, 4, 3];
const RED = '#c8102e', GREEN = '#0b7a3b', BLUE = '#1240a8', NAVY = '#141c3a';

function txt(x, y, s, size, color, extra = '') {
  return `<text x="${x}" y="${y}" font-family="${FONT}" font-weight="900" font-size="${size}" fill="${color}" text-anchor="middle" dominant-baseline="central" ${extra}>${s}</text>`;
}
function dot(x, y, r, c) {
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/><circle cx="${x}" cy="${y}" r="${r * 0.66}" fill="#fffdf4"/><circle cx="${x}" cy="${y}" r="${r * 0.42}" fill="${c}"/><circle cx="${x - r * 0.12}" cy="${y - r * 0.12}" r="${r * 0.14}" fill="#fffdf4" opacity=".8"/>`;
}
function stick(x, y, c, h = 19, w = 6.5) {
  const top = y - h / 2;
  return `<g><rect x="${x - w / 2}" y="${top}" width="${w}" height="${h}" rx="${w / 2}" fill="${c}"/>` +
    `<rect x="${x - w / 2 - 0.8}" y="${y - 1}" width="${w + 1.6}" height="2" rx="1" fill="${c}" stroke="#fffdf4" stroke-width=".6"/>` +
    `<line x1="${x}" y1="${top + 2.5}" x2="${x}" y2="${top + h - 2.5}" stroke="#fffdf4" stroke-width="1" opacity=".7"/></g>`;
}
const DOTS = {
  1: [[30, 40, 19]],
  2: [[30, 22, 10.5], [30, 58, 10.5]],
  3: [[16, 18, 9], [30, 40, 9], [44, 62, 9]],
  4: [[18, 23, 9.5], [42, 23, 9.5], [18, 57, 9.5], [42, 57, 9.5]],
  5: [[17, 19, 8.5], [43, 19, 8.5], [30, 40, 8.5], [17, 61, 8.5], [43, 61, 8.5]],
  6: [[19, 17, 8.5], [41, 17, 8.5], [19, 40, 8.5], [41, 40, 8.5], [19, 63, 8.5], [41, 63, 8.5]],
  7: [[14, 13, 6.8], [30, 21, 6.8], [46, 29, 6.8], [19, 48, 7.4], [41, 48, 7.4], [19, 66, 7.4], [41, 66, 7.4]],
  8: [[19, 13, 7.4], [41, 13, 7.4], [19, 31, 7.4], [41, 31, 7.4], [19, 49, 7.4], [41, 49, 7.4], [19, 67, 7.4], [41, 67, 7.4]],
  9: [[15, 17, 7.4], [30, 17, 7.4], [45, 17, 7.4], [15, 40, 7.4], [30, 40, 7.4], [45, 40, 7.4], [15, 63, 7.4], [30, 63, 7.4], [45, 63, 7.4]],
};
const DOT_COLORS = {
  2: [GREEN, BLUE], 3: [BLUE, RED, GREEN], 4: [BLUE, GREEN, GREEN, BLUE], 5: [BLUE, GREEN, RED, GREEN, BLUE],
  6: [GREEN, GREEN, RED, RED, RED, RED], 7: [GREEN, GREEN, GREEN, RED, RED, RED, RED], 8: Array(8).fill(BLUE),
  9: [BLUE, BLUE, BLUE, RED, RED, RED, GREEN, GREEN, GREEN],
};
const STICKS = {
  2: [[30, 22], [30, 58]],
  3: [[30, 22], [19, 58], [41, 58]],
  4: [[19, 22], [41, 22], [19, 58], [41, 58]],
  5: [[17, 22], [43, 22], [30, 40, 'r'], [17, 58], [43, 58]],
  6: [[15, 24], [30, 24], [45, 24], [15, 56], [30, 56], [45, 56]],
  7: [[30, 14, 'r'], [15, 40], [30, 40], [45, 40], [15, 64], [30, 64], [45, 64]],
  8: [[12, 24], [24, 24], [36, 24], [48, 24], [12, 56], [24, 56], [36, 56], [48, 56]],
  9: [[15, 16], [30, 16, 'r'], [45, 16], [15, 40], [30, 40, 'r'], [45, 40], [15, 64], [30, 64, 'r'], [45, 64]],
};

function face(k, corner) {
  if (k < 9) {
    return txt(30, 25, NUM[k], 30, NAVY) + txt(30, 58, '萬', 29, RED);
  }
  if (k < 18) {
    const n = k - 8;
    let s = '';
    if (n === 1) {
      s += `<circle cx="30" cy="40" r="20" fill="${GREEN}"/><circle cx="30" cy="40" r="16" fill="#fffdf4"/>`;
      for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; s += `<circle cx="${30 + 12 * Math.cos(a)}" cy="${40 + 12 * Math.sin(a)}" r="2.6" fill="${BLUE}"/>`; }
      s += `<circle cx="30" cy="40" r="7" fill="${RED}"/><circle cx="30" cy="40" r="3" fill="#fffdf4"/>`;
    } else DOTS[n].forEach(([x, y, r], i) => { s += dot(x, y, r, DOT_COLORS[n][i]); });
    return s + (corner ? cornerNum(n) : '');
  }
  if (k < 27) {
    const n = k - 17;
    let s = '';
    if (n === 1) {
      // 一條：一支大竹子配兩片葉子
      s += `<path d="M30 70 C29 52 31 30 30 12" stroke="${GREEN}" stroke-width="7" fill="none" stroke-linecap="round"/>`;
      s += `<rect x="25.5" y="30" width="9" height="2.4" rx="1.2" fill="#fffdf4"/><rect x="25.5" y="48" width="9" height="2.4" rx="1.2" fill="#fffdf4"/>`;
      s += `<path d="M31 30 C40 22 48 22 52 26 C45 30 38 31 31 30Z" fill="${GREEN}"/><path d="M29 48 C20 40 12 41 8 45 C15 49 22 50 29 48Z" fill="${GREEN}"/>`;
      s += `<circle cx="30" cy="12" r="4.5" fill="${RED}"/>`;
    } else STICKS[n].forEach(([x, y, r]) => { s += stick(x, y, r ? RED : GREEN, n >= 8 ? 20 : 21, n === 8 ? 6 : 7); });
    return s + (corner ? cornerNum(n) : '');
  }
  if (k < 31) return txt(30, 41, '東南西北'[k - 27], 42, NAVY);
  if (k === 31) return txt(30, 41, '中', 46, RED);
  if (k === 32) return txt(30, 41, '發', 44, GREEN);
  if (k === 33) return `<rect x="11" y="13" width="38" height="54" rx="4" fill="none" stroke="${BLUE}" stroke-width="4"/><rect x="17" y="19" width="26" height="42" rx="2" fill="none" stroke="${BLUE}" stroke-width="1.6"/>`;
  // 花
  const f = k - 34;
  const col = f < 4 ? ['#2e8b3d', '#d2691e', '#b8860b', '#1f5fa8'][f] : ['#c2185b', '#7b1fa2', '#2e7d32', '#e09100'][f - 4];
  const petals = [0, 1, 2, 3, 4].map((i) => { const a = (i * 2 * Math.PI) / 5 - Math.PI / 2; return `<circle cx="${47 + 4 * Math.cos(a)}" cy="${66 + 4 * Math.sin(a)}" r="3" fill="${col}" opacity=".85"/>`; }).join('');
  return txt(30, 38, '春夏秋冬梅蘭竹菊'[f], 36, col) + txt(12, 13, String(FLOWER_NUM[f]), 13, RED, 'font-family="Arial,sans-serif"') + petals + `<circle cx="47" cy="66" r="2" fill="#ffd54a"/>`;
}
function cornerNum(n) {
  return `<text x="7" y="10" font-family="Arial,Helvetica,sans-serif" font-weight="700" font-size="10" fill="#555" text-anchor="middle" dominant-baseline="central">${n}</text>`;
}

const cache = new Map();
export function tileSVG(k, corner = true) {
  const key = k + (corner ? 'c' : '');
  if (cache.has(key)) return cache.get(key);
  let s;
  if (k < 0) {
    s = `<svg viewBox="0 0 60 80" class="t-svg" aria-hidden="true"><rect x="1" y="1" width="58" height="78" rx="7" fill="#0d6b3c" stroke="#0a4f2c" stroke-width="2"/><rect x="6" y="6" width="48" height="68" rx="5" fill="none" stroke="#e8c14a" stroke-width="1.5" opacity=".8"/><path d="M30 22 L40 40 L30 58 L20 40Z" fill="none" stroke="#e8c14a" stroke-width="1.5" opacity=".8"/></svg>`;
  } else {
    s = `<svg viewBox="0 0 60 80" class="t-svg" aria-hidden="true"><defs></defs>` +
      `<rect x="1" y="1" width="58" height="78" rx="7" fill="#fffdf4" stroke="#b9ad8c" stroke-width="1.5"/>` +
      face(k, corner) + `</svg>`;
  }
  cache.set(key, s);
  return s;
}
