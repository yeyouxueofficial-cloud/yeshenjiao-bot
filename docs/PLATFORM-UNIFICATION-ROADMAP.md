# 夜神 YeShenStudio 統一平台及多租戶升級藍圖

> 狀態：架構設計基線（尚未代表任何功能已部署或驗收）
> 日期：2026-12-27
> 目標：將 Staff Hub 與 Nightgod Bot 發展為 YeShenStudio 統一平台下的兩個業務模組，同時把 Bot 從指定社群服務升級為安全的多租戶服務。

## 1. 現況與已確認限制

- Staff Hub：`yeyouxueofficial-cloud/yeshenstudio-staffhub`，`main`，Cloudflare Workers + 獨立 D1；README 記錄版本 v0.5.0。
- Nightgod Bot：`yeyouxueofficial-cloud/yeshenjiao-bot`，`main`，Cloudflare Workers + 獨立 D1；README 記錄版本 v0.2.0-alpha.6。
- Bot 的 `src/discord.js` 目前只接受 `DISCORD_GUILD_ID` 與 `SUPPORT_GUILD_ID`，其他 Guild 會被拒絕。
- Bot 的健康檢查、部署 preflight、Slash Command 註冊及設定文件亦以固定 Guild 設定為基礎。
- Bot README / Alpha checklist 表明服務案件、匿名意見箱及網頁管理中心仍有待實際伺服器驗收。
- 兩個專案目前分開部署、分開資料庫。這是現況，不應在未完成隔離及遷移設計前直接共用或合併正式 D1。

## 2. 目標架構

```text
                    YeShenStudio
                          |
              統一帳戶與授權控制平面
                          |
                 API / 事件契約層
                    /           \
                   /             \
          Staff Hub 模組       Nightgod Bot 模組
          管理及協作平台        多租戶 Discord 服務
                   \             /
                    \           /
                 共用平台能力層
       身份映射 / 通知 / 稽核 / 計費 / 觀測
                          |
              各模組獨立資料持久層
```

統一平台不代表把所有功能塞入單一 Worker，也不代表立即合併資料庫。初期以穩定 API 契約及明確服務邊界整合，保留模組獨立部署、獨立故障域及獨立資料庫的能力。

## 3. 多租戶安全原則（P0）

1. 每個客戶 Discord Guild 是獨立 Tenant；Tenant 主鍵使用 Discord Guild ID。
2. 所有租戶業務查詢、寫入、快取鍵、背景工作、限流及稽核事件必須帶有已驗證的 `guild_id`。
3. 不可只依賴前端傳入的 Guild ID。伺服器必須從已驗證的 Discord Interaction / OAuth context 建立 tenant context。
4. 所有資料讀寫均需同時檢查 tenant ownership 及功能權限；缺少 tenant context 時預設拒絕。
5. 複合唯一鍵、索引及外鍵需按 `guild_id` 分區，防止跨租戶 ID 碰撞及越權讀取。
6. Discord role ID 只在其所屬 Guild 內有意義；角色授權必須使用 `guild_id + role_id`，不可跨 Guild 重用角色 ID 的授權結果。
7. 支援伺服器、平台營運員及客戶伺服器管理員採用分離的授權域；平台營運權限不可由客戶 Guild 角色自動取得。
8. 對租戶資料執行限流及資源配額，避免單一租戶耗盡 Worker、Discord API 或 D1 配額。
9. 匿名身份、加密金鑰及稽核資料必須維持現有最小權限；多租戶化不得擴大身份披露權限。
10. 任何 migration 均須支援舊資料向既有主 Guild 的明確歸屬、可重複執行的遷移檢查及回復方案；不得猜測或丟棄既有資料。

## 4. Tenant 資料模型方向

初步建議新增租戶控制資料（實際 schema 需先盤點所有現有表及 SQL，再建立 migration）：

- `tenants`：Guild ID、狀態、建立時間、方案及配置版本。
- `tenant_modules`：各租戶啟用的模組及功能旗標。
- `tenant_settings`：每個 Guild 的模組設定；敏感值不可明文保存。
- `tenant_role_bindings`：Guild、Role、平台功能權限的明確映射。
- `tenant_usage`：限流、用量及方案配額彙總。
- `platform_audit_events`：平台層操作及租戶管理事件。

以上是設計候選，不代表已新增資料表。先盤點現有 schema，避免重複建表或破壞既有資料。

