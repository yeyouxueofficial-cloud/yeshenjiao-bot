from pathlib import Path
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
    match = __import__("re").fullmatch(r"(\\d{4})_[a-z0-9_]+\\.sql", migration.name)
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
    "rate_limits",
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
}
for table, expected in required_columns.items():
    actual_columns = {row[1] for row in db.execute(f"PRAGMA table_info({table})")}
    absent = expected - actual_columns
    if absent:
        raise SystemExit(f"Missing columns in {table}: {', '.join(sorted(absent))}")

print(f"Validated {len(list((root / 'migrations').glob('*.sql')))} migrations, {len(required)} tables, and {sum(map(len, required_columns.values()))} required columns.")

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
