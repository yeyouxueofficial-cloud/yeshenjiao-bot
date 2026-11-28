# 夜神

Discord 多伺服器服務機器人（公開多租戶架構正在開發）。此專案與 Staff Hub 分開部署、分開儲存資料，不會共用 Staff Hub 的 Cloudflare Worker 或 D1 資料庫。

## 功能範圍

- **自訂申請系統**：建立及編輯多欄位申請表、Discord Modal 提交、申請進度查詢、工作人員審核及事件紀錄。
- **伺服器知識庫**：關鍵字搜尋、文章建立／編輯／封存、按 Discord 身分組限制可見範圍。
- **成員服務中心**：成員提交案件、查詢公開對話；工作人員管理案件、留下公開回覆及內部備註。
- **匿名意見箱**：匿名提交、加密保存身份映射、提交者私下查詢狀態；一般管理員不會取得解密權限。身份披露只開放給獨立設定的最高權限角色，必須記錄具體理由及獨立稽核紀錄。
- **網頁管理中心（`/dashboard`）**：Discord OAuth2 登入、管理申請／案件／意見及知識庫；採用 5 分鐘 HttpOnly session、同源寫入檢查、12 KB 串流請求上限及每位管理員每分鐘 30 次寫入限制；支援最高管理員、唯讀及按模組細分角色權限，並由後端 API 強制執行。
- **支援案件流程**：私人案件建立、工作人員接手、優先級、關閉、稽核及優先級案件隊列；採用原子預留及條件式狀態更新，防止重複開單與並行操作錯誤。
- **支援伺服器穩定配置**：工作人員身分組及案件分類使用 Discord ID，不依賴可變更的顯示名稱。
- **無障礙與網站搜尋優化**：公開頁面提供主內容跳轉、鍵盤友善導覽及頁面級 SEO metadata；管理中心支援 ARIA tabs 與鍵盤切換。

## 公開多伺服器升級

夜神正由單一社群專用 Bot 改造為 Guild-scoped multi-tenant 產品。每個 Discord 伺服器將獨立保存設定、管理角色、功能開關、申請、案件、知識庫及稽核資料。現階段已加入資料模型與遷移基礎，舊的雙伺服器限制仍保留；**尚未開放任意伺服器安裝，亦不得將目前版本宣傳為 Public Launch。** 詳情請看 [多租戶架構及公開上線門檻](docs/MULTI-TENANT-ARCHITECTURE.md)。

## 技術架構

- Cloudflare Workers：Discord Interactions endpoint，無需常駐 Gateway 主機。
- Cloudflare D1：獨立資料庫及 SQL migrations。
- Discord API：主社群及官方支援社群各自註冊 Slash Commands；Modal 提交及慢速操作採先確認、後處理，避免超出 Discord 互動確認期限。
- Web Crypto：Discord Ed25519 簽章驗證及 AES-256-GCM 身份加密。
- Deployment preflight：正式部署前會核對 Discord Bot Token 的實際帳戶 ID，避免錯誤 Bot Token 被用來部署或註冊指令。

## 開發及發布狀態

目前開發版本為 **v0.2.0-alpha.6**，已部署至獨立 Cloudflare Worker，並已套用專用 D1 migrations。Discord 指令採用分類選單：申請服務、服務案件、匿名意見、知識庫、伺服器管理及工作人員工具；並保留 `/ban`、`/kick`、`/mute`、`/timeout`、`/warn` 直接管理快捷指令；`/狀態` 與 `/幫助` 保留為快速入口。最近一次已確認部署的健康檢查回報 `ready`。

自動化測試及部分 Discord 端到端流程已通過：`/狀態`、`/幫助`、知識庫建立／搜尋／權限限制／封存，以及申請表建立、提交、查詢、工作人員檢視、批准及申請人查看審核結果。服務案件、匿名意見箱及網頁管理中心仍待實際伺服器驗收。

**目前尚未建立正式 GitHub Release，亦未向伺服器成員公告 Alpha 正式開放。** 在完成剩餘必要驗收前，不應將未實測功能描述為已通過。

## 使用指南

一般成員及工作人員的 Discord 指令、申請流程、服務案件、匿名意見、知識庫及管理中心操作，請參閱[夜神使用指南](docs/USER-GUIDE.md)。

## 開始前

請先閱讀 [部署及測試準備](docs/SETUP.md) 及 [Alpha 部署操作清單](docs/ALPHA-DEPLOYMENT-CHECKLIST.md)。切勿把 Discord Bot Token、OAuth Client Secret 或身份加密金鑰提交到 Git。