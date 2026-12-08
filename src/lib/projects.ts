// 把 Airtable 匯出的原始 JSON 整理成頁面能用的形狀。
//
// 這一層要處理的是資料的真實狀況，不是理想狀況：
//   - 有些名稱帶著換行或尾端空白
//   - 有 9 筆的 Intro 欄位其實只貼了一個網址（放上頁面會開天窗）
//   - 219 筆裡只有 141 筆有官網，剩下的要嘛只有 GitHub，要嘛什麼都沒有
// 這些缺口不藏起來，頁面上會直接講「這一欄還沒人填」。

import raw from "../data/projects.json";
import slackIds from "../data/slack-channels.json";
import { byImpactCategory, overrides } from "../data/classification";
import type { CategorySlug } from "../data/categories";

interface AirtableRecord {
  id: string;
  fields: Record<string, any>;
}

export interface Project {
  id: string;
  slug: string;
  name: string;
  nameEn?: string;
  intro?: string;
  /** Intro 欄位只貼了一個網址時，內文視為空，但網址留著用 */
  introIsBareUrl: boolean;
  website?: string;
  github?: string;
  document?: string;
  facebook?: string;
  tags: string[];
  impactCategories: string[];
  category: CategorySlug;
  /** 這一筆的分類是人工指定的（而不是規則推的） */
  categoryCurated: boolean;
  links: { label: string; url: string }[];
  /** AI 整理的四行介紹（做什麼／給誰／怎麼運作／討論在哪裡）。寫「不明」的那幾行不放進來——頁面上不顯示空格子 */
  aiInsight?: { label: string; text: string }[];
  aiInsightSources: string[];
  aiInsightDate?: string;
  /** 卡片與摘要用的一句話：優先用 insight 的「做什麼」，沒有才退回 Intro */
  summary?: string;
  /** g0v Slack 頻道。archiveUrl 是封存站的頻道頁；對不到 ID 時沒有（只給加入連結） */
  slack?: { name: string; archiveUrl?: string };
  /** Slack 以外的討論處（資料庫的 non-slack 欄：FB 社團、Discord、LINE 社群…）。label 依網域取 */
  venue?: { label: string; url: string };
}

