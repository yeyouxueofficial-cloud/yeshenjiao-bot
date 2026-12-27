from pathlib import Path
import re
import sqlite3

root = Path(__file__).resolve().parents[1]
migration_files = sorted((root / "migrations").glob("*.sql"))

# Preserve the historical full filenames: D1 records the complete migration
# name in d1_migrations, so renaming an applied file can cause it to replay.
# 0002 and 0003 each have two independent legacy files; all later sequence
# numbers must be unique and contiguous.
legacy_duplicate_prefixes = {"0002": 2, "0003": 2}
prefix_groups = {}
for migration in migration_files:
    match = re.fullmatch(r"(\d{4})_[a-z0-9_]+\.sql", migration.name)
    if not match:
        raise SystemExit(f"Invalid migration filename: {migration.name}")
    prefix_groups.setdefault(match.group(1), []).append(migration.name)

actual_duplicates = {
    prefix: len(names) for prefix, names in prefix_groups.items() if len(names) > 1
}
if actual_duplicates != legacy_duplicate_prefixes:
    raise SystemExit(
        f"Unexpected migration sequence collisions: {actual_duplicates}; "
        f"expected legacy-only collisions: {legacy_duplicate_prefixes}"
    )

sequence_numbers = sorted(int(prefix) for prefix in prefix_groups)
if sequence_numbers != list(range(1, max(sequence_numbers, default=0) + 1)):
    raise SystemExit(f"Migration sequence contains gaps or reordering: {sequence_numbers}")

db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys = ON")

for migration in migration_files:
    db.executescript(migration.read_text(encoding="utf-8"))

required = {
    "audit_logs", "knowledge_articles", "applications", "service_cases",
    "service_case_messages", "suggestions", "suggestion_identity",
    "identity_disclosure_audit", "application_forms", "application_events",
    "suggestion_events", "admin_sessions", "processed_interactions",
    "moderation_warnings", "support_tickets", "support_ticket_audit",
    "rate_limits", "platform_registry_sync_state", "platform_organizations",
    "platform_organization_memberships", "platform_communities",
    "platform_community_memberships", "platform_community_roles",
    "platform_community_role_permissions", "platform_module_entitlements",
    "platform_access_grants", "platform_access_grant_actions", "platform_audit_events",
}
actual = {
    row[0] for row in db.execute(
        "SELECT name FROM sqlite_master WHERE type='table'"
    )
}
missing = required - actual
if missing:
    raise SystemExit(f"Missing migration tables: {', '.join(sorted(missing))}")

# Keep the public readiness contract and migration smoke test in sync.
worker_source = (root / "src" / "index.js").read_text(encoding="utf-8")
marker = "const REQUIRED_D1_TABLES = ["
start = worker_source.find(marker)
end = worker_source.find("];", start)
if start < 0 or end < 0:
    raise SystemExit("Could not locate REQUIRED_D1_TABLES in src/index.js")
readiness_tables = set(re.findall(r'"([a-z_]+)"', worker_source[start + len(marker):end]))
if readiness_tables != required:
    missing_from_migrations = readiness_tables - required
    unneeded_in_readiness = required - readiness_tables
    raise SystemExit(
        "Readiness/migration table contract mismatch: "
        f"not migration-checked={sorted(missing_from_migrations)}, "
        f"not readiness-checked={sorted(unneeded_in_readiness)}"
    )

