// 從 civictech-squirrel-film/kit.js 搬來、只留首頁用得到的零件：首頁的森林、松鼠和介紹影片是同一套紙。
// 改這裡的形狀或濾鏡之前，先想想影片那邊要不要一起改。
// @ts-nocheck
// 座標系：影片是 960×540；首頁的森林直接用畫面的像素。
import { lerp, rng, clamp } from "./lib.js";

export const NS = "http://www.w3.org/2000/svg";
export const FPS_STOP = 8;
export const C = {
  bg: "#E8DFCC", core: "#FFFCF3", sun: "#E9A23B", pine: "#6F9170", pineFar: "#93AA8C", trunk: "#6E5240", trunk2: "#7A5A44",
  canopy: "#557A58", ground: "#A4B576", ground2: "#8EA163", cap: "#C9533C", stem: "#F3E8D2",
  fur: "#D9813F", fur2: "#B9652E", belly: "#F2DDB8", blush: "#E9876A", cone: "#7E5232", scale: "#5A371F",
  leaf: "#7FA85A", ink: "#2B2118", wish: "#9DB565", wishScale: "#5F7A36", dry: "#8C7A66", dryScale: "#5E5143",
  odd: "#7B6A93", oddScale: "#4E4166", water: "#8FB8C9", stone: "#B8B2A6", skin: "#E8B48A", hole: "#3B2A1E",
};

// ---------- 形狀 ----------
export function catmull(pts) {
  const n = pts.length, P = (i) => pts[(i + n) % n];
  let d = `M${P(0)[0].toFixed(1)},${P(0)[1].toFixed(1)}`;
  for (let i = 0; i < n; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d + "Z";
}
// 歪橢圓：半徑加 sin(3θ)、sin(5θ) 擾動，刻意不畫成正圓
export function blob(cx, cy, rx, ry, seed = 1, amp = 0.07, rot = 0) {
  const r = rng(seed), a = r() * 6.28, b = r() * 6.28, cr = Math.cos(rot), sr = Math.sin(rot);
  const pts = [];
  for (let i = 0; i < 22; i++) {
    const th = (i / 22) * Math.PI * 2;
    const k = 1 + amp * (0.6 * Math.sin(3 * th + a) + 0.4 * Math.sin(5 * th + b));
    const x = rx * k * Math.cos(th), y = ry * k * Math.sin(th);
    pts.push([cx + x * cr - y * sr, cy + x * sr + y * cr]);
  }
  return catmull(pts);
}
// 多邊形每條邊切幾段、加一點抖動，像剪刀剪歪
export function rough(points, seed = 1, amp = 2.5) {
  const r = rng(seed), out = [];
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i], [x2, y2] = points[(i + 1) % points.length];
    for (let s = 0; s < 3; s++) {
      const k = s / 3;
      out.push([lerp(x1, x2, k) + (r() - 0.5) * amp * (s ? 1 : 0.4), lerp(y1, y2, k) + (r() - 0.5) * amp * (s ? 1 : 0.4)]);
    }
  }
  return "M" + out.map((p) => p.map((v) => v.toFixed(1)).join(",")).join("L") + "Z";
}
export const rect = (x, y, w, h, seed = 1, amp = 2.5) => rough([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], seed, amp);

