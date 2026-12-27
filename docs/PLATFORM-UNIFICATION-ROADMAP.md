# YeShenStudio 平台整合與 Nightgod Bot 多租戶升級計劃

> 狀態：工程基線及分階段實作規格；不是已交付功能、正式 SLA 或商業服務承諾。
> 日期：2026-12-27

## 1. 架構權威來源

YeShenStudio 的平台層級及資料所有權，以 Staff Hub 倉庫以下文件為權威設計來源：

- `yeshenstudio-staffhub/docs/PLATFORM-ARCHITECTURE.md`
- `yeshenstudio-staffhub/docs/PLATFORM-CURRENT-STATE.md`
- `yeshenstudio-staffhub/docs/PLATFORM-DATA-OWNERSHIP.md`

本文件只記錄 Nightgod Bot 的實際限制、Bot 專屬遷移及跨專案交付順序，不另創與 Staff Hub 不同的 Tenant 模型。

## 2. 統一平台目標

採用共同控制平面、模組化業務平台、獨立 Bot 執行環境：

- **Platform**：全域身份、平台營運員、服務目錄、跨產品安全事件及整體營運。
- **Organization**：客戶／營運組織、組織成員及日後帳務邊界。
- **Community**：一個 Discord Guild 或其他社群安裝；隸屬一個 Organization。
- **Module**：Staff Hub、Bot、申請、案件、知識庫、分析、通知及其他可授權業務模組。

Discord Guild 是 Community，不等於 Organization。相同 Discord 使用者可以加入多個組織及社群，但每個組織／社群的成員資格、角色與授權必須分開判斷。

Staff Hub 保持平台控制台及社群協作模組；Nightgod Bot 保持獨立可部署的 Discord Interactions runtime。Bot 的互動確認與基本服務不得依賴 Staff Hub 控制平面在線。

## 3. 已核實的 Bot 現況

- Repository：`yeyouxueofficial-cloud/yeshenjiao-bot`，branch `main`。
- README / package 記錄版本：`v0.2.0-alpha.6`。
- 執行環境：Cloudflare Worker `bot`，獨立 D1 `yeshenjiao_bot`。
- 目前只允許 `DISCORD_GUILD_ID` 及 `SUPPORT_GUILD_ID` 兩個已配置 Guild。 新 Guild 的受控 `/setup` 登記端點已在分支實作，但尚未註冊 Discord 全域指令，也沒有啟用新 Guild runtime。
- `/setup` 已加入 D1 固定窗口防濫用：每個 Guild／操作者每小時最多三次登記嘗試；限流資料庫不可用時 fail-closed，並在發出 Staff Hub／Discord 網絡請求前停止。單元測試覆蓋獲准、超額及儲存不可用情況；跨倉庫簽章安裝測試以獨立限流 stub 專注驗證真正 Staff Hub handler 及 HMAC provisioning。
- 官方支援伺服器只開放狀態、幫助及帶有 `guild_id` 條件的支援案件流程；不應繼承主社群業務權限。
- Slash Commands 目前透過兩個 Guild-scoped 註冊程序安裝於主社群及官方支援社群，尚非面向任意客戶 Guild 的安裝流程。
- Staff Hub 與 Bot 使用不同 Worker、D1、Secrets 及部署工作流程；不可直接共用資料庫或憑證。

### 3.1 資料範圍現況

目前部分 Bot 業務表是主社群單租戶資料模型，沒有 Guild scope，不能向其他客戶 Guild 開放：

- `applications`、`application_forms`、`application_events`
- `knowledge_articles`
- `service_cases`、`service_case_messages`
- `suggestions`、`suggestion_identity`、`suggestion_events`
- `identity_disclosure_audit`
- `audit_logs`（目前是 Bot 主業務的共用稽核表）

已有 Guild scope 的資料包括：

- `support_tickets`、`support_ticket_audit`
- `moderation_warnings`

`processed_interactions` 以 Discord interaction ID 作為全域去重鍵，應維持平台級語義；不可錯誤改成每個 Guild 可重複處理同一 interaction。

