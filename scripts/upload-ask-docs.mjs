#!/usr/bin/env node
// 把黑客松鼠的知識庫（dist/ask-docs.json）上傳到 Cloudflare AI Search 的內建儲存。
//
// 用法（先 npm run build，產出 dist/ask-docs.json）：
//   CF_ACCOUNT_ID=... AI_SEARCH_ADMIN_TOKEN=... node scripts/upload-ask-docs.mjs [--dry-run] [--full]
//
// token 要有 Account › AI Search:Edit。這把是管理用的，只放本機與 GitHub Actions 的 secret，不要放進 Pages。
// Pages 上的 AI_SEARCH_TOKEN 只給 Run 權限。
//
// 做三件事：實例不存在就建一個 → 上傳有變的文件 → 知識庫裡已經沒有的文件刪掉。
//
// 為什麼只傳有變的：AI Search 對每一份上傳的文件都重新排隊建索引，內容一樣也照排（2026-12-07 實測）。
// 全部重傳 660 份要排 70～90 分鐘，這段時間新內容都還查不到；平常一次同步只動幾份。
// 怎麼知道有沒有變：AI Search 回傳的 checksum 我們算不出來（不是 md5／sha 系列），上傳時附的自訂 metadata 也會被丟掉，
// 所以自己記一份清單（manifest）：每份文件「我們的內容雜湊」與「上傳後 AI Search 給的 checksum」。
// 一份文件要同時符合兩件事才跳過：① 內容雜湊跟清單一樣 ② AI Search 上那份的 checksum 還是清單記的那個
// （有人手動傳過、或在別台機器跑過，②就會對不上，照樣重傳）。
// 清單在 ASK_MANIFEST 指的路徑（預設 node_modules/.cache/ask-docs-manifest.json）；GitHub Actions 用 cache 保存。
// 沒有清單（第一次跑、cache 被清掉）或帶 --full，就全部重傳：最壞情況跟以前一樣慢，不會漏傳。
// 平常不用手動跑：資料合併進 master 後，.github/workflows/upload-ask-docs.yml 會自動跑。
// 要手動跑時，用 master 的資料跑。preview 和正式站共用同一個實例，以 master 為準。

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";

const ACCOUNT = process.env.CF_ACCOUNT_ID;
const TOKEN = process.env.AI_SEARCH_ADMIN_TOKEN;
const INSTANCE = process.env.AI_SEARCH_INSTANCE || "civictech-tw";
const DRY = process.argv.includes("--dry-run");
const FULL = process.argv.includes("--full");
const MANIFEST = resolve(process.env.ASK_MANIFEST || new URL("../node_modules/.cache/ask-docs-manifest.json", import.meta.url).pathname);

if (!ACCOUNT || !TOKEN) {
  console.error("需要 CF_ACCOUNT_ID 與 AI_SEARCH_ADMIN_TOKEN");
  process.exit(1);
}

