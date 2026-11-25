# 部署及測試準備

正式部署步驟、Discord 安裝方式及 Alpha 驗收項目請參閱 [Alpha 部署操作清單](./ALPHA-DEPLOYMENT-CHECKLIST.md)。

## 架構
- 獨立 Cloudflare Worker：`yeshenjiao-bot`
- 獨立 Cloudflare D1：`yeshenjiao_bot`（不可使用 Staff Hub 的資料庫）
- Discord Interactions Endpoint：`https://<worker-domain>/interactions`
- 健康檢查：`https://<worker-domain>/health`

## 本機檢查
1. 安裝 Node.js 22.12+。
2. `npm install`
3. `npm test`
4. 複製 `.env.example` 為 `.env`，填妥 Discord／OAuth 設定；不要把真實憑證提交 Git。
5. 執行 `npm run preflight`，檢查 D1 ID、Discord IDs、角色、OAuth URL 及加密金鑰；指令只列出錯誤欄位，不會輸出秘密值。

## Cloudflare
1. 執行 `npx wrangler login` 登入 Cloudflare。
2. 使用已建立的獨立 D1 database `yeshenjiao_bot`；本專案已配置其 Database ID，**不要再次建立資料庫，也不可使用 Staff Hub 的資料庫**。
3. 產生身份加密金鑰：`openssl rand -base64 32`。
4. 執行 `npx wrangler d1 migrations apply yeshenjiao_bot --remote`。
5. 確認 Worker variables：`DISCORD_APPLICATION_PUBLIC_KEY`、`DISCORD_CLIENT_ID`、`DISCORD_GUILD_ID`、`ADMIN_ROLE_IDS`、`IDENTITY_DISCLOSURE_ROLE_IDS`、`DASHBOARD_REDIRECT_URI`（`https://<worker-domain>/auth/callback`）。其中 Public Key、Application ID、Guild ID 及兩個角色 ID 已寫入 `wrangler.toml`。
6. 設定 Worker secrets：`DISCORD_CLIENT_SECRET`、`SUGGESTION_IDENTITY_KEY`。Public Key 不需要設為 Secret；Bot Token 只供註冊指令使用，不需要放入 Worker。可使用 `npx wrangler secret put <SECRET_NAME>` 逐一設定。
7. 執行 `npm run preflight` 確認本機 `.env` 設定完整。
8. 執行 `npx wrangler deploy`。

## Discord Developer Portal
1. 將 Interactions Endpoint URL 設為 Worker 的 `/interactions`。
2. 在 OAuth2 Redirects 加入 `DASHBOARD_REDIRECT_URI`，並啟用 `identify` 及 `guilds.members.read` scopes。
3. Bot Token 只供註冊指令使用，不需要存入 Worker。使用本機 `.env` 的 `DISCORD_BOT_TOKEN`、`DISCORD_APPLICATION_ID`、`DISCORD_GUILD_ID` 執行 `npm run commands:register`。

## 網頁管理中心
- 網址：`https://<worker-domain>/admin`。
- 使用 Discord OAuth2 登入；只有具備 `ADMIN_ROLE_IDS` 中至少一個身分組的伺服器成員可以登入。
- OAuth access token 不會儲存；管理 session 僅保存雜湊 token、使用者 ID 及角色快照，5 分鐘後失效；若管理身分組被撤銷，舊 session 最長仍可能在 5 分鐘內有效。
- 管理中心提供申請審核、案件處理、匿名意見更新及知識庫文章管理。
- 管理 API 只接受同源請求，session cookie 設為 HttpOnly、Secure 及 SameSite=Lax。

## 中文指令及使用指南
- 指令、欄位名稱及選項已加入 Discord 繁體中文本地化；使用者的 Discord 介面設定為繁體中文時，指令選單會優先顯示中文名稱，程式內部仍使用原有英文識別名稱。
- 更新指令定義後，必須重新執行 GitHub Actions 的 Alpha 部署工作流程，讓 Discord 重新註冊伺服器指令。
- 完整操作說明請參閱 [夜神小助手使用指南](./USER-GUIDE.md)。

## 已加入的指令流程
- `/suggest`、`/suggest-status`：匿名提交及查閱自己的意見狀態；提交者 Discord ID 以 AES-256-GCM 加密後存放於獨立身份表，只有提交者本人可核對自己的紀錄，普通意見內容及一般稽核紀錄不包含提交者 ID。
- `/suggest-queue`、`/suggest-update`：指定工作人員查看意見內容、更新狀態及公開回覆；一般工作人員無法解密身份。 `/suggest-disclose` 僅開放給獨立設定的最高權限角色，必須填寫至少 20 字理由，成功披露會寫入獨立稽核表。
- `/case-create`、`/case-view`、`/case-reply`、`/my-cases`：建立、查看詳情與公開對話、追加訊息及查看自己的服務案件。
- `/case-queue`、`/case-update`、`/case-staff-view`：工作人員查看待處理案件、更新狀態、分別留下公開回覆／內部備註，以及查閱完整案件紀錄。
- `/form-create`、`/form-edit`、`/form-toggle`：由指定工作人員建立、編輯及開關申請表；可自訂 1 至 5 個文字／段落欄位，例如 `姓名:short;申請原因:paragraph`。
- `/apply`、`/my-applications`：成員透過 Discord Modal 填寫 1 至 5 個自訂欄位並查看自己的申請。
- `/application-queue`、`/application-view`、`/application-review`：由指定角色查看待處理申請、執行審核並留下事件紀錄；審核說明會顯示給申請人。
- `/kb-search`：搜尋已發布知識庫文章並按可見身分組過濾；`/kb-create` 可設定可見身分組 ID，`/kb-edit` 可修改文章及可見身分組，`/kb-archive` 可封存文章。

## 安全界線
- 不使用 Message Content Intent。
- 不將 Bot Token、OAuth Client Secret 或身份加密金鑰提交 Git；Public Key 是公開驗簽資料，已配置於 Worker variables。
- 匿名身份披露只供獨立設定的最高權限角色使用，必須填寫理由並寫入獨立稽核表；不得宣稱絕對匿名。
- 所有互動均限制於 `DISCORD_GUILD_ID` 指定伺服器；工作人員管理指令由後端檢查 `ADMIN_ROLE_IDS`，未設定名單時一律拒絕。

## 目前驗收狀態
本專案已部署至獨立 Worker，並已套用 D1 migrations。最近一次部署工作流程成功完成依賴安全審核、自動化測試、部署 preflight、資料庫遷移、Worker 部署、26 個 Slash Commands 註冊及健康檢查。

已完成實際 Discord 驗收：`/ping`、`/help`、知識庫建立／搜尋／權限限制／封存，以及申請表建立、提交、查詢、工作人員檢視、批准和申請人查看審核結果。

仍待實際驗收：服務案件完整流程、匿名意見箱完整流程、網頁管理中心登入／登出及權限隔離。未完成前，不建立正式 Alpha Release，也不公告所有模組已全面驗收。