/* playendgames+ – js/qr.js (from v11.0)
   The QR code on a guide's printed sheet (js/guide.js). One size only: version 3 (29 × 29), error correction M, which
   holds up to 42 characters, enough for https://playendgames.com/?p=T1234567. qrSvg(text) gives an SVG.
   The steps are the QR standard's (ISO/IEC 18004): the text and padding, its check bytes, the pattern, then the best of 8 masks. */
const N = 29, DATA = 44, ECC = 26;
const mul = (a, b) => { let r = 0; for (; b; b >>= 1) { if (b & 1) r ^= a; a = a << 1 ^ (a & 128 ? 0x11d : 0); } return r; };
function checkBytes(data){
  let g = [1], x = 1;
  for (let i = 0; i < ECC; i++) { const n = new Array(g.length + 1).fill(0); g.forEach((c, j) => { n[j] ^= c; n[j + 1] ^= mul(c, x); }); g = n; x = mul(x, 2); }
  const r = new Array(ECC).fill(0);
  for (const d of data) { const f = d ^ r.shift(); r.push(0); for (let i = 0; i < ECC; i++) r[i] ^= mul(g[i + 1], f); }
  return r;
}
const MASKS = [(y, x) => (y + x) % 2, y => y % 2, (y, x) => x % 3, (y, x) => (y + x) % 3, (y, x) => ((y >> 1) + Math.floor(x / 3)) % 2,
  (y, x) => y * x % 2 + y * x % 3, (y, x) => (y * x % 2 + y * x % 3) % 2, (y, x) => ((y + x) % 2 + y * x % 3) % 2];
function penalty(m){
  let p = 0, dark = 0;
  const lines = [...m, ...m.map((_, i) => m.map(r => r[i]))];
  for (const l of lines) {
    const s = l.join("");
    for (const r of s.match(/0+|1+/g)) if (r.length > 4) p += r.length - 2;
    for (let i = 0; i + 11 <= N; i++) { const t = s.slice(i, i + 11); if (t === "10111010000" || t === "00001011101") p += 40; }
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { dark += m[y][x]; if (y && x && m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) p += 3; }
  return p + Math.floor(Math.abs(dark * 20 - N * N * 10) / (N * N)) * 10;
}
export function qrMatrix(text){
  const bytes = [...new TextEncoder().encode(text)];
  if (bytes.length > DATA - 2) throw new Error("Too long for the QR code");
  const bits = []; const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push(v >> i & 1); };
  put(4, 4); put(bytes.length, 8); bytes.forEach(b => put(b, 8)); put(0, Math.min(4, DATA * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let i = 0; data.length < DATA; i++) data.push(i % 2 ? 0x11 : 0xec);
  const all = data.concat(checkBytes(data)), at = i => i < all.length * 8 ? all[i >> 3] >> 7 - (i & 7) & 1 : 0;
  const base = Array.from({length: N}, () => new Array(N).fill(null)), set = (y, x, v) => { if (y >= 0 && x >= 0 && y < N && x < N) base[y][x] = v; };
  for (const [cy, cx] of [[3, 3], [3, N - 4], [N - 4, 3]])
    for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const d = Math.max(Math.abs(y), Math.abs(x)); set(cy + y, cx + x, d !== 2 && d !== 4 ? 1 : 0); }
  for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(22 + y, 22 + x, Math.max(Math.abs(y), Math.abs(x)) !== 1 ? 1 : 0);
  for (let i = 8; i < N - 8; i++) { set(6, i, i % 2 ? 0 : 1); set(i, 6, i % 2 ? 0 : 1); }
  const format = (m, mask) => {
    let d = mask, r = d; for (let i = 0; i < 10; i++) r = r << 1 ^ (r >> 9) * 0x537;   // level M is 00
    const f = (d << 10 | r) ^ 0x5412, b = i => f >> i & 1;
    for (let i = 0; i < 6; i++) m[i][8] = b(i);
    m[7][8] = b(6); m[8][8] = b(7); m[8][7] = b(8);
    for (let i = 9; i < 15; i++) m[8][14 - i] = b(i);
    for (let i = 0; i < 8; i++) m[8][N - 1 - i] = b(i);
    for (let i = 8; i < 15; i++) m[N - 15 + i][8] = b(i);
    m[N - 8][8] = 1;
  };
  format(base, 0);   // holds these places
  let best = null, low = Infinity;
  MASKS.forEach((mask, k) => {
    const m = base.map(r => r.slice()); let i = 0;
    for (let right = N - 1; right > 0; right -= 2) {
      if (right === 6) right = 5;
      for (let v = 0; v < N; v++) for (let j = 0; j < 2; j++) {
        const x = right - j, y = (right + 1 & 2) ? v : N - 1 - v;
        if (m[y][x] === null) { m[y][x] = at(i++) ^ (mask(y, x) ? 0 : 1); }
      }
    }
    format(m, k);
    const p = penalty(m); if (p < low) { low = p; best = m; }
  });
  return best;
}
export function qrSvg(text, label){
  let d = ""; qrMatrix(text).forEach((r, y) => r.forEach((v, x) => { if (v) d += `M${x} ${y}h1v1h-1z`; }));
  return `<svg viewBox="-2 -2 ${N + 4} ${N + 4}" role="img" aria-label="${label}" shape-rendering="crispEdges"><path fill="#fff" d="M-2-2h${N + 4}v${N + 4}h-${N + 4}z"/><path fill="#1B2733" d="${d}"/></svg>`;
}