在未完成表格、外鍵、索引、SQL 查詢、快取、背景工作、稽核、角色及管理 API 的完整範圍審查前，禁止把現有兩 Guild allowlist 直接改成「接受任何 Guild」。

### 3.2 遷移檔案規則

目前歷史 migrations 有重複數字前綴（兩個 `0002`、兩個 `0003`），但檔名完整名稱不同，D1 migration bookkeeping 按 migration name 記錄。不得改名或重排已可能套用的歷史檔案，以免觸發重播。後續新 migration 從下一個未使用的序號開始，並在 CI 增加新遷移命名與順序檢查。

目前 `scripts/check-migrations.py` 會把 SQL 套用到記憶體 SQLite 測試資料庫，但不能取代對正式 D1 已套用 migration 清單的核實。正式 D1 未經專用唯讀檢查前，不推斷其實際 migration state。


### 3.3 已盤點的 SQL 資料範圍

已逐項掃描 src/discord.js、src/admin.js、src/support-tickets.js、src/moderation.js 及 src/rate-limits.js 的 SQL 呼叫。確認以下資料仍屬舊主社群單租戶模型，尚不可開放給其他客戶：

- 申請：application_forms、applications、application_events
- 知識庫：knowledge_articles
- 一般服務案件：service_cases、service_case_messages
- 匿名意見：suggestions、suggestion_identity、suggestion_events、identity_disclosure_audit
- 管理後台：admin_sessions、audit_logs；多個列表及總數查詢目前沒有 tenant filter
- 管理及操作日誌：部分 moderation / application / case / suggestion 寫入共用 audit_logs

已按 Guild 範圍處理的現有功能：

- 支援案件：support_tickets、support_ticket_audit，所有主要查詢帶 guild_id
- 警告紀錄：moderation_warnings，查詢及撤銷操作帶 guild_id
- 限流：rate_limits，呼叫端目前把 Guild ID 放入 bucket key；後續需在正式 context 中統一產生 key
- 互動去重：processed_interactions，interaction ID 是全域唯一，不應改成 tenant-local

新建 registry 表只建立組織、社群、安裝、成員、角色權限、模組 entitlement、平台營運員及平台稽核的資料結構。未有經審查的客戶／社群映射，不會自行把現有兩個 Guild 填入 registry。下一步先補齊資料存取層及管理員身份來源，再以 expand/backfill/validate/enforce 方式遷移各業務模組。


### 3.4 控制平面與 Bot 執行時的資料權威

- Staff Hub 是 YeShenStudio 組織、社群、成員、角色授權及模組 entitlement 的 canonical control plane。
- Bot D1 的 platform registry tables 是執行時唯讀鏡像，不是第二個可獨立管理的權威資料庫。
- Bot 只接受由控制平面同步的已驗證快照；快照有 revision、簽章 key ID、同步時間及有效期限。
- Bot 的租戶解析、成員、模組及角色授權查詢都必須確認 snapshot lease 仍 active 且未過期；同步中斷或撤銷時自動拒絕 tenant-scoped 操作。
- Bot 不得自行建立組織／社群、授予平台權限、修改 entitlement 或處理帳務。後續同步 API 必須使用獨立服務身份、簽章驗證、重放保護及最小權限。
- 已實作 Staff Hub 端時間戳 HMAC 簽章的唯讀 snapshot API，以及 Bot 端簽章驗證、五分鐘排程拉取和單一 D1 batch 原子鏡像更新；目前尚未配置正式共享密鑰，因此沒有 production snapshot，也未啟用新 Guild。
- Bot 套用快照前會驗證各表唯一鍵、Discord ID 格式、狀態值、組織／社群／成員／角色／權限／模組／授權之間的關聯，以及設定 JSON；不一致的簽章快照會在任何 D1 寫入前拒絕，避免把結構錯誤的資料帶入租戶授權鏡像。
- 已加入註冊社群的獨立 command gate，預設由 PLATFORM_REGISTRY_ENABLED=false 關閉，第一個候選模組只允許 support；
- 已新增獨立的 Discord 全域指令註冊器（`npm run commands:register:tenant`），只發布目前已隔離的 ping/help/support/ticket 指令；新社群不會被顯示或誤導使用尚未完成隔離的申請、知識庫、匿名意見、管理及舊服務案件指令。必須同時有有效組織／社群成員、未過期 snapshot、support entitlement、案件分類頻道及至少一個 support.tickets.manage 角色授權。其他舊主社群業務命令仍一律拒絕。