export function mk(tag, attrs = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.append(e);
  return e;
}
export const g = (parent, attrs = {}) => mk("g", attrs, parent);
// 一塊撕紙：底下墊錯位的白紙芯，上面是色紙。live＝會動的紙片，每格換毛邊
// 靜態紙片的濾鏡範圍是「形狀大小的倍數」，形狀越小、範圍越小，陰影會被切出直邊（樹冠上的小松果就是這樣）。
// 所以照形狀的短邊分三級：大的放寬一倍（S），中的放寬三倍半（S2），小的放寬九倍（S3），保證每塊都至少多出約 20 單位
function staticTier(d) {
  const n = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  const xs = n.filter((_, i) => i % 2 === 0), ys = n.filter((_, i) => i % 2 === 1);
  const m = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  return m >= 80 ? "S" : m >= 20 ? "S2" : "S3";
}
// 會動的紙片分成三組，各自錯開換毛邊的節奏，不會整個畫面同時一起抖
const PHASES = ["B", "B1", "B2"];
let phaseN = 0;
export function piece(parent, d, fill, live = false) {
  const gg = g(parent);
  const k = live ? PHASES[(phaseN = (phaseN * 7 + 3) % 11) % 3] : staticTier(d);
  mk("path", { d, fill: C.core, filter: `url(#tw${k})` }, gg);
  mk("path", { d, fill, filter: `url(#tr${k})` }, gg);
  return gg;
}
export const line = (parent, d, color = C.ink, w = 1.4) =>
  mk("path", { d, stroke: color, "stroke-width": w, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" }, parent);
export const show = (el, on) => el.setAttribute("opacity", on ? 1 : 0);
export const tf = (el, s) => el.setAttribute("transform", s);

// ---------- 濾鏡 ----------
// 濾鏡範圍要比形狀大得多，不然模糊的陰影會被切出直邊。
// 會動的紙片（B）都畫在自己的原點附近，用一塊固定的大範圍；背景（S）照形狀大小放寬一倍。
export function init(svg) {
  const defs = mk("defs", {}, svg);
  const REG = { S: 'x="-50%" y="-50%" width="200%" height="200%"', S2: 'x="-120%" y="-120%" width="340%" height="340%"', S3: 'x="-400%" y="-400%" width="900%" height="900%"' };
  const region = (k) => REG[k] ?? 'filterUnits="userSpaceOnUse" x="-200" y="-230" width="400" height="320"';
  // 很小的紙片（S3）扭曲、陰影都要跟著縮小，不然白色紙芯被扭得比紙片本身還大，看起來像一團白點
  defs.innerHTML = ["S", "S2", "S3", ...PHASES].map((k, pi) => `
    <filter id="tr${k}" ${region(k)}>
      <feTurbulence class="turb${k[0] === "S" ? "S" : "B"}" data-phase="${pi - 3}" type="fractalNoise" baseFrequency="0.05" numOctaves="4" seed="3" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="${k === "S3" ? 3.5 : 9}" xChannelSelector="R" yChannelSelector="G" result="d"/>
      <feGaussianBlur in="d" stdDeviation="${k === "S3" ? 1.2 : 2.4}" result="b"/>
      <feOffset in="b" dx="${k === "S3" ? 1.5 : 3}" dy="${k === "S3" ? 2 : 4}" result="o"/>
      <feColorMatrix in="o" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.38 0" result="s"/>
      <feMerge><feMergeNode in="s"/><feMergeNode in="d"/></feMerge>
    </filter>
    <filter id="tw${k}" ${region(k)}>
      <feTurbulence class="turb${k[0] === "S" ? "S" : "B"}" data-phase="${pi - 3}" data-off="11" type="fractalNoise" baseFrequency="0.06" numOctaves="4" seed="14" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="${k === "S3" ? 4 : 12}" xChannelSelector="R" yChannelSelector="G" result="d"/>
      <feOffset in="d" dx="${k === "S3" ? -1 : -2}" dy="${k === "S3" ? -1 : -2}"/>
    </filter>`).join("") + `
    <filter id="fiber" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.75" numOctaves="3" seed="7"/>
      <feColorMatrix type="matrix" values="0 0 0 0 0.42  0 0 0 0 0.3  0 0 0 0 0.18  0 0 0 -1.6 1.05"/>
    </filter>
    <filter id="soft" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="3"/><feOffset dx="3" dy="5"/>
      <feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.3 0"/>
      <feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>`;
  return defs;
}
// 定格：回傳這一格的編號與量化後的時間，並讓會動的紙片換毛邊（三張輪流）
export function stop(t) {
  const f = Math.floor(t * FPS_STOP + 1e-6), tq = f / FPS_STOP;
  // 三組節奏：第 0、1 組每格換、彼此錯開；第 2 組兩格才換一次
  document.querySelectorAll(".turbB").forEach((n) => {
    const ph = Number(n.dataset.phase), step = ph === 2 ? Math.floor(f / 2) : f + ph;
    n.setAttribute("seed", 3 + (step % 3) * 17 + ph * 5 + Number(n.dataset.off || 0));
  });
  return { f, tq };
}
export function pine(parent, x, groundY, s = 1, seed = 1, color = C.pine, trunk = C.trunk) {
  const gg = g(parent);
  piece(gg, rect(x - 6 * s, groundY - 104 * s, 12 * s, 106 * s, seed), trunk); // 頂端要伸進最下層樹冠，不然會斷開
  [[0, 70, 48], [-38, 56, 40], [-72, 40, 30]].forEach(([dy, hw, h], j) => {
    const y = groundY - 118 * s + dy * s;
    piece(gg, rough([[x, y - (h + 22) * s], [x + (hw * 0.55 + 6) * s, y + 26 * s], [x - (hw * 0.55 + 6) * s, y + 26 * s]], seed * 7 + j, 3), color);
  });
  return gg;
}
export function mushroom(parent, x, y, s = 1, seed = 1) {
  piece(parent, rough([[x - 7 * s, y - 14 * s], [x + 7 * s, y - 14 * s], [x + 8 * s, y + 8 * s], [x - 8 * s, y + 8 * s]], seed), C.stem);
  piece(parent, blob(x, y - 18 * s, 22 * s, 13 * s, seed + 2, 0.08), C.cap);
}
// ---------- 松鼠 ----------
// 零件分開，原點在兩腳中間，面向右。opts 換顏色就是不同的松鼠
export function squirrel(parent, { seed = 200, fur = C.fur, fur2 = C.fur2, belly = C.belly, senior = false } = {}) {
  const root = g(parent);
  const tail = g(root), body = g(root);
  // 尾巴是一整張紙（以前是兩張拼的，接縫的白紙邊看起來像多一顆球）：從屁股往後、往上捲，尖端向前勾
  const tr = rng(seed + 1), jj = () => (tr() - 0.5) * 3;
  piece(tail, catmull([[-12, -12], [-40, -30], [-58, -62], [-60, -98], [-46, -124], [-22, -134], [-2, -126], [2, -110], [-14, -106], [-28, -96], [-32, -72], [-22, -46], [-6, -28]].map(([x, y]) => [x + jj(), y + jj()])), fur2, true);
  if (senior) piece(tail, rect(-44, -80, 14, 11, seed + 30, 2), "#E3D3B0", true);
  piece(body, blob(0, -40, 26, 34, seed + 5), fur, true);
  piece(body, blob(6, -36, 15, 22, seed + 6), belly, true);
  if (senior) piece(body, rect(-20, -44, 11, 9, seed + 31, 2), "#C9B48E", true);
  const head = g(body);
  piece(head, blob(-6, -100, 8, 10, seed + 3, 0.08, -0.2), fur2, true); // 耳（圓一點，避免像貓）
  piece(head, blob(13, -103, 8, 10, seed + 4, 0.08, 0.2), fur2, true);
  piece(head, blob(8, -82, 25, 22, seed + 7), fur, true);
  mk("ellipse", { cx: 17, cy: -75, rx: 6, ry: 3.5, fill: C.blush, opacity: 0.8 }, head);
  const eyeSide = g(head);
  mk("ellipse", { cx: 20, cy: -86, rx: 3, ry: 3.6, fill: C.ink }, eyeSide);
  mk("circle", { cx: 32, cy: -80, r: 2.6, fill: C.ink }, eyeSide);
  const glasses = senior ? line(head, "M14,-86 a6,6 0 1,0 12,0 a6,6 0 1,0 -12,0 M14,-87 L2,-92", C.ink, 1.3) : null; // 睡著也戴著
  const eyeSleep = g(head, { opacity: 0 });
  line(eyeSleep, "M16,-86 q4,3 8,0", C.ink, 1.6);
  const eyeFront = g(head, { opacity: 0 }); // 回頭看鏡頭（反轉伏筆）
  mk("ellipse", { cx: 0, cy: -84, rx: 3, ry: 3.6, fill: C.ink }, eyeFront);
  mk("ellipse", { cx: 17, cy: -84, rx: 3, ry: 3.6, fill: C.ink }, eyeFront);
  mk("circle", { cx: 8.5, cy: -77, r: 2.4, fill: C.ink }, eyeFront);
  if (senior) line(eyeFront, "M-6,-84 a6,6 0 1,0 12,0 a6,6 0 1,0 -12,0 M11,-84 a6,6 0 1,0 12,0 a6,6 0 1,0 -12,0 M6,-84 h5", C.ink, 1.3);
  const slot = g(body); // 抱著的東西放這裡（座標以手為原點）
  const hand = g(body);
  piece(hand, blob(0, 0, 8, 5, seed + 12, 0.1, -0.3), fur, true);
  const feet = g(root);
  piece(feet, blob(-10, -3, 11, 5, seed + 13), fur2, true);
  piece(feet, blob(14, -3, 11, 5, seed + 14), fur2, true);
  const mark = mk("text", { x: 26, y: -122, "font-size": 30, "font-weight": 900, fill: C.cap, opacity: 0, "font-family": "PingFang TC, sans-serif" }, root);
  return {
    g: root, slot,
    set({ x = 0, y = 0, s = 1, flip = false, sx = 1, sy = 1, wag = 0, head: hr = 0, lookCam = false, sleep = false, mark: m = "", lean = 0, hand: hp = [20, -46], hide = false } = {}) {
      root.setAttribute("opacity", hide ? 0 : 1);
      tf(root, `translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(${lean}) scale(${(flip ? -1 : 1) * s * sx},${s * sy})`);
      tf(tail, `rotate(${wag.toFixed(1)} -20 -20)`);
      tf(head, `rotate(${hr} 8 -70)`);
      show(eyeFront, lookCam && !sleep); show(eyeSide, !lookCam && !sleep); show(eyeSleep, sleep);
      tf(hand, `translate(${hp[0]},${hp[1]})`);
      tf(slot, `translate(${hp[0] + 6},${hp[1] - 4})`);
      mark.textContent = m; show(mark, !!m);
      tf(mark, flip ? "scale(-1,1) translate(-60,0)" : "");
    },
  };
}
// ---------- 松果 ----------
const CONE = {
  wish: { fill: C.wish, sc: C.wishScale, rx: 9, ry: 12, leaf: true },
  ripe: { fill: C.cone, sc: C.scale, rx: 11, ry: 15 },
  dry: { fill: C.dry, sc: C.dryScale, rx: 10, ry: 14 },
  odd: { fill: C.odd, sc: C.oddScale, rx: 7, ry: 19 },
};
export function cone(parent, kind = "ripe", seed = 120, { eyes = false } = {}) {
  const k = CONE[kind], root = g(parent);
  piece(root, blob(0, 0, k.rx, k.ry, seed, kind === "odd" ? 0.16 : 0.06), k.fill, true);
  const rows = kind === "odd" ? 5 : 3;
  for (let i = 0; i < rows; i++) {
    // 有臉的松果，鱗片只畫在眼睛下面，不然線會像皺眉
    const y = eyes ? 5 + (i * (k.ry - 6)) / rows : -k.ry * 0.5 + (i * k.ry) / rows;
    line(root, `M${-k.rx * 0.6},${y.toFixed(1)} q${k.rx * 0.6},${k.rx * 0.35} ${k.rx * 1.2},0`, k.sc, 1.3);
  }
  if (k.leaf) piece(root, blob(3, -k.ry - 3, 4, 7, seed + 1, 0.1, 0.6), C.leaf, true);
  if (kind === "odd") [[-9, -8], [8, -2], [-8, 7]].forEach(([x, y], i) => piece(root, rough([[x, y], [x + (x < 0 ? -7 : 7), y - 3], [x, y + 4]], seed + 5 + i, 1), k.sc, true));
  let shut, open;
  if (eyes) {
    shut = line(root, `M-5,1 h3 M2,1 h3`, C.ink, 1.2);
    open = g(root, { opacity: 0 });
    mk("circle", { cx: -3.5, cy: 1, r: 1.6, fill: C.ink }, open);
    mk("circle", { cx: 3.5, cy: 1, r: 1.6, fill: C.ink }, open);
  }
  return {
    g: root,
    set({ x = 0, y = 0, s = 1, rot = 0, awake = false, hide = false } = {}) {
      root.setAttribute("opacity", hide ? 0 : 1);
      tf(root, `translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(${rot.toFixed(0)}) scale(${s})`);
      if (eyes) { show(open, awake); show(shut, !awake); }
    },
  };
}
