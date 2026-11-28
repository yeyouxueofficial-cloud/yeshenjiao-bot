# 夜神營運與事故應變手冊

## 1. 事故級別

- **SEV-1**：資料外洩、跨伺服器資料可見、管理權限被繞過、重大資料損毀或整體服務不可用。
- **SEV-2**：主要 Bot 指令、私人案件、管理中心或資料寫入持續失效。
- **SEV-3**：單一功能異常、局部延遲、非核心頁面錯誤或文件問題。

任何 SEV-1 / SEV-2 事件均應在「🚨｜事故應變」建立紀錄，指定事件負責人、影響範圍、開始時間、緩解措施及恢復時間。

## 2. 初步診斷

1. 檢查 GitHub Actions 最新 CI / Deploy Alpha 結果。
2. 檢查 Worker /health 是否回應 ready；健康檢查會核對必要設定、D1 連線及每一張必要資料表是否存在。
3. /health 是公開端點，只回傳一般化的 ready / not_configured 狀態、名稱及版本，不會公開內部設定名稱、資料表名稱或秘密項目。需要診斷具體原因時，請使用 Cloudflare Worker Logs / Observability 及部署工作流程紀錄。
4. 檢查 Discord Developer / API 是否有權限、限流或服務錯誤。
5. 檢查 D1 migration 是否成功及資料庫連線是否可用。
6. 檢查 Cloudflare Worker Logs / Observability，避免在公開頻道複製秘密或完整個人資料。

健康檢查只代表核心設定、必要 D1 schema 及資料庫探測通過，不等同所有 Discord 功能都正常。

若 GitHub Actions 工作在任何步驟開始前失敗，先檢查 job 是否有 runner_id、runner_name 及 steps。若 runner_id 為 0、runner_name 空白且 steps 為空，代表尚未分派執行器；應檢查 GitHub Actions 使用額度、帳戶／Repository Actions 政策及 GitHub Status。此類情況沒有程式測試日誌，不應直接推斷為程式碼錯誤，也不得把未部署變更標示為正式完成。

## 3. 部署與回退

- 只從 main 分支部署正式 Alpha Worker。
- 先確保 CI 通過，再執行部署；禁止在 CI 失敗時強行推送。
- 部署 preflight 會呼叫 Discord GET /users/@me，確認 Bot Token 對應的帳戶是 Bot，且 ID 與設定的 Discord Application ID 相同；不匹配時會在 D1 migration、Secret 更新及 Worker 部署前停止。
- D1 migration 必須採向前相容設計；不要以刪表或重建資料庫作為一般回退方法。
- 若新 Worker 版本故障，應回退到上一個已驗證的 Worker 部署版本，並保留資料庫遷移結果。
- 任何資料庫修復操作必須先確認備份及影響範圍。

## 4. 資料與私隱

- 不在 Discord 頻道、GitHub Issue 或一般日誌中張貼 Token、Cookie、OAuth Secret、加密金鑰或原始匿名身份。
- 支援案件對話只供提交者及獲授權支援人員查看。
- 匿名身份披露必須遵從獨立權限、理由紀錄及稽核流程。
- 資料匯出、刪除或跨系統遷移前，先確認申請人、範圍及保留義務。

## 5. 事件結案

事故結案必須記錄：
- 影響開始 / 結束時間及受影響功能。
- 根本原因及可驗證證據。
- 已採取的緩解、修復和回退步驟。
- 是否涉及資料、私隱或權限風險。
- 後續修復項目、負責人及驗收條件。
- 是否需要對支援社群發布公告。

不得以未經量度的猜測聲稱「零停機」、「100% 可用」或已達某個 SLA。
