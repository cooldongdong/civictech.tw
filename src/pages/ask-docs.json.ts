// 問答機器人（右下角的「問問看」）的知識庫原料：一個專案一份、一篇行動指引一份 Markdown。
//
// 為什麼在 Astro 裡產、不另寫腳本：專案資料要先經過 src/lib/projects.ts 的整理
// （清掉只貼網址的 Intro、拿掉「不明」的 insight 行、決定分類與 slug）才端得上桌。
// 另寫一份就會有兩套整理邏輯，總有一天會對不上——網頁上看到的和機器人說的會不一樣。
//
// build 之後由 scripts/upload-ask-docs.mjs 讀 dist/ask-docs.json，上傳到 Cloudflare AI Search。
// 每份文件的 key 決定了回答時附的連結：p--<slug>.md → /p/<slug>，g--<slug>.md → /g/<slug>。

import type { APIRoute } from "astro";
import { render } from "astro:content";
import { listedProjects } from "../lib/projects";
import { getGuides } from "../lib/guides";
import { categoryBySlug } from "../data/categories";

const SITE = "https://civictech.tw";

export interface AskDoc {
  key: string;
  title: string;
  url: string;
  text: string;
  /**
   * 只有行動指引有：內文裡每個站外網址 → 它所在段落的錨點（頁面上標題的 id）。
   * 松鼠回答裡抄到這些網址時，改連到指引的那一段（見 src/lib/ask.ts 的 checkLinks）。
   * 不會上傳到 AI Search，上傳腳本只送 text。
   */
  outLinks?: Record<string, string>;
}

/**
 * 指引內文的站外網址各自落在哪個標題底下。標題 id 直接用 Astro render 出來的，跟頁面上的錨點一定一樣；
 * 內文的標題行與 render 的 headings 依出現順序一一對應（兩邊都是同一份 markdown）。
 * 同一個網址出現在好幾段，取第一次出現的那段。
 */
function outLinksOf(body: string, headings: { slug: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  let h = -1;
  let inFence = false;
  for (const line of body.split("\n")) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    if (inFence) continue;
    // 標題行本身也可能有連結（「### 第一步：[活動行事曆](…)」），算在這個標題底下
    if (/^#{1,6}\s/.test(line)) h++;
    for (const m of line.matchAll(/https?:\/\/[^\s)<>\]]+/g)) {
      const url = m[0].replace(/[.,，。、；;:：]+$/, "");
      if (/^https?:\/\/(?:www\.)?civictech\.tw(?:\/|$)/.test(url)) continue;
      out[url] ??= h >= 0 ? (headings[h]?.slug ?? "") : "";
    }
  }
  return out;
}

export const GET: APIRoute = async () => {
  const projects: AskDoc[] = listedProjects.map((p) => {
    const url = `${SITE}/p/${p.slug}`;
    const category = categoryBySlug.get(p.category)?.name;
    const lines = [
      `# ${p.name}${p.nameEn && p.nameEn !== p.name ? `（${p.nameEn}）` : ""}`,
      "",
      `類型：公民科技專案`,
      `專案頁：${url}`,
      category && `議題分類：${category}`,
      p.tags.length > 0 && `標籤：${p.tags.join("、")}`,
      "",
      ...(p.aiInsight ?? []).map((l) => `${l.label}：${l.text}`),
      p.intro && "",
      p.intro && `簡介：${p.intro}`,
      "",
      ...p.links.map((l) => `${l.label}：${l.url}`),
      p.slack && `g0v Slack 頻道：#${p.slack.name}`,
    ];
    return {
      key: `p--${p.slug}.md`,
      title: p.name,
      url,
      text: lines.filter((l) => l !== undefined && l !== false).join("\n") + "\n",
    };
  });

  const { all } = await getGuides();
  const guides: AskDoc[] = await Promise.all(
    all.map(async (g) => {
      const url = `${SITE}/g/${g.slug}`;
      const { headings } = await render(g.entry);
      return {
        key: `g--${g.slug}.md`,
        title: g.title,
        url,
        text: `# ${g.title}\n\n類型：行動指引文章\n文章頁：${url}\n\n${g.entry.body ?? ""}\n`,
        outLinks: outLinksOf(g.entry.body ?? "", headings),
      };
    }),
  );

  return new Response(JSON.stringify([...projects, ...guides]), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