required_columns = {
    "applications": {"id", "applicant_id", "form_key", "answers_json", "status", "reviewer_id", "review_note"},
    "application_forms": {"form_key", "title", "enabled", "schema_json", "created_by", "updated_by"},
    "application_events": {"id", "application_id", "actor_id", "event_type", "note"},
    "service_cases": {"id", "member_id", "category", "subject", "description", "status", "assigned_to"},
    "service_case_messages": {"id", "case_id", "author_id", "body", "internal"},
    "suggestions": {"id", "category", "body", "status", "public_reply"},
    "suggestion_identity": {"suggestion_id", "encrypted_identity"},
    "identity_disclosure_audit": {"id", "suggestion_id", "requester_id", "reason", "decision"},
    "suggestion_events": {"id", "suggestion_id", "actor_id", "event_type", "note"},
    "admin_sessions": {"session_hash", "user_id", "roles_json", "expires_at"},
    "processed_interactions": {"interaction_id", "created_at"},
    "moderation_warnings": {"id", "guild_id", "user_id", "moderator_id", "reason", "status"},
    "support_tickets": {"id", "guild_id", "user_id", "category", "subject", "description", "status", "priority", "first_claimed_at", "closed_at"},
    "support_ticket_audit": {"id", "guild_id", "ticket_id", "actor_id", "action", "details_json"},
    "rate_limits": {"bucket_key", "window_started_at", "hits", "expires_at"},
    "audit_logs": {"id", "actor_id", "action", "target_type", "target_id", "details_json"},
    "knowledge_articles": {"id", "category", "title", "body", "visibility_role_ids_json", "status"},
    "platform_registry_sync_state": {"id", "source_revision", "synced_at", "valid_until", "signature_key_id", "status"},
    "platform_organizations": {"organization_id", "slug", "display_name", "status"},
    "platform_organization_memberships": {"organization_id", "discord_user_id", "membership_role", "status"},
    "platform_communities": {"community_id", "organization_id", "discord_guild_id", "display_name", "status"},
    "platform_community_memberships": {"community_id", "organization_id", "discord_user_id", "status", "permission_version", "discord_role_ids_json", "roles_checked_at", "roles_verified_at"},
    "platform_community_roles": {"community_id", "discord_role_id", "display_name", "rank", "status"},
    "platform_community_role_permissions": {"community_id", "discord_role_id", "permission", "granted", "updated_by_discord_id"},
    "platform_module_entitlements": {"community_id", "module_key", "status", "configuration_json", "starts_at", "expires_at", "updated_by_discord_id"},
    "platform_access_grants": {"grant_id", "actor_discord_id", "scope_type", "organization_id", "community_id", "status", "reason", "granted_by_discord_id", "expires_at", "revoked_at"},
    "platform_access_grant_actions": {"grant_id", "action"},
    "platform_audit_events": {"id", "actor_id", "organization_id", "community_id", "action", "resource_type", "resource_id", "reason", "details_json"},
}
for table, expected in required_columns.items():
    actual_columns = {row[1] for row in db.execute(f"PRAGMA table_info({table})")}
    absent = expected - actual_columns
    if absent:
        raise SystemExit(f"Missing columns in {table}: {', '.join(sorted(absent))}")

required_index_prefixes = {
    "idx_processed_interactions_created": ("created_at",),
    "idx_moderation_warnings_member": ("guild_id", "user_id"),
    "idx_support_tickets_guild_status": ("guild_id", "status", "updated_at"),
    "idx_support_tickets_user": ("guild_id", "user_id", "created_at"),
    "idx_support_tickets_one_active": ("guild_id", "user_id"),
    "idx_support_ticket_audit_ticket": ("guild_id", "ticket_id", "created_at"),
    "idx_rate_limits_expiry": ("expires_at",),
    "idx_platform_registry_sync_expiry": ("status", "valid_until"),
    "idx_platform_org_members_user": ("discord_user_id", "status", "organization_id"),
    "idx_platform_communities_org_status": ("organization_id", "status", "community_id"),
    "idx_platform_community_members_user": ("discord_user_id", "status", "community_id"),
    "idx_platform_community_members_scope": ("organization_id", "community_id", "status"),
    "idx_platform_role_permissions_key": ("community_id", "permission", "granted"),
    "idx_platform_entitlements_status": ("status", "expires_at", "community_id"),
    "idx_platform_access_grants_actor_status_expiry": ("actor_discord_id", "status", "expires_at"),
    "idx_platform_access_grants_org_status": ("organization_id", "status", "expires_at"),
    "idx_platform_audit_org_created": ("organization_id", "created_at"),
    "idx_platform_audit_community_created": ("community_id", "created_at"),
    "idx_platform_audit_actor_created": ("actor_id", "created_at"),
}
for index_name, expected_prefix in required_index_prefixes.items():
    exists = db.execute(
        "SELECT 1 FROM sqlite_master WHERE type='index' AND name=?",
        (index_name,),
    ).fetchone()
    if not exists:
        raise SystemExit(f"Missing required index: {index_name}")
    columns = tuple(
        row[2] for row in db.execute(f"PRAGMA index_info('{index_name}')")
    )
    if columns[:len(expected_prefix)] != expected_prefix:
        raise SystemExit(
            f"Index {index_name} must begin with {expected_prefix}, got {columns}"
        )

print(
    f"Validated {len(migration_files)} migrations, {len(required)} readiness tables, "
    f"{sum(map(len, required_columns.values()))} required columns, "
    f"and {len(required_index_prefixes)} required indexes."
)

