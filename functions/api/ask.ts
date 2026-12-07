// POST /api/ask — 右下角「黑客松鼠」的問答。
//
// 流程：驗 Turnstile → 整理對話 → 交給 Cloudflare AI Search（檢索＋生成一次做完，串流）→
// 一邊生成一邊轉給瀏覽器，寫完再送一次檢查過連結的定稿。
//
// 為什麼串流：2026-12-01 實測，等整段寫完要 4～7 秒，串流的第一個字約 2 秒就到（其中一半是檢索）。
// 回應格式是一行一個 JSON（application/x-ndjson）：
//   {"type":"found","n":8}            檢索完成，找到幾段資料（前端可以先說「整理中」）
//   {"type":"delta","text":"…"}       生成的一小段，前端接起來邊收邊顯示
//   {"type":"done","answer":"…","sources":[…]}  定稿：拆掉編造連結之後的完整回答，前端用它取代逐字版
//   {"type":"error","message":"…"}    中途出錯，前端照舊把這題退回輸入框
// 還沒開始串流之前的錯誤（缺變數、Turnstile、問題太長、AI Search 回非 2xx）照舊回 JSON 與狀態碼。
//
// 知識庫是 build 時產出的 dist/ask-docs.json（見 src/pages/ask-docs.json.ts），
// 由 scripts/upload-ask-docs.mjs 上傳；合併進 master 後 GitHub Action 會自動跑。
//
// 為什麼走 REST 而不是 binding：AI Search 的 Workers binding 文件沒有提到 Pages Functions，
// REST 一定能用，而且每題只多一趟同機房的請求。
//
// 需要的環境變數（Cloudflare Pages → Settings → Variables and Secrets）：
//   AI_SEARCH_TOKEN      API token，權限 Account › AI Search:Run（只需要 Run，不要給 Edit）
//   CF_ACCOUNT_ID        Cloudflare 帳號 ID
//   TURNSTILE_SECRET     跟許願池共用
//   AI_SEARCH_INSTANCE   選填，預設 civictech-tw
//   ASK_MODEL            選填，生成用的模型；不設就用 AI Search 實例的預設

import { ASK_PROMPT, MAX_QUESTION, MAX_TURNS, anchorQuestion, buildLinkIndex, checkLinks, sourceOf, type LinkIndex } from "../../src/lib/ask.ts";

interface Env {
  AI_SEARCH_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
  TURNSTILE_SECRET?: string;
  AI_SEARCH_INSTANCE?: string;
  ASK_MODEL?: string;
  ASSETS: { fetch(req: Request | string): Promise<Response> };
}

interface Context {
  request: Request;
  env: Env;
  waitUntil(p: Promise<unknown>): void;
}

type Turn = { role: "user" | "assistant"; content: string };

interface Chunk {
  score?: number;
  item?: { key?: string };
}

