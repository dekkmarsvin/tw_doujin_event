# 領域詞彙

本專案的詞彙表。文件與程式碼命名以此為準；同義詞在括號中標為「避免」的說法。

先看最容易混淆的四組。

## 容易混淆的詞

### 「本站登入」與「授權外部服務」不同

| 說法 | 意思 | 狀態 |
|---|---|---|
| **本站登入** | 以 email 一次性連結取得共用 session，再依認領、活動授權或管理者身分操作社團資料、主辦工作區或管理入口；選擇工作區不授予權限 | 已上線 |
| **授權外部服務** | 使用者授權 pixiv 等服務，以便把外部內容**拉進**本站 | P2，未實作 |

前者驗證本站帳號，實際權限見[社團自助控制面](docs/contracts/circle-portal.md#入口分離)與[主辦工作區](docs/contracts/organizer-workspace.md#入口與登入)；後者把外部資料匯入本站，不是本站的登入方式。**一般參觀者公開瀏覽、收藏與規劃不需要登入。**

### 「社團」與「攤位」不是一對一

- 一個 **`CircleRecord`**（社團）可以有多筆 **`PlacementRecord`**（配置）——跨日或連號攤位。
- 一個 **攤位**（booth）在不同日可能有不同社團。
- 收藏、備註與行程掛在 `CircleRecord.id` 上，**不掛在攤位上**。

### 「場館」、「場地」與「展區」不是同一件事

| 說法 | 意思 | FF47 的值 |
|---|---|---|
| **場館**（venue） | 活動實際舉辦的建築；由活動定義選取 pinned venue record | 花博公園爭艷館 |
| **場地**（venue space） | 場館內可穩定識別的館別、樓層或展場；地圖 layout 掛在這一層 | 爭艷館展區 |
| **展區**（area） | 活動在場地內定義的攤位／展示分區；匯入代碼用於配置歸屬，地圖可畫範圍底色 | `ALL`（全區）、`A`（A–K 區）、`B`（L–W 區） |

中文介面與文件統一稱「場地」，對應既有的 venue space。程式欄位 `venueSpaceId`、資料種類 `venue-space`、資料庫欄位 `venue_space_id` 與既有 stable ID 維持不變。

**場館與場地屬於 pinned reference data，不寫死在程式或文件裡。** 活動定義只保存 stable ID assignment；production pipeline 先驗證 reference commit／hash／selection，parser 再驗證 staged records 與 assignments 後投影名稱。

展區名稱由主辦的攤位名單帶入，同一場地內正規化後同名的列跨日共用一個展區；系統自動編配內部代碼，名稱保存於 `areaLabels`。重新匯入沿用既有同名展區的代碼；不同場地的新展區使用不同代碼。沒有分區的場地使用 `ALL`，FF47 自行宣告的 `ALL` 也維持原資料語意；同一場活動有多個無分區場地時，公開資料把各自的 `ALL` 發布為 `ALL-<venueSpaceId>`，讓每個展區只屬於一個場地。Reader 顯示所選場地的全部攤位，不提供展區篩選；舊網址的 `area`／`hall` 只協助找場地。主辦的名單沒有真正的分區欄時，填進展區欄的往往是攤位代碼的排號字首——那是排，不是展區（見 [`docs/contracts/reader.md#活動地圖`](docs/contracts/reader.md#活動地圖)）。

`area` 與 `venueSpaceId` 不得互換。FF47 的 `A` 與 `B` 是同一個爭艷館展區內的活動分區，**不是兩個場地**。公開切換與逐場地地圖的行為見[活動地圖契約](docs/contracts/reader.md#活動地圖)。

**`Booth["hall"]` 的名字說謊**：它存的是展區代碼（`"A" | "B"`），不是場館。名稱是歷史遺留，且已寫進公開快照 schema，改名不是改一個識別字。**文件與新程式碼一律用「展區」／`area`。**

### 「地圖」有三層意思

| 說法 | 指什麼 |
|---|---|
| **配置圖** | 主辦提供的原始 JPG。只在 authoring 階段用來辨識與對照 |
| **layout** | 辨識後的向量資料（排、slot、柱子、出入口、服務設施） |
| **社團攤位配置圖** | 使用者可見的名稱。「向量地圖」是實作用語，**不對使用者說** |

---

## 資料

**場刊**（catalog）
本站呈現的社團與攤位資料整體。對應公開快照 `circles.json`。

**品書**（sale sheet）
社團本人提供的本次頒布資訊圖片，對應 `CircleMedia.kind = catalog`；不同於代表圖（thumbnail）與整份場刊（catalog）。「逛品書」以社團為單位瀏覽這些圖片，使用同一份場刊與補充資料，不建立另一套社團名單。

**社團模板**（circle template）
社團身分由永久配號 registry 與可審閱證據決定。活動中的正式證據是主辦攤位鍵（`eventId + day:booth`）；生成器把它與主辦當日攤位清單接起來，產生 `CircleRecord` 與 `PlacementRecord`。

**快照**（snapshot）
版本控制中的靜態 JSON 產物，是經審閱主辦基礎資料的唯一權威。`circles.json`（場刊）與 `map.json`（地圖）只由各活動主辦官方說明頁面及其可追溯證據生成；社團本人自填內容另由已驗證的 overlay 疊加。兩者合起來才是公開資料，不再有工作簿、社群試算表或其他第三方資料來源。避免只說「靜態檔」。

**補充資料 / overlay**（override）
社團自己在 `/circle` 填寫、疊加在快照之上的內容。可即時撤下，畫面上一律標示為「由社團填寫」。**「社團自述」是內部詞彙，不是介面文字**；避免說「社團資料」——那會和 `CircleRecord` 混淆。

**來源**（`SourceLink`）
一筆內容的出處：提供者、內容類型、原始連結、擷取時間與狀態。現行生產者是 `official`（主辦）與 `circle`（社團本人）；`catalog`、`social`、`media` 只保留為歷史／連結分類，不抓取第三方內容。**只有主辦提供的資料可標示為主辦單位；其他一律不得使用「官方」措辭。**`status` 是資料欄位，不轉成畫面上的信任措辭（[ADR-0036](docs/adr/0036-provenance-labels-name-the-source-not-its-trust-level.md)）。

**facet**
資料生成階段已正規化的搜尋欄位（`circleCategory`、`creatorTypes`、`referencedWorks`、`workTypes`、`ageRatings`）。`circleCategory` 只能選自活動定義所固定的主辦分類目錄；`creatorTypes`、`workTypes`、`ageRatings` 只能選自 `circle-overrides.ts` 的站方固定選項（ADR-0051）；`referencedWorks` 仍是社團自由填寫。UI 只消費，不再切割字串。

**revision**
地圖 layout 的版本號，每次發布遞增。

## 規劃

以下四者是**獨立狀態**，互不隱性改寫：

**收藏**（`FavoriteRecord`）
記錄存在即代表已收藏。含群組、備註與時間。

**收藏群組**（`FavoriteGroup`）
使用者自訂的收藏分類，`name` 必填。顏色只作輔助識別，**不得成為唯一分類依據**。

**行程**（`VisitPlanEntry`）
特定活動日的走訪計畫，狀態為 `planned` / `next` / `visited`，另含順序、購買項目與預算。

**下一站**（next）
每個活動日最多一筆。只有明確的「設為下一站」動作能建立或轉移它。

**導航模式**
把地圖暫時投影為當日行程的檢視，可隨時退出。不是一種模式狀態，不清空使用者原本的搜尋與篩選。

**規劃資料**
收藏、群組、備註、行程、購買項目與預算的總稱。只存在使用者當下的瀏覽器。

## 社團控制面

**控制面**（control plane）
與閱讀端分離的受驗證管理能力。社團自助使用 `/circle`，網站管理（認領審核、管理者名單）使用 `/admin`，主辦活動建立與發布使用 `/organizer`；各自的角色與發布邊界見[社團契約](docs/contracts/circle-portal.md)與[主辦契約](docs/contracts/organizer-workspace.md)。

**認領**（claim）
社團證明自己是某個 `CircleRecord` 的擁有者的流程。email 只證明控制信箱，認領必須另有證據。

**撤下**（takedown）
管理者即時移除某筆社團補充資料，該筆立刻自公開文件消失。

**活動後退出**（post-event opt-out）
社團選擇自己填寫的補充資料在活動結束後不再公開。範圍**只限社團自述內容**，主辦公布的社團名、攤位與日期不受影響。

## 地圖

**slot**
一格攤位，保存矩形座標。互動元素是 slot 本身，不是圖片上的座標點。

**排**（row）
地圖中一組有共同標籤的攤位格，可由多段組成；排號與方向由活動配置決定，不以 FF47 的 A–W 排為通例。

**保留／取消格**（space mark）
沒有攤位代碼的矩形地圖標記，區分保留空桌與取消攤位；它不是社團配置，不提供攤位操作，也不改動名單或攤位覆蓋。

**landmark**
非一般攤位區，保存相對矩形或多邊形，不自動辨識。類型是企業攤、舞台、其他區域、牆體／不開放、可通行區域；牆體／不開放指讀者過不去的地方（牆、樓梯間、儲藏間），名稱選填。

**場館建築**（venue building）
一個場地每場活動都一樣的部分：外框、柱子、牆體與廁所／樓梯／電梯。內建在程式裡，套用到地圖後就是一般元素；不是場館總覽，也不含出入口。

**服務設施**（service point）
場內讀者會找的服務：廁所、無障礙廁所、服務台（含大會本部）、寄物處、醫護站、樓梯、電梯、售票處、更衣室。保存一個點與固定的類型，名稱選填，用來區分同類的幾處。它掛在每份 layout，不是場館參考資料：座標是各自配置圖的像素空間。編輯器把柱子、出入口與非一般攤位區的放置工具統稱「設施」，讀者端的「設施」清單則同時列出出入口、服務設施與具名區域；「服務設施」只指這九類。

**文字註記與動線箭頭**（note / path）
人工維護的短純文字矩形與有向折線，屬於單張活動日 × 場地地圖。時段可作註記原文，沒有時間解析、跨日同步或提醒；地圖複製保留內容，修改複本不回寫來源。不算攤位或設施，不產生社團操作；與攤位碰撞的草稿可保存修正，但送審與發布須移開。

**本機 authoring**
歷史上的獨立 `/editor` 工具，已依 [ADR-0049](docs/adr/0049-the-local-authoring-backup-is-withdrawn.md)退場。現在在本機測試地圖編輯時，使用與正式環境相同的主辦工作區，見[本機開發](docs/runbooks/local-development.md#authoring-環境)。

**Organizer authoring**
Organizer 在受驗證的 Web UI 準備活動、場館、攤位及地圖，經檢查、預覽、送審與管理者核准後發布的流程。它修改 Organizer-owned data，不授權 Circle 修改 placement；現行行為見[主辦單位工作區契約](docs/contracts/organizer-workspace.md)，產品完成目標見 [`PRODUCT.md`](PRODUCT.md#mvp-definition-of-done)。

**活動別稱**（`aliases`）
主辦與讀者用來稱呼這場活動的其他名字，例如「FF47」「CH20 百合ONLY」。屬於活動定義，由主辦在工作區填寫、隨核准發布；第一個是活動簡稱。沒有別稱時活動資料不帶這個欄位（[ADR-0068](docs/adr/0068-published-event-settings-are-declared-amendments.md)）。避免稱為「關鍵字」——它是活動的名字，不是搜尋用的標籤。

**候選活動**（organizer candidate）
主辦單位工作區中用於首次發布或已發布活動更正的版本化內容，以 `candidateId` 定址。候選與公開資料分離，即使共用 `eventId` 也不直接改寫公開快照；狀態轉換見[主辦契約](docs/contracts/organizer-workspace.md#候選活動的狀態)。

**approval snapshot**
送審當下固定下來的候選內容（草稿、匯入來源 metadata、全部攤位列與每份地圖），以其 SHA-256 作為核准對象。核准的是這個 hash，不是「目前的草稿」；之後的修改只能建立新 revision。

**地圖草稿**（map draft）
主辦工作區裡，候選活動每個活動日 × 場地一份的版本化地圖，隨候選送審。地圖貢獻者角色已依 #546 移除。

## 工程

**gate**
適用於該次交付的必要檢查；指令與適用範圍見[本機開發與驗證](docs/runbooks/local-development.md#共同-gate)。

**產物邊界**（artifact boundary）
公開 build 中什麼必須存在、什麼絕不能存在的規則。由測試把關，不靠人工檢查。

**分期**（P0 / P1 / P2）
產品優先級，定義見 [PRODUCT.md](PRODUCT.md#scope)。**P2 不等於待辦，也不代表一律尚未實作**；是否選入依實際需求與既有決策判斷。
