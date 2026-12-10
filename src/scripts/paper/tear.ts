// HTML 元素的撕紙底：跟影片裡的紙片同一個做法（白紙芯錯位墊在色紙下面、毛邊、陰影），
// 只是換成 clip-path，才能用在會換行、會變寬的卡片和按鈕上。
//
// 用法：<a class="torn" data-seed="3" style="--torn-fill:…">…</a>
// 沒有 JS 時 .torn 只是一塊平的色塊（見 global.css），內容照樣看得到。
//
// 滑過去時毛邊會「沸騰」：三張預先算好的邊輪流換，一秒八格，跟影片的定格節奏一樣。

import { rng } from "./lib.js";

const FPS = 8;
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** 沿著矩形四邊每隔 step px 取一點，各自抖一下。amp 是毛邊的深度 */
function edge(w: number, h: number, seed: number, amp: number, inset: number, sides = "trbl") {
  const r = rng(seed);
  const pts: string[] = [];
  const step = 7;
  const j = () => (r() - 0.5) * amp;
  // 偶爾一個比較深的缺口，撕紙不會是均勻的鋸齒
  const nick = () => (r() < 0.08 ? (r() - 0.2) * amp * 2.4 : 0);
  const push = (x: number, y: number) => pts.push(`${x.toFixed(1)}px ${y.toFixed(1)}px`);
  const run = (x1: number, y1: number, x2: number, y2: number, nx: number, ny: number, side: string) => {
    // 不撕的那幾邊是一條直線，貼齊元素外緣（給「只撕上緣」的分隔條用）
    if (!sides.includes(side)) return push(x1 - nx * 2, y1 - ny * 2);
    const len = Math.hypot(x2 - x1, y2 - y1);
    const n = Math.max(2, Math.round(len / step));
    // 整條邊再加一個緩慢的彎，像剪刀沒有剪直
    const bow = (r() - 0.5) * amp * 1.2;
    for (let i = 0; i < n; i++) {
      const k = i / n;
      const d = inset + j() + nick() + Math.sin(k * Math.PI) * bow;
      push(x1 + (x2 - x1) * k + nx * d, y1 + (y2 - y1) * k + ny * d);
    }
  };
  run(0, 0, w, 0, 0, 1, "t");
  run(w, 0, w, h, -1, 0, "r");
  run(w, h, 0, h, 0, -1, "b");
  run(0, h, 0, 0, 1, 0, "l");
  return `polygon(${pts.join(",")})`;
}

type Torn = {
  el: HTMLElement;
  face: HTMLElement;
  core: HTMLElement;
  seed: number;
  amp: number;
  sides: string;
  frames: { face: string; core: string }[];
  timer: number;
  frame: number;
};

const all = new Set<Torn>();

function build(t: Torn) {
  const w = t.el.offsetWidth, h = t.el.offsetHeight;
  if (!w || !h) return;
  // 小東西（按鈕、標籤）毛邊淺一點，不然字會被吃掉
  const amp = t.amp || Math.min(5, Math.max(2.4, Math.min(w, h) / 22));
  t.frames = [0, 1, 2].map((i) => ({
    face: edge(w, h, t.seed * 31 + i * 7, amp, amp * 0.9, t.sides),
    // 白紙芯往左上錯開一點、毛邊更粗，露出撕開的白邊
    core: edge(w, h, t.seed * 31 + i * 7 + 3, amp * 1.5, -amp * 0.15, t.sides),
  }));
  paint(t, t.frame);
}

function paint(t: Torn, i: number) {
  const f = t.frames[i % t.frames.length];
  if (!f) return;
  t.face.style.clipPath = f.face;
  t.core.style.clipPath = f.core;
}

function boil(t: Torn, on: boolean) {
  window.clearInterval(t.timer);
  if (!on || reduced()) {
    t.frame = 0;
    paint(t, 0);
    return;
  }
  t.timer = window.setInterval(() => paint(t, ++t.frame), 1000 / FPS);
}

export function mountTorn(root: ParentNode = document) {
  const ro = new ResizeObserver((entries) => {
    for (const e of entries) {
      const t = (e.target as HTMLElement & { _torn?: Torn })._torn;
      if (t) build(t);
    }
  });
  root.querySelectorAll<HTMLElement>(".torn:not(.torn-ready)").forEach((el, n) => {
    const bg = document.createElement("span");
    bg.className = "torn-bg";
    bg.setAttribute("aria-hidden", "true");
    const core = document.createElement("span");
    core.className = "torn-core";
    const face = document.createElement("span");
    face.className = "torn-face";
    bg.append(core, face);
    el.prepend(bg);
    el.classList.add("torn-ready");
    const t: Torn = {
      el, face, core,
      seed: Number(el.dataset.seed ?? n + 1),
      amp: Number(el.dataset.amp ?? 0),
      sides: el.dataset.edges ?? "trbl",
      frames: [], timer: 0, frame: 0,
    };
    (el as HTMLElement & { _torn?: Torn })._torn = t;
    all.add(t);
    build(t);
    ro.observe(el);
    if (el.dataset.boil !== "off") {
      el.addEventListener("pointerenter", () => boil(t, true));
      el.addEventListener("pointerleave", () => boil(t, false));
      el.addEventListener("focusin", () => boil(t, true));
      el.addEventListener("focusout", () => boil(t, false));
    }
  });
}

/** 換一張紙（同一個元素、新的毛邊），給「換一個」這種動作用 */
export function retear(el: HTMLElement, seed: number) {
  const t = (el as HTMLElement & { _torn?: Torn })._torn;
  if (!t) return;
  t.seed = seed;
  build(t);
}