# Exercise organization/community uniqueness and tenant isolation constraints.
db.execute("INSERT INTO platform_organizations (organization_id, slug, display_name, created_at, updated_at) VALUES ('org_a', 'org-a', 'Org A', 'now', 'now')")
db.execute("INSERT INTO platform_organizations (organization_id, slug, display_name, created_at, updated_at) VALUES ('org_b', 'org-b', 'Org B', 'now', 'now')")
db.execute("INSERT INTO platform_organization_memberships (organization_id, discord_user_id, created_at, updated_at) VALUES ('org_a', '11111111111111111', 'now', 'now')")
db.execute("INSERT INTO platform_communities (community_id, organization_id, discord_guild_id, display_name, status, created_at, updated_at) VALUES ('community_a', 'org_a', '11111111111111111', 'Community A', 'active', 'now', 'now')")
db.execute("INSERT INTO platform_communities (community_id, organization_id, discord_guild_id, display_name, status, created_at, updated_at) VALUES ('community_b', 'org_b', '22222222222222222', 'Community B', 'active', 'now', 'now')")
db.execute("INSERT INTO platform_community_memberships (community_id, organization_id, discord_user_id, status, created_at, updated_at) VALUES ('community_a', 'org_a', '11111111111111111', 'active', 'now', 'now')")
db.execute("INSERT INTO platform_community_roles (community_id, discord_role_id, display_name, created_at, updated_at) VALUES ('community_a', '33333333333333333', 'Support', 'now', 'now')")
db.execute("INSERT INTO platform_community_role_permissions (community_id, discord_role_id, permission, granted, updated_at) VALUES ('community_a', '33333333333333333', 'cases.read', 1, 'now')")
if db.execute("SELECT 1 FROM platform_community_memberships WHERE community_id='community_b' AND discord_user_id='11111111111111111' AND status='active'").fetchone():
    raise SystemExit("Community membership leaked across tenants")
if db.execute("SELECT 1 FROM platform_community_role_permissions WHERE community_id='community_b' AND discord_role_id='33333333333333333' AND permission='cases.read' AND granted=1").fetchone():
    raise SystemExit("Community role permission leaked across tenants")
try:
    db.execute("INSERT INTO platform_communities (community_id, organization_id, discord_guild_id, display_name, created_at, updated_at) VALUES ('duplicate_guild', 'org_b', '11111111111111111', 'Duplicate', 'now', 'now')")
except sqlite3.IntegrityError:
    pass
else:
    raise SystemExit("Discord Guild uniqueness across organizations failed")
try:
    db.execute("INSERT INTO platform_audit_events (id, organization_id, community_id, action) VALUES ('bad_audit', 'org_a', 'community_b', 'test')")
except sqlite3.IntegrityError:
    pass
else:
    raise SystemExit("Platform audit accepted a mismatched organization/community pair")

# Exercise key foreign-key relationships and cascading deletion.
db.execute(
    "INSERT INTO applications (id, applicant_id, form_key, answers_json) VALUES (?, ?, ?, ?)",
    ("app_test", "member_test", "test_form", "{}"),
)
db.execute(
    "INSERT INTO application_forms (form_key, title, created_by, updated_by) VALUES (?, ?, ?, ?)",
    ("test_form", "Test form", "staff_test", "staff_test"),
)
db.execute(
    "INSERT INTO application_events (id, application_id, actor_id, event_type) VALUES (?, ?, ?, ?)",
    ("event_test", "app_test", "staff_test", "submitted"),
)
db.execute(
    "INSERT INTO service_cases (id, member_id, category, subject, description) VALUES (?, ?, ?, ?, ?)",
    ("case_test", "member_test", "test", "test", "test"),
)
db.execute(
    "INSERT INTO service_case_messages (id, case_id, author_id, body) VALUES (?, ?, ?, ?)",
    ("message_test", "case_test", "staff_test", "test"),
)
db.execute(
    "INSERT INTO support_tickets (id, guild_id, user_id, category, subject, description) VALUES (?, ?, ?, ?, ?, ?)",
    ("ticket_test", "11111111111111111", "member_test", "general", "test", "test"),
)
db.execute(
    "INSERT INTO support_ticket_audit (id, guild_id, ticket_id, actor_id, action) VALUES (?, ?, ?, ?, ?)",
    ("ticket_audit_test", "11111111111111111", "ticket_test", "staff_test", "created"),
)
db.execute(
    "INSERT INTO suggestions (id, category, body) VALUES (?, ?, ?)",
    ("suggestion_test", "test", "test"),
)
db.execute(
    "INSERT INTO suggestion_identity (suggestion_id, encrypted_identity) VALUES (?, ?)",
    ("suggestion_test", "ciphertext-placeholder"),
)
violations = list(db.execute("PRAGMA foreign_key_check"))
if violations:
    raise SystemExit(f"Foreign-key violations: {violations}")

db.execute("DELETE FROM service_cases WHERE id='case_test'")
if db.execute("SELECT 1 FROM service_case_messages WHERE id='message_test'").fetchone():
    raise SystemExit("Service case message cascade failed")
db.execute("DELETE FROM suggestions WHERE id='suggestion_test'")
if db.execute("SELECT 1 FROM suggestion_identity WHERE suggestion_id='suggestion_test'").fetchone():
    raise SystemExit("Suggestion identity cascade failed")
db.execute("DELETE FROM applications WHERE id='app_test'")
if db.execute("SELECT 1 FROM application_events WHERE id='event_test'").fetchone():
    raise SystemExit("Application event cascade failed")
db.execute("DELETE FROM support_tickets WHERE id='ticket_test'")
if db.execute("SELECT 1 FROM support_ticket_audit WHERE id='ticket_audit_test'").fetchone():
    raise SystemExit("Support ticket audit cascade failed")