## 4. 第一個安全改造：Community Context

本分支先把既有 Guild allowlist 封裝為集中式、不可變的 community context：

- 只從已驗證 Discord Interaction 的 `guild_id` 解析上下文。
- 主社群被明確標記為 `legacy-primary-single-guild`，不得把未加 scope 的主業務表誤當成多租戶表。
- 官方支援社群被明確標記為 `guild-scoped-support`，只走原有支援功能。
- 缺少 Guild、設定缺失、兩個 Guild 設定相同或未知 Guild 一律拒絕。
- 此改造只整理現有安全邊界；不啟用任何新 Guild，也不宣稱已建立正式 Organization / Community registry。

後續必須把此 transitional resolver 升級為由服務端可信安裝登記、成員資格及權限政策解析出的正式 tenant context。

## 5. 目標資料及授權模型

沿用 Staff Hub 的 Platform → Organization → Community 分層，Bot 專屬資料概念如下（候選邏輯模型，經 schema review 前不建立正式 migration）：

- Organizations / organization memberships
- Communities / community installations
- Community memberships
- Module entitlements
- Community-scoped role grants
- Tenant usage / quota counters
- Platform audit events

關鍵規則：

1. 所有 Guild-scoped 資料讀寫都必須由可信 context 提供 organization / community scope。
2. role ID 只在同一 Discord Guild 的角色授權上下文中有效；任何授權鍵均需包含 community scope。
3. 主社群現有角色設定及官方支援角色設定必須分離；客戶 Guild 角色不能成為平台營運員。
4. 所有 parent / child 關係須以複合外鍵或同等資料庫約束防止跨 Community 關聯。
5. 搜尋、通知、列表總數、匯出、背景任務、快取及 rate-limit 均需先套用 tenant scope。
6. 匿名意見的身份加密及披露權限必須保留獨立邊界、具體理由及稽核；不可因平台化擴大披露人員。
7. Tenant registry、安裝授權、方案 entitlement 和功能資料隔離是不同層次；啟用一個 Guild 不代表所有模組自動開放。

## 6. 分階段交付

### Phase 0 — 基線盤點
- [x] 核對兩個 Repository、branch、Worker / D1 邊界及版本記錄。
- [x] 確認 Bot 只接受兩個固定 Guild。
- [x] 列出 Bot migration 及已知有／無 Guild 欄位的主要資料表。
- [x] 盤點 Bot interaction、admin dashboard、support ticket、moderation 及 rate-limit 模組的 SQL 查詢入口；確認主業務表仍未 tenant-scoped。
- [ ] 核實正式 D1 已套用 migration 名稱及當前 schema（只讀）。
- [ ] 建立主社群與支援社群現有行為的 characterization tests。

### Phase 1 — 正式 Community Registry 與權限核心（P0）
- [x] 新增 organization / community / installation registry schema（migration 0008_platform_registry.sql，只新增空表，不回填舊資料）。
- [ ] 以明確、可審查的方式將既有兩個 Guild 映射到既有組織／社群。
- [x] 建立正式 registry context、community membership 及 community-scoped role permission 的 fail-closed 查詢介面（尚未接管舊 command dispatcher）。
- [ ] 把各模組權限從固定環境變數逐步遷移至 community-scoped grants。
- [x] 增加 registry lookup、membership、role scope、unknown context fail-closed 測試及 SQLite 跨租戶約束測試；撤銷與多角色端到端測試仍待 runtime 接線。

