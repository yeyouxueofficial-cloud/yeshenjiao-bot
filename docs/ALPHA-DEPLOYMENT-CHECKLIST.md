# Alpha 部署操作清單

本文件只適用於獨立的 `yeshenjiao-bot` Worker 與 D1。**不可沿用 Staff Hub 的 Worker、D1、Secrets 或部署設定。**

## 0. 部署前確認

- [ ] PR 已審查，最新 CI 全綠
- [ ] 已準備 Discord Application、Bot Token、Public Key、Client Secret
- [ ] 已確認目標 Discord Guild ID
- [ ] 已確認一般管理身分組 ID（`ADMIN_ROLE_IDS`）
- [ ] 已確認最高權限身份披露身分組 ID（`IDENTITY_DISCLOSURE_ROLE_IDS`）
- [ ] 已確認 Cloudflare 帳戶可建立 Worker 與 D1

## 1. 確定 Worker 網域並建立獨立 D1

先在 Cloudflare Dashboard → Workers & Pages 確認帳戶已啟用 `workers.dev` 子網域，或決定使用的自訂網域。預先記下 Worker 完整網址（例如 `https://yeshenjiao-bot.<你的 workers.dev 子網域>`），之後 `DASHBOARD_REDIRECT_URI` 必須使用該網域加上 `/auth/callback`。不要照抄示例網域。

在專案目錄登入 Cloudflare：

```bash
npx wrangler login
npx wrangler d1 create yeshenjiao_bot
```

將建立結果中的 database ID 填入 `wrangler.toml` 的 `database_id`。再次確認資料庫名稱為 `yeshenjiao_bot`，且不是 Staff Hub 使用的資料庫。

套用遷移：

```bash
npx wrangler d1 migrations apply yeshenjiao_bot --remote
```

## 2. 設定 Worker 變數及 Secrets

Worker variables（可在 Cloudflare Dashboard 的 Worker Settings → Variables 設定）：

- `DISCORD_GUILD_ID`
- `ADMIN_ROLE_IDS`（多個身分組以逗號分隔）
- `IDENTITY_DISCLOSURE_ROLE_IDS`（多個最高權限身分組以逗號分隔）
- `DISCORD_CLIENT_ID`（必須與 `DISCORD_APPLICATION_ID` 相同）
- `DASHBOARD_REDIRECT_URI`（部署後填入 `https://<worker-domain>/auth/callback`）

Worker secrets（逐一執行並按提示輸入，不要把值貼進 GitHub）：

```bash
npx wrangler secret put DISCORD_APPLICATION_PUBLIC_KEY
npx wrangler secret put DISCORD_CLIENT_SECRET
npx wrangler secret put SUGGESTION_IDENTITY_KEY
```

身份加密金鑰產生方式：

```bash
openssl rand -base64 32
```

必須安全保存此金鑰的備份。遺失金鑰會令既有匿名身份映射無法解密。

## 3. 部署 Worker

```bash
npm install
npm test
npm run preflight
npx wrangler deploy
```

部署後先開啟 `https://<worker-domain>/health`。只有回傳 `ok: true` 才可繼續。健康檢查不代表已完成 Discord 端到端測試。

## 4. 設定 Discord Developer Portal

1. 在 General Information 複製 Application Public Key，設定為 Worker secret。
2. 將 Interactions Endpoint URL 設為 `https://<worker-domain>/interactions`。
3. 在 OAuth2 → Redirects 加入與 Worker variable 完全一致的 `DASHBOARD_REDIRECT_URI`。
4. 管理中心 OAuth2 scopes 使用 `identify` 及 `guilds.members.read`。
5. 在目標伺服器安裝應用程式。OAuth2 授權網址格式：

```text
https://discord.com/oauth2/authorize?client_id=<DISCORD_APPLICATION_ID>&scope=bot%20applications.commands&permissions=0
```

本 Bot 採 Discord Interactions，不需要 Message Content Intent，也不需要額外伺服器管理權限。

## 5. 註冊伺服器指令

本機建立未提交 Git 的 `.env`，填入：

- `DISCORD_BOT_TOKEN`
- `DISCORD_APPLICATION_ID`
- `DISCORD_GUILD_ID`

執行：

```bash
npm run commands:register
```

成功後應註冊 26 個 Guild Slash Commands。

## 6. Alpha 驗收

- [ ] `/ping` 能正常回覆
- [ ] 非指定伺服器的互動會被拒絕
- [ ] 一般成員無法執行工作人員指令
- [ ] 一般管理員無法使用 `/suggest-disclose`
- [ ] 成員可建立申請、案件及匿名意見
- [ ] 成員只能查閱自己的申請、案件及匿名意見狀態
- [ ] 案件內部備註不會出現在成員可見內容
- [ ] 匿名身份只可由獨立設定的最高權限角色按理由程序披露，並寫入獨立稽核表
- [ ] Discord OAuth2 管理中心只允許指定管理角色登入
- [ ] 登出後 session 即時失效
- [ ] 四個模組的建立、更新、審核／處理及錯誤情況均完成實際測試

## 7. 發布規則

未完成以上驗收前，不合併為正式發布、不建立 v0.1.0 Release，也不向成員公告 Alpha 已上線。若部署或驗收失敗，先修復並重新執行 CI。
