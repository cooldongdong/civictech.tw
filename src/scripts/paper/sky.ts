// 首頁森林上方的天空粒子。晚上是剪紙星星，白天是陽光裡飄的小紙屑（白天有太陽，放星星會打架）。
//
// 每一顆都是一小張撕紙：白紙芯錯位墊在底下、帶一點陰影，跟森林是同一套紙。
// 動的方式有三層：
//   1. 整片天空跟著游標的方向平移，大顆（近）的移得多、小顆（遠）的移得少
//   2. 游標附近的會被吸過去、繞著游標轉、變亮；游標走了再慢慢飄回自己的位置
//   3. 閃爍是一秒八格的「定格」節奏，跟影片一樣；位置則是順的，不然跟游標會卡卡的
// 樹不動（2026-12-10 試過讓樹跟著游標動，看起來怪）。

import { rng } from "./lib.js";

type Dot = {
  hx: number; hy: number; // 自己的家
  x: number; y: number; vx: number; vy: number;
  d: number; // 深度 0.3～1，越大越近
  rot: number; spin: number; ph: number;
  s: number; // 第幾張紙
};

const NIGHT = { colors: ["#F3E8D2", "#F3E8D2", "#FFF6DF", "#EFE3C4", "#E9A23B"], core: "#FFFCF3", shadow: "rgba(0,0,0,0.45)", alpha: 0.95, star: true };
const DAY = { colors: ["#FFFCF3", "#FFFCF3", "#E9A23B", "#E9A23B", "#A4B576", "#C9533C", "#D6C9AE"], core: "#FFFCF3", shadow: "rgba(43,33,24,0.28)", alpha: 0.9, star: false };

