# Alpha 部署操作清單

本文件只適用於獨立的 `yeshenjiao-bot` Worker 與 D1。**不可沿用 Staff Hub 的 Worker、D1、Secrets 或部署設定。**

## 0. 部署前確認

- [ ] PR 已審查，最新 CI 全綠
- [ ] 已準備 Discord Application、Bot Token、Public Key、Client Secret
- [ ] 已確認目標 Discord Guild ID
- [ ] 已確認最高管理員身分組 ID（`ADMIN_ROLE_IDS`）及 Moderator 身分組 ID（`MODERATOR_ROLE_IDS`，可留空）
- [x] 已確認官方支援工作人員身分組 ID（`SUPPORT_STAFF_ROLE_IDS`；已配置五個實際 Discord role IDs）
- [x] 已確認支援案件分類 ID（`SUPPORT_CATEGORY_ID`；已配置實際 Discord category ID）
- [ ] 如需分工，已確認唯讀及各模組管理角色 ID（`ADMIN_READ_ROLE_IDS`、`ADMIN_AUDIT_ROLE_IDS`、`ADMIN_APPLICATION_ROLE_IDS`、`ADMIN_CASE_ROLE_IDS`、`ADMIN_SUGGESTION_ROLE_IDS`、`ADMIN_KNOWLEDGE_ROLE_IDS`）
- [ ] 已確認最高權限身份披露身分組 ID（`IDENTITY_DISCLOSURE_ROLE_IDS`）
- [ ] 已確認 Cloudflare 帳戶可部署 Worker，並可存取既有獨立 D1

## 1. 確認 Worker 網域及既有獨立 D1

官方網站及管理中心共用 Worker `bot`，正式網址為 `https://bot.yeshenstudio.workers.dev`，OAuth 回調網址為 `https://bot.yeshenstudio.workers.dev/auth/callback`。此 Worker 同時提供公開網站、`/dashboard` 管理中心、Discord OAuth 回調及 `/interactions` 指令入口。

**不要建立或修改 Staff Hub Worker。** 不需要在 Dashboard 手動建立空白應用程式；執行 Wrangler 部署時，Cloudflare 會依 `wrangler.toml` 的 `name = "bot"` 部署至官方網站 Worker。

在專案目錄登入 Cloudflare：

```bash
npx wrangler login
```

D1 `yeshenjiao_bot` 已由管理員在 Dashboard 建立，Database ID 已寫入 `wrangler.toml`。**不要再次建立資料庫，也不要使用 Staff Hub 的 D1。**

套用遷移：

```bash
npx wrangler d1 migrations apply yeshenjiao_bot --remote
```

## 2. 設定 Worker 變數及 Secrets

Worker variables（可在 Cloudflare Dashboard 的 Worker Settings → Variables 設定）：

- `DISCORD_APPLICATION_PUBLIC_KEY`（已寫入 `wrangler.toml`，作為公開驗簽資料）
- `DISCORD_GUILD_ID`
- `SUPPORT_GUILD_ID`
- `ADMIN_ROLE_IDS`（最高管理員；多個身分組以逗號分隔）
- `ADMIN_READ_ROLE_IDS`、`ADMIN_AUDIT_ROLE_IDS`、`ADMIN_APPLICATION_ROLE_IDS`、`ADMIN_CASE_ROLE_IDS`、`ADMIN_SUGGESTION_ROLE_IDS`、`ADMIN_KNOWLEDGE_ROLE_IDS`（可選；按模組授權，詳見 `docs/SETUP.md`）
- `IDENTITY_DISCLOSURE_ROLE_IDS`（多個最高權限身分組以逗號分隔）
- `SUPPORT_STAFF_ROLE_IDS`（可選；官方支援工作人員身分組 ID，以逗號分隔；留空才使用名稱後備辨識）
- `SUPPORT_CATEGORY_ID`（可選；官方支援案件分類 ID；留空才使用名稱後備辨識）
- `DISCORD_CLIENT_ID`（必須與 `DISCORD_APPLICATION_ID` 相同）
- `DASHBOARD_REDIRECT_URI`（`https://bot.yeshenstudio.workers.dev/auth/callback`）

Worker secrets（逐一執行並按提示輸入，不要把值貼進 GitHub）：

```bash
npx wrangler secret put DISCORD_CLIENT_SECRET
npx wrangler secret put SUGGESTION_IDENTITY_KEY
```

身份加密金鑰產生方式：

```bash
openssl rand -base64 32
```

必須安全保存此金鑰的備份。遺失金鑰會令既有匿名身份映射無法解密。

## 3. 建議使用 GitHub Actions 部署（免在手機安裝 Wrangler）

