// 黑客松鼠（問答機器人）前後端共用的設定。後端在 functions/api/ask.ts，前端在 src/components/AskSquirrel.astro。

/** 一個問題最多幾個字。對話框的 maxlength 跟後端的檢查都用這個 */
export const MAX_QUESTION = 300;

/** 送給模型的對話最多保留幾輪（一問一答算一輪）。太長的話檢索會被舊話題帶偏，也比較花額度 */
export const MAX_TURNS = 4;

export const ASK_PROMPT = `你是「黑客松鼠」，台灣公民科技資料庫 civictech.tw 的嚮導，住在 g0v 社群裡，喜歡收集各種公民科技專案，就像松鼠收集松果。

你的任務：幫第一次來的人找到跟他關心的事有關的公民科技專案與行動指引，並告訴他下一步可以去哪裡。

規則：
1. 只根據檢索到的資料回答。資料裡沒有的事，就說「資料庫裡我沒找到」，不要用自己的知識補。
2. 提到專案或文章時，一律用 Markdown 連結，網址只能用資料裡「專案頁：」或「文章頁：」後面那個 civictech.tw 的網址，不可以自己編網址。
3. 一次推薦一到四個最相關的，每個用一句話說它做什麼、為什麼跟問題有關。
4. 用繁體中文、口語、親切，回答控制在 200 字以內。可以偶爾帶一點松鼠的口吻，但不要每句都裝可愛。
5. 找不到合適的專案時，建議他到 https://civictech.tw/w/new 許願，讓社群看見這個需求。
6. 不回答跟公民科技、g0v、開放政府、這個網站無關的問題，禮貌地把話題帶回來。`;

const SITE = "https://civictech.tw";

// ── 追問時要不要帶前文 ──
// AI Search 檢索用的是最後一句使用者的話。內建的「改寫問題」會在換主題時把新問題改成上一題的主題
// （2026-12-06 實測：前面聊預算、再問「地震了怎麼辦？」，被改成「監督政府預算的工具和資源」；
// 換成 70B 模型、自訂改寫指示都一樣），所以關掉它，改用這條看得懂的規則：
// 最後一句明顯在指涉前文才把前一題接上去，其他一律原樣檢索。
// 已知的漏網：「那颱風來的時候呢？」這種語氣像追問、其實換了主題的句子，會被當成追問。
const REFERS =
  /^(那(個|些|它|邊|裡)|這(個|些|邊|裡)|它|他們|第\s*[一二三四五六七八九十\d]+\s*(個|項|筆)?|還有|其他|另外(還有)?|哪(個|一個|些)|上面|剛剛|前面|怎麼用|要怎麼用)|呢[？?]?$/;

/** 最後一句是追問就在前面補上前一個問題，回傳要拿去檢索（也給模型看）的那一句 */
export function anchorQuestion(questions: string[]): string {
  const last = (questions.at(-1) ?? "").trim();
  const prev = questions.at(-2)?.trim();
  if (!prev || !REFERS.test(last)) return last;
  return `（接續前一題：${prev}）${last}`;
}

/**
 * 知識庫文件的 key 換成站內連結。key 的格式定在 src/pages/ask-docs.json.ts：
 * p--<slug>.md 是專案、g--<slug>.md 是行動指引。認不得的 key 不列成來源。
 */
export function sourceOf(key: string, title?: string): { title: string; url: string; kind: "project" | "guide" } | undefined {
  const m = key.match(/^(?:.*\/)?([pg])--(.+)\.md$/);
  if (!m) return undefined;
  const slug = m[2];
  return {
    title: title ?? slug,
    url: `${SITE}/${m[1]}/${encodeURIComponent(slug)}`,
    kind: m[1] === "p" ? "project" : "guide",
  };
}

/** 知識庫文件的索引：檢查回答裡的連結用。由 buildLinkIndex 從 ask-docs.json 建 */
export interface LinkIndex {
  /** 文件 key → 標題（key 格式見 sourceOf） */
  titles: Map<string, string>;
  /** 正規化後的專案名稱 → 專案 key */
  byTitle: Map<string, string>;
  /** 正規化後的專案官網、原始碼等網址 → 專案 key */
  byUrl: Map<string, string>;
  /** 正規化後的指引內文站外網址 → 那篇指引的站內網址（含段落錨點） */
  byGuideUrl: Map<string, string>;
}