## 5. 統一平台整合邊界

- Staff Hub 保留工作人員管理、協作、任務、公告、行事曆及既有伺服器權限模型。
- Bot 保留 Discord Interactions、申請、案件、匿名意見、知識庫及伺服器管理等服務。
- 兩者透過版本化內部 API / 事件契約交換必要資料，不直接讀寫對方 D1。
- 使用 Discord User ID 作為跨模組身份映射依據；身份映射必須經 OAuth / Discord 驗證，不以使用者名稱作為身份主鍵。
- 只有經明確授權的 Staff Hub 工作人員可管理指定 Bot 租戶；Staff Hub 的主 Guild 角色不得自動成為其他客戶 Guild 的管理員。
- 未完成權限審核前，不開放跨租戶搜尋、全平台身份披露或任意跨 Guild 操作。

## 6. 分階段交付

### Phase 0 — 基線盤點與風險清單
- [x] 核對兩個正式倉庫、主分支及 README 所記錄版本。
- [x] 確認 Bot 目前固定 Guild allowlist 限制。
- [ ] 盤點所有 D1 migration、資料表、SQL 查詢及租戶敏感路由。
- [ ] 盤點所有固定 Guild、Role、Channel、Category 設定及部署流程。
- [ ] 建立資料遷移與舊租戶相容測試。

### Phase 1 — Tenant 核心與資料隔離（P0）
- [ ] 建立可信任 tenant context 解析及統一授權中介層。
- [ ] 為既有主 Guild / 官方支援 Guild 建立明確 tenant 記錄及不同政策。
- [ ] 將所有業務資料及 SQL 查詢逐項加入 tenant 隔離。
- [ ] 新增跨租戶拒絕、ID 碰撞、缺失 tenant context、角色越權及並發測試。
- [ ] 先在 Preview / 隔離 D1 執行 migration、資料回填及回歸測試。
- [ ] 舊配置在完成遷移前保持相容；未驗收前不移除固定 Guild 安全限制。

### Phase 2 — 自助式伺服器啟用
- [ ] 支援新 Guild 安裝及 onboarding。
- [ ] 建立每個 Guild 的管理員初始授權流程。
- [ ] 建立每租戶模組開關、角色映射及頻道配置。
- [ ] 加入安裝撤銷、離開 Guild、權限撤銷及租戶停用流程。
- [ ] Slash Commands 註冊與更新改為多 Guild 可控流程。

### Phase 3 — Staff Hub / Bot 統一管理
- [ ] 設計內部 API、服務身份驗證及事件版本。
- [ ] Staff Hub 顯示已授權 Bot 租戶及服務狀態。
- [ ] 建立跨模組通知及審計關聯。
- [ ] 保持兩個 D1 的資料所有權及故障隔離。

### Phase 4 — 商業化與規模化
- [ ] 方案、訂閱、用量及配額。
- [ ] 客戶自助服務及帳單生命週期。
- [ ] 服務健康度、告警、可觀測性及支援工具。
- [ ] 備份、還原演練、資料保留及租戶刪除政策。

## 7. 驗收門檻

多租戶功能不得只以「Bot 在第二個伺服器成功回覆」作為驗收。至少需要：

- Tenant A 無法讀取、修改或推斷 Tenant B 的資料。
- 相同使用者在不同 Guild 的角色權限完全分離。
- 缺少 Guild / tenant context 的請求一律拒絕。
- 停用或移除 Bot 後，該租戶無法繼續執行受保護操作。
- 任何背景工作、快取、限流及稽核均保留 tenant 維度。
- 原主 Guild 及官方支援 Guild 的既有功能、資料及授權行為通過回歸測試。
- 所有 migration 在隔離資料庫完成升級、重跑安全性及資料一致性驗證。
- CI、部署 preflight、健康檢查及實際 Discord 驗收全部通過。

## 8. 發布與安全規則

- 本文件只建立架構基線，不代表已啟用多租戶或完成整合。
- 不直接修改正式環境 secrets、正式 D1 或 Cloudflare 部署。
- 不在未完成 migration、隔離測試及人工審核前移除現有 Guild allowlist。
- 每個階段以獨立 PR 交付；CI 全綠、審核及隔離環境驗收後才可合併。
- 不得把 Token、OAuth Secret、身份加密金鑰、正式資料或使用者私隱資料提交至 Git。
