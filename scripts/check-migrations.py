from pathlib import Path
import sqlite3

root = Path(__file__).resolve().parents[1]
db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys = ON")
migrations = sorted((root / "migrations").glob("*.sql"))
if not migrations or migrations[-1].name != "0009_multi_guild_dashboard_sessions.sql":
    raise SystemExit("The multi-guild dashboard session migration must remain the latest migration until rollout review.")

# Apply the legacy schema, seed representative live rows, then apply the additive
# tenant migration. This verifies the real upgrade path, not only a fresh install.
for migration in migrations[:-1]:
    db.executescript(migration.read_text(encoding="utf-8"))

legacy_guild = "982514140943896656"
db.execute(
    "INSERT INTO application_forms (form_key, title, description, created_by, updated_by) VALUES (?, ?, ?, ?, ?)",
    ("legacy-form", "Legacy form", "Existing production form", "staff", "staff"),
)
db.execute(
    "INSERT INTO applications (id, applicant_id, form_key, answers_json) VALUES (?, ?, ?, ?)",
    ("app_legacy", "member", "legacy-form", "{}"),
)
db.execute(
    "INSERT INTO knowledge_articles (id, category, title, body, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?)",
    ("kb_legacy", "Guide", "Legacy article", "Existing content", "staff", "staff"),
)
db.execute(
    "INSERT INTO service_cases (id, member_id, category, subject, description) VALUES (?, ?, ?, ?, ?)",
    ("case_legacy", "member", "support", "Legacy case", "Existing content"),
)
db.execute(
    "INSERT INTO suggestions (id, category, body) VALUES (?, ?, ?)",
    ("suggestion_legacy", "general", "Existing suggestion"),
)

db.executescript(migrations[-1].read_text(encoding="utf-8"))

required = {
    "audit_logs", "knowledge_articles", "applications", "service_cases",
    "service_case_messages", "suggestions", "suggestion_identity",
    "identity_disclosure_audit", "application_forms", "application_events",
    "suggestion_events", "admin_sessions", "moderation_warnings",
    "support_tickets", "support_ticket_audit", "rate_limits",
    "guild_settings", "guild_installations", "guild_entitlements",
}
actual = {
    row[0] for row in db.execute(
        "SELECT name FROM sqlite_master WHERE type='table'"
    )
}
missing = required - actual
if missing:
    raise SystemExit(f"Missing migration tables: {', '.join(sorted(missing))}")

required_columns = {
    "applications": {"id", "guild_id", "applicant_id", "form_key", "answers_json", "status", "reviewer_id", "review_note"},
    "application_forms": {"guild_id", "form_key", "title", "enabled", "schema_json", "created_by", "updated_by"},
    "application_events": {"id", "guild_id", "application_id", "actor_id", "event_type", "note"},
    "service_cases": {"id", "guild_id", "member_id", "category", "subject", "description", "status", "assigned_to"},
    "service_case_messages": {"id", "guild_id", "case_id", "author_id", "body", "internal"},
    "suggestions": {"id", "guild_id", "category", "body", "status", "public_reply"},
    "suggestion_identity": {"guild_id", "suggestion_id", "encrypted_identity"},
    "identity_disclosure_audit": {"id", "guild_id", "suggestion_id", "requester_id", "reason", "decision"},
    "suggestion_events": {"id", "guild_id", "suggestion_id", "actor_id", "event_type", "note"},
    "admin_sessions": {"session_hash", "guild_id", "guild_name", "user_id", "roles_json", "expires_at"},
    "audit_logs": {"id", "guild_id", "actor_id", "action", "target_type", "target_id", "details_json"},
    "knowledge_articles": {"id", "guild_id", "category", "title", "body", "visibility_role_ids_json", "status"},
    "guild_settings": {"guild_id", "owner_user_id", "admin_role_ids_json", "moderator_role_ids_json", "staff_role_ids_json", "identity_disclosure_role_ids_json", "ticket_category_id", "enabled_modules_json", "setup_state"},
    "guild_installations": {"guild_id", "installed_by", "installed_at", "last_interaction_at", "status"},
    "guild_entitlements": {"guild_id", "plan_key", "subscription_status", "feature_overrides_json", "limit_overrides_json"},
}
for table, expected in required_columns.items():
    actual_columns = {row[1] for row in db.execute(f"PRAGMA table_info({table})")}
    absent = expected - actual_columns
    if absent:
        raise SystemExit(f"Missing columns in {table}: {', '.join(sorted(absent))}")

session_pk = [
    row[1] for row in sorted(
        db.execute("PRAGMA table_info(admin_sessions)").fetchall(),
        key=lambda row: row[5] if row[5] else 999,
    ) if row[5]
]
if session_pk != ["session_hash", "guild_id"]:
    raise SystemExit("Admin sessions must support one session hash across multiple Guilds.")

module_default = next(
    row[4] for row in db.execute("PRAGMA table_info(guild_settings)")
    if row[1] == "enabled_modules_json"
)
if not module_default or '"staff_tools":true' not in module_default:
    raise SystemExit("New Guilds must receive the complete default feature-module set.")

db.execute(
    "INSERT INTO admin_sessions (session_hash, guild_id, user_id, expires_at) VALUES (?, ?, ?, ?)",
    ("same-session", legacy_guild, "dashboard-user", "2099-01-01T00:00:00Z"),
)
db.execute(
    "INSERT INTO admin_sessions (session_hash, guild_id, user_id, expires_at) VALUES (?, ?, ?, ?)",
    ("same-session", "182514140943896656", "dashboard-user", "2099-01-01T00:00:00Z"),
)
if db.execute("SELECT COUNT(*) FROM admin_sessions WHERE session_hash='same-session'").fetchone()[0] != 2:
    raise SystemExit("One browser session cannot be attached to multiple Guilds.")