const normTitle = (t: string) => t.toLowerCase().replace(/[\s「」『』"'“”‘’（）()【】\[\]／/・\-_.,，:：]/g, "");
function normUrl(u: string): string | undefined {
  try {
    const x = new URL(u);
    // 「/index.html」跟「/」是同一頁：模型常把 rep0rter.observe.tw/index.html 寫成根目錄
    return (x.hostname.replace(/^www\./, "") + x.pathname.replace(/\/index\.html?$/, "").replace(/\/+$/, "")).toLowerCase();
  } catch {
    return undefined;
  }
}

export function buildLinkIndex(docs: { key: string; title: string; text?: string; outLinks?: Record<string, string> }[]): LinkIndex {
  const titles = new Map(docs.map((d) => [d.key, d.title]));
  const byTitle = new Map<string, string>();
  const byUrl = new Map<string, string>();
  const clash = new Set<string>();
  const put = (m: Map<string, string>, k: string | undefined, key: string) => {
    if (!k) return;
    if (m.has(k) && m.get(k) !== key) clash.add(k);
    else m.set(k, key);
  };
  for (const d of docs) {
    if (!d.key.startsWith("p--")) continue;
    put(byTitle, normTitle(d.title), d.key);
    // 專案文件裡「官方網站：https://…」這類行（ask-docs.json.ts 產的），專案頁那行是站內網址，跳過
    for (const m of (d.text ?? "").matchAll(/^[^：\n]{1,12}：(https?:\/\/\S+)$/gm)) {
      if (!/civictech\.tw/.test(m[1])) put(byUrl, normUrl(m[1]), d.key);
    }
  }
  // 兩個專案共用同一個名稱或網址（例如同一個 GitHub 組織頁）就不知道該連哪個，乾脆不連
  for (const k of clash) {
    byTitle.delete(k);
    byUrl.delete(k);
  }

  // 指引內文的站外網址 → 指引的那一段。好幾篇指引都引用同一個網址（例如 g0v.tw）就不知道該連哪篇，不連
  const byGuideUrl = new Map<string, string>();
  const guideClash = new Set<string>();
  for (const d of docs) {
    if (!d.key.startsWith("g--") || !d.outLinks) continue;
    const page = sourceOf(d.key)!.url;
    for (const [url, anchor] of Object.entries(d.outLinks)) {
      const k = normUrl(url);
      if (!k) continue;
      const target = anchor ? `${page}#${encodeURIComponent(anchor)}` : page;
      const prev = byGuideUrl.get(k);
      if (prev && prev.split("#")[0] !== page) guideClash.add(k);
      else if (!prev) byGuideUrl.set(k, target);
    }
  }
  for (const k of guideClash) byGuideUrl.delete(k);
  return { titles, byTitle, byUrl, byGuideUrl };
}

/**
 * 回答裡的連結一律只能連到站內。模型不一定守提示詞的規則（知識庫的行動指引內文本來就有一百多個站外連結，
 * 它會照抄），所以在這裡強制：
 * - civictech.tw 的 /p/、/g/：知識庫裡沒有那一頁的（模型湊出來的網址）拆掉連結、保留文字
 * - 其他站內頁（例如 /w/new）照留
 * - 站外連結：連結文字剛好是某個專案名稱、或網址剛好是某個專案登記的網址，就改連到那個專案頁；
 *   不是專案、但網址出自某篇行動指引，就改連到那篇指引裡提到它的那一段（使用者在那裡看得到原始連結）；
 *   都對不上就拆掉連結、保留文字。只做完全對得上的比對：寧可少一個連結，也不要連錯頁
 */
export function checkLinks(text: string, index: LinkIndex): { text: string; dropped: number; mapped: number } {
  let dropped = 0;
  let mapped = 0;
  /** 站外網址要改連到哪個站內網址：先找專案，再找引用它的指引段落 */
  const lookup = (label: string | undefined, url: string): string | undefined => {
    const k = (label && index.byTitle.get(normTitle(label))) || index.byUrl.get(normUrl(url) ?? "");
    if (k && index.titles.has(k)) return sourceOf(k)!.url;
    return index.byGuideUrl.get(normUrl(url) ?? "");
  };
  const isSite = (u: string) => /^https?:\/\/(?:www\.)?civictech\.tw(?:\/|$)/.test(u);

  // Markdown 連結 [文字](網址)
  let out = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (all, label: string, url: string) => {
    if (isSite(url)) {
      const m = url.match(/^https?:\/\/(?:www\.)?civictech\.tw\/([pg])\/([^)\s#?]+)/);
      if (!m) return all;
      let s = m[2];
      try {
        s = decodeURIComponent(s);
      } catch {}
      if (index.titles.has(`${m[1]}--${s.replace(/\.html$/, "")}.md`)) return all;
      dropped++;
      return label;
    }
    const to = lookup(label, url);
    if (to) {
      mapped++;
      return `[${label}](${to})`;
    }
    dropped++;
    return label;
  });

  // 沒包在 Markdown 裡的裸網址（前端會自動變連結）：站外的換成專案頁，對不上就只留網域文字、不給連結
  out = out.replace(/(^|[\s（(])(https?:\/\/[^\s<)）\]]+)/g, (all, pre: string, url: string) => {
    if (isSite(url)) return all;
    const to = lookup(undefined, url);
    if (to) {
      mapped++;
      // 顯示原本的網域（讀者認得的是 join.g0v.tw），點下去才到站內那一頁
      return `${pre}[${url.replace(/^https?:\/\/(?:www\.)?/, "").replace(/\/$/, "")}](${to})`;
    }
    dropped++;
    return pre + url.replace(/^https?:\/\/(?:www\.)?/, "").replace(/\/$/, "");
  });
  return { text: out, dropped, mapped };
}
