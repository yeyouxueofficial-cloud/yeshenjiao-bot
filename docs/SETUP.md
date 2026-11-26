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
5. 確認 Worker variables：`DISCORD_APPLICATION_PUBLIC_KEY`、`DISCORD_CLIENT_ID`、`DISCORD_GUILD_ID`、`ADMIN_ROLE_IDS`、`IDENTITY_DISCLOSURE_ROLE_IDS`、`DASHBOARD_REDIRECT_URI`；支援中心另可設定 `SUPPORT_STAFF_ROLE_IDS`（逗號分隔的工作人員身分組 ID）及 `SUPPORT_CATEGORY_ID`（案件分類 ID）。這兩項不屬秘密，請優先使用 Discord ID 而非顯示名稱；若留空，系統暫時沿用既有的角色／分類名稱辨識方式。（`https://<worker-domain>/auth/callback`）。其中 Public Key、Application ID、Guild ID 及兩個角色 ID 已寫入 `wrangler.toml`。
6. 設定 Worker secrets：`DISCORD_CLIENT_SECRET`、`SUGGESTION_IDENTITY_KEY`、`DISCORD_BOT_TOKEN`。Bot Token 供 Worker 執行 Discord 管理及訊息發送 API 使用，亦供註冊指令使用；只可存放於 Cloudflare Worker Secret 及受保護的 GitHub Actions Secret，絕不可寫入程式碼或公開訊息。Public Key 不需要設為 Secret。可使用 `npx wrangler secret put <SECRET_NAME>` 逐一設定。
7. 執行 `npm run preflight` 確認本機 `.env` 設定完整。
8. 執行 `npx wrangler deploy`。

## Discord Developer Portal
1. 將 Interactions Endpoint URL 設為 Worker 的 `/interactions`。
2. 在 OAuth2 Redirects 加入 `DASHBOARD_REDIRECT_URI`，並啟用 `identify` 及 `guilds.members.read` scopes。
3. Bot Token 需要安全地存放為 Worker Secret，供管理及訊息功能呼叫 Discord API；本機註冊指令則使用 `.env` 中的 `DISCORD_BOT_TOKEN`、`DISCORD_APPLICATION_ID`、`DISCORD_GUILD_ID` 執行 `npm run commands:register`。不要把 `.env` 提交 Git。

## 網頁管理中心
- 網址：`https://<worker-domain>/admin`。
- 使用 Discord OAuth2 登入；只有具備 `ADMIN_ROLE_IDS` 中至少一個身分組的伺服器成員可以登入。
- OAuth access token 不會儲存；管理 session 僅保存雜湊 token、使用者 ID 及角色快照，5 分鐘後失效；若管理身分組被撤銷，舊 session 最長仍可能在 5 分鐘內有效。
- 管理中心提供申請審核、案件處理、匿名意見更新及知識庫文章管理。
- 管理 API 只接受同源請求，session cookie 設為 HttpOnly、Secure 及 SameSite=Lax。

## 中文指令及使用指南
- 指令、欄位名稱及選項已加入 Discord 繁體中文本地化；使用者的 Discord 介面設定為繁體中文時，指令選單會優先顯示中文名稱，程式內部仍使用原有英文識別名稱。
- 更新指令定義後，必須重新執行 GitHub Actions 的 Alpha 部署工作流程，讓 Discord 重新註冊伺服器指令。
- 完整操作說明請參閱 [夜神使用指南](./USER-GUIDE.md)。

## 指令分類及路由

Discord 指令已整合為六個分類入口，避免在輸入 `/` 時一次顯示數十個平級項目：

- `/申請服務`：提交申請、查詢自己的申請、建立／編輯／切換申請表，以及工作人員審核。
- `/服務案件`：建立、查詢及回覆自己的案件；工作人員可查看完整案件、列表及更新狀態。
- `/匿名意見`：匿名提交、查詢狀態；工作人員可更新意見，最高權限角色可按理由披露身份。
- `/知識庫`：搜尋文章及管理文章。
- `/伺服器管理`：警告、禁言、語音禁言、踢出、封鎖及清除訊息。
- `/工作人員工具`：向伺服器文字／公告頻道發送一般訊息或 Embed。
- `/狀態`、`/幫助`：保留為最外層快速入口。

所有分類內的子指令均保留原有後端識別名稱及權限檢查；路由層會解析 Discord 的巢狀 Slash Command payload。新增或改動指令後，須由 CI 測試及 Alpha 部署工作流程重新註冊。

## 安全界線
- 不使用 Message Content Intent。
- 不將 Bot Token、OAuth Client Secret 或身份加密金鑰提交 Git；Public Key 是公開驗簽資料，已配置於 Worker variables。
- 匿名身份披露只供獨立設定的最高權限角色使用，必須填寫理由並寫入獨立稽核表；不得宣稱絕對匿名。
- 所有互動均限制於 `DISCORD_GUILD_ID` 指定伺服器；工作人員管理指令由後端檢查 `ADMIN_ROLE_IDS`，未設定名單時一律拒絕。

## 目前驗收狀態
本專案已部署至獨立 Worker，並已套用 D1 migrations。最近一次部署工作流程成功完成依賴安全審核、自動化測試、部署 preflight、資料庫遷移、Worker 部署、分類式 Slash Commands 註冊及健康檢查。

已完成實際 Discord 驗收：`/狀態`、`/幫助`、知識庫建立／搜尋／權限限制／封存，以及申請表建立、提交、查詢、工作人員檢視、批准和申請人查看審核結果。

仍待實際驗收：服務案件完整流程、匿名意見箱完整流程、網頁管理中心登入／登出及權限隔離。未完成前，不建立正式 Alpha Release，也不公告所有模組已全面驗收。