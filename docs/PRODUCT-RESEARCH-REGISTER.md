# 夜神產品研究與設計決策紀錄

> 本文件記錄為夜神網站、Discord Bot、官方支持社群及內部管理工具採納的公開產品研究。它是持續更新的工程決策紀錄，不代表每項參考產品功能都已被夜神實作。

## 研究原則

1. 先理解使用者任務與完整服務流程，再決定介面和功能；不以功能數量作為產品成熟度指標。
2. 優先採用已驗證的公開設計模式及開源元件；重用程式碼前必須核對具體版本的授權、著作權聲明、安全狀態及相容性。
3. 對專有產品只研究其公開流程、資訊架構、互動模式及工程原則，不複製其專有程式碼、品牌素材或付費內容。
4. 每項功能必須有權限模型、錯誤處理、稽核策略、測試與回復方案。
5. 以實際使用者測試及正式環境驗收作為交付依據，不以 mock 測試或健康檢查單獨宣稱功能已完成。

## 已研究對象與可借鑑之處

| 研究對象 | 公開可觀察的強項 | 夜神採納方向 |
|---|---|---|
| GOV.UK Design System | 任務導向頁面、無障礙元件、表單錯誤與確認模式 | 統一語義化地標、可鍵盤操作、清晰錯誤提示及完成確認 |
| Dyno | 模組化 Discord 管理、自動化、記錄與權限配置 | 管理功能分模組啟用、預設安全、統一操作紀錄 |
| Discord Application Commands | 原生指令、Modal、按角色／權限限制入口 | 優先使用 Discord 原生互動，伺服器端再次授權 |
| Intercom / Zendesk | 工單隊列、負責人、優先級、SLA、快捷回覆與自動分流 | 支援案件工作台、案件視圖、SLA 目標、回覆範本及升級規則 |
| Linear | 專案、里程碑、依賴、健康狀態與整體路線圖 | 任務、版本、發布與跨模組依賴使用統一狀態模型 |
| Vercel | 部署總覽、預覽環境、建置資訊、部署日誌與回滾入口 | 每次發布保留 commit、CI、部署結果、健康檢查及回復資訊 |
| Cloudflare Workers / D1 | 邊緣執行、D1 batch 交易、Queues／Workflows、Logs／Traces | 把非同步工作移出請求主路徑、避免浮動 Promise、量度 Worker 與 D1 |
| GitHub Actions | 最小權限、受信任工作流程、固定外部 Action 版本 | CI 權限最小化、依賴審核、完整 SHA 固定及秘密分層管理 |
| Atlassian Statuspage | 服務元件、事故狀態生命週期、事故歷史及訂閱通知 | 將單一健康檢查升級為按元件的服務狀態及具時間線的事故公告 |
| Supabase | 資料表管理、遷移、日常備份、時間點還原及環境隔離 | 強制使用版本化 D1 migrations、獨立 staging、備份驗證與還原演練 |
| Shopify Admin | 按操作者、時間、資源及變更內容追蹤操作；權限限制日誌可見範圍 | 對每個案件、申請、建議及設定建立可追蹤的資源時間線與角色化稽核檢視 |
| Notion Databases | 同一資料集可切換表格、看板、日曆及時間線視圖，並各自篩選排序 | Staff Hub 與支援中心以同一任務資料提供列表、看板、日曆及負責人視圖 |
| Figma Design Systems | 設計 token、元件、變數、文件化及治理 | 建立共用顏色、字體、間距、元件狀態及多語言規格，避免網站／後台視覺漂移 |

## 工程決策與應用

### 1. 網站與管理介面

- 以使用者任務分組，而不是以內部部門或資料表名稱組織導航。
- 每頁只保留一個主要內容地標；跳過導覽連結必須能把焦點帶到主內容。
- 手機導航需提供明確展開狀態、Escape 關閉與焦點返回。
- 表單必須有標籤、欄位限制、可理解的錯誤，以及成功後的確認狀態。
- 列表需支援搜尋、篩選、排序、分頁、空狀態、載入失敗及重試；不可只顯示無上下文的空白數字。
- 對高風險操作採用預覽、二次確認、權限核實與不可變稽核紀錄。

### 2. Discord Bot 與支援流程

- 管理指令使用明確分類；長操作先 defer，再回報完成或失敗。
- 每個指令都由伺服器端驗證身分組、Discord 權限、目標層級及資源所屬伺服器。
- 工單流程應有狀態、負責人、優先級、建立／首次回覆／解決時間、公開回覆及內部備註。
- 狀態更新與稽核事件必須在同一 D1 batch 交易中完成，並以條件式 SQL 防止競態。
- 快捷回覆、自動分流與 SLA 提醒只能在通知節奏、時區、例外及責任人規則清楚後啟用。
- 匿名身份披露必須採獨立角色、原因欄位及獨立稽核；不得把匿名宣稱為絕對不可識別。