### Phase 2 — Bot 業務資料隔離（P0）
- [ ] 為主業務資料建立 expand / backfill / validate / enforce 的可回復遷移。
- [ ] 為主鍵、唯一鍵、外鍵及查詢索引加入 community scope。
- [ ] 把每個 SQL 查詢、管理 API、列表計數、匯出、快取、rate-limit 及 background job 接入 scope。
- [ ] 使用隔離 D1 測試跨租戶讀取、ID 碰撞、parent-child 跨租戶連接及並發操作。
- [ ] 保留既有正式資料，不以刪表、重建資料庫或不受控全量覆寫作回退。

### Phase 3 — 可控多 Guild 安裝與模組啟用
- [ ] 建立全域 Slash Command 設計及逐租戶授權檢查；global command 只有在 handler 已完成 tenant gating 後才註冊。
- [x] 建立第一階段的管理員 Guild 首次登記流程：新社群執行 `/setup`，Bot 發出 nonce/HMAC 簽章請求，Staff Hub 重新向 Discord 核實 Guild、成員及管理權限後，原子建立 Organization / Community / owner membership / roles / audit。重複登記不會移轉或覆蓋既有資料。
- [x] 新 Guild 登記後預設將 support entitlement 設為 disabled；必須由組織 owner 在 Staff Hub 完成身分組同步、分類頻道及模組設定後才可啟用。
- [ ] 完整安裝、停用、移除、重新安裝、同一 Organization 加入額外 Guild 及所有權轉移生命週期仍待建立；目前每個首次登記 Guild 建立一個新 Organization。
- [x] 建立新 Guild 的 deny-by-default command gate；目前程式只允許通過 entitlement 的 support 模組，其他舊主社群業務命令拒絕。
- [x] 建立只包含 tenant-safe support 模組的 Discord 全域指令註冊器；尚未隔離的舊模組不會出現在新社群的全域指令清單。
- [ ] 完成 support 模組的 Staff Hub entitlement 管理介面、共享密鑰 Preview 同步及端到端測試後，才可將 PLATFORM_REGISTRY_ENABLED 設為 true。
- [ ] 建立模組 entitlement、使用量、租戶配額及公平限流。

### Phase 4 — Staff Hub / Bot 深度整合
- [x] 建立版本化 HMAC 內部 registry snapshot API；正式共享密鑰配置及 Preview 端到端同步驗收仍待完成。
- [x] 在 CI 以兩個 Repository 的實際 handler/synchronizer 進行跨倉庫簽章握手；使用臨時測試密鑰驗證快照簽章、一次性 nonce、兩個 Guild 的成員／模組／角色授權及 Bot D1 原子鏡像。
- [ ] Staff Hub 展示已授權 Bot 社群、模組狀態及健康指標。
- [ ] 整合跨模組通知、服務案件及審計關聯。
- [ ] 維持 Worker、D1、憑證及故障域的獨立性。

### Phase 5 — 商業化營運
- [ ] 客戶 onboarding、服務方案、用量及訂閱。
- [ ] 付款、退款、帳務及 webhook 簽章驗證。
- [ ] 資料保留、匯出、刪除、備份與還原演練。
- [ ] 安全審查、支援升級流程及實際可用率基線。
- [ ] 未完成法務、營運、付款與資料保護要求前，不宣稱企業 SLA 或正式開放付費。

## 7. 發布阻擋條件

任何新增 Guild 開放前必須全部符合：

- Tenant A 無法讀取、修改、搜尋、計數或推斷 Tenant B 資料。
- 同一 Discord User 在不同 Community 的角色和成員資格分開。
- 缺少或無法驗證 context 的請求預設拒絕。
- Bot 被移除、安裝撤銷或管理員權限撤銷後，相關操作即時或在明確短效期限內失效。
- 所有背景工作、快取、限流、通知、稽核及匯出都保留 tenant scope。
- 舊主社群及官方支援社群功能與資料回歸測試通過。
- migration 在隔離 D1 完成升級、重跑及資料一致性測試。
- CI、安全依賴審查、預覽部署、健康檢查及 Discord 實測通過。

本文件及本分支均不代表功能已部署；不改動正式 Cloudflare Worker、正式 D1、Secrets 或使用者資料。
