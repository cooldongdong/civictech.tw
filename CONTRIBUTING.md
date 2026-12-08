# 資料怎麼流動、介紹怎麼產生、怎麼一起來改

這份文件寫的是**現在實際怎麼運作**，不是理想上該怎麼運作。還沒做到的地方會直接寫出來。

civictech.tw 由兩個 repo 組成：

- [**g0v/civictech-tw-data**](https://github.com/g0v/civictech-tw-data)：把資料庫匯出成開放資料（[data.civictech.tw](https://data.civictech.tw)），也是收修改申請的地方
- **本 repo**：用那份開放資料蓋出 civictech.tw 網站

## 一、資料怎麼流動

```mermaid
flowchart TD
  A[(Airtable<br/>正本)] -->|每週一 04:17 同步| B[civictech-tw-data<br/>data/v0/]
  B --> C[data.civictech.tw<br/>開放資料]
  C -->|每週一 05:00 自動同步| D[本 repo<br/>src/data/projects.json]
  D --> E[網站<br/>civictech.tw]
  F[(HackMD<br/>行動指引原文)] -->|維護者手動跑 sync-guides.mjs| G[本 repo<br/>src/content/guides/]
  G --> E
  H[本 repo 的編輯判斷<br/>分類、文章分組] --> E
  D -->|合併進 master 後自動上傳| J[黑客松鼠的知識庫<br/>Cloudflare AI Search]
  G -->|合併進 master 後自動上傳| J
  E -->|專案頁「建議修改」、新增專案表單| I[civictech-tw-data<br/>GitHub issue]
  I -->|自動開 PR，管理員合併| A
```

每一條進來的路、以及現在有多少東西停在哪一步，畫在 [data.civictech.tw/flow](https://data.civictech.tw/flow)。

### 哪一層是正本

| 資料 | 正本在哪 | 其餘都是衍生品 |
| :--- | :--- | :--- |
| 專案（名稱、簡介、連結、AI 介紹） | **Airtable** | `data.civictech.tw`、本 repo 的 `projects.json`、網頁 |
| 行動指引文章 | **[g0v HackMD](https://g0v.hackmd.io/@jothon/guide)** | 本 repo 的 `src/content/guides/`、網頁 |
| 專案分類、文章分組 | **本 repo**（`src/data/classification.ts`、`categories.ts`、`guideGroups.ts`） | 網頁 |

改衍生品沒有用，下次同步就會被蓋掉。要改什麼，就去改它的正本。

### 跟直覺不一樣的地方

- **網站用的是快照，不是即時資料。** `data.civictech.tw` 每週一 04:17 從 Airtable 同步，網站在 05:00 由 GitHub Action（`.github/workflows/sync-data.yml`）把資料拉進 repo、commit 進 master 後上線。這是刻意的：每次資料變動都是一顆看得到差異的 commit。急的時候，維護者可以先在資料端、再在網站端各手動跑一次同步。
- **專案在 Airtable 改了，最慢要等到下週一才會出現在網站上。** Airtable 免費方案的 API 額度只夠每週抓一次。
- **分類不在 Airtable 裡，也不在開放資料裡。** 站上的十七個議題分類是這個網站自己的編輯判斷，照 2026-07 公民科技需求問卷的議題領域切。專案怎麼歸類：先看人工覆蓋清單（`classification.ts` 的 `overrides`），沒有就取 Airtable 上**第一個**影響力類別對應過去。
- **行動指引文章不在開放資料裡。** 只存在網站上。
- **有兩個正本。** 專案在 Airtable，文章在 HackMD。
- **黑客松鼠（右下角的問答機器人）的知識庫跟著 master 走，不跟著網頁走。** 專案資料或行動指引合併進 master 後，GitHub Action（`.github/workflows/upload-ask-docs.yml`）會重新產出知識庫，把有變的文件上傳到 Cloudflare AI Search。平常只傳幾份、幾分鐘內生效；上次的上傳清單不見時（例如超過 7 天沒跑）會全部重傳，要排 70～90 分鐘才全部生效，期間松鼠照舊用舊的回答。preview 和正式站共用同一份知識庫，所以 preview 上的松鼠講的是 master 的資料。

### 已知會出錯的地方

會安靜出錯的（沒有任何地方會提醒）：

1. **新專案會被預設規則分類，可能分錯。** 預設規則只看影響力類別，比問卷的分法粗。目前大約三分之一的專案是靠人工覆蓋才分對的；新專案沒有人工覆蓋。
2. **一個專案標了多個影響力類別時，只取第一個。** 順序是 Airtable 決定的，沒有人判斷過。
3. **HackMD 原文改了，網站不會知道。** 要有人重跑同步。
4. **知識庫上傳失敗，松鼠會繼續講舊資料。** 對話框寫的專案數跟它實際認得的會對不上。失敗時 GitHub 會寄信給 repo 管理員；也可以在 Actions 頁手動重跑「Upload knowledge base」。

會擋住部署的（刻意讓它失敗）：

5. **專案在 Airtable 改名，覆蓋清單就對不上，build 會失敗。** 每週同步遇到這種情況不會上線，會改推到 `data/sync-<日期>` 分支並開 issue 通知；修好覆蓋清單後再合併。專案數比上次少超過 5%、或同步腳本出錯，也一樣。
6. **同步進一篇新文章卻沒有分組，build 會失敗**，並指出是哪一篇。

## 二、專案介紹（AI insight）怎麼產生

每個專案頁上的四行介紹，是 AI 讀過這個專案的公開素材後寫的。它同時放在專案頁和開放資料的 `AI insight` 欄位。

### 為什麼是固定四行

```
做什麼：（25 字以內）
給誰、解決什麼：（40 字以內）
怎麼運作：（40 字以內）
討論在哪裡：（40 字以內）
```

它有兩種讀者：第一次接觸公民科技的人，以及被使用者整包餵進去的 AI。後者會偏重字數多的專案。原本的簡介欄位裡，字數最多的一成專案佔了全部文字的一半。所以每則介紹的結構、順序、長度都要差不多。素材裡找不到的就寫「不明」。

### 三個步驟，刻意分開

所有工具都在 [civictech-tw-data 的 `scripts/`](https://github.com/g0v/civictech-tw-data/tree/main/scripts)。

1. **採集**：`python3 scripts/insight-harvest.py <專案名稱>` 會把這個專案的 repo、官網、共筆、HackMD、Slack 封存收成一份素材包，每段都附出處和取得日期。拿不到的會明寫「抓不到」，看起來不屬於這個專案的會標 ⚠️。
2. **產生**：把 [`scripts/insight-prompt.md`](https://github.com/g0v/civictech-tw-data/blob/main/scripts/insight-prompt.md) 裡的提示詞整段複製到任何一個 AI，最後貼上素材包。**提示詞可以直接複製使用**，每一條鐵則為什麼存在也寫在同一個檔案裡。
3. **檢查**：`python3 scripts/insight-check.py insights.jsonl` 用程式逐行數字數、抓評價性用語。字數不能靠 AI 自律。

程式檢查通過之後，**還要有人對著來源看一次**。不是審文筆，是擋掉 AI 自己補上的東西。

採集要連網、要判斷素材可不可信，所以只能由腳本做；產生只吃素材包，誰都能跑、用哪個 AI 都行。分開是為了讓第二步可以交給任何人。

### 為什麼每則都標來源與產生日期

開放資料裡的 `AI insight sources` 列出實際用到的網址，`AI insight generated` 是產生日期。沒有出處的 AI 摘要無法查證；沒有日期，讀的人就分不出它是不是舊的。

### 介紹裡刻意不寫的

- **活不活躍、最後更新時間。** 這種資料很快就過期，寫進文字就會跟著變舊。試寫時也發現 AI 判斷「停擺」常常判錯。
- **評價**（重要的、創新的、成功的）。只寫做什麼、為誰做、怎麼做、在哪裡討論。

## 三、怎麼一起來改

### 修改既有專案的資料

在專案頁按「**建議修改**」（或「幫它補一句話」），填你要改的欄位就好。

送出後的流程：

1. 表單會在 civictech-tw-data 開一張 GitHub issue
2. 自動轉成一份修改申請（`edits/issue-編號.json`）並開 PR
3. 管理員看過後合併，自動寫回 Airtable
4. 下一個週一清晨的同步把它帶回開放資料，接著網站也會更新

寫回前會比對 Airtable 現在的值。如果在你送出之後有人改過同一筆，整份申請就不會寫入，PR 上會留言說明。

細節見 civictech-tw-data 的 [`edits/README.md`](https://github.com/g0v/civictech-tw-data/blob/main/edits/README.md)。

**現在的限制**：

- 需要 GitHub 帳號。沒有的話，寄信到 [g0v-jothon@googlegroups.com](mailto:g0v-jothon@googlegroups.com)，主旨加上［civictech.tw］。
- 表單只能改名稱、英文名稱、簡介、官網、原始碼、專案文件、討論的地方。
- **AI 介紹不能從表單改。** 介紹寫錯了，請在 civictech-tw-data [開一張 issue](https://github.com/g0v/civictech-tw-data/issues/new)，附上正確的來源。

### 新增一個專案

填 civictech-tw-data 的「[新增專案](https://github.com/g0v/civictech-tw-data/issues/new?template=new-project.yml)」表單：名稱、簡介、連結、討論的地方、影響力類別。流程跟修改一樣：表單自動轉成申請、開 PR，管理員看過並補上 AI 介紹後合併，下一個週一上站。

沒照表單、自己寫的 issue 不會被自動處理，要等管理員看到後手動整理，會慢很多。

新專案上站後會先套用預設分類，可能分錯（見上面「已知會出錯的地方」第 1 點）。如果你知道它該歸哪一類，請在表單的補充說明裡寫。

### 幫忙產生專案介紹

照第二節的三個步驟跑，把通過檢查的結果和素材包開一張 issue 交給我們。維護者會把它轉成申請檔（`edits/insight-*.json`）開 PR，合併後自動寫回 Airtable，下一個週一上站。

### 不同意某個專案的分類

分類是這個 repo 的編輯判斷，而且還是草稿。直接改 [`src/data/classification.ts`](src/data/classification.ts) 的 `overrides` 那一行、開 PR，或開 issue 討論。

### 行動指引文章有錯

文章的正本在 [g0v HackMD](https://g0v.hackmd.io/@jothon/guide)。請改原文或在原文留言，不要改本 repo 的 `src/content/guides/`，下次同步會被蓋掉。

### 網站本身的錯

開在[本 repo 的 issue](https://github.com/cooldongdong/civictech.tw/issues)。改程式的話，開分支、看過預覽網址再發 PR。