// non-slack 欄的網址 → 給讀者看的名稱。認不得的網域就直接顯示網域
function venueOf(v: unknown): Project["venue"] {
  const url = cleanUrl(v);
  if (!url) return undefined;
  const rules: [RegExp, string][] = [
    [/facebook\.com\/groups\//, "Facebook 社團"],
    [/(facebook\.com|fb\.me|fb\.com)\//, "Facebook"],
    [/discord\.(gg|com)\//, "Discord"],
    [/line\.me\//, "LINE 社群"],
    [/github\.com\/.+\/discussions/, "GitHub Discussions"],
    [/threads\.(net|com)\//, "Threads"],
  ];
  const hit = rules.find(([re]) => re.test(url));
  let label = hit?.[1];
  if (!label) {
    try { label = new URL(url).hostname.replace(/^www\./, ""); } catch { return undefined; }
  }
  return { label, url };
}

const SLACK_ARCHIVE = "https://g0v-slack-archive.g0v.ronny.tw/index/channel/";

const BARE_URL = /^https?:\/\/\S+$/;

// Airtable 的「AI insight」欄是固定四行「標籤：內容」。
// 「不明」是規格要求的誠實空格，對讀者沒有資訊量，所以整行拿掉；四行都不明就當作沒有。
function parseInsight(v: unknown): { label: string; text: string }[] | undefined {
  const s = clean(v);
  if (!s) return undefined;
  const lines = s
    .split(/\n+/)
    .map((l) => l.match(/^([^：]+)：(.+)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => ({ label: m[1].trim(), text: m[2].trim() }))
    .filter((l) => !/^不明$|（詳細內容不明）$|^詳細內容不明$/.test(l.text));
  return lines.length > 0 ? lines : undefined;
}

// 資料庫沒填頻道、但 insight 的「討論在哪裡」寫了 #頻道 的（例如 #open-moneyflow），從那行取
function insightChannel(v: unknown): string | undefined {
  return typeof v === "string" ? v.match(/^討論在哪裡：.*?#([\w\-\u4e00-\u9fff]+)/m)?.[1] : undefined;
}

// 資料庫的頻道欄是人手填的：有人帶 #、有人尾巴多一個 |
function slackOf(v: unknown): Project["slack"] {
  const name = clean(typeof v === "string" ? v.replace(/[#|]/g, "") : v);
  if (!name) return undefined;
  const id = (slackIds as Record<string, string | null>)[name];
  return { name, archiveUrl: id ? SLACK_ARCHIVE + id : undefined };
}

// 來源欄一行一個網址，少數後面帶著說明（例如「（2019-02-01 快照）」），只留網址本身
function parseSources(v: unknown): string[] {
  return (clean(v) ?? "")
    .split(/\n+/)
    .map((l) => l.match(/https?:\/\/[^\s（）()]+/)?.[0])
    .filter((u): u is string => !!u);
}

function clean(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  return s.length > 0 ? s : undefined;
}

// 連結欄是人手填的：有人貼進看不見的零寬字元，也有人只打了一個字母。
// 不是 http(s) 開頭的就不放上站——一個點了會 404 的「原始碼」比沒有更糟。
function cleanUrl(v: unknown): string | undefined {
  const s = clean(typeof v === "string" ? v.replace(/[\u200B-\u200D\uFEFF]/g, "") : v);
  return s && /^https?:\/\//.test(s) ? s : undefined;
}

function isLatin(s?: string): boolean {
  return !!s && /^[\x20-\x7e]+$/.test(s);
}

function slugify(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[／/｜|]/g, "-")
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

/** 網址好讀比好打重要一點，但拉丁字能用就用——Cloudflare 的報表是按路徑統計的 */
function baseSlug(f: Record<string, any>): string {
  const en = clean(f["project name EN"]);
  const name = clean(f["project name"]) ?? "";
  if (isLatin(en)) return slugify(en!);
  if (isLatin(name)) return slugify(name);

  const gh = clean(f.github);
  const repo = gh?.match(/github\.com\/[^/]+\/([^/?#]+)/i)?.[1];
  if (repo) return slugify(repo);

  return slugify(name);
}

function resolveCategory(name: string, impact: string[]): [CategorySlug, boolean] {
  const manual = overrides[name];
  if (manual) return [manual, true];

  for (const c of impact) {
    const num = c.split("-")[0];
    const mapped = byImpactCategory[num];
    if (mapped) return [mapped, false];
  }
  return ["community", false];
}

// 「new」是推薦新專案的頁面（/p/new）。先占住，萬一有專案的 slug 剛好是 new，會被編成 new-2，不會被那一頁蓋掉
const seen = new Map<string, number>([["new", 1]]);

export const allProjects: Project[] = (raw.records as AirtableRecord[])
  .map((r) => {
    const f = r.fields;
    const name = clean(f["project name"]) ?? "";
    const introRaw = clean(f.Intro);
    const introIsBareUrl = !!introRaw && BARE_URL.test(introRaw);
    const impactCategories = (f["影響力類別"] ?? []).map((c: any) => c.name);
    const [category, categoryCurated] = resolveCategory(name, impactCategories);

    let slug = baseSlug(f) || r.id.toLowerCase();
    const dupe = seen.get(slug) ?? 0;
    seen.set(slug, dupe + 1);
    if (dupe > 0) slug = `${slug}-${dupe + 1}`;

    const aiInsight = parseInsight(f["AI insight"]);
    const website = cleanUrl(f["Website URL"]) ?? (introIsBareUrl ? introRaw : undefined);
    const github = cleanUrl(f.github);
    const document = cleanUrl(f.document);
    const facebook = cleanUrl(f["Facebook Page Link"]);

    const links = [
      website && { label: "官方網站", url: website },
      github && { label: "原始碼", url: github },
      document && { label: "專案文件", url: document },
      facebook && { label: "Facebook", url: facebook },
    ].filter(Boolean) as { label: string; url: string }[];

    return {
      id: r.id,
      slug,
      name,
      nameEn: clean(f["project name EN"]),
      intro: introIsBareUrl ? undefined : introRaw,
      introIsBareUrl,
      website,
      github,
      document,
      facebook,
      // 有幾個標籤名稱尾巴帶空白（「SEL / 情緒教育 」），不清掉的話網址和比對都會差一個字
      tags: (f["標籤"] ?? []).map((t: any) => String(t.name).trim()).filter(Boolean),
      impactCategories,
      category,
      categoryCurated,
      links,
      aiInsight,
      aiInsightSources: parseSources(f["AI insight sources"]),
      aiInsightDate: clean(f["AI insight generated"]),
      slack: slackOf(f["slack channel"]) ?? slackOf(insightChannel(f["AI insight"])),
      venue: venueOf(f["non-slack"]),
      summary: aiInsight?.find((l) => l.label === "做什麼")?.text ?? (introIsBareUrl ? undefined : introRaw),
    };
  })
  .filter((p) => p.name.length > 0);

// 覆蓋清單是按名稱比對的：Airtable 上一改名，那一筆就會安靜地掉回預設分類。讓它在 build 時掛掉
const knownNames = new Set(allProjects.map((p) => p.name));
const staleOverrides = Object.keys(overrides).filter((n) => !knownNames.has(n));
if (staleOverrides.length > 0) {
  throw new Error(`覆蓋清單裡有對不上任何專案的名稱：${staleOverrides.join("、")}`);
}

/**
 * 端得上桌的：有名字，而且至少有簡介或一個連結。
 * 其餘的仍然存在於資料庫，只是站上沒有東西可以給人看。
 */
export const listedProjects = allProjects.filter((p) => p.intro || p.links.length > 0);

export const projectsByCategory = (slug: CategorySlug) =>
  listedProjects.filter((p) => p.category === slug);

export const countByCategory = (slug: CategorySlug) => projectsByCategory(slug).length;

/** 首頁隨機卡的池子：要有話可說、也要有地方可去 */
// 首頁隨機卡片：有 insight 的「做什麼」，或簡介至少 60 字，而且至少有一個連結
export const featurePool = listedProjects.filter(
  (p) => (p.aiInsight?.some((l) => l.label === "做什麼") || (p.intro && p.intro.length >= 60)) && p.links.length > 0,
);

export const stats = {
  total: allProjects.length,
  listed: listedProjects.length,
  withIntro: allProjects.filter((p) => p.intro).length,
  /** 有一句話可以介紹的：AI insight 的「做什麼」或 Intro，兩者有一就算 */
  withSummary: allProjects.filter((p) => p.summary).length,
  withLink: allProjects.filter((p) => p.links.length > 0).length,
  featurePool: featurePool.length,
};
