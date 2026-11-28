# 部署及測試準備

正式部署步驟、Discord 安裝方式及 Alpha 驗收項目請參閱 [Alpha 部署操作清單](./ALPHA-DEPLOYMENT-CHECKLIST.md)。

## 架構
- 官方網站及管理中心 Worker：`bot`（`https://bot.yeshenstudio.workers.dev`）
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
5. 確認 Worker variables：`DISCORD_APPLICATION_PUBLIC_KEY`、`DISCORD_CLIENT_ID`、`DISCORD_GUILD_ID`、`SUPPORT_GUILD_ID`、`SUPPORT_STAFF_ROLE_IDS`、`SUPPORT_CATEGORY_ID`、`ADMIN_ROLE_IDS`、`MODERATOR_ROLE_IDS`、`IDENTITY_DISCLOSURE_ROLE_IDS`、`DASHBOARD_REDIRECT_URI`（`https://<worker-domain>/auth/callback`）。其中 Public Key、Application ID、Guild ID 及角色 ID 已寫入 `wrangler.toml`。 `MODERATOR_ROLE_IDS` 是主社群可執行 Ban／Kick／Mute／Timeout／Warn 的 Moderator 身分組 ID；請在 GitHub 儲存庫 Settings → Secrets and variables → Actions → Variables 建立同名 Repository variable，值填一個或多個 ID（逗號分隔）。部署流程會把該值傳入 Worker；留空時只有 `ADMIN_ROLE_IDS` 最高管理員可執行。不要把身份披露角色填入此變數。`SUPPORT_STAFF_ROLE_IDS` 可填官方支援伺服器的工作人員身分組 ID（逗號分隔）；`SUPPORT_CATEGORY_ID` 可填支援案件分類 ID。Bootstrap 工作流程成功後會在 GitHub Actions 輸出 `staffRoleIds` 及 `supportCategoryId`，可將這些非秘密 ID 填回 `wrangler.toml` 後部署。目前已從官方支援伺服器 Bootstrap 工作流程取得並配置穩定 ID。若日後新增、刪除或替換工作人員身分組／支援分類，必須同步更新 `wrangler.toml` 並重新部署。設定非空 ID 後，若 ID 格式錯誤或 Discord 中找不到對應角色／分類，系統會拒絕授權或開單，不會靜默退回名稱匹配。
6. 設定 Worker secrets：`DISCORD_CLIENT_SECRET`、`SUGGESTION_IDENTITY_KEY`、`DISCORD_BOT_TOKEN`。Bot Token 供 Worker 執行 Discord 管理及訊息發送 API 使用，亦供註冊指令使用；只可存放於 Cloudflare Worker Secret 及受保護的 GitHub Actions Secret，絕不可寫入程式碼或公開訊息。Public Key 不需要設為 Secret。可使用 `npx wrangler secret put <SECRET_NAME>` 逐一設定。
7. 執行 `npm run preflight` 確認本機 `.env` 設定完整。
8. 執行 `npx wrangler deploy`。

## Discord Developer Portal
1. 將 Interactions Endpoint URL 設為 Worker 的 `/interactions`。
2. 在 OAuth2 Redirects 加入 `DASHBOARD_REDIRECT_URI`，並啟用 `identify` 及 `guilds.members.read` scopes。
3. Bot Token 需要安全地存放為 Worker Secret，供管理及訊息功能呼叫 Discord API；本機註冊指令則使用 `.env` 中的 `DISCORD_BOT_TOKEN`、`DISCORD_APPLICATION_ID`、`DISCORD_GUILD_ID` 執行 `npm run commands:register`。不要把 `.env` 提交 Git。

## 網頁管理中心
- 正式網址：`https://<worker-domain>/dashboard`；舊 `/admin` 會自動轉址至 `/dashboard`。
- 使用 Discord OAuth2 登入；只有具備 `ADMIN_ROLE_IDS` 或下列細分管理角色設定中至少一個身分組的伺服器成員可以登入。
- OAuth access token 不會儲存；管理 session 僅保存雜湊 token、使用者 ID 及角色快照，5 分鐘後失效；若管理身分組被撤銷，舊 session 最長仍可能在 5 分鐘內有效。
- 管理中心提供申請審核、案件處理、匿名意見更新及知識庫文章管理。
- 管理 API 只接受同源請求，session cookie 設為 HttpOnly、Secure 及 SameSite=Lax。每個 API 路由均在伺服器端檢查權限，前端隱藏介面不會取代後端授權。管理中心寫入操作共用每位使用者每 60 秒 30 次的速率限制；限制資料只保存雜湊主體，不保存原始 Discord 使用者 ID。管理 JSON 請求以串流方式限制在 12 KB 以內。

### 管理中心角色權限

`ADMIN_ROLE_IDS` 保留為最高管理員角色，具備全部管理中心權限。需要分工時，可在 Cloudflare Worker Variables 設定以下可選角色 ID（多個 ID 用逗號分隔）：

| Variable | 權限範圍 |
| --- | --- |
| `ADMIN_READ_ROLE_IDS` | 查看總覽及各管理資料列表；不包含修改權限 |
| `ADMIN_AUDIT_ROLE_IDS` | 查看稽核紀錄 |
| `ADMIN_APPLICATION_ROLE_IDS` | 查看及審核申請 |
| `ADMIN_CASE_ROLE_IDS` | 查看案件、完整對話及處理案件 |
| `ADMIN_SUGGESTION_ROLE_IDS` | 查看及處理匿名意見 |
| `ADMIN_KNOWLEDGE_ROLE_IDS` | 查看、建立、編輯及封存知識庫文章 |

細分角色只獲授權表格所列範圍；不同權限可分配予同一人。沒有任何授權角色的成員不能登入。若同時持有 `ADMIN_ROLE_IDS`，最高管理員權限優先。角色變更會在重新登入後生效；現有 session 最長 5 分鐘失效。

## 中文指令及使用指南
- 指令、欄位名稱及選項已加入 Discord 繁體中文本地化；使用者的 Discord 介面設定為繁體中文時，指令選單會優先顯示中文名稱，程式內部仍使用原有英文識別名稱。
- 更新指令定義後，重新執行 GitHub Actions 的 Alpha 部署工作流程；流程會分別重新註冊主社群及官方支援社群的 Slash Commands。健康檢查 `/health` 會列出各必要元件的布林狀態及缺失項目名稱，不會公開任何 Secret 值。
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
- 所有互動均限制於 `DISCORD_GUILD_ID` 指定伺服器；伺服器管理指令由後端檢查 `ADMIN_ROLE_IDS` 或 `MODERATOR_ROLE_IDS`，並額外核對 Discord 原生權限及身分組階級；沒有設定 Moderator 身分組時，只有 `ADMIN_ROLE_IDS` 可執行。管理中心另支援上述細分角色權限，兩套權限互不自動授予。

## 目前驗收狀態
本專案已部署至獨立 Worker，並已套用 D1 migrations。最近一次部署工作流程成功完成依賴安全審核、自動化測試、部署 preflight、資料庫遷移、Worker 部署、分類式 Slash Commands 註冊及健康檢查。

已完成實際 Discord 驗收：`/狀態`、`/幫助`、知識庫建立／搜尋／權限限制／封存，以及申請表建立、提交、查詢、工作人員檢視、批准和申請人查看審核結果。

仍待實際驗收：服務案件完整流程、匿名意見箱完整流程、網頁管理中心登入／登出及權限隔離。未完成前，不建立正式 Alpha Release，也不公告所有模組已全面驗收。