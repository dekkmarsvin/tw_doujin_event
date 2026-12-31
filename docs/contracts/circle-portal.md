# 社團入口契約

## 工作區頂欄

社團可切換到所有未結束的活動，以及本帳號有認領的已結束活動；直接進入其他場認領時保留連結指定的活動。頭像面板提供認領狀態、語言、通知設定、完整帳號、到期時間與登出。編輯社團時，頂欄顯示未儲存、儲存中或最近成功儲存的時間。


**實作**：[`app/booth-guide/`](../../app/booth-guide)
**測試**：`tests/booth-guide.test.mjs`、`tests/browser/portal-circle-claim.mjs`

參展社團在獨立入口 `/circle` 維護**自己的**公開資料。它**補充**而非取代人工快照發布：主辦提供的攤位與社團身分仍由版本控制的快照決定，社團填寫的內容是疊加其上、可即時撤下的補充層。

**實作**：[`app/circle-portal/`](../../app/circle-portal)、[`app/public-header.ts`](../../app/public-header.ts)、[`app/workspace-nav.tsx`](../../app/workspace-nav.tsx)、[`app/circle-share.ts`](../../app/circle-share.ts)、[`app/circle-share-image.ts`](../../app/circle-share-image.ts)、[`app/catalog-image-prepare.ts`](../../app/catalog-image-prepare.ts)、[`app/hosted-thumbnails.ts`](../../app/hosted-thumbnails.ts)、[`app/admin/admin-review-queue.tsx`](../../app/admin/admin-review-queue.tsx)、[`app/admin/claim-batch.ts`](../../app/admin/claim-batch.ts)、[`app/circle-portal-handlers.ts`](../../app/circle-portal-handlers.ts)、[`app/circle-overrides.ts`](../../app/circle-overrides.ts)、[`app/mail-letter.ts`](../../app/mail-letter.ts)、[`app/portal-crypto.ts`](../../app/portal-crypto.ts)、[`db/identity-repository.ts`](../../db/identity-repository.ts)、[`functions/`](../../functions)
**測試**：`tests/api-circle.test.mjs`、`tests/api-admin.test.mjs`、`tests/public-artifact.test.mjs`、`tests/admin-claim-batch.test.mjs`、`tests/circle-overrides.test.mjs`、`tests/catalog-images.test.mjs`、`tests/circle-page-share-component.test.mjs`、`tests/circle-share-image.test.mjs`、`tests/identity-repository.test.mjs`、`tests/mail-letter.test.mjs`、`tests/portal-crypto.test.mjs`、`tests/portal-transport.test.mjs`
**部署與密鑰**：[部署 runbook](../runbooks/deployment.md)
**通知**：`app/notification-delivery.ts`、`app/account-notifications.ts`、`app/review-notifications.ts`、`app/portal-mail.ts`、`app/account-notification-settings.tsx`、`db/account-notification-repository.ts`、`functions/_after-write.ts`；測試 `tests/notification-delivery.test.mjs`
**實作**：`app/portal-sign-in.tsx`、`app/portal-sign-in.module.css`
**測試**：[tests/browser/portal-circle-claim.mjs](../../tests/browser/portal-circle-claim.mjs)、[tests/browser/portal-organizer-entry.mjs](../../tests/browser/portal-organizer-entry.mjs)

> **活動範圍**：`/circle` 是跨活動共用入口，寫入面與公開讀取面都支援多活動；帳號跨活動、認領逐活動，`env.EVENT_ID` 只是請求沒有指名活動時的預設值（[ADR-0043](../adr/0043-the-circle-portal-is-event-agnostic.md)）。

