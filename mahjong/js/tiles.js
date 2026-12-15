// 原創麻將牌面（SVG 自繪）。viewBox 60x80。
// 2026-12 明亮可愛版：牌面只有圖案（底色與厚度由 CSS 畫），粗筆畫、大數字，顏色依設計規格。
const SERIF = `'MJ Serif','Noto Serif TC','Noto Serif CJK TC','Source Han Serif TC','PMingLiU','Songti TC',serif`;
const SANS = `'MJ Sans','Noto Sans TC','Noto Sans CJK TC','Microsoft JhengHei',sans-serif`;
const NUM = '一二三四五六七八九';
// 花牌角落數字＝對應的座位（1東 2南 3西 4北）：春1 夏2 秋3 冬4、梅1 蘭2 菊3 竹4
export const FLOWER_NUM = [1, 2, 3, 4, 1, 2, 4, 3];
const INK = '#1A1A1A', WAN = '#C62828', TIAO = '#1B7A3A', TONG = '#1F4E9E', PAPER = '#FFFDF5';

const txt = (x, y, s, size, color, sw = 1.6) =>
  `<text x="${x}" y="${y}" font-family="${SERIF}" font-weight="900" font-size="${size}" fill="${color}" stroke="${color}" stroke-width="${sw}" stroke-linejoin="round" text-anchor="middle" dominant-baseline="central">${s}</text>`;
const corner = (n, x = 8.5) =>
  `<text x="${x}" y="10.5" font-family="${SANS}" font-weight="900" font-size="16" fill="${INK}" stroke="${INK}" stroke-width=".6" text-anchor="middle" dominant-baseline="central">${n}</text>`;
