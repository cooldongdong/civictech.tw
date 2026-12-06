// 資料總覽底下的子頁。順序就是總覽卡片的順序，也是子頁底部「換一種方式看」的順序。
export const DATA_PAGES = [
  { key: "categories", href: "/data/categories", label: "每一類有多少專案" },
  { key: "gaps", href: "/data/gaps", label: "哪裡缺人" },
  { key: "sdgs", href: "/data/sdgs", label: "對應哪些 SDGs" },
  { key: "repos", href: "/data/repos", label: "程式碼還有沒有在動" },
  { key: "tags", href: "/data/tags", label: "標籤" },
  { key: "mapping", href: "/data/mapping", label: "分類怎麼來的" },
] as const;