本專案已設定 GitHub Actions 自動部署：每次推送至 `main` 分支時，工作流程會先執行依賴安全檢查、完整測試及部署 preflight，全部通過後才部署。亦可在 GitHub → Actions → **Deploy Alpha** → Run workflow 手動重試。首次執行前，先在 Repository → Settings → Secrets and variables → Actions 建立以下 Repository secrets：

- `CLOUDFLARE_API_TOKEN`：Cloudflare API Token。因為這是首次建立獨立 Worker，需 Workers 產品層級 Admin 權限；另需 D1 Edit 以套用遷移，以及 Account Settings Read。資源範圍只選擇主社群使用的 Cloudflare Account。此 Token 只存於 GitHub Secrets，不要貼到聊天或提交 Git。
- `CLOUDFLARE_ACCOUNT_ID`：Cloudflare 帳戶 ID（不是 D1 Database ID）。
- `DISCORD_CLIENT_SECRET`：Discord Developer Portal → OAuth2 的 Client Secret。
- `SUGGESTION_IDENTITY_KEY`：32 bytes base64 身份加密金鑰。在本機 Termux 執行 `openssl rand -base64 32` 產生，直接存入 GitHub Secret；不要傳給任何人。必須保留安全備份，日後不可隨意更換。
- `DISCORD_BOT_TOKEN`：已有的 Bot Token，直接存入 GitHub Secret；不要傳給我。

工作流程會先執行依賴安全檢查、測試及部署 preflight，然後只對既有 `yeshenjiao_bot` D1 套用遷移、設定 Worker secrets、部署 `yeshenjiao-bot`、註冊全部 Guild Slash Commands，最後檢查 `/health`。任何一步失敗都會停止，不會宣稱部署成功。

首次建立 Worker 需要 Cloudflare Workers Admin 權限；這是建立新 Worker 的限制。部署完成後如需降低權限，可再評估把 Token 換成只對既有 Worker 有效的 Editor 權限。

## 3. 部署 Worker

```bash
npm install
npm test
npm run preflight
npx wrangler deploy
```

部署後先開啟 `https://bot.yeshenstudio.workers.dev/health`。只有回傳 `ok: true` 才可繼續。健康檢查不代表已完成 Discord 端到端測試。

## 4. 設定 Discord Developer Portal

1. 確認 General Information 的 Application Public Key 與 `wrangler.toml` 內的值一致。
2. 將 Interactions Endpoint URL 設為 `https://bot.yeshenstudio.workers.dev/interactions`。
3. 在 OAuth2 → Redirects 加入`https://bot.yeshenstudio.workers.dev/auth/callback`。
4. 管理中心 OAuth2 scopes 使用 `identify` 及 `guilds.members.read`。
5. 在目標伺服器安裝應用程式。OAuth2 授權網址格式：

```text
https://discord.com/oauth2/authorize?client_id=<DISCORD_APPLICATION_ID>&scope=bot%20applications.commands&permissions=0
```

本 Bot 採 Discord Interactions，不需要 Message Content Intent，也不需要額外伺服器管理權限。

## 5. 註冊伺服器指令

本機建立未提交 Git 的 `.env`，填入（Bot Token 僅供本機註冊指令，不必上傳到 Worker）：

- `DISCORD_BOT_TOKEN`
- `DISCORD_APPLICATION_ID`
- `DISCORD_GUILD_ID`

執行：

```bash
npm run commands:register
```

成功後應註冊全部 Guild Slash Commands。

## 6. Alpha 驗收

- [ ] `/狀態` 能正常回覆
- [ ] 非指定伺服器的互動會被拒絕
- [ ] 一般成員無法執行工作人員指令
- [ ] 工作人員角色或案件分類改名後，已配置的 ID 仍能正常運作；錯誤或不存在的 ID 必須拒絕操作
- [ ] 一般管理員無法使用 `/suggest-disclose`
- [ ] 成員可建立申請、案件及匿名意見
- [ ] 成員只能查閱自己的申請、案件及匿名意見狀態
- [ ] 案件內部備註不會出現在成員可見內容
- [ ] 匿名身份只可由獨立設定的最高權限角色按理由程序披露，並寫入獨立稽核表
- [ ] Discord OAuth2 管理中心只允許指定管理角色登入
- [ ] 登出後 session 即時失效
- [ ] 四個模組的建立、更新、審核／處理及錯誤情況均完成實際測試

## 7. 發布規則

目前 `v0.2.0-alpha.6` 只代表已部署的開發版本，不代表所有功能已完成實際伺服器驗收。未完成以上驗收前，不建立正式 GitHub Release，也不向成員公告 Alpha 已全面開放。若部署或驗收失敗，先修復並重新執行 CI。