export function mountSky(canvas: HTMLCanvasElement, host: HTMLElement, opts: { dark: () => boolean; groundTop: () => number; reduced: boolean }) {
  const ctx = canvas.getContext("2d")!;
  let W = 0, H = 0, dpr = 1;
  let dots: Dot[] = [];
  let sprites: { c: HTMLCanvasElement; r: number }[] = [];
  let mx = 0, my = 0, inside = false;
  let ox = 0, oy = 0; // 平滑過的整片平移量
  let raf = 0, on = false, t0 = performance.now();
  // 字的範圍：星星飄到標題、說明句後面時變淡，不跟字搶（手機上字佔滿整寬，最容易撞到）
  let quiet: DOMRect[] = [];
  const behindText = (x: number, y: number) => quiet.some((q) => x > q.left - 10 && x < q.right + 10 && y > q.top - 6 && y < q.bottom + 6);

  // 一小張剪紙：星星（四或五個角）或不規則的紙屑。底下先畫陰影、再畫錯位的白紙芯、最上面是色紙
  function sprite(seed: number, r: number, color: string, P: typeof DAY) {
    const rr = rng(seed);
    const pts: [number, number][] = [];
    if (P.star) {
      const n = rr() < 0.35 ? 4 : 5;
      for (let i = 0; i < n * 2; i++) {
        const a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2;
        const k = (i % 2 ? 0.42 : 1) * (0.86 + rr() * 0.28);
        pts.push([Math.cos(a) * r * k, Math.sin(a) * r * k]);
      }
    } else {
      const n = 6 + Math.floor(rr() * 3);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const k = 0.6 + rr() * 0.5;
        pts.push([Math.cos(a) * r * k, Math.sin(a) * r * k * (0.6 + rr() * 0.3)]);
      }
    }
    const pad = 4;
    const size = Math.ceil((r * 2 + pad * 2) * dpr);
    const c = document.createElement("canvas");
    c.width = c.height = size;
    const g = c.getContext("2d")!;
    g.scale(dpr, dpr);
    g.translate(r + pad, r + pad);
    const path = (dx: number, dy: number, grow: number) => {
      g.beginPath();
      pts.forEach(([x, y], i) => {
        const jx = (rr() - 0.5) * 0.8, jy = (rr() - 0.5) * 0.8; // 毛邊
        const X = x * grow + dx + jx, Y = y * grow + dy + jy;
        i ? g.lineTo(X, Y) : g.moveTo(X, Y);
      });
      g.closePath();
    };
    g.fillStyle = P.shadow; path(1, 1.6, 1); g.fill();
    if (r > 2.6) { g.fillStyle = P.core; path(-0.7, -0.7, 1.12); g.fill(); }
    g.fillStyle = color; path(0, 0, 1); g.fill();
    return { c, r: r + pad };
  }

  function build() {
    const b = host.getBoundingClientRect();
    W = b.width; H = b.height;
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    const P = opts.dark() ? NIGHT : DAY;
    const r = rng(23);
    quiet = [...host.querySelectorAll<HTMLElement>("[data-sky-quiet]")].map((e) => {
      const q = e.getBoundingClientRect();
      return new DOMRect(q.left - b.left, q.top - b.top, q.width, q.height);
    });
    sprites = [];
    for (let i = 0; i < 18; i++) {
      // 大多是小的，少數幾顆大的當主角
      const big = i % 6 === 0;
      const rad = P.star ? (big ? 6.5 + r() * 2.5 : 2.2 + r() * 3) : (big ? 6 + r() * 2.5 : 3 + r() * 2.8);
      sprites.push(sprite(100 + i, rad, P.colors[Math.floor(r() * P.colors.length)], P));
    }
    const narrow = W < 1024;
    // 適量就好：背景是陪襯，不能搶字（2026-12-10 從 110／80 顆減下來）
    const n = (P.star ? 60 : 34) * (narrow ? 0.55 : 1);
    const top = 70, bottom = Math.max(top + 80, opts.groundTop() - 30);
    dots = Array.from({ length: Math.round(n) }, (_, i) => {
      // 星星集中在上半部；紙屑均勻一點
      const ky = P.star ? Math.pow(r(), 1.5) : r();
      const hx = r() * W, hy = top + ky * (bottom - top);
      const s = Math.floor(r() * sprites.length);
      return { hx, hy, x: hx, y: hy, vx: 0, vy: 0, d: 0.3 + (sprites[s].r / 11) * 0.7, rot: r() * 6.28, spin: (r() - 0.5) * 0.004, ph: r() * 6.28, s };
    });
    draw(performance.now());
  }

  function draw(now: number) {
    const t = (now - t0) / 1000;
    const step = Math.floor(t * 8); // 一秒八格的閃爍
    const day = !opts.dark();
    // 整片天空朝游標那一邊平移（平滑跟過去）
    const tx = inside ? (mx / W - 0.5) * 2 : 0, ty = inside ? (my / H - 0.5) * 2 : 0;
    ox += (tx - ox) * 0.05; oy += (ty - oy) * 0.05;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const R = 150;
    for (const p of dots) {
      if (!opts.reduced) {
        // 白天的紙屑會被風往右帶、上下飄；晚上的星星只在原地晃一點
        if (day) {
          p.hx += 0.12 + p.d * 0.18;
          if (p.hx > W + 20) p.hx = -20;
        }
        const homeX = p.hx + ox * 22 * p.d + Math.sin(t * 0.5 + p.ph) * (day ? 6 : 1.5);
        const homeY = p.hy + oy * 10 * p.d + Math.cos(t * 0.4 + p.ph) * (day ? 8 : 1.5);
        p.vx += (homeX - p.x) * 0.012;
        p.vy += (homeY - p.y) * 0.012;
        if (inside) {
          const dx = mx - p.x, dy = my - p.y, dist = Math.hypot(dx, dy) || 1;
          if (dist < R) {
            const f = 1 - dist / R;
            // 往游標拉，但停在一圈之外，再加一點繞圈，聚成一團轉的星星而不是塌成一點
            const pull = (dist - 40) / dist * 0.03 * f;
            p.vx += dx * pull - (dy / dist) * 0.2 * f;
            p.vy += dy * pull + (dx / dist) * 0.2 * f;
          }
        }
        p.vx *= 0.88; p.vy *= 0.88;
        p.x += p.vx; p.y += p.vy;
        p.rot += p.spin + (p.vx * 0.01);
      }
      const near = inside ? Math.max(0, 1 - Math.hypot(mx - p.x, my - p.y) / R) : 0;
      const tw = opts.reduced ? 1 : 1 + 0.22 * Math.sin(step * 1.7 + p.ph * 3);
      const sp = sprites[p.s];
      const k = tw * (1 + near * 0.35);
      ctx.globalAlpha = Math.min(0.9, (day ? 0.5 + p.d * 0.25 : 0.4 + p.d * 0.35) + near * 0.3) * (behindText(p.x, p.y) ? 0.22 : 1);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.scale(k, k);
      ctx.drawImage(sp.c, -sp.r, -sp.r, sp.r * 2, sp.r * 2);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  function loop(now: number) {
    draw(now);
    raf = requestAnimationFrame(loop);
  }

  host.addEventListener("pointermove", (e) => {
    const b = canvas.getBoundingClientRect();
    mx = e.clientX - b.left; my = e.clientY - b.top; inside = true;
  }, { passive: true });
  host.addEventListener("pointerleave", () => { inside = false; });

  return {
    build,
    play(v: boolean) {
      if (opts.reduced || v === on) return;
      on = v;
      cancelAnimationFrame(raf);
      if (v) raf = requestAnimationFrame(loop);
    },
  };
}
