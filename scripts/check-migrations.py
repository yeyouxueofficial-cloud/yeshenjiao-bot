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