> 本文的「登入」指本站帳號驗證，不是外部服務授權。資料匯入的不同入口見[資料匯入範圍](./reader.md#資料匯入範圍)。

## 公開入口與 preview 邊界

正式入口是 <https://map.kotoban.top/circle>，不在 Cloudflare Access 內；任何人都能到達登入表單，但 Turnstile、email 一次性連結、session、認領證據與管理者角色仍逐層限制實際操作。隱私告知、保存期限與刪除機制已隨公開入口上線。

Pull request 與不可變 preview deployment 位於 `*.tw-catalog.pages.dev`，繼續由 Cloudflare Access 保護。CI 使用 Service Auth token 穿過 Access 後，才執行隔離 preview D1 上的完整流程；人工測試則使用維護者身分登入 Access。production 公開、preview 閘控的決策見 [ADR-0029](../adr/0029-public-production-gated-preview.md)，驗證方式見[部署 runbook](../runbooks/first-time-setup.md#cloudflare-accessproduction-公開preview-閘控)。

遠端 E2E 在開始前核對固定 deployment 的實際 D1／R2 binding identity、環境與 commit，不以 production 筆數未變證明隔離。每 run 的保留帳號只在對應 preview sink allowlist 下成立；受 token 保護的 fixture POST／DELETE 只建立及清理保留 fixture：每 run 結束時清自己的，開始時在全域 E2E 鎖下清除已結束 run 的遺留；人工資料一律保留，不清空共用 R2。完整 reset 僅供明確啟用的 HTTP loopback 本機 disposable 環境。細節見[CI 行為](../runbooks/deployment.md#ci-行為)。

## 入口分離

- **社團登入與編輯只存在於 `/circle`，不與閱讀端共用 bundle。** 閱讀端不得出現登入介面、社團資料寫入 route 或 session cookie 名稱，由 `tests/public-artifact.test.mjs` 以建置產物比對把關。匿名行程分享另依[收藏與走訪規劃契約](./reader.md#分享行程)。
- **入口分離指的是程式邊界，不是把 `/circle` 藏起來。** 公開閱讀端依登入標記讀取 session，可在「我的」登出或前往工作區編輯；公開瀏覽、搜尋、收藏與行程仍不要求登入。活動選擇頁、活動介紹、社團公開頁與社團及主辦入口介紹頁（`/portal/`）在裝置有登入標記時查詢 session。登入有效時，這些頁面的頂欄顯示信箱首字頭像，點開依工作區頂欄相同資格顯示社團資料、主辦工作區與網站管理入口。選擇「社團資料」會帶入當頁的活動與社團。未登入時，活動選擇頁與 `/portal/` 的「登入」連到 `/circle`。活動介紹與社團公開頁分別連到 `/circle?event=<eventId>`、`/circle?event=<eventId>&circle=<circleId>`，值取自該頁的資料，由 `tests/public-artifact.test.mjs` 核對建置產物。控制面因此開在同一場、同一個社團，不落到瀏覽器上次維護或依日期選出的那場；沒有指名社團時不猜測。「使用說明」面板的「你是參展社團嗎？」段落與社團頁的「認領／管理資料」保留，仍是針對眼前活動或社團的入口；面板另有「你是活動主辦嗎？」段落，與前者一起連到 `/portal/` 介紹頁的對應段落。這些連結是純靜態 `href`：不查詢 session、不載入 Turnstile、不呼叫任何寫入 route，因此不牴觸上一條。
- 一般參觀者公開瀏覽、不需登入。社團登入**不介入**參觀者的收藏與行程。
- [主辦單位工作區](./organizer-workspace.md)的 `/organizer` 是第三個入口：與 `/circle` 共用帳號、session cookie 與本節的登入機制，各有獨立的工作區 bundle。公開介紹頁提供工作區入口；登入後的閱讀頁也為可進入主辦工作區的帳號提供連結。未登入時可從兩個入口登入，登入後頂欄依 session 顯示可用的工作區。導覽與登入畫面使用共用元件，不 import 任一工作區；登入表單以 audience 保留各自的目的地。未登入時不顯示活動選單或工作區內容，登入後才依既有目標與授權開啟。選擇工作區只是導覽，不是註冊另一種帳號，也不授予權限；同一個有效 session 進入另一邊時不再索取登入信。
- `/admin` 是獨立且 noindex 的管理入口，沿用同一 session；沒有登入表單，未登入時連向 `/circle`。非管理者不載入管理內容。`/circle` 與閱讀頁為管理者顯示待審數、上次服務檢查與管理連結；管理編輯資產不進 Reader precache。
- 認領時的社團搜尋走 `/api/circle/search`，需要 session 且只回傳比對到的社團及其攤位。搜尋結果與選定後的表單都列出該社團在這場活動的全部日期與攤位，同一天多個攤位逐一列出，已取消或已移動的攤位註明狀態。

## 登入有效期

所有帳號的登入 session 統一自成功登入起有效 **7 天**，一般讀取與已授權的操作使用同一到期時間，沒有另外的近期登入期限。登入角色與活動授權仍逐次驗證。既有較長期限的 session 亦按原登入時間套用 7 天上限；操作與輪詢不自動續期，登出或撤銷立即失效。一次性登入連結維持 15 分鐘。

`verify` 與 `session` 回傳 `expiresAt`，供前端判斷登入是否到期，不在介面顯示期限；頁面到期、回到前景時已到期，或 API 回 401 時，介面回到登入表單並提示重新登入。403 角色拒絕不視為登出。

## 索取登入連結需要通過真人驗證

`POST /api/auth/request-link` 是站上唯一不需要 session 就會產生外送郵件的路徑。它要求一枚 Cloudflare Turnstile token，由 `/circle` 的登入表單取得；決策見 [ADR-0016](../adr/0016-human-verification-guards-the-mailer.md)。

- **驗證在讀取 email 之前執行。** 驗證失敗回 `403` 並明說原因；這不破壞「不可枚舉」，因為結果與信箱是否存在無關。通過驗證之後的回應仍然一律是 `202`，不論該信箱是否已註冊、位址是否合法。
- **驗證失敗不消耗任何額度。** 每小時每信箱 5 次、每 IP 20 次的計數在驗證通過後才遞增，機器人打不到它，也打不到 D1 與郵件供應商。
- **驗證器不可達時視為未通過。** siteverify 逾時、非 2xx 或回應無法解析一律拒絕。登入連結可以一分鐘後再要一次；一個任何人都能驅動的寄信端點不行。
- **sitekey 由 `GET /api/auth/config` 供給，不編進 bundle。** 因此 preview 與 production 可以持有不同金鑰而共用同一份 build。
- 請求可帶 `audience`（`circle` 或 `organizer`，預設 `circle`）。它只決定信件內容與連結指向哪個入口，不改變驗證、額度或回應；`audience` 記在 `login_tokens` 上。
- 請求可帶 `locale`（`zh-Hant`／`en`／`ja`），省略為繁中；明確無效值在真人驗證後、信箱檢查前回 `400 invalid_locale`。登入信與 HTML `lang` 使用該語言，連結三語都明確帶 `lang`，由伺服器設定，不採用 destination 的語言選擇值；匿名請求不寫帳號偏好。英日信件標明台灣時間，token／audience 與邀請接受規則不變。
- **登入信同時寄出 HTML 與純文字兩份內容**，由 `app/mail-letter.ts` 產生。純文字版必須能單獨使用：登入連結自成一行，preview 收信槽只存這一份，E2E 從這裡取連結。有效時間以台灣時間寫出。
- Pages 登入／邀請及通知信共用 `sendPortalMail` 收件路由：啟用 D1 preview 時，測試收信槽優先於人工白名單，其餘地址拒絕且不回退 production。只有此模式的人工白名單路徑可記錄最多 300 字的 Mailgun 拒絕本文；production 不記地址或本文，即使殘留白名單設定也不能開啟。
- Pages 每次呼叫寄信 adapter 後輸出一筆 `portal.mail` 即時診斷，包含呼叫端指定的 `login_link`／`organizer_invitation` 用途，以及 `accepted`／`preview_sink`／`failed`／`unknown` 結果；只附真實 provider ID（缺失或收信槽為 null）或安全錯誤碼，不附地址、主旨、信件內容、登入連結、權杖或原始錯誤。這不是匿名 API 回傳值，也不是送達證明；不新增 webhook 或 D1 寄送歷史。Pages 串流不保存，追查方法見部署 runbook。
- **Organizer 邀請是唯一由他人代為鑄造登入連結的路徑**，因此不走本節的 Turnstile，改由三道獨立預算限制，並以 `login_tokens.minted_by` 與本人自助索取分開計數。規則寫在[主辦單位工作區契約](./organizer-workspace.md#管理者建立與邀請)。
- Turnstile 的 script 只在 `/circle` 與 `/organizer` 的登入表單載入，CSP 也只在這兩個控制面放寬，見[資料傳輸與離線契約](./reader.md#快取標頭)與 `public/_headers`。

## 從地圖接續認領

桌機社團面板與手機完整資訊底部的「認領／管理資料」連到 `/circle?event=<eventId>&circle=<circleId>`。這只是表單目的地，不宣告是否已認領，也不授予擁有權；公開閱讀端不查詢認領狀態。

- 索取社團登入連結時，請求的活動範圍與 `circleId` 一併帶到信件；僅保留可服務活動及該活動中存在的社團。信件固定指向本站 `/circle`，不接受任意轉址。
- 登入後使用受 session 保護的 `GET /api/circle/search?circle=<circleId>&event=<eventId>` 精確取得社團及 `claimed`，不下載完整場刊。`claimed` 只表示該活動已有通過的認領，不含審核中，也不指出擁有者。單一社團的答案與送出認領時的拒絕相同，但這個查詢不計入每日認領上限，也不建立認領或稽核紀錄。不存在時提供重新搜尋。
- 名稱搜尋沒有結果時，說明這場活動找不到該社團；還有其他活動可選時，一併提示從頂欄切換。搜尋失敗顯示失敗原因，不當成找不到。
- 尚未持有該社團認領時預選認領表單；他人已通過認領時不顯示表單，改用與送件拒絕相同的說明；本人認領處理中時顯示進度與「先填寫社團資料」，不重複送件；本人已通過時提供資料管理入口，並將該編輯器列在其他社團之前。
- 切換活動不沿用另一場的社團；登入連結保留目的地，因此換分頁或裝置開信也能接續。所有寫入仍受既有逐活動 claim 授權。

## 身分與擁有權

**email 一次性連結只證明控制某信箱，不證明身分。** 每一筆認領都由人工審核，沒有自動通過的途徑：審核者看社團附上的公開頁面，判斷這個帳號是不是社團本人。

認領表單只有一個必填欄位「社團公開頁面網址」（送出為 `evidence_url`）。表單不收補充說明，`evidence_note` 只留給既有認領與 API。

審核也可由所屬候選活動的有效成員，在 `/organizer` 活動內「社團管理」面板的社團認領完成。僅開放當前部署已公開活動的待審認領核准／婉拒，範圍與寫入授權重查依[主辦工作區契約](./organizer-workspace.md#活動內社團認領審核)；活動成員與網站管理者都可撤銷已通過的認領。主辦裁決與管理者裁決共用狀態與唯一擁有者約束，audit 分別記為 `claim.organizer_approve／reject／revoke` 與 `claim.admin_approve／reject／revoke`。

資料庫層保證**一個社團同時只有一位擁有者**。所有認領與撤下決策寫入稽核記錄。

已公開活動的有效成員也可撤下所屬活動的社團補充資料；名稱搜尋、選取與確認面板與 `/admin` 共用，寫入／R2 清除及清除失敗重試的活動隔離依[主辦工作區契約](./organizer-workspace.md#活動內撤下社團補充資料)。撤下不撤銷認領，也不修改主辦快照的攤位資料。`GET /api/admin/overrides?q=...&event=...` 為管理者的名稱搜尋，`POST` 沿用管理者撤下入口。

認領遭婉拒後，可由「我的社團」重新認領同一場的同一社團。重送建立新認領，審核者仍可查到舊裁決；帳號面板只顯示此社團的最近一次認領。已撤銷的認領不能循此路徑重送。

**送錯了由社團自己更正。** 社團可以**撤回自己仍在審核中的認領，再重新送出**，不需要管理者介入。

- 只有 claim 本人可以撤回，且只有 `pending` 可以撤回。已通過的認領不能用撤回放棄擁有權，管理者已裁決的也不能改寫。
- 一個帳號對同一活動同一社團只有一筆認領資料列（唯一索引）。重送沿用該列並保留其 id，稽核記錄因此不會斷；`created_at` 更新為重送當下。
- 因此**撤回不能用來繞過每日認領上限**：資料列仍在 24 小時窗內計數。
- 認領被自己撤回記為 `claim.withdrawn`，與管理者的 `claim.admin_reject`／`claim.admin_revoke` 分開。
- 送出重複認領時的錯誤訊息必須指出可執行的恢復動作，不能只說「你已經送出過」。

### 待審時先填資料，通過後公開

送出認領後不必等審核，待審中的本人就能在編輯器填寫資料，「我的社團」與認領目的地都有入口。儲存的內容是**這筆認領的草稿**（`circle_claims.draft_fields_json`），不是社團的公開內容：

- 草稿只有這筆待審認領的本人讀得到、改得了。同一社團可以有多人待審，彼此看不到對方的草稿；待審者也看不到、改不到前任擁有者留在 `circle_overrides` 的內容。
- **核准的同一個 batch 把草稿寫成社團內容並清空草稿**，隨即重建公開文件，社團不必回來再送一次。管理者核准與主辦核准都走同一處。草稿整筆取代前任留下的內容，前任的代管圖片也一併刪除；沒有草稿時，既有內容照原規則重新公開。
- 核准失敗、婉拒與撤回都不公開任何東西，之後也不能再寫入草稿。撤回後重送沿用原草稿；婉拒後重新認領，草稿從婉拒那筆移到新的一筆，舊列不留副本。
- **圖片要等通過後才能加入。** 代管圖片上傳後就有公開網址，因此待審時不能上傳，草稿也不收代表圖與品書；編輯器不顯示這兩區，並在開頭說明。分享公開頁、活動結束後的顯示與刪除資料同樣要等通過。
- 審核在編輯途中完成時，已通過者的儲存直接公開；已婉拒者的儲存被拒絕。

**公開與擁有權同生共死。** 社團補充資料是以「這個社團本人」的名義公開的，所以它只在該社團實際有人持有時出現在公開投影：`/data/events/:eventId/overrides.json` 只收目前存在**已通過認領**的社團。因此管理者撤銷一筆錯誤認領，該擁有者先前發布的內容**在同一個動作內立即停止公開**，不需要記得再執行一次「撤下」。

這是投影條件而不是資料列上的旗標，兩者的差別是實際的：撤銷不刪資料列，`previous_fields_json`、保存期限與稽核記錄都留著，之後由正確的社團完成認領時，內容依正常流程重新公開，不需要另一條復原路徑。前擁有者在撤銷後仍然不能寫入。

**自助刪除沿用這條鏈**（`DELETE /api/circle/:circleId/overrides`）。[ADR-0020](../adr/0020-self-service-deletion-reuses-the-existing-ownership-chain.md) 決定不為刪除另發「持有即代表授權」的編輯連結——既有的登入加已驗證認領已經更強，而 bearer 連結會被轉寄、留在網址列，且撤不回來。

- **「不顯示」與「刪除資料」是兩件事。** 前者（clear）寫入空值或 tombstone，資料列還在；後者刪掉資料列，`previous_fields_json` 一併消失。介面上分屬兩區，措辭不得混用。
- **刪除前顯示即將刪除的內容摘要。** pretix 在刪除前強制先匯出，本站是它的弱化版：沒有人應該在看不見標的的情況下按下去。
- **確認不得是單一按鈕，也不重寄郵件。** session 有效期 7 天，單一按鈕會讓一個久未使用的分頁抹掉全部內容；重寄郵件則會把不可逆的動作卡在送達率上。實作是把社團代號輸入一次——這條在伺服器端把關（`confirm` 必須等於該社團 id），不只是介面上的一道關。
- **擁有權掛在社團身分上，不掛在帳號上。** 移轉後新擁有者可以刪除前任寫的內容；`audit_log` 的 `override.deleted` 記下是**哪個帳號**做的，那是移轉之後唯一分得出誰做了什麼的依據。稽核不留下被刪除的內容。
- **自助刪除與到期自動清除刪掉同一組東西**，否則兩條路徑會留下不同的殘骸。這條由測試把關。

帳號本身也可自助刪除（`DELETE /api/account`）：登入中的非管理者必須輸入完整 email 確認。帳號、tokens、sessions、claims 與仍由該帳號擁有的補充資料一併刪除，公開文件同步更新，稽核個資塗銷但 action 與時間保留。管理者需先由另一位管理者移出名單。來信協助仍走維運信箱（[ADR-0019](../adr/0019-personal-data-requests-go-to-the-mailbox-not-the-issue-tracker.md)、[ADR-0027](../adr/0027-personal-data-lifecycle-and-account-deletion.md)）。

## 可編輯範圍

**可編輯，擁有者儲存後寫入公開 overlay**（待審中的認領見[待審時先填資料](#待審時先填資料通過後公開)）：販售資訊、本次品書（`catalogImages`，只能經本站上傳，見下方[媒體安全](#媒體安全)）、筆名、連結、縮圖、主辦分類目錄中的一項社團主題（`circleCategory`），以及作品／標籤類欄位（`creatorTypes`、`ageRatings`、`workTypes`、`referencedWorks`、`specialTags`）。已開啟頁面的更新時機與尚未達成的一分鐘可見性要求統一見[資料傳輸契約](./reader.md#更新可見性)。

`creatorTypes` 與 `ageRatings`（可複選）、`workTypes`（選一項）也不是自由文字：選項是 `circle-overrides.ts` 的固定清單，公開端搜尋讀同一份。寫入驗證只檢查長度與筆數，不檢查是否屬於清單——同一個驗證函式也是讀取端守門，收緊會讓既有帶舊值的資料列整列從公開文件消失（[ADR-0051](../adr/0051-three-circle-facets-move-to-fixed-options.md)）。`referencedWorks` 與 `specialTags` 仍是自由填寫。

`ageRatings` 提供全年齡、R15、R18，可複選並逐項顯示，不推導最高分級。它描述**販售內容**，同時出不同分級的本子是真的。各個已選分級的搜尋都要命中；儲存與重開保留全部值。未知舊值仍顯示為額外選項，可保留或由社團移除，不因此丟掉整列 overlay；`specialTags` 維持自由填寫。

`circleCategory` 不是自由文字：控制面與寫入驗證共用 active event 的 `circleCategories`。選項集合來自主辦公開分類頁，但某社團選了哪一項仍是社團自述，不得標示為主辦認定。主辦 base 沒有逐社團分類，因此此欄的「繼承」在介面顯示為「尚未提供」。

**永不開放**：攤位、日期、`SourceLink`。

**社團名稱不可由社團編輯。** 它仍是與主辦公布攤位清單的比對鍵；但依 ADR-0010，名稱已不再參與 `circle.id`。名稱錯誤由管理者在**上游來源與 identity evidence registry** 更正。是否開放自行改名仍由 ADR-0007 管理，不能因 ID 穩定就順帶放寬。

`circle_name_key`、`circle_name_at_claim`、`source_row_at_claim` 保留為認領當時的稽核快照，不再用名稱推測或修復 identity。認領與補充資料一律以 `c-xxxxxx` 為鍵；舊 ID 的管理端 cutover 已隨相容路徑一併移除（[ADR-0013](../adr/0013-drop-the-legacy-circle-id-compatibility-path.md)）。

### 連結順序有語意

連結清單的順序**就是顯示順序**。地圖側欄只顯示前六個，其餘留在完整詳細資訊（見[社團目錄契約](./reader.md#呈現契約)），因此編輯器必須讓作者**看得到並改得動**這個順序，並說明第六個之後的界線在哪。

側欄是參觀者決定「要不要去這攤」的地方；把排序交給作者，等於把那個決定的依據交給最清楚的人。

### 欄位有三種狀態

每個可編輯欄位都明確區分三種狀態：

1. **沿用場刊**（畫面上寫「目前顯示場刊資料」）：override 不含該鍵，繼續使用 reviewed snapshot。
2. **社團自填**（畫面上寫「目前顯示你填寫的內容」）：override 含非空值，整組取代 snapshot；陣列不逐項合併。
3. **清除此欄**（畫面上寫「目前不顯示」）：空字串、空陣列或 thumbnail tombstone 明確移除 snapshot 的既有值。

場刊資料本身有該欄內容時，編輯器必須顯示目前狀態，並提供回到場刊資料與不顯示這兩個動作（畫面上是「使用場刊資料」與「不顯示」）。場刊資料沒有該欄內容時，兩個動作對讀者的結果相同，編輯器不提供這組按鈕：清空欄位或移除全部項目就寫入 tombstone，代表圖另有「移除圖片」。兩個按鈕都是切換：目前狀態的那一個再按一次，還原作者在這個分頁裡被取代前填寫的內容；還原不寫進草稿。**這三個詞是內部詞彙**：契約、程式與 D1 用 inherit／replace／clear，介面一律寫使用者看得到的結果（#197）。不得在送出前丟掉 tombstone，否則社團只能改寫、不能明確撤下自己先前提供的內容。

### 欄位上限

上限存在的理由是：**一個社團不能讓每位讀者下載的公開文件無限膨脹**。

| 欄位 | 上限 |
|---|---|
| `pen` | 80 字 |
| `saleInfo` | 2000 字 |
| `circleCategory` | 活動分類目錄中的一項；可留空 |
| 清單類欄位項目數 | 20 |
| 清單類單項長度 | 60 字 |
| 連結數 | 12 |
| 本次品書 | 3 張 |
| 序列化後總長度 | 8192 bytes |

## 儲存前預覽

儲存會更新公開 overlay，讀者重新取得資料時即可讀到，因此送出前必須能預覽實際呈現。

`POST /api/circle/:circleId/preview` 以**閱讀端自己的投影元件**渲染草稿，唯讀、不寫入任何資料。預覽必須重用閱讀端元件，否則預覽會與實際呈現漂移。預覽卡只呈現其中一個攤位；社團有多筆配置時，卡片上方列出全部日期與攤位。

社團補充內容欄位的發布只有一條寫入路徑：「預覽並送出」先讓 server preview 重新驗證擁有權（或待審中的本人認領）、活動目錄與序列化上限，只有成功回傳的版本才能出現「確認儲存」。server preview 拒絕時不呼叫寫入端點，並保留原草稿與焦點脈絡。活動後退出與自助刪除是獨立的可逆／刪除動作，不屬於這條內容發布路徑。

草稿的即時預覽、server preview 與公開文件共用 `projectCircleDraft` 投影及閱讀端 `CircleDetails` renderer；草稿變更只重算 client projection，**不會自動送出**。確認頁可額外以「未提供」標示空白選填欄位，但不得把這些字寫入公開 projection。

嵌在預覽裡的是閱讀端元件，控制面的表單樣式不得延伸進去（`.previewFrame` 內的按鈕沿用閱讀端自己的樣式）：預覽要長得像刊出來的樣子，不是像表單。

### 未儲存的內容留在這台裝置上

編輯器很長，內容通常一次寫完，關掉分頁不該讓它全部消失。未送出的編輯逐筆認領自動存進這個瀏覽器的 `localStorage`，下次進編輯器帶回並顯示它是什麼時候寫的，附「還原為已儲存的版本」一鍵丟棄。已有儲存內容時，同一個按鈕也在「預覽並送出」左側，只要有未儲存的變更就能按，不必重新整理；按下後在下一次編輯前可用「取消還原」拿回剛才丟棄的內容。儲存成功或刪除整筆資料後即清除，與伺服器內容相同時也不保留。

「未送出的編輯」是那一次送出會寫進去的全部內容，不只欄位：代管圖片的上傳憑證也在同一次送出裡，因此要一起留下、一起丟棄。帶回其中一項卻悄悄換掉另一項，等於替社團改了它沒改的答案。

保留草稿只依賴編輯器讀到了資料列本身。即時預覽是另一個可以失敗的請求，失敗時編輯器照常編輯，因此不得拿它當保留草稿的條件。資料列本身讀取失敗時則兩邊都不做：沒有伺服器內容可比，把「與伺服器相同」當成結論會刪掉作者仍然握著的草稿。

編輯器在資料列讀取完成前顯示「正在載入已儲存內容，完成前無法編輯。」並停用欄位與「預覽並送出」。資料列讀取失敗時顯示可理解的錯誤與「重試載入已儲存內容」；重試會重新讀取，成功後才套用伺服器內容或本機草稿並開始自動保存。讀取失敗不清空欄位，也不刪除本機草稿。

同一台裝置換帳號管理同一社團時，看不到也不會清掉另一個帳號沒送出的內容。

它是**還沒送出的東西**，不是資料的第二份權威：不同步、不跨裝置，瀏覽器拒絕儲存時編輯器照常運作。

三段版面是同一條工作流，不是三種儲存語意：

- `<= 760px`：「預覽並送出」進入全畫面檢查頁，只能返回修改或確認儲存，沒有直接儲存動作。
- `761–959px`：表單保持單欄，以明確動作在同頁開啟可返回的檢查區。
- `>= 960px`：左側表單、右側 sticky 即時公開卡預覽；準備儲存時，右側切換成 server preview 確認。

## 分享公開頁

認領已通過，且這個社團在這場活動已有儲存的內容時，編輯器在填寫欄底部、儲存動作前提供「分享公開頁」：「查看公開頁」開啟[社團介紹頁](./reader.md#社團介紹頁)，「複製宣傳文字與連結」複製一段現成的貼文，瀏覽器支援系統分享時另有「分享」。

- 宣傳文字只由官方資料組成：社團名稱（官方配置目前的名稱，不是認領當時的快照）、活動名稱（有別稱時附第一個別稱）、每個可前往日期的攤位與場館，最後一行是社團頁的網址（以目前網站的網址為前綴）。只有一個場館時在全部日期之後寫一次；跨多個場館時每個日期寫出自己的場館與該場館的攤位。已取消或已移動的攤位不寫入。
- 帳號、email、登入連結、認領狀態、控制面網址與未儲存的草稿都不是這段文字的輸入，因此不可能出現在裡面。
- 攤位來自編輯器讀取的官方配置。配置尚未取得時不產生文字，「查看公開頁」「複製」與「分享」都停用並顯示正在準備；讀取失敗時說明無法取得攤位資料並提供「重新取得」，不以缺少日期與攤位的文字代替。
- 社團介紹頁只為在該活動有配置的社團產生（見[資料傳輸與離線契約](./reader.md#公開搜尋介紹頁)）。已認領但本場沒有任何配置的社團沒有公開頁，不顯示分享區塊。
- 文字同時顯示在唯讀文字框。剪貼簿拒絕時選取整段文字並請作者自行複製；關閉系統分享面板不算失敗，不顯示錯誤。
- 「製作攤位導引圖」在社團管理內開啟製作器，帶入目前社團的有效日期／場地／攤位與已儲存的代表圖。同一天同場地的多個攤位合在同一張圖，代碼全部列出並標色；相隔太遠、無法放進同一個放大畫面的攤位標在全館縮圖上。「入口路線」的路線畫到第一個攤位。有多個日期或場地時可切換。使用對應日期與場地的公開地圖，沒有地圖位置時不產出錯誤的攤位圖。
- 導引圖有兩種版型。預設的「攤位對話框」為 4:5 PNG：放大攤位周圍，用卡片指著攤位並列出日期、攤位、社團名與代表圖，另附全館縮圖；卡片不蓋住該攤位，「新刊」標籤由社團勾選，QR Code 連到社團公開頁。「入口路線」預設 4:5，可手動畫路線、調整圖片與樣式，下載 PNG 或循環 GIF；QR Code 連到公開攤位，並避開路線、入口與排名。
- 製作器附可修改、可複製的貼文文字，帶入所選攤位的日期、活動、場地、社團名、活動標籤與社團公開頁網址；剪貼簿拒絕時選取文字供自行複製，修改不儲存。
- 瀏覽器支援分享檔案時，兩種版型的「下載 PNG」旁都有「分享圖片與文字」：把目前的 PNG 與修改後的貼文文字一起交給系統分享面板；不支援時不顯示。關閉分享面板不算失敗。接收的 App 可能只採用圖片，文字仍可另外複製。
- 製作與下載在瀏覽器完成，不儲存導引圖設定、不更動社團草稿或公開分享縮圖；關閉後回到原編輯狀態。公開活動地圖的入口留待導航功能重作。
- 導引圖透過既有 `/api/circle/:circleId/thumbnail?event=...` 的 GET 讀取本人在該活動已儲存的代管代表圖，沿用登入與已通過認領的檢查，只讀資料庫保存的物件 key，不接受任意來源網址或未儲存上傳；回應不快取。外部代表圖使用匿名 CORS 載入，來源不允許匯出時提示改選裝置圖片。
- 「分享縮圖」可選品牌通用圖、目前代表圖或任一張品書，附圖片預覽。選擇是既有表單草稿的一部分，與其他欄位一起「預覽並送出／確認儲存」，還原與草稿恢復也一併處理；未儲存的選擇不改變公開頁。
- `shareImage` 存入既有 overlay；未設定時使用品牌圖。社團頁 GET 的 `og:image` 由已公開且仍可見的選擇決定，品書重排保留同一張、移除圖片回到品牌圖。其他 metadata 仍使用官方靜態資料，不產生新圖片。規則見 [ADR-0077](../adr/0077-circle-share-images-follow-published-media.md)。

## 標示

社團自填內容一律附 `provider: "由社團填寫"`、`contentType: "circle"`、`status: "unverified"` 的來源條目，且不提供偽造的原始來源連結。

來源列**只顯示 `由社團填寫` 與最後更新日期**：`status` 是資料欄位，不轉成「尚未驗證」之類的畫面措辭（[DESIGN.md](../../DESIGN.md#copy)、[ADR-0036](../adr/0036-provenance-labels-name-the-source-not-its-trust-level.md)）。

**不得以任何版面權重、措辭或官方標誌暗示已獲主辦確認。**

## 活動維度

`/circle` 服務這次部署的**每一個已發布活動**，不為第二場活動另建控制面，也不要求維護者改設定才能讓社團使用（[ADR-0043](../adr/0043-the-circle-portal-is-event-agnostic.md)）。

**帳號跨活動，授權逐活動。** magic link、session 與帳號刪除都不帶活動；認領、補充資料與代管縮圖都帶。

同一帳號亦可在 `/organizer` 申請建置活動，資格、送件開關、私人結果與管理審核依[主辦工作區契約](./organizer-workspace.md#活動申請)。Session 的 `canApplyForEvent`／`hasEventApplications` 只決定申請介面可達，不是 Organizer grant；未核准者不能讀寫任何候選。帳號刪除同步清除 pending 申請並去識別化已審核決策，不變更正式活動內容。

- **請求指名活動**：控制面每一條 event-scoped route 讀 `?event=<eventId>`。指名的活動就是這次請求唯一的授權範圍。
- **沒有指名才用預設**：`env.EVENT_ID` 只是「請求沒帶 `event` 時用哪一場」的 migration fallback。**指名一個服務不到的活動不會退回預設**——那會把針對甲活動的寫入跑在乙活動上——而是 `404`。
- **服務範圍的定義與公開 overlay 相同**：這次部署有沒有該活動的靜態資料。控制面與閱讀端因此永遠對「有哪些活動」給同一個答案，不另立活動 registry。
- **新活動不需要改 `wrangler.jsonc`，也不需要為控制面另做一次部署**：活動隨自己的資料發布進同一次 build 就能被社團使用。
- **ownership 一律用請求指名的活動判斷**：甲活動的認領對乙活動的寫入是 `403`；同一帳號可以在不同活動各自持有認領，兩者是不同的資料列，互不改寫。
- **認領 id 也逐活動判斷**：認領 id 是全域的，請求的授權範圍不是。撤回與管理者裁決都先確認該筆認領屬於請求指名的活動，否則視為不存在（`404`）。少了這道檢查，甲活動的認領可以透過乙活動的控制面被撤銷，而被重建的是乙活動的公開文件——甲活動那份會留著已撤銷的內容。
- **管理者裁決逐活動，讀取可跨活動**：`GET /api/admin/claims` 只列請求指名活動的認領；`GET /api/admin/review-queue` 回傳本部署服務活動的待審認領，以及主辦工作區的待審申請與送審數。`pendingClaimCount` 為 served 活動待審總數，`claimCounts` 按活動提供完整件數，兩者不受列表上限影響；認領列表在相同 served 範圍套用最多 500 筆。指定 `event` 時只載入該活動的認領，範圍在 SQL 的 LIMIT 前套用，不從截斷的跨活動列表篩選；不服務或空值活動回 `404`，不退回預設。`claim` 精確目的地只在同時指定的活動內優先載入該 pending 認領，已審核或不屬該活動者不替換成另一筆。每筆認領帶 `eventId` 及 `circleClaimed`，同名社團不會跨活動混為一談；前端區分待審總數與已載入筆數。核准與婉拒仍逐筆走 `POST /api/admin/claims?event=<該筆認領的活動>`。
- **活動後顯示與保存期限依該筆資料所屬活動計算**：階段與 `retention_expires_at` 都用該活動自己的 `eventEndsAt`。活動每次發布成功（含發布後更正改期），該活動 `purge` 列的 `retention_expires_at` 在同一個 batch 依新的 `eventEndsAt` 重算（[ADR-0068](../adr/0068-published-event-settings-are-declared-amendments.md)）。

控制面前端把選到的活動記在瀏覽器與 URL 上，只是一個指標，不是授權：伺服器一律以請求指名的活動作答。只有一場已發布活動時不出現選擇器，直接進入。網址沒有指名、瀏覽器也沒有記錄時，`/circle` 與 `/admin` 裡需要單一活動的區塊依台北日期開在正在舉辦的活動，其次是最快開始的活動，全部結束時才是最近結束的那場；已發布清單的順序不決定控制面開在哪一場。

## 活動後退出

社團可決定自己填寫的補充資料在活動結束後是否繼續公開（`POST /api/circle/:circleId/visibility`）。

介面上是兩個並列選項——「繼續公開」（預設）與「不再公開」——寫入即生效，不隨草稿一起送出。

- **範圍只限社團自述內容。** 主辦公布的社團名、攤位與日期不受影響，仍留在場刊。
- 退出的內容在活動結束後**完全不出現在公開文件中**，而非由用戶端隱藏。
- 公開文件在**活動階段改變時重建**——活動結束不是一次編輯，沒有任何寫入會觸發它。
- **每一次重建都以當下的活動階段重建。** 不只是階段改變那一次：活動結束後任何一次寫入（別的社團存檔、管理者撤下或撤銷認領）都會重建同一份文件，重建時若當成活動仍在進行，就會把所有退出的社團寫回去。`rebuildOverridesDoc()` 因此**不給 `phase` 預設值**，由呼叫端明講。
- **ETag 必須含活動階段**，否則快取會繼續提供已撤回的內容。
- **目前不主張任何例外。** 社團選了「不再公開」，內容就從公開文件消失，沒有附帶條件。介面上不得出現本站尚無條款可依據的保留條款——曾經寫過一句比照 Comic Market 的「學術或研究用途的有限度查閱」例外，已於使用條款就緒前移除。日後若要主張任何例外，先有條款，再改介面。

**退出的語意是「不再公開」，不是「不再持有」。** `post_event_hidden` 只在活動結束後重建公開文件時把該列濾掉，資料列本身留著。補充資料的保存期限是另一個座標軸，見下一節。

## 保存期限與清除

**憑證到期就清掉，紀錄類保留不設期限**（[ADR-0021](../adr/0021-credentials-expire-and-are-purged-records-are-kept.md)）。

**實作**：[`db/retention-purge.ts`](../../db/retention-purge.ts)、[`workers/retention-purge/`](../../workers/retention-purge)
**測試**：`tests/retention-purge.test.mjs`

各表的保存期限見[資料 inventory](./data-inventory.md#保存期現行常數)，`db/retention-purge.ts` 的 `RETENTION_WINDOWS` 是權威。

- **清除跑在獨立的排程 Worker 上**，每天一次，不掛在任何使用者請求的路徑上（[ADR-0022](../adr/0022-expiry-runs-in-a-separate-cron-worker.md)）。Cron Trigger 是 Workers 的功能，Pages 沒有；而機會性清除會讓保存期限變成流量的函數。部署方式見[部署 runbook](../runbooks/deployment.md#排程清除-worker)。
- **`login_tokens` 依 `created_at` 清除，門檻必須大於一小時。** 那張表同時是每小時速率限制的計數來源（每信箱 5 次、每 IP 20 次），依「已使用」清除會把限制打穿。`purgeExpiredRecords` 對過短的視窗直接拋錯，不是靜靜照做。
- **排程 Worker 不建立 schema。** schema 由 `migrations/` 建立；找不到的表列進 `skipped` 並跳過。這條由測試把關：對一個沒有任何表的資料庫執行清除之後，那個資料庫仍然沒有任何表。
- **每次執行寫一筆 `audit_log` 摘要**（`action = "retention.purged"`），包含什麼都沒刪的那些。這是「清除還在跑嗎」唯一的答案。
- 刪掉憑證不會立即失去證據：`auth.link_requested` 會把 IP 雜湊與 email 的 keyed HMAC 寫進 `audit_log`；IP 在 90 天後清空，帳號刪除時可連結個資會塗銷。

### 社團補充資料的保存期限

[ADR-0054](../adr/0054-the-retention-choice-is-withdrawn-publish-or-delete.md) 已撤下保存期限的介面選擇。現行表單只問活動結束後是否繼續公開；要刪除內容使用同頁的自助刪除。既有 API 與資料列的期限機制保留，與活動後是否公開分開判斷。

欄位為 `circle_overrides.retention_choice`（`keep`／`purge`）與 `retention_expires_at`，皆可為 NULL 且無 DEFAULT。NULL 表示未表態，行為同不主動刪除；`purge` 到期時間自活動結束滿 90 天起算，在寫入時保存，常數是 `app/circle-overrides.ts` 的 `OVERRIDE_RETENTION_PURGE_AFTER_MS`。

- **API 保留 `PUT /api/circle/:circleId/overrides` 的 `retention` 欄位**。缺席代表這次沒有回答，伺服器保留既有選擇，不解讀成選擇清除。
- **控制面不再問這個問題**（[ADR-0054](../adr/0054-the-retention-choice-is-withdrawn-publish-or-delete.md)）。編輯頁上只剩「活動結束後：繼續公開／不再公開」，`retention` 一律缺席，因此新資料列的 `retention_choice` 維持 NULL（語意同「保留」）。已經選過 `purge` 的資料列仍照原到期日清除，但社團在介面上看不到也改不回來。API、欄位與排程清除都沒有變動。這是 [ADR-0054](../adr/0054-the-retention-choice-is-withdrawn-publish-or-delete.md) 的決定，取代 [ADR-0018](../adr/0018-retention-is-the-circles-choice.md)「兩個選項並列、不預選、不得收進摺疊」的介面條款。
- **選了清除的資料在等待刪除期間維持公開。** `listLiveOverrides` 與公開文件不看這兩個欄位；任何在讀取端過濾它們的作法都是錯的。
- **選擇改變時寫一筆 `audit_log`**（`action = "override.retention"`，含 `choice` 與到期時間）。清除本身只記錄發生過、不留下內容，所以「當事人要求過、在哪一天」只會留在這裡。

**清除接進上面那個排程 Worker**（`db/retention-purge.ts` 的 `purgeExpiredOverrides`），與憑證清除同一個部署單位、同一次執行，不另建，每天一次，**不掛在 `/data/events/:eventId/overrides.json` 上**——那條路徑的每一次 revalidation 都是一次 Function 呼叫（[#48](https://github.com/dekkmarsvin/tw_doujin_event/issues/48)），把清除掛上去等於把它變成流量的函數。清除的三條硬約束：

- **刪的是資料列，不是加一個旗標。** `fields_json` 與 `previous_fields_json` 一併消失，沒有可以還原的殘骸。若列帶有代管縮圖，先以可重試的 R2 delete 移除物件，再刪除 D1 列；公開文件依 `DELETE ... RETURNING` 的 id 同步移除。
- **公開文件同步失去該筆，且 revision 遞增。** `overrides_doc` 是衍生資料；revision 進 ETag，不遞增的話快取會繼續提供剛被刪掉的內容。
- **`audit_log` 留下刪除發生過，但不留下被刪除的內容**：每筆刪除寫一列 `override.purged`（`subject_id` 為社團 id，`detail_json` 只有 `eventId`），每次執行另有一列 `retention.purged` 摘要。與 #54 寫入的 `override.retention` 併讀，就能回答「當事人哪天要求、系統哪天執行」。

代管縮圖的 R2 位元組會在同一次排程作業中先行刪除；R2 delete 可重複執行，若後續 D1 失敗，下一次仍能安全重試。社團自助刪除、帳號刪除與管理者撤下使用同一個順序。

## 媒體安全

社團提供的縮圖來源接受**任何 https 位址**：主機允許清單已於 [ADR-0052](../adr/0052-thumbnail-addresses-are-checked-as-images-not-hosts.md) 移除，寫入驗證只檢查協定，編輯器另外以瀏覽器實際載入該位址判斷它是不是圖片，載不出來就擋住送出。CSP `img-src` 因此是 `'self' data: https:`，見[資料傳輸與離線契約](./reader.md#快取標頭)。

依 [ADR-0012](../adr/0012-first-party-sources-only.md) 退場工作簿縮圖索引後，**社團自填是縮圖的唯一來源**。

**出處頁面與圖片署名是選填**（[ADR-0053](../adr/0053-the-thumbnail-upload-asks-for-the-picture-only.md)）：上傳自己作品的社團就是出處，逼它指一個不存在的頁面只會換來湊數的網址。有填的出處仍必須是 https，圖片署名仍受單項字數上限；空值的意思是「沒有另外標示」。沒有出處連結時，閱讀端的圖片來源列只顯示圖片署名，兩者皆空則整列不出現（[ADR-0036](../adr/0036-provenance-labels-name-the-source-not-its-trust-level.md)）。

代表圖採**本站代管為主、外部網址為輔**的雙線。已驗證的社團可上傳 JPEG／PNG／WebP，單檔上限 5 MiB（[ADR-0053](../adr/0053-the-thumbnail-upload-asks-for-the-picture-only.md)），每個社團每個活動一張；伺服器驗證宣告 MIME 與檔案特徵，物件末段以內容 SHA-256 命名，不在 Worker 內重編碼。公開 URL 由 production `media.kotoban.top` 或 preview `media-preview.kotoban.top` 的 R2 custom domain 提供，帶一年 immutable 快取，**不經 Pages Function**。

檔案上傳只建立草稿物件並回填預覽，不直接改寫 overlay；經 server preview 與使用者確認儲存後，才把該物件連同其他欄位發布。更換圖片時先發布新物件與欄位，再移除舊物件；改用外部網址或清除欄位時會解除並刪除舊的代管物件。若代管線與外部網址都不可用，閱讀端維持文字卡。實作追蹤於 [#65](https://github.com/dekkmarsvin/tw_doujin_event/issues/65)。

**本次品書只接受本站代管**，規則見 [ADR-0072](../adr/0072-sale-sheet-pages-are-prepared-in-the-browser-and-hosted-as-a-set.md)：

- 勾選「我確認這些圖片適合所有年齡的讀者觀看。」後才能選擇檔案。PDF 與 PSD 會被點名，請社團先匯出成圖片；其他不是 JPG、PNG、WebP 的檔案直接拒絕。
- 瀏覽器先把圖片縮到約 5 MP 以內（不放大），鋪白底後存成 JPEG 並去除中繼資料，另產生寬 640、高至多 960 的預覽圖；縮圖後短邊小於 800 px 時提示分成多張。上傳路由 `POST /api/circle/:circleId/catalog-image` 只接受 JPEG，讀檔頭確認可閱讀圖不超過像素上限與 2 MiB、預覽圖不超過其尺寸與 512 KiB，物件放在社團目錄下的 `catalog/` 並以內容 SHA-256 命名。
- 上傳只建立草稿。請求附上草稿目前引用的圖片網址；已發布的品書、這些網址與本次上傳之外的品書物件視為放棄的草稿並刪除。代表圖的上傳不動品書物件。
- 儲存時每張品書的兩個網址都必須是本社團 `catalog/` 下仍存在的物件，否則拒絕並請社團重新上傳；儲存後刪除儲存內容沒有引用的物件（含代表圖草稿）。
- 自助刪除、帳號刪除、管理者撤下與保存期限清除都刪除整個社團目錄，包含品書。管理者撤下時同時把 `catalogImages` 改成空陣列。

## 聯絡窗口

依 [ADR-0019](../adr/0019-personal-data-requests-go-to-the-mailbox-not-the-issue-tracker.md)：功能問題、資料顯示錯誤與 bug 回報走公開 GitHub issue；**涉及個人資料的查詢、更正與刪除走維運信箱**，不走公開 issue——那會讓一筆刪除請求本身變成永久公開紀錄。兩個位址，都是網域信箱而非個人信箱：**個人資料與著作權爭議走 `maintain@kotoban.top`**，**控制面的使用問題與認領協助走 `circle@kotoban.top`**。兩者都必須出現在隱私告知與 `/circle` 上——只寫在 repo 裡的窗口，對不讀 repo 的人等於不存在。

**著作權與內容爭議走同一個信箱**，這是社團自述內容與代管縮圖的撤下入口。對外的完整說法見[隱私權與資料使用告知](../policy/privacy-notice.md)，站上版本在 `/privacy`，由該檔案於建置時產生，登入表單送出前可達；英文、日文譯本在 `/privacy/en/`、`/privacy/ja/`，由同目錄的 `privacy-notice.en.md`、`privacy-notice.ja.md` 產生。它描述的是實際行為——行為改了就在同一個 commit 改它。

## 公開端點

`/data/events/:eventId/overrides.json` 是唯一的公開補充資料端點，由 Pages Function 產出，帶 revision 與含活動階段的 strong ETag，使用 `public, max-age=60, must-revalidate`。閱讀端把它疊加在靜態 `circles.json` 之上；讀取失敗或 event mismatch 時只用 official base。

**每個已發布活動服務自己的 overlay，且用自己的日期作答。**「已發布」的定義是**這次部署實際上有該活動的靜態資料**，而不是另一份可能與部署漂移的清單；未部署該資料的活動一律 `404`。

活動階段是「**這一場**是否已結束」，因此不能沿用控制面那一場的 `eventEndsAt`：借用另一場的日期會讓選擇「活動後隱藏」的社團在錯誤的時間點被撤下——可能早幾個月，也可能晚幾個月。`etag` 逐活動區分，否則快取會把一場活動的 overlay 端給另一場。

讀取面與寫入面現在指向同一組活動：兩者都以「這次部署實際上有該活動的靜態資料」為準，不各自維護一份活動清單。

## 驗收條件

- 閱讀端 bundle 不含登入介面、寫入 route 或 session cookie 名稱，也不載入 Turnstile。
- 沒有 Turnstile token 或 token 未通過驗證時，索取登入連結不寄出郵件、不寫入 `login_tokens`。
- 社團無法透過任何路徑修改自己的名稱、攤位或日期。
- 儲存前預覽的呈現與儲存後的公開呈現一致。
- 社團選擇活動後退出時，活動結束後公開文件裡查不到該筆內容，且快取不會提供舊版本。
- 甲活動的認領無法對乙活動寫入；同一帳號在兩場活動各自持有的認領互不影響；服務不到的活動一律 `404`。
- 管理者無法移除自己或最後一位管理者。
- 代表圖位址載不出圖片時擋住送出，且錯誤訊息可讓社團理解原因。
- 只有圖片本身是代表圖的必要條件；有填的出處頁面不是 https 時擋住送出，未填時不擋。
- 送出被擋下時，畫面指得出是哪一個欄位；伺服器退件時回的也是那一個欄位的理由。
- 未儲存的編輯保留在這台裝置上，下次進編輯器會帶回並可一鍵改用已儲存版本；帶回的內容包含代管圖片的上傳憑證，儲存或刪除後不再保留。
- 即時預覽失敗不影響未儲存的編輯是否被保留。
- 所有認領與撤下決策都可在稽核記錄中查到。
- 過期的登入權杖、session 與 preview 信件會被清除，而清除不會動到速率限制視窗內的列。
- 對一個沒有任何表的資料庫執行清除之後，那個資料庫仍然沒有任何表。

## 帳號通知信

認領結果、本人補充資料的實質變更或撤下、活動申請結果、工作區成員異動、審核結果與發布結果，在發生時各寄一封信（#546），無法關閉；全站開關在[網站營運設定](./admin.md#網站營運設定)。相同內容的儲存不寄信。

`GET/PUT /api/account/notification-preferences` 只保存通知語言：GET 回 `{ version, locale }`（未選時 `locale: null`），PUT 只接受 `{ version, locale }`，依本人 session、同源 JSON 防護與 version CAS。社團信件以這個語言寄出，其他信件為繁體中文。社團介面登入後，僅在通知語言為 null 時以當次介面語言初始化一次；網址帶入語言不覆寫既存偏好。`/circle`、`/organizer` 的「通知設定」說明通知內容，社團介面另可選通知語言。
