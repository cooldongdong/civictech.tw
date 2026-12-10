// 從 civictech-squirrel-film/lib.js 搬來，讓首頁和影片用同一套撕紙零件
// @ts-nocheck
// 補間、緩動、固定種子亂數。從 civictech-video 的 fx/lib.js 複製，只留這支片用得到的部分
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, k) => a + (b - a) * k;
export const ease = {
  linear: (x) => x,
  cubic: (x) => (x < 0.5 ? 4 * x ** 3 : 1 - Math.pow(-2 * x + 2, 3) / 2),
  quint: (x) => (x < 0.5 ? 16 * x ** 5 : 1 - Math.pow(-2 * x + 2, 5) / 2),
  outExpo: (x) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x)),
  outCubic: (x) => 1 - Math.pow(1 - x, 3),
  inCubic: (x) => x ** 3,
  outBack: (x) => 1 + 2.2 * Math.pow(x - 1, 3) + 1.2 * Math.pow(x - 1, 2),
};
// t 在 a~b 之間時從 0 走到 1
export const prog = (t, a, b, e = ease.quint) => e(clamp((t - a) / (b - a)));
// a~b 之間可見，前後各 d 秒淡入淡出
export const window01 = (t, a, b, d = 0.4) => clamp((t - a) / d) * clamp((b - t) / d);

// 固定種子的亂數：每一格重算都要得到同一個結果
export function rng(seed = 1) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
