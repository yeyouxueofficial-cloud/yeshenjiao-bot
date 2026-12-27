import { TENANT_COMMANDS } from "./tenant-command-registry.js";

const isSnowflake = value =>
  typeof value === "string" && /^\\d{17,20}$/.test(value);

function scopedCommands() {
  return TENANT_COMMANDS.map(command => ({
    ...command,
    integration_types: [0],
    contexts: [0]
  }));
}

/**
 * Safely reconcile the tenant-safe global command set.
 * Refuse to bulk-overwrite Discord global commands if another integration
 * owns an unrecognized command: Discord's PUT endpoint replaces the full set.
 */
export async function registerTenantCommands({ token, appId, fetchImpl = fetch } = {}) {
  if (typeof token !== "string" || token.length < 20 || !isSnowflake(appId) ||
      typeof fetchImpl !== "function") {
    return { ok: false, reason: "invalid_configuration" };
  }

  const endpoint = "https://discord.com/api/v10/applications/" + appId + "/commands";
  const headers = {
    Authorization: "Bot " + token,
    "Content-Type": "application/json"
  };

  let existingResponse;
  try {
    existingResponse = await fetchImpl(endpoint, {
      method: "GET",
      redirect: "error",
      headers
    });
  } catch {
    return { ok: false, reason: "existing_commands_unavailable" };
  }
  if (!existingResponse.ok) {
    return {
      ok: false,
      reason: "existing_commands_unavailable",
      status: existingResponse.status
    };
  }

  let existing;
  try {
    existing = await existingResponse.json();
  } catch {
    return { ok: false, reason: "invalid_existing_commands" };
  }
  if (!Array.isArray(existing) || existing.length > 100 ||
      existing.some(command => !command || typeof command.name !== "string")) {
    return { ok: false, reason: "invalid_existing_commands" };
  }

  const allowed = new Set(TENANT_COMMANDS.map(command => command.name));
  const existingNames = existing.map(command => command.name);
  if (new Set(existingNames).size !== existingNames.length) {
    return { ok: false, reason: "duplicate_existing_commands" };
  }
  const unexpected = existingNames.filter(name => !allowed.has(name));
  if (unexpected.length) {
    return {
      ok: false,
      reason: "unexpected_global_commands",
      commandNames: unexpected
    };
  }

  const commands = scopedCommands();
  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "PUT",
      redirect: "error",
      headers,
      body: JSON.stringify(commands)
    });
  } catch {
    return { ok: false, reason: "registration_request_failed" };
  }
  if (!response.ok) {
    return {
      ok: false,
      reason: "registration_rejected",
      status: response.status
    };
  }

  let registered;
  try {
    registered = await response.json();
  } catch {
    return { ok: false, reason: "invalid_registration_response" };
  }
  if (!Array.isArray(registered) ||
      registered.length !== commands.length ||
      new Set(registered.map(command => command?.name)).size !== commands.length ||
      registered.some(command => !allowed.has(command?.name)) ||
      commands.some(command => !registered.some(item => item?.name === command.name))) {
    return { ok: false, reason: "unexpected_registration_response" };
  }

  return { ok: true, registered: registered.length };
}