### 3. 部署、穩定性與營運

- 每次發布記錄版本、來源 commit、CI 結果、部署時間、健康檢查及回滾目標。
- 服務狀態頁應分開顯示網站、Bot 互動、資料庫及官方支援流程；事故生命週期採調查中、已識別、監察中、已解決，並保留公告更新時間線。只有取得可信資料來源後才可顯示元件健康狀態。
- D1 備份要記錄執行時間、檔案校驗與保留週期；至少定期在獨立環境做還原驗證，不能只確認備份檔存在。
- 健康檢查只公開服務整體狀態，不暴露 Token、資料庫細節、錯誤堆疊或秘密設定。
- 對關鍵操作保留同步結果；非關鍵分析與日誌可採 `waitUntil`、Queues 或 Workflows，並設重試與死信處理。
- D1 查詢需有索引、分頁及查詢成本檢查；寫入狀態與稽核記錄優先使用交易式 batch。
- 正式資料操作前需有備份、還原演練及明確的回復程序。

## 採納次序

| 優先級 | 工作方向 | 交付門檻 |
|---|---|---|
| P0 | 權限、資料隔離、競態、審計、備份與還原 | 負向測試、競態測試、實際環境驗收 |
| P0 | 手機操作、鍵盤無障礙、導航與表單錯誤 | 360／390／430px 測試及鍵盤測試 |
| P1 | 支援隊列、指派、優先級、回覆範本及 SLA | 完整端到端案件流程與提醒節流 |
| P1 | 知識庫搜尋、文章版本、內容回饋 | 權限可見性、搜尋及編輯歷史測試 |
| P1 | 發布總覽、CI／部署日誌、回滾資訊 | 真實部署資料串接及回滾演練 |
| P1 | 分元件服務狀態、事故時間線及通知 | 健康訊號來源、事故發布權限及通知節流先驗證 |
| P1 | 資源時間線及多視圖任務管理 | 操作者／時間／資源追蹤一致，列表／看板／日曆資料一致 |
| P1 | 共用設計 tokens 與 UI 元件規範 | 公開網站、Bot 管理中心及 Staff Hub 的元件狀態與對比度驗收 |
| P2 | 多社群租戶、收費、服務承諾及企業合約 | 隔離設計、安全審查、營運成本及法律條款確認 |

## 公開參考資料

- GOV.UK Design System：<https://design-system.service.gov.uk/>
- GOV.UK Service Manual – Design：<https://www.gov.uk/service-manual/design>
- Dyno：<https://dyno.gg/>
- Discord Application Commands：<https://discord.com/developers/docs/interactions/application-commands>
- Intercom Help Centre：<https://www.intercom.com/help>
- Zendesk Support：<https://support.zendesk.com/>
- Linear Projects：<https://linear.app/plan>
- Vercel Deployments：<https://vercel.com/docs/deployments>
- Cloudflare Workers Best Practices：<https://developers.cloudflare.com/workers/best-practices/workers-best-practices/>
- Cloudflare D1 Best Practices：<https://developers.cloudflare.com/d1/best-practices/>
- GitHub Actions Security：<https://docs.github.com/en/actions/security-guides/security-hardening-for-github-actions>
- Atlassian Statuspage：<https://support.atlassian.com/statuspage/docs/what-is-statuspage/>
- Supabase Database Overview：<https://supabase.com/docs/guides/database/overview>
- Supabase Production Maturity Model：<https://supabase.com/docs/guides/deployment/maturity-model>
- Shopify Admin Activity Logs：<https://help.shopify.com/en/manual/shopify-admin/activity-logs>
- Notion Databases：<https://www.notion.com/help/create-a-database>
- Figma Design Systems：<https://help.figma.com/hc/en-us/sections/14548397990423-Introduction-to-design-systems>

## 更新紀錄

- 2026-11-26：建立第一版研究紀錄；加入跨領域設計／工程採納方向；同步修正公開網站主內容地標與手機導航鍵盤操作。
- 2026-11-26：擴展至事故管理、資料備份與部署成熟度、資源時間線、資料多視圖及設計系統治理。
- 2026-11-28：將研究方向落實至公開網站主內容地標、手機導覽 Escape 鍵操作、頁面級 SEO metadata、管理中心 ARIA tabs 及鍵盤導覽。