export async function onRequestPost({ request, env, waitUntil }: Context): Promise<Response> {
  if (!env.AI_SEARCH_TOKEN || !env.CF_ACCOUNT_ID || !env.TURNSTILE_SECRET) {
    console.error("ask: 缺環境變數");
    return reply(500, "黑客松鼠還在準備中，請稍後再來。");
  }

  let data: { messages?: unknown; turnstileToken?: unknown };
  try {
    data = await request.json();
  } catch {
    return reply(400, "送出的資料格式不對。");
  }

  const ip = request.headers.get("CF-Connecting-IP") ?? undefined;
  if (!(await passTurnstile(String(data.turnstileToken ?? ""), env.TURNSTILE_SECRET, ip))) {
    return reply(403, "沒有通過機器人驗證，請重新整理頁面再問一次。");
  }

  const turns = cleanTurns(data.messages);
  if (!turns) return reply(400, `問題要在 ${MAX_QUESTION} 字以內，而且不能是空的。`);

  const instance = env.AI_SEARCH_INSTANCE || "civictech-tw";
  const started = Date.now();
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/ai-search/namespaces/default/instances/${instance}/chat/completions`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${env.AI_SEARCH_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "system", content: ASK_PROMPT }, ...withAnchor(turns)],
        ...(env.ASK_MODEL ? { model: env.ASK_MODEL } : {}),
        stream: true,
        ai_search_options: {
          retrieval: { retrieval_type: "hybrid", max_num_results: 8 },
          // 不用 AI Search 的改寫：它會把換了主題的新問題改回上一題（見 src/lib/ask.ts 的 anchorQuestion）
          query_rewrite: { enabled: false },
        },
      }),
    },
  );

  if (!res.ok) {
    console.error(`ask: AI Search ${res.status}: ${(await res.text()).slice(0, 500)}`);
    return reply(502, res.status === 429 ? "今天問的人太多，松鼠累了，明天再來好嗎？" : "松鼠一時想不起來，請再問一次。");
  }

  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const enc = new TextEncoder();
  const send = (o: unknown) => writer.write(enc.encode(JSON.stringify(o) + "\n"));

  // 回應先交出去，內容在背景一邊收 AI Search 的串流一邊寫
  waitUntil(
    (async () => {
      let full = "";
      let chunks: Chunk[] = [];
      let firstMs: number | undefined;
      try {
        for await (const ev of sse(res.body!)) {
          if (ev.event === "chunks") {
            try {
              chunks = JSON.parse(ev.data) as Chunk[];
            } catch {}
            await send({ type: "found", n: chunks.length });
          } else if (ev.data && ev.data !== "[DONE]") {
            let piece = "";
            try {
              piece = textOf(JSON.parse(ev.data).choices?.[0]?.delta?.content);
            } catch {}
            if (!piece) continue;
            firstMs ??= Date.now() - started;
            full += piece;
            await send({ type: "delta", text: piece });
          }
        }

        const index = await linkIndex(env, request.url);
        const titles = index.titles;
        // 模型寫出來的站內連結，知識庫裡沒有那一頁的就拆掉連結、只留文字。不靠模型自律，連結一定點得到東西
        const { text: answer, dropped, mapped } = checkLinks(full.trim(), index);

        // 檢索命中的文件（除錯與記錄用，前端不顯示：命中不等於回答有用到）。同一份文件可能好幾塊都命中，只列一次
        const seen = new Set<string>();
        const sources = chunks
          .map((c) => c.item?.key)
          .filter((k): k is string => !!k && !seen.has(k) && !!seen.add(k))
          .map((k) => sourceOf(k, titles.get(k)))
          .filter((s) => s !== undefined)
          .slice(0, 5);

        // 量速度與額度用：first 是第一個字出現的時間，ms 是寫完的時間
        console.log(JSON.stringify({ ask: true, first: firstMs, ms: Date.now() - started, turns: turns.length, chunks: chunks.length, dropped, mapped }));

        if (!answer) await send({ type: "error", message: "松鼠一時想不起來，請再問一次。" });
        else await send({ type: "done", answer, sources });
      } catch (e) {
        console.error("ask: 串流中斷", e);
        await send({ type: "error", message: "松鼠一時想不起來，請再問一次。" }).catch(() => {});
      } finally {
        await writer.close().catch(() => {});
      }
    })(),
  );

  return new Response(readable, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/** 把 Server-Sent Events 拆成一則一則 {event, data}。AI Search 先送 event: chunks，再送 OpenAI 格式的 data 行 */
async function* sse(body: ReadableStream<Uint8Array>): AsyncGenerator<{ event?: string; data: string }> {
  const dec = new TextDecoder();
  let buf = "";
  const parse = (block: string) => {
    let event: string | undefined;
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    return { event, data: data.join("\n") };
  };
  for await (const part of body as unknown as AsyncIterable<Uint8Array>) {
    buf += dec.decode(part, { stream: true }).replace(/\r\n/g, "\n");
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (block.trim()) yield parse(block);
    }
  }
  if (buf.trim()) yield parse(buf);
}

/** 最後一句是追問的話，換成接上前一題的版本（只影響送給 AI Search 的那份，存在前端的對話不變） */
function withAnchor(turns: Turn[]): Turn[] {
  const asked = turns.filter((t) => t.role === "user").map((t) => t.content);
  const anchored = anchorQuestion(asked);
  return turns.map((t, i) => (i === turns.length - 1 ? { ...t, content: anchored } : t));
}

function cleanTurns(v: unknown): Turn[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const turns = v
    .filter((t) => t && (t.role === "user" || t.role === "assistant") && typeof t.content === "string")
    .map((t) => ({ role: t.role, content: String(t.content).trim().slice(0, 2000) }) as Turn)
    .filter((t) => t.content)
    .slice(-MAX_TURNS * 2);
  const last = turns.at(-1);
  if (!last || last.role !== "user" || last.content.length > MAX_QUESTION) return undefined;
  // 從使用者那一句開始，模型才不會把半截的上一輪當成開場
  while (turns[0]?.role !== "user") turns.shift();
  return turns;
}

function textOf(c: unknown): string {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((p) => (typeof p?.text === "string" ? p.text : "")).join("");
  return "";
}

// 連結索引從同一次部署的 ask-docs.json 建，跟知識庫是同一份來源
let indexCache: LinkIndex | undefined;
async function linkIndex(env: Env, url: string): Promise<LinkIndex> {
  if (indexCache) return indexCache;
  try {
    const res = await env.ASSETS.fetch(new URL("/ask-docs.json", url).toString());
    const docs = (await res.json()) as { key: string; title: string; text: string; outLinks?: Record<string, string> }[];
    indexCache = buildLinkIndex(docs);
  } catch (e) {
    // 讀不到就沒辦法檢查連結，checkLinks 會把連結全部拆掉——寧可少連結，不要壞連結
    console.error("ask: 讀不到 ask-docs.json", e);
    return buildLinkIndex([]);
  }
  return indexCache;
}

function reply(status: number, message: string): Response {
  return Response.json({ ok: false, message }, { status });
}

async function passTurnstile(token: string, secret: string, ip?: string): Promise<boolean> {
  if (!token) return false;
  const form = new FormData();
  form.append("secret", secret);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  const out = (await res.json()) as { success?: boolean };
  return out.success === true;
}