const BASE = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai-search/namespaces/default/instances`;

async function api(path, init = {}) {
  const res = await fetch(BASE + path, {
    ...init,
    headers: { Authorization: `Bearer ${TOKEN}`, ...(init.headers ?? {}) },
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { ok: res.ok, status: res.status, body };
}

const docs = JSON.parse(await readFile(new URL("../dist/ask-docs.json", import.meta.url), "utf8"));
console.log(`知識庫：${docs.length} 份文件`);

// 1. 實例
const got = await api(`/${INSTANCE}`);
if (got.status === 404) {
  console.log(`建立實例 ${INSTANCE}`);
  if (!DRY) {
    const made = await api("", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: INSTANCE }),
    });
    if (!made.ok) throw new Error(`建立實例失敗 ${made.status}: ${JSON.stringify(made.body)}`);
  }
} else if (!got.ok) {
  throw new Error(`讀不到實例 ${got.status}: ${JSON.stringify(got.body)}`);
}

// 2. 現有文件
async function listItems() {
  const items = new Map();
  for (let page = 1; ; page++) {
    const list = await api(`/${INSTANCE}/items?page=${page}&per_page=50`);
    if (!list.ok) {
      if (got.status === 404) break; // 剛建好的實例，還沒有東西
      throw new Error(`列出文件失敗 ${list.status}: ${JSON.stringify(list.body)}`);
    }
    const batch = list.body.result ?? [];
    for (const it of batch) items.set(it.key, it);
    const info = list.body.result_info;
    if (batch.length === 0 || !info || page * (info.per_page ?? 50) >= (info.total_count ?? 0)) break;
  }
  return items;
}
const existing = await listItems();
console.log(`AI Search 上現有 ${existing.size} 份`);

// 3. 上傳有變的。同一個 key 再傳一次會直接覆蓋（2026-11-16 實測，id 不變）
const hash = (text) => createHash("md5").update(text).digest("hex");
let manifest = null;
if (!FULL) {
  try {
    const m = JSON.parse(await readFile(MANIFEST, "utf8"));
    if (m.instance === INSTANCE && m.items) manifest = m;
  } catch {}
}
console.log(manifest ? `清單：${Object.keys(manifest.items).length} 份（${MANIFEST}）` : `沒有清單${FULL ? "（--full）" : ""}，全部重傳`);

// 新清單從「這次確定在 AI Search 上的狀態」長出來；中途失敗的那份不記，下次會重傳
const next = { instance: INSTANCE, items: {} };
let uploaded = 0;
let skipped = 0;
try {
  for (const d of docs) {
    const h = hash(d.text);
    const known = manifest?.items[d.key];
    const live = existing.get(d.key);
    if (known && known.hash === h && live && live.checksum === known.checksum && live.status !== "error") {
      next.items[d.key] = known;
      skipped++;
      continue;
    }
    uploaded++;
    if (manifest) {
      const why = !live ? "AI Search 上沒有" : !known ? "清單沒有" : known.hash !== h ? "內容變了" : live.status === "error" ? "上次索引失敗" : `AI Search 上的不是上次傳的（${live.checksum} ≠ ${known.checksum}）`;
      if (DRY || process.env.ASK_VERBOSE) console.log(`  ${DRY ? "會上傳" : "上傳"} ${d.key}：${why}`);
    }
    if (DRY) continue;
    const form = new FormData();
    form.append("file", new Blob([d.text], { type: "text/markdown" }), d.key);
    const up = await api(`/${INSTANCE}/items`, { method: "POST", body: form });
    if (!up.ok) throw new Error(`上傳 ${d.key} 失敗 ${up.status}: ${JSON.stringify(up.body)}`);
    next.items[d.key] = { hash: h, checksum: up.body.result?.checksum ?? null };
    if (uploaded % 50 === 0) console.log(`  已上傳 ${uploaded}`);
  }
} finally {
  if (!DRY) {
    await mkdir(dirname(MANIFEST), { recursive: true });
    await writeFile(MANIFEST, JSON.stringify(next));
  }
}

// 4. 刪掉已經不在知識庫裡的（例如專案在 Airtable 被下架、改了 slug）
const keys = new Set(docs.map((d) => d.key));
let removed = 0;
for (const [key, it] of existing) {
  if (keys.has(key)) continue;
  removed++;
  if (DRY) {
    console.log(`  會刪除 ${key}`);
    continue;
  }
  const del = await api(`/${INSTANCE}/items/${it.id}`, { method: "DELETE" });
  if (!del.ok) throw new Error(`刪除 ${key} 失敗 ${del.status}: ${JSON.stringify(del.body)}`);
}

console.log(`${DRY ? "（試跑）" : ""}上傳 ${uploaded} 份、沒變跳過 ${skipped} 份、刪除 ${removed} 份。索引在背景跑，每分鐘約 9 份`);

// 5. 核對：AI Search 上的文件要剛好等於這次的知識庫。對不上就讓這次執行失敗（GitHub 會寄信），
// 不要等到有人問松鼠才發現它不認得新專案（2026-12-07：知識庫 600 份、正式站 660 份，沒有任何地方叫）。
// 剛上傳完清單會延遲（實測幾秒到十幾秒才看得到新文件），所以等一下、重試幾次才算數
if (!DRY) {
  let live;
  let missing = [];
  let extra = [];
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 10_000));
    live = await listItems();
    missing = docs.map((d) => d.key).filter((k) => !live.has(k));
    extra = [...live.keys()].filter((k) => !keys.has(k));
    if (!missing.length && !extra.length) break;
  }
  const failed = [...live.values()].filter((it) => it.status === "error");
  if (missing.length || extra.length) {
    console.error(`❌ AI Search 上有 ${live.size} 份，知識庫是 ${docs.length} 份：少了 ${missing.length} 份${missing.length ? `（${missing.slice(0, 5).join("、")}…）` : ""}、多了 ${extra.length} 份`);
    process.exit(1);
  }
  console.log(`✓ AI Search 上 ${live.size} 份，跟知識庫一致${failed.length ? `；${failed.length} 份上次索引失敗，下次會重傳` : ""}`);
}
