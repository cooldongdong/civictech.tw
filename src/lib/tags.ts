// 標籤：Airtable 上「標籤」欄的值。比議題分類細（分到「鳥類」「路殺回報」），也比它鬆——
// 一個專案可以貼好幾個，維護者也會隨時改名、加新的。
//
// 標籤名稱多半帶前綴，例如「對策_小幫手 / 小工具」「生物-脊索動物門/鳥類」「環境-海岸與海域」。
// 前綴就是分組：「對策」講用什麼方法解決，其他講是什麼主題。
//
// 網址用標籤名稱本身（2026-12-06 決定），所以標籤在 Airtable 改名，舊網址就會 404。
// 換成紀錄 ID 網址會穩定、但讀不出是什麼；這裡選了好讀。
import { listedProjects, type Project } from "./projects";

export interface TagGroup {
  key: string;
  label: string;
  blurb: string;
}

// 順序就是資料總覽上的順序。「對策」放第一：它是另一個切法（做法），其他都是主題
export const TAG_GROUPS: TagGroup[] = [
  { key: "對策", label: "對策", blurb: "用什麼方法解決：群眾外包、小工具、模擬遊戲、開放資料……" },
  { key: "生物", label: "生物", blurb: "跟哪一類生物有關：鳥類、昆蟲、植物、外來種……" },
  { key: "環境", label: "環境", blurb: "水、垃圾、海岸、空氣、道路等環境觀測與通報。" },
  { key: "社會文化", label: "社會文化", blurb: "空間設施、文物、語言、產業與生活。" },
  { key: "防災", label: "防災", blurb: "災害回報、災後影像、社區培訓。" },
  { key: "氣象", label: "氣象", blurb: "氣象觀測與舊資料數位化。" },
  { key: "其他", label: "其他", blurb: "沒有前綴的主題標籤。" },
];

const PREFIXED = TAG_GROUPS.filter((g) => g.key !== "其他");

/** 標籤屬於哪一組。「防災」這種跟組名同名、沒有後綴的也算進那組 */
export function tagGroup(name: string): string {
  for (const g of PREFIXED) {
    if (name === g.key || name.startsWith(`${g.key}-`) || name.startsWith(`${g.key}_`)) return g.key;
  }
  return "其他";
}

/** 在分組底下顯示的名稱：拿掉前綴。「對策_小幫手 / 小工具」→「小幫手 / 小工具」 */
export function tagShortName(name: string): string {
  const g = tagGroup(name);
  if (g === "其他" || name === g) return name;
  return name.slice(g.length + 1).trim() || name;
}

/** 圖上用的更短名稱：短名稱的第一段。「水環境 / 水資源 / 水質採樣 / …」→「水環境」 */
export function tagGraphLabel(name: string): string {
  const parts = tagShortName(name).split(/\s*[/／]\s*/).filter(Boolean);
  // 生物的標籤是分類階層「脊索動物門/鳥類」：取第一段會讓鳥類、魚類、哺乳類全都叫「脊索動物門」
  if (parts.length > 1 && /門$/.test(parts[0])) return parts[1];
  return parts[0] ?? name;
}

/**
 * 網址那一段。名稱裡的「/」不能放進網址的一段，跟空白一起換成「-」，其他字照原樣。
 * 「對策_小幫手 / 小工具」→「對策_小幫手-小工具」
 */
export function tagSlug(name: string): string {
  return name
    .normalize("NFKC")
    .replace(/[\s/／]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

export const tagPath = (name: string) => `/data/tag/${tagSlug(name)}`;

export interface TagEntry {
  name: string;
  slug: string;
  group: string;
  shortName: string;
  projects: Project[];
}

const byName = new Map<string, Project[]>();
for (const p of listedProjects) {
  for (const t of new Set(p.tags)) {
    if (!byName.has(t)) byName.set(t, []);
    byName.get(t)!.push(p);
  }
}

export const allTags: TagEntry[] = [...byName]
  .map(([name, projects]) => ({
    name,
    slug: tagSlug(name),
    group: tagGroup(name),
    shortName: tagShortName(name),
    projects,
  }))
  .sort((a, b) => b.projects.length - a.projects.length || a.name.localeCompare(b.name));

// 兩個標籤換成同一個網址時，後一個會蓋掉前一個的頁面，而且不會有任何警告。寧可 build 失敗
{
  const seen = new Map<string, string>();
  for (const t of allTags) {
    const prev = seen.get(t.slug);
    if (prev) throw new Error(`兩個標籤換成同一個網址「${t.slug}」：「${prev}」與「${t.name}」。請在 src/lib/tags.ts 的 tagSlug 處理`);
    seen.set(t.slug, t.name);
  }
}

export const tagsByGroup = TAG_GROUPS.map((g) => ({
  ...g,
  tags: allTags.filter((t) => t.group === g.key),
})).filter((g) => g.tags.length > 0);
