// 線上房間的伺服器網址（Cloudflare Worker，不含房間密碼）。空字串＝線上還沒開放。
export const SERVER_URL = 'wss://mahjong-room.a0184103.workers.dev/ws';

// 本機測試：只有在 localhost / 127.0.0.1 開網頁時，才接受網址上的 ?server=ws://...
export function serverUrl() {
  try {
    const q = new URLSearchParams(location.search).get('server');
    if (q && /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && /^wss?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(q)) return q;
  } catch {}
  return SERVER_URL;
}
