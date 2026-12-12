# 公開多伺服器架構（Public Multi-Tenant Architecture）

## 產品方向

夜神由單一社群專用 Bot，轉型為可由不同 Discord 伺服器獨立安裝及使用的公開產品。每個 Discord Guild 都是一個獨立租戶（tenant）；共用同一個 Worker、D1 及 Bot Application，但不能共用客戶設定、管理角色、案件或內容。

本文件是架構及 rollout 門檻。**建立多租戶 schema 不代表已經開放公開邀請。** 在所有資料路徑完成 guild scope、負向隔離測試及實際 Discord 驗收前，部署仍維持目前只允許既有兩個 Guild 的限制。

## 核心規則

1. 所有伺服器內容查詢及寫入都必須帶入互動來源的 `interaction.guild_id`；不得使用全域角色白名單代替租戶授權。
2. 管理角色 ID、Moderator 角色 ID、工作人員角色 ID、身份披露角色 ID、支援分類 ID 均儲存在對應 `guild_settings`，只對該 Guild 有效。
3. Guild Owner、具備 Discord `ADMINISTRATOR` 或 `MANAGE_GUILD` 原生權限的人員可初始化伺服器及配置管理角色。一般 Moderator 必須同時符合該 Guild 的角色配置及相應 Discord 原生操作權限。
4. Discord Bot 的原生角色階級、Bot 權限及目標成員階級檢查仍然必須通過。應用程式角色設定不能繞過 Discord 自身權限。
5. 官方支援伺服器是夜神平台的獨立內部租戶；其角色和分類設定不會套用到任何客戶 Guild。
6. 所有租戶設定、功能開關及方案權益均採 fail-closed。設定不存在、格式錯誤或租戶狀態暫停時，不得假設擁有管理權限。

## 目前已加入的基礎

### Migration 0008

- 將 `guild_id` 加入申請、知識庫、服務案件、匿名意見、稽核、事件、身份披露及管理 session 等資料表。
- 把現有紀錄回填至原有主社群 `982514140943896656`，不搬移或刪除任何現有內容。
- 將申請表代號改為每個 Guild 獨立唯一，同一個 `form_key` 可在不同伺服器重用。
- 建立 `guild_settings`、`guild_installations`、`guild_entitlements`。
- 將現有主社群管理／身份披露角色，及官方支援伺服器工作人員角色／支援分類，分別保留在各自的租戶資料中。
- 新租戶的預設 entitlement 是 `free`；現有夜神營運租戶標記為 `internal`。這只是資料模型，不代表已完成收費、訂閱或方案限制。

### 公開部署設定

- 新的公開多租戶部署不再要求固定的 `DISCORD_GUILD_ID`、`SUPPORT_GUILD_ID`、`ADMIN_ROLE_IDS` 或 `IDENTITY_DISCLOSURE_ROLE_IDS`。
- 這些變數如有設定仍會驗證格式，並只用於舊主社群相容或官方支援中心特殊行為。
- 新伺服器權限、角色、分類及功能開關均由本 Guild 的 `guild_settings` 設定；Dashboard 的一般伺服器管理權限由 Discord Guild Owner／Administrator／Manage Server 判斷。

### Guild 功能模組開關

- `enabled_modules_json` 是每個 Guild 獨立的模組設定；目前支援伺服器管理、申請、服務案件、匿名意見、知識庫、私人支援案件及工作人員工具。
- Slash command 與 Modal 在執行前先檢查所屬模組；停用模組不會進入業務處理 handler。
- Dashboard 的「功能模組」頁面只更新目前 session Guild 的設定，並寫入 Guild-scoped audit log。
- 新伺服器預設啟用免費基礎模組；此階段只提供開關，尚未實施付費方案限制、配額或帳單流程。

### Migration 0009

- 將 `admin_sessions` 的唯一鍵由單一 `session_hash` 改為複合鍵 `(session_hash, guild_id)`，保留既有 session 資料。
- 一次 Discord OAuth 登入可建立多個已安裝且使用者有管理權限的 Guild session row。
- 保存 Guild 顯示名稱，供 Dashboard 伺服器選擇器顯示。
- Dashboard 切換 Guild 時，只接受該 session hash 已授權的 Guild；切換值不會直接作為資料查詢的租戶來源。

### 授權 helper

`src/guild-config.js` 提供 Guild-scoped settings 讀取、角色 ID 解析、Guild Owner／Administrator／Manage Guild 權限檢查、模組角色判斷及冪等租戶初始化。這些 helper 尚未全面接管舊 command handlers；舊的單一 Guild gate 仍保留，避免在資料查詢改造前意外接受外部伺服器。

## 目標資料模型

