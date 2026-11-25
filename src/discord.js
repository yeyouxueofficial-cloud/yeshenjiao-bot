import { json, safeText } from "./security.js";

export const EPHEMERAL = 1 << 6;
export function interactionMessage(content, ephemeral = true) {
  return json({ type: 4, data: { content: safeText(content, 1900), ...(ephemeral ? { flags: EPHEMERAL } : {}) } });
}

export async function handleInteraction(interaction, env) {
  if (interaction.type === 1) return json({ type: 1 });
  if (interaction.type !== 2) return interactionMessage("暫時未支援這種互動。");

  const name = interaction.data?.name;
  const userId = interaction.member?.user?.id || interaction.user?.id;
  if (name === "ping") return interactionMessage("🏓 夜神小助手運作正常。");
  if (name === "help") {
    return interactionMessage([
      "**夜神小助手｜服務指令**",
      "`/ping` — 檢查機器人狀態",
      "`/help` — 查看指令",
      "`/kb-search` — 搜尋伺服器知識庫",
      "`/my-applications` — 查看自己的申請",
      "`/my-cases` — 查看自己的服務案件"
    ].join("\n"));
  }
  if (name === "kb-search") {
    const keyword = safeText(interaction.data?.options?.find(x => x.name === "keyword")?.value, 80).trim();
    if (!keyword) return interactionMessage("請輸入搜尋關鍵字。");
    const rows = await env.DB.prepare(
      "SELECT id, category, title, body FROM knowledge_articles WHERE status='published' AND (title LIKE ? OR body LIKE ? OR category LIKE ?) ORDER BY updated_at DESC LIMIT 5"
    ).bind("%" + keyword + "%", "%" + keyword + "%", "%" + keyword + "%").all();
    if (!rows.results?.length) return interactionMessage("知識庫暫時找不到相關資料。");
    return interactionMessage(rows.results.map((r, i) => `**${i + 1}. [${safeText(r.category,40)}] ${safeText(r.title,100)}**\n${safeText(r.body,700)}`).join("\n\n"));
  }
  if (name === "my-applications") {
    const rows = await env.DB.prepare(
      "SELECT id, form_key, status, created_at FROM applications WHERE applicant_id=? ORDER BY created_at DESC LIMIT 10"
    ).bind(userId).all();
    if (!rows.results?.length) return interactionMessage("你目前沒有申請紀錄。");
    return interactionMessage(rows.results.map(r => `• ${r.id}｜${r.form_key}｜${r.status}｜${r.created_at.slice(0,10)}`).join("\n"));
  }
  if (name === "my-cases") {
    const rows = await env.DB.prepare(
      "SELECT id, category, subject, status, updated_at FROM service_cases WHERE member_id=? ORDER BY updated_at DESC LIMIT 10"
    ).bind(userId).all();
    if (!rows.results?.length) return interactionMessage("你目前沒有服務案件。");
    return interactionMessage(rows.results.map(r => `• ${r.id}｜${r.category}｜${safeText(r.subject,80)}｜${r.status}`).join("\n"));
  }
  return interactionMessage("這項功能仍在開發中，請稍後再試。");
}