def assert_legacy_guild_backfill(table, row_id, id_column="id"):
    row = db.execute(
        f"SELECT guild_id FROM {table} WHERE {id_column}=?",
        (row_id,),
    ).fetchone()
    if row != (legacy_guild,):
        raise SystemExit(f"Legacy row {table}.{row_id} was not assigned to the original guild.")

assert_legacy_guild_backfill("applications", "app_legacy")
assert_legacy_guild_backfill("knowledge_articles", "kb_legacy")
assert_legacy_guild_backfill("service_cases", "case_legacy")
assert_legacy_guild_backfill("suggestions", "suggestion_legacy")
legacy_form = db.execute(
    "SELECT guild_id, title FROM application_forms WHERE form_key='legacy-form'"
).fetchone()
if legacy_form != (legacy_guild, "Legacy form"):
    raise SystemExit("Legacy application form was not preserved in the original guild.")

# The same form key must be reusable by independent servers.
db.execute(
    "INSERT INTO guild_settings (guild_id, setup_state) VALUES (?, 'ready')",
    ("182514140943896656",),
)
db.execute(
    "INSERT INTO guild_entitlements (guild_id, plan_key, subscription_status) VALUES (?, 'free', 'active')",
    ("182514140943896656",),
)
db.execute(
    "INSERT INTO application_forms (guild_id, form_key, title, created_by, updated_by) VALUES (?, ?, ?, ?, ?)",
    ("182514140943896656", "legacy-form", "Tenant B form", "staff-b", "staff-b"),
)
form_count = db.execute(
    "SELECT COUNT(*) FROM application_forms WHERE form_key='legacy-form'"
).fetchone()[0]
if form_count != 2:
    raise SystemExit("Application form keys are not scoped by guild.")

# The two legacy installations must keep their own original role/category settings.
main_settings = db.execute(
    "SELECT admin_role_ids_json, identity_disclosure_role_ids_json, setup_state FROM guild_settings WHERE guild_id=?",
    (legacy_guild,),
).fetchone()
if main_settings != ('["1575127043040084058"]', '["1575127741542703274"]', "ready"):
    raise SystemExit("The existing primary guild administrator settings were not preserved.")
support_settings = db.execute(
    "SELECT staff_role_ids_json, ticket_category_id, setup_state FROM guild_settings WHERE guild_id=?",
    ("1575467272695451788",),
).fetchone()
if support_settings != (
    '["1576186135040892939","1575470120921333871","1575470121990750320","1576186136378867736","1576186141806174329"]',
    "1575470159878168617",
    "ready",
):
    raise SystemExit("The official support guild settings were not preserved.")

print(f"Validated {len(migrations)} migrations, {len(required)} tables, tenant columns, legacy backfill, and per-guild form key isolation.")

# Exercise key foreign-key relationships and cascading deletion.
db.execute(
    "INSERT INTO applications (id, guild_id, applicant_id, form_key, answers_json) VALUES (?, ?, ?, ?, ?)",
    ("app_test", legacy_guild, "member_test", "test_form", "{}"),
)
db.execute(
    "INSERT INTO application_forms (guild_id, form_key, title, created_by, updated_by) VALUES (?, ?, ?, ?, ?)",
    (legacy_guild, "test_form", "Test form", "staff_test", "staff_test"),
)
db.execute(
    "INSERT INTO application_events (id, guild_id, application_id, actor_id, event_type) VALUES (?, ?, ?, ?, ?)",
    ("event_test", legacy_guild, "app_test", "staff_test", "submitted"),
)
db.execute(
    "INSERT INTO service_cases (id, guild_id, member_id, category, subject, description) VALUES (?, ?, ?, ?, ?, ?)",
    ("case_test", legacy_guild, "member_test", "test", "test", "test"),
)
db.execute(
    "INSERT INTO service_case_messages (id, guild_id, case_id, author_id, body) VALUES (?, ?, ?, ?, ?)",
    ("message_test", legacy_guild, "case_test", "staff_test", "test"),
)
db.execute(
    "INSERT INTO suggestions (id, guild_id, category, body) VALUES (?, ?, ?, ?)",
    ("suggestion_test", legacy_guild, "test", "test"),
)
db.execute(
    "INSERT INTO suggestion_identity (guild_id, suggestion_id, encrypted_identity) VALUES (?, ?, ?)",
    (legacy_guild, "suggestion_test", "ciphertext-placeholder"),
)
violations = list(db.execute("PRAGMA foreign_key_check"))
if violations:
    raise SystemExit(f"Foreign-key violations: {violations}")

db.execute("DELETE FROM service_cases WHERE id='case_test' AND guild_id=?", (legacy_guild,))
if db.execute("SELECT 1 FROM service_case_messages WHERE id='message_test'").fetchone():
    raise SystemExit("Service case message cascade failed")
db.execute("DELETE FROM suggestions WHERE id='suggestion_test' AND guild_id=?", (legacy_guild,))
if db.execute("SELECT 1 FROM suggestion_identity WHERE suggestion_id='suggestion_test'").fetchone():
    raise SystemExit("Suggestion identity cascade failed")
db.execute("DELETE FROM applications WHERE id='app_test' AND guild_id=?", (legacy_guild,))
if db.execute("SELECT 1 FROM application_events WHERE id='event_test'").fetchone():
    raise SystemExit("Application event cascade failed")