function ring(x, y, r, c) {
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/><circle cx="${x}" cy="${y}" r="${r * 0.6}" fill="${PAPER}"/><circle cx="${x}" cy="${y}" r="${r * 0.34}" fill="${c}"/>`;
}
function stick(x, y, h, w) {
  const t = y - h / 2;
  return `<rect x="${x - w / 2}" y="${t}" width="${w}" height="${h}" rx="${w / 2.2}" fill="${TIAO}"/>` +
    `<rect x="${x - w / 2 - 0.3}" y="${y - 1.1}" width="${w + 0.6}" height="2.2" rx="1" fill="${PAPER}"/>` +
    `<rect x="${x - w / 2 + 1.6}" y="${t + 2.4}" width="1.5" height="${h / 2 - 5}" rx=".7" fill="#fff" opacity=".35"/>`;
}
const DOTS = {
  1: [[30, 40, 19]],
  2: [[30, 22, 11], [30, 58, 11]],
  3: [[16, 18, 9.5], [30, 40, 9.5], [44, 62, 9.5]],
  4: [[18, 23, 10], [42, 23, 10], [18, 57, 10], [42, 57, 10]],
  5: [[17, 19, 9], [43, 19, 9], [30, 40, 9], [17, 61, 9], [43, 61, 9]],
  6: [[19, 18, 9], [41, 18, 9], [19, 40, 9], [41, 40, 9], [19, 62, 9], [41, 62, 9]],
  7: [[14, 14, 7.2], [30, 21, 7.2], [46, 28, 7.2], [19, 48, 8.2], [41, 48, 8.2], [19, 66, 8.2], [41, 66, 8.2]],
  8: [[19, 13, 8], [41, 13, 8], [19, 31, 8], [41, 31, 8], [19, 49, 8], [41, 49, 8], [19, 67, 8], [41, 67, 8]],
  9: [[15, 17, 8], [30, 17, 8], [45, 17, 8], [15, 40, 8], [30, 40, 8], [45, 40, 8], [15, 63, 8], [30, 63, 8], [45, 63, 8]],
};
const STICKS = {
  2: [[30, 22], [30, 58]],
  3: [[30, 22], [19, 58], [41, 58]],
  4: [[19, 22], [41, 22], [19, 58], [41, 58]],
  5: [[17, 22], [43, 22], [30, 40], [17, 58], [43, 58]],
  6: [[15, 24], [30, 24], [45, 24], [15, 56], [30, 56], [45, 56]],
  7: [[30, 14], [15, 40], [30, 40], [45, 40], [15, 64], [30, 64], [45, 64]],
  8: [[12, 24], [24, 24], [36, 24], [48, 24], [12, 56], [24, 56], [36, 56], [48, 56]],
  9: [[15, 16], [30, 16], [45, 16], [15, 40], [30, 40], [45, 40], [15, 64], [30, 64], [45, 64]],
};
const PIP_T = 'translate(6.5 9) scale(.89 .9)';

function face(k, showNum) {
  if (k < 9) return txt(30, 23, NUM[k], 31, INK, 0.9) + txt(30, 58, '萬', 32, WAN, 0.8);
  if (k < 18) {
    const n = k - 8; let s = '';
    if (n === 1) {
      s += `<circle cx="30" cy="42" r="21" fill="${TONG}"/><circle cx="30" cy="42" r="15" fill="${PAPER}"/>`;
      for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; s += `<circle cx="${30 + 11 * Math.cos(a)}" cy="${42 + 11 * Math.sin(a)}" r="2.8" fill="${TONG}"/>`; }
      s += `<circle cx="30" cy="42" r="6.5" fill="${TONG}"/>`;
    } else s += `<g transform="${PIP_T}">` + DOTS[n].map(([x, y, r]) => ring(x, y, r, TONG)).join('') + '</g>';
    return s + (showNum ? corner(n) : '');
  }
  if (k < 27) {
    const n = k - 17; let s = '';
    if (n === 1) {
      s += `<path d="M30 70 C29 52 31 30 30 14" stroke="${TIAO}" stroke-width="9" fill="none" stroke-linecap="round"/>`;
      s += `<rect x="24.5" y="32" width="11" height="2.6" rx="1.3" fill="${PAPER}"/><rect x="24.5" y="50" width="11" height="2.6" rx="1.3" fill="${PAPER}"/>`;
      s += `<path d="M31 32 C41 22 50 22 54 27 C46 32 39 33 31 32Z" fill="${TIAO}"/><path d="M29 50 C19 41 11 42 7 47 C15 51 22 52 29 50Z" fill="${TIAO}"/>`;
    } else s += `<g transform="${PIP_T}">` + STICKS[n].map(([x, y]) => stick(x, y, n >= 8 ? 22 : 25, n >= 8 ? 8.6 : 10)).join('') + '</g>';
    return s + (showNum ? corner(n) : '');
  }
  if (k < 31) return txt(30, 41, '東南西北'[k - 27], 46, INK, 1.2);
  if (k === 31) return txt(30, 41, '中', 50, WAN, 1.2);
  if (k === 32) return txt(30, 41, '發', 46, TIAO, 1.2);
  if (k === 33) return `<rect x="10" y="12" width="40" height="56" rx="6" fill="none" stroke="${TONG}" stroke-width="5.5"/><rect x="19" y="21" width="22" height="38" rx="3" fill="none" stroke="${TONG}" stroke-width="2.4"/>`;
  const f = k - 34;
  const col = f < 4 ? ['#2E7D32', '#C2570C', '#9A6B00', '#1F4E9E'][f] : ['#B3195A', '#6A1B9A', '#2E7D32', '#B26A00'][f - 4];
  const petals = [0, 1, 2, 3, 4].map((i) => { const a = (i * 2 * Math.PI) / 5 - Math.PI / 2; return `<circle cx="${46 + 4.4 * Math.cos(a)}" cy="${66 + 4.4 * Math.sin(a)}" r="3.4" fill="${col}"/>`; }).join('');
  return txt(30, 38, '春夏秋冬梅蘭竹菊'[f], 38, col, 1.8) + (showNum ? corner(FLOWER_NUM[f], 10) : '') + petals + `<circle cx="46" cy="66" r="2.2" fill="#FFC83D"/>`;
}

const cache = new Map();
export function tileSVG(k, cornerOn = true) {
  const key = k + (cornerOn ? 'c' : '');
  if (cache.has(key)) return cache.get(key);
  const s = k < 0 ? '' : `<svg viewBox="0 0 60 80" class="t-svg" aria-hidden="true">${face(k, cornerOn)}</svg>`;
  cache.set(key, s);
  return s;
}
