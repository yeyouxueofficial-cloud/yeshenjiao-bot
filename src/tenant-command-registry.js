const localized = (name, description) => ({
  name_localizations: { "zh-TW": name },
  description_localizations: { "zh-TW": description }
});

const category = {
  name: "category",
  description: "Choose a support category",
  description_localizations: { "zh-TW": "選擇支援案件類別" },
  type: 3,
  required: true,
  choices: [
    { name: "General support", value: "general", name_localizations: { "zh-TW": "一般支援" } },
    { name: "Bug report", value: "bug", name_localizations: { "zh-TW": "錯誤回報" } },
    { name: "Feature request", value: "feature", name_localizations: { "zh-TW": "功能建議" } }
  ]
};

const priority = {
  name: "priority",
  description: "Ticket priority",
  description_localizations: { "zh-TW": "案件優先級" },
  type: 3,
  required: true,
  choices: [
    { name: "Low", value: "low", name_localizations: { "zh-TW": "低" } },
    { name: "Normal", value: "normal", name_localizations: { "zh-TW": "一般" } },
    { name: "High", value: "high", name_localizations: { "zh-TW": "高" } },
    { name: "Urgent", value: "urgent", name_localizations: { "zh-TW": "緊急" } }
  ]
};

export const TENANT_COMMANDS = Object.freeze([
  { name: "ping", description: "Check bot availability", ...localized("狀態", "檢查夜神是否正常運作") },
  { name: "help", description: "View community bot commands", ...localized("幫助", "查看此社群可使用的夜神指令") },
  {
    name: "setup",
    description: "Register this Discord server with YeShenStudio",
    ...localized("登記伺服器", "登記伺服器；可選擇加入現有組織"),
    options: [{
      name: "organization_id",
      description: "Existing YeShenStudio organization ID (owner only)",
      description_localizations: { "zh-TW": "現有 YeShenStudio 組織 ID（只限該組織擁有人）" },
      type: 3,
      required: false,
      max_length: 128
    }]
  },
  { name: "support", description: "View support centre guidance", ...localized("取得支援", "查看支援中心使用指南") },
  { name: "ticket-open", description: "Open a private support ticket", ...localized("建立案件", "建立私人支援案件"), options: [category] },
  { name: "ticket-close", description: "Close the current support ticket", ...localized("關閉案件", "關閉目前的私人支援案件") },
  { name: "ticket-claim", description: "Claim the current support ticket", ...localized("接手案件", "由你接手目前的私人支援案件") },
  { name: "ticket-priority", description: "Set the priority of the current support ticket", ...localized("案件優先級", "設定目前支援案件的優先級"), options: [priority] },
  { name: "ticket-metrics", description: "View support ticket operations metrics", ...localized("案件統計", "查看支援案件的聚合營運統計") },
  { name: "ticket-queue", description: "View the active support ticket queue", ...localized("案件隊列", "查看待處理支援案件隊列") }
]);

const allowed = new Set([
  "ping", "help", "setup", "support", "ticket-open", "ticket-close",
  "ticket-claim", "ticket-priority", "ticket-metrics", "ticket-queue"
]);
if (TENANT_COMMANDS.length !== allowed.size ||
    TENANT_COMMANDS.some(command => !allowed.has(command.name)) ||
    new Set(TENANT_COMMANDS.map(command => command.name)).size !== TENANT_COMMANDS.length) {
  throw new Error("invalid_tenant_command_registry");
}