| 資料表 | 租戶邊界 |
|---|---|
| `guild_settings` | 每 Guild 一筆設定；管理、Moderator、工作人員、身份披露角色及功能開關 |
| `guild_installations` | 安裝來源、狀態及最近互動時間 |
| `guild_entitlements` | Free／內部／未來付費方案及權益，不保存支付憑證 |
| `applications`、`application_forms`、`application_events` | 申請、表單及事件必須帶 Guild ID |
| `knowledge_articles` | 每 Guild 獨立知識庫及可見角色 |
| `service_cases`、`service_case_messages` | 每 Guild 獨立服務案件及內部備註 |
| `suggestions`、`suggestion_identity`、`suggestion_events` | 每 Guild 獨立匿名意見及加密身份映射 |
| `moderation_warnings` | 已有 Guild ID，繼續按 Guild 範圍查詢 |
| `support_tickets`、`support_ticket_audit` | 已有 Guild ID；改為讀取該 Guild 的支援角色及分類設定 |
| `audit_logs`、`admin_sessions` | 每 Guild 隔離的稽核紀錄及 Dashboard session |

`processed_interactions` 的 Interaction ID 是 Discord 全域唯一識別碼，不需要按 Guild 分區。Rate-limit bucket 必須將 Guild ID 納入 key。

## Discord 安裝及指令

目標只支援 Guild Install。Discord Server Install 必須由有 `MANAGE_GUILD` 權限的成員授權。Slash Commands 改用 Global Application Commands，並明確限制在 Guild interaction context；暫不開放 User Install、Bot DM 或私人群組聊天。

全域 Slash Commands 會對已安裝應用程式的 Guild 生效；Discord 文件說明全域與 Guild-scoped commands 使用不同 API scope。遷移時必須清除舊的兩個 Guild-scoped command registrations，否則舊指令可能與全域指令重疊或覆蓋。

官方參考：
- Discord Application Commands：https://discord.com/developers/docs/interactions/application-commands
- Discord Application Installation Context：https://discord.com/developers/docs/resources/application

## 公開上線前必須完成的階段

### A. 租戶資料隔離（P0）
- 所有 Discord command、Modal、Dashboard API、稽核及支援案件 SQL 都必須帶 Guild ID。
- 所有主鍵／外鍵關聯在跨租戶查詢時必須以 Guild ID 一併約束。
- 為 A Guild 建立的表單、案件、文章、意見及警告，不可被 B Guild 查到、修改或透過猜測 ID 取得。
- 對所有資料模組加入 A/B 兩租戶負向測試。

### B. 首次安裝及設定（P0）
- 加入 `/setup` 或等效 onboarding command。
- 首次設定要求 Guild Owner、Administrator 或 Manage Guild。
- 引導設定管理角色、Moderator 角色、工作人員角色、支援分類及可用模組。
- 支援伺服器遷移、重設與離開伺服器後的資料保留政策。

### C. 全域 Slash Commands（P0）
- 合併主社群及支援伺服器需要的命令定義，對外使用同一套全域命令註冊。
- 指令 metadata 限制 Guild Install 及 Guild Context。
- 移除舊的雙 Guild allowlist；先確認所有 handler 已取得 tenant context 才能切換。
- 驗證新 Guild 安裝後可見指令、既有 Guild 指令不重複。

### D. 多伺服器 Dashboard（P1，已加入程式基礎；待端到端驗收）
- OAuth2 取得使用者 Guild 清單，僅列出已安裝夜神且使用者具備 Guild Owner／Administrator／Manage Server 權限的伺服器；原主社群保留舊有管理角色相容路徑。
- 一個短期 session 可關聯多個 Guild；migration 0009 將 session 主鍵改為 `(session_hash, guild_id)`，並保留既有 session 資料。
- Dashboard 提供伺服器選擇器；切換時以同一 session hash 驗證目標 Guild 是否在授權清單內，再設定 HttpOnly Guild cookie。
- 每個 Dashboard API 請求均以 session 綁定的 Guild ID 查詢資料，不接受客戶端任意指定資料租戶。
- 尚待真實 Discord OAuth、兩個以上已安裝 Guild、權限撤銷、session 過期及跨租戶負向測試。

### E. 商業化與營運（P1/P2）
- 定義 Free／Pro／商業方案、每 Guild 使用量及功能 entitlement。
- 只有價格、退款、稅務、取消、資料匯出及刪除政策確認後才接入支付供應商。
- 建立租戶級率限制、濫用防護、平台級監控、安裝數量與 D1 成本告警。
- 提供伺服器管理員可見的隱私聲明、服務條款、資料保留、移除 Bot 後資料處理說明。
- 多租戶故障隔離及還原演練。

## 上線門檻

- 不以「Worker 已部署」或「/health ready」代替租戶隔離驗收。
- 不在資料隔離前向公開目錄或社群發布邀請連結。
- 不將身份披露角色、管理員角色或工單分類以環境變數套用到所有 Guild。
- 不要求客戶伺服器授予 Discord Administrator。Bot 權限應按已啟用模組採最小權限。
- 未實際完成兩個獨立 Guild 的端到端測試，不建立 Public Launch Release。
