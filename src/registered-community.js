import {
  authorizeCommunityModule,
  getCommunityModuleConfiguration,
  getCommunityRoleIdsForPermission
} from "./platform-context.js";
import {
  handleSupportTicketCommand,
  handleSupportTicketModalSubmit
} from "./support-tickets.js";
import { consumeRateLimit } from "./rate-limits.js";

const reply = content => new Response(JSON.stringify({
  type: 4,
  data: { content, flags: 64, allowed_mentions: { parse: [] } }
}), { headers: { "content-type": "application/json; charset=utf-8" } });

function getUserId(interaction) {
  const value = interaction.member?.user?.id || interaction.user?.id || "";
  return typeof value === "string" && /^\d{17,20}$/.test(value) ? value : null;
}

function getOptions(interaction) {
  const options = {};
  for (const item of interaction.data?.options || []) {
    if (item && typeof item.name === "string") options[item.name] = item.value;
  }
  return options;
}

function safeSupportConfig(config) {
  const categoryId = config?.categoryId;
  if (typeof categoryId !== "string" || !/^\d{17,20}$/.test(categoryId)) return null;
  return { categoryId };
}

export async function handleRegisteredCommunityInteraction(interaction, env, context) {
  if (interaction?.type === 1) return new Response(JSON.stringify({ type: 1 }), {
    headers: { "content-type": "application/json; charset=utf-8" }
  });

  if (!context || context.resolution !== "registered" ||
      typeof context.externalCommunityId !== "string" ||
      context.externalCommunityId !== interaction?.guild_id) {
    return reply("無法確認此社群的授權範圍，請重新操作。");
  }

  const userId = getUserId(interaction);
  if (!userId) return reply("無法識別你的 Discord 帳戶，請重新操作。");

  if (interaction.type === 2) {
    const name = interaction.data?.name;
    if (name === "ping") return reply("🏓 夜神運作正常。");
    if (name === "setup") return reply("此伺服器已登記於 YeShenStudio。請登入 Staff Hub 管理現有工作空間；如需更改組織或移轉伺服器，請聯絡平台管理員。");
    if (name === "help" || name === "support") {
      return reply("夜神｜社群服務中心\n目前此社群只開放已授權的支援案件模組。使用 /ticket-open 建立私人案件；工作人員可使用 /ticket-queue、/ticket-claim、/ticket-priority 及 /ticket-close。");
    }
  }

  const isTicketModal = interaction.type === 5 &&
    typeof interaction.data?.custom_id === "string" &&
    interaction.data.custom_id.startsWith("support-ticket:create:");
  const name = interaction.type === 2 ? interaction.data?.name : null;
  const ticketCommands = new Set([
    "ticket-open", "ticket-close", "ticket-claim",
    "ticket-priority", "ticket-metrics", "ticket-queue"
  ]);
  if (!isTicketModal && !ticketCommands.has(name)) {
    return reply("這項功能尚未啟用於此社群；目前只開放已授權的支援案件模組。");
  }

  if (!await authorizeCommunityModule(env.DB, context, userId, "support")) {
    return reply("此社群尚未啟用支援模組，或你的社群成員授權尚未同步。");
  }

  const config = safeSupportConfig(
    await getCommunityModuleConfiguration(env.DB, context.communityId, "support")
  );
  const staffRoleIds = await getCommunityRoleIdsForPermission(
    env.DB, context.communityId, "support.tickets.manage"
  );
  if (!config || staffRoleIds.length === 0) {
    return reply("支援模組尚未完成設定，請聯絡此社群的管理員。");
  }

  if (interaction.type === 2 && name !== "ticket-open") {
    try {
      const limit = await consumeRateLimit(
        env, "discord-command", interaction.guild_id + ":" + userId, 30, 60
      );
      if (!limit.allowed) return reply("操作過於頻繁，請約 " + limit.retryAfter + " 秒後再試。");
    } catch {
      return reply("支援系統目前繁忙，請稍後再試。");
    }
  }

  const tenantEnv = Object.create(env);
  tenantEnv.SUPPORT_CATEGORY_ID = config.categoryId;
  tenantEnv.SUPPORT_STAFF_ROLE_IDS = staffRoleIds.join(",");

  if (interaction.type === 5) {
    return handleSupportTicketModalSubmit(interaction, tenantEnv, userId);
  }
  return handleSupportTicketCommand(
    interaction, tenantEnv, name, getOptions(interaction), userId
  );
}
