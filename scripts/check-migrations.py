from pathlib import Path
import sqlite3

root = Path(__file__).resolve().parents[1]
db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys = ON")

for migration in sorted((root / "migrations").glob("*.sql")):
    db.executescript(migration.read_text(encoding="utf-8"))

required = {
    "audit_logs", "knowledge_articles", "applications", "service_cases",
    "service_case_messages", "suggestions", "suggestion_identity",
    "identity_disclosure_audit", "application_forms", "application_events",
    "suggestion_events", "admin_sessions",
}
actual = {
    row[0] for row in db.execute(
        "SELECT name FROM sqlite_master WHERE type='table'"
    )
}
missing = required - actual
if missing:
    raise SystemExit(f"Missing migration tables: {', '.join(sorted(missing))}")

print(f"Validated {len(list((root / 'migrations').glob('*.sql')))} migrations and {len(required)} required tables.")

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
