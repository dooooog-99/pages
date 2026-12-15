// 原創動物頭像（SVG，100x100）。表情：normal / happy / surprised。
const D = '#2B2118';
let UID = 1;
function eyes(expr, ex = 0) {
  const L = 36, R = 64, y = 53;
  if (expr === 'happy') return `<path d="M${L - 8} ${y + 3} Q${L} ${y - 9} ${L + 8} ${y + 3}" stroke="${D}" stroke-width="3.6" fill="none" stroke-linecap="round"/><path d="M${R - 8} ${y + 3} Q${R} ${y - 9} ${R + 8} ${y + 3}" stroke="${D}" stroke-width="3.6" fill="none" stroke-linecap="round"/>`;
  const rx = expr === 'surprised' ? 7.6 : 6.4, ry = expr === 'surprised' ? 9.4 : 7.8;
  const e = (x) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${D}"/><circle cx="${x + 2.4}" cy="${y - 3}" r="2.6" fill="#fff"/><circle cx="${x - 2.4}" cy="${y + 3}" r="1.2" fill="#fff"/>`;
  return e(L) + e(R);
}
function mouth(expr, nose = 62) {
  if (expr === 'happy') return `<path d="M39 ${nose + 4} Q50 ${nose + 22} 61 ${nose + 4} Z" fill="#8B2E2E" stroke="${D}" stroke-width="2.2" stroke-linejoin="round"/><path d="M44 ${nose + 12} Q50 ${nose + 8} 56 ${nose + 12} Q50 ${nose + 19} 44 ${nose + 12}Z" fill="#F28CA6"/>`;
  if (expr === 'surprised') return `<ellipse cx="50" cy="${nose + 11}" rx="4.6" ry="6" fill="#8B2E2E" stroke="${D}" stroke-width="2.2"/>`;
  return `<path d="M42 ${nose + 6} Q46 ${nose + 11} 50 ${nose + 6} Q54 ${nose + 11} 58 ${nose + 6}" stroke="${D}" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
}
const blush = (expr, y = 64) => `<ellipse cx="25" cy="${y}" rx="7.5" ry="5" fill="#FF8FA3" opacity="${expr === 'happy' ? 0.7 : 0.42}"/><ellipse cx="75" cy="${y}" rx="7.5" ry="5" fill="#FF8FA3" opacity="${expr === 'happy' ? 0.7 : 0.42}"/>`;
const brows = (expr, c = D) => expr === 'surprised' ? `<path d="M27 38 Q36 31 44 38 M56 38 Q64 31 73 38" stroke="${c}" stroke-width="2.6" fill="none" stroke-linecap="round"/>` : '';

const FACES = {
  // 東：柴犬 阿福
  shiba(expr) {
    return `<path d="M12 46 L14 10 Q15 5 20 8 L46 24Z" fill="#E8913A"/><path d="M88 46 L86 10 Q85 5 80 8 L54 24Z" fill="#E8913A"/>
      <path d="M20 36 L21 17 L36 27Z" fill="#FFD9B0"/><path d="M80 36 L79 17 L64 27Z" fill="#FFD9B0"/>
      <ellipse cx="50" cy="56" rx="41" ry="37" fill="#E8913A"/>
      <path d="M12 62 Q22 82 50 88 Q78 82 88 62 Q76 60 66 66 Q58 56 50 66 Q42 56 34 66 Q24 60 12 62Z" fill="#FFF3DF"/>
      <ellipse cx="50" cy="70" rx="17" ry="13" fill="#FFF3DF"/>
      <ellipse cx="36" cy="40" rx="5" ry="3.6" fill="#FFF3DF"/><ellipse cx="64" cy="40" rx="5" ry="3.6" fill="#FFF3DF"/>
      ${eyes(expr)}${brows(expr)}${blush(expr, 66)}
      <ellipse cx="50" cy="62" rx="5.2" ry="3.8" fill="${D}"/><ellipse cx="48.6" cy="61" rx="1.5" ry="1" fill="#fff" opacity=".7"/>${mouth(expr, 63)}`;
  },
  // 南：三花貓 咪寶
  calico(expr) {
    return `<defs><clipPath id="cch${UID++}"><ellipse cx="50" cy="57" rx="41" ry="36"/></clipPath></defs>
      <path d="M12 48 L16 10 Q17 5 22 8 L46 25Z" fill="#E8913A"/><path d="M88 48 L84 10 Q83 5 78 8 L54 25Z" fill="#4A3A33"/>
      <path d="M21 38 L22 18 L36 28Z" fill="#F9B4C2"/><path d="M79 38 L78 18 L64 28Z" fill="#F9B4C2"/>
      <ellipse cx="50" cy="57" rx="41" ry="36" fill="#FFFBF2"/>
      <g clip-path="url(#cch${UID - 1})"><path d="M0 0 L58 0 Q48 20 30 30 Q22 42 8 40 L0 50Z" fill="#E8913A"/><path d="M100 0 L72 0 Q80 26 92 34 L100 38Z" fill="#4A3A33"/><ellipse cx="82" cy="78" rx="14" ry="10" fill="#E8913A"/></g>
      ${eyes(expr)}${brows(expr)}${blush(expr, 65)}
      <path d="M46 62 L54 62 L50 67Z" fill="#F28CA6" stroke="#D9657F" stroke-width="1.2" stroke-linejoin="round"/>${mouth(expr, 64)}
      <path d="M14 62 L28 65 M14 70 L28 69 M86 62 L72 65 M86 70 L72 69" stroke="#B9A98F" stroke-width="1.8" stroke-linecap="round"/>`;
  },
  // 西：灰色英國短毛貓 灰灰（小圓眼鏡）
  british(expr) {
    return `<circle cx="20" cy="26" r="12" fill="#7F8E9F"/><circle cx="80" cy="26" r="12" fill="#7F8E9F"/><circle cx="20" cy="27" r="6.5" fill="#C9D3DE"/><circle cx="80" cy="27" r="6.5" fill="#C9D3DE"/>
      <ellipse cx="50" cy="57" rx="44" ry="37" fill="#93A2B3"/>
      <ellipse cx="30" cy="68" rx="19" ry="14" fill="#A9B7C6"/><ellipse cx="70" cy="68" rx="19" ry="14" fill="#A9B7C6"/>
      <path d="M44 24 L46 33 M50 22 L50 32 M56 24 L54 33" stroke="#7B8A9C" stroke-width="2.6" stroke-linecap="round"/>
      ${eyes(expr)}${brows(expr, '#33404F')}
      <circle cx="36" cy="53" r="14" fill="#fff" opacity=".22" stroke="${D}" stroke-width="2.8"/><circle cx="64" cy="53" r="14" fill="#fff" opacity=".22" stroke="${D}" stroke-width="2.8"/><path d="M50 52 Q50 49 50 52" stroke="${D}" stroke-width="2.8"/><path d="M48.5 51 Q50 48.5 51.5 51" stroke="${D}" stroke-width="2.6" fill="none"/>
      ${blush(expr, 68)}
      <path d="M46 63 L54 63 L50 68Z" fill="#E59AA8" stroke="#C9788A" stroke-width="1.2" stroke-linejoin="round"/>${mouth(expr, 65)}
      <path d="M12 64 L25 66 M12 72 L25 70 M88 64 L75 66 M88 72 L75 70" stroke="#EEF2F6" stroke-width="1.8" stroke-linecap="round"/>`;
  },
  // 北：白色瑪爾濟斯 棉花（薄荷綠蝴蝶結）
  maltese(expr) {
    return `<path d="M22 30 Q2 40 6 66 Q8 84 22 82 Q32 80 30 60 Q32 40 34 30Z" fill="#FFFFFF" stroke="#CFC6B6" stroke-width="2.2" stroke-linejoin="round"/><path d="M78 30 Q98 40 94 66 Q92 84 78 82 Q68 80 70 60 Q68 40 66 30Z" fill="#FFFFFF" stroke="#CFC6B6" stroke-width="2.2" stroke-linejoin="round"/>
      <ellipse cx="50" cy="56" rx="35" ry="34" fill="#FFFFFF" stroke="#CFC6B6" stroke-width="2.2"/>
      <path d="M26 34 Q38 22 50 30 Q62 22 74 34 Q64 42 50 38 Q36 42 26 34Z" fill="#FFFFFF" stroke="#E3DCCF" stroke-width="1.6"/>
      <path d="M50 22 L38 12 Q32 16 36 24Z" fill="#4FB39A" stroke="#2F8A73" stroke-width="1.6" stroke-linejoin="round"/><path d="M50 22 L62 12 Q68 16 64 24Z" fill="#4FB39A" stroke="#2F8A73" stroke-width="1.6" stroke-linejoin="round"/><circle cx="50" cy="22" r="4.5" fill="#3E9C85" stroke="#2F8A73" stroke-width="1.4"/>
      ${eyes(expr)}${brows(expr)}${blush(expr, 66)}
      <ellipse cx="50" cy="63" rx="5.6" ry="4.2" fill="${D}"/><ellipse cx="48.4" cy="61.8" rx="1.6" ry="1.1" fill="#fff" opacity=".75"/>${mouth(expr, 64)}`;
  },
};
export const CHARS = {
  '東': { key: 'shiba', name: '阿福', color: '#E8913A', tint: '#FFE6C7', dark: '#9A5410' },
  '南': { key: 'calico', name: '咪寶', color: '#F28CA6', tint: '#FFE0E8', dark: '#B24A68' },
  '西': { key: 'british', name: '灰灰', color: '#6F8FB0', tint: '#DCE8F4', dark: '#3F5F82' },
  '北': { key: 'maltese', name: '棉花', color: '#4FB39A', tint: '#D9F3EA', dark: '#2A7A66' },
};
export function avatarSVG(wind, expr = 'normal') {
  const c = CHARS[wind];
  return `<svg viewBox="0 0 100 100" class="av-svg">${FACES[c.key](expr)}</svg>`;
}
