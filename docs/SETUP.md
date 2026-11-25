# 部署及測試準備（v0.1.0）

## 架構
- 獨立 Cloudflare Worker：`yeshenjiao-bot`
- 獨立 Cloudflare D1：`yeshenjiao_bot`（不可使用 Staff Hub 的資料庫）
- Discord Interactions Endpoint：`https://<worker-domain>/interactions`
- 健康檢查：`https://<worker-domain>/health`

## GitHub / 本機
1. 安裝 Node.js 20+。
2. `npm install`
3. `npm test`

## Cloudflare
1. 建立新的 D1 database，名稱建議 `yeshenjiao_bot`。
2. 將新資料庫 ID 填入 `wrangler.toml` 的 `database_id`。
3. 執行 `npx wrangler d1 migrations apply yeshenjiao_bot --remote`。
4. 設定 Worker secrets：`DISCORD_APPLICATION_PUBLIC_KEY`、`DISCORD_BOT_TOKEN`。
5. `npx wrangler deploy`。

## Discord Developer Portal
1. 將 Interactions Endpoint URL 設為 Worker 的 `/interactions`。
2. 複製 Application Public Key 到 Worker secret `DISCORD_APPLICATION_PUBLIC_KEY`。
3. 使用環境變數執行指令註冊：`DISCORD_BOT_TOKEN`、`DISCORD_APPLICATION_ID`、`DISCORD_GUILD_ID`。
4. 在本機執行 `npm run commands:register`。

## 安全注意
- 不使用 Message Content Intent。
- 不將 Token、Public Key 或加密金鑰提交 Git。
- 匿名意見內容與身份映射分表；身份欄位必須在應用層加密。
- 只有明確列入最高權限名單的人可發起身份查閱；每次必須填寫理由並寫入獨立稽核紀錄。
- 未完成最高管理員名單、加密金鑰及管理權限設定前，不得啟用身份披露功能。
- 此版本尚未包含完整管理後台、申請表單編輯器或匿名意見提交流程，不能視為正式上線版本。
