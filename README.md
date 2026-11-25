# 夜神小助手

夜神教 Discord 伺服器的獨立服務機器人。此專案與 Staff Hub 分開部署、分開儲存資料，不會共用 Staff Hub 的 Cloudflare Worker 或 D1 資料庫。

## 功能範圍

- **自訂申請系統**：建立及編輯多欄位申請表、Discord Modal 提交、申請進度查詢、工作人員審核及事件紀錄。
- **伺服器知識庫**：關鍵字搜尋、文章建立／編輯／封存、按 Discord 身分組限制可見範圍。
- **成員服務中心**：成員提交案件、查詢公開對話；工作人員管理案件、留下公開回覆及內部備註。
- **匿名意見箱**：匿名提交、加密保存身份映射、提交者私下查詢狀態；一般管理員不會取得解密權限。身份披露只開放給獨立設定的最高權限角色，必須記錄具體理由及獨立稽核紀錄。
- **網頁管理中心**：Discord OAuth2 登入、管理申請／案件／意見及知識庫；採用 5 分鐘 HttpOnly session 與同源寫入檢查；Discord 身分組在登入時確認，撤權後最長約 5 分鐘才會令既有 session 失效。

## 技術架構

- Cloudflare Workers：Discord Interactions endpoint，無需常駐 Gateway 主機。
- Cloudflare D1：獨立資料庫及 SQL migrations。
- Discord API：Guild slash commands 及 Modal。
- Web Crypto：Discord Ed25519 簽章驗證及 AES-256-GCM 身份加密。

## 開發狀態

目前仍是開發分支，尚未部署或完成 Discord 伺服器端到端測試。CI 會執行依賴安全審核、語法檢查、資料庫遷移檢查及自動化測試。不得把目前程式碼視為已發布 Alpha。

## 開始前

請先閱讀 [部署及測試準備](docs/SETUP.md) 及 [Alpha 部署操作清單](docs/ALPHA-DEPLOYMENT-CHECKLIST.md)。切勿把 Discord Bot Token、Application Public Key 或身份加密金鑰提交到 Git。
