# Changelog

All notable changes to 夜神小助手 are documented here. This project is currently deployed as an Alpha; a version label does not imply that every feature has completed live Discord acceptance.

## Unreleased — Public multi-server foundation

### Added
- Add per-Guild configuration, installation metadata, and free/internal entitlement scaffolding.
- Backfill existing tenant records into the original primary Guild and preserve the official support server as a separate internal tenant.
- Add Guild-scoped authorization helpers for Guild Owner, Administrator, Manage Guild, and configured Guild roles.
- Define public multi-tenant architecture and staged launch gates.

### Safety
- Keep the existing two-Guild allowlist in place until all command, modal, dashboard, and data queries are tenant-scoped and cross-Guild tests pass.
- No public invitation rollout or paid subscription activation in this change.

## [0.2.0-alpha.6] - 2026-11-28

### Accessibility and website
- Add a focusable main landmark and skip link, accessible mobile navigation with Escape-to-close, visible focus states and reduced-motion support.
- Add semantic dashboard tabs with keyboard navigation that respects role-hidden sections.
- Use page-specific meta descriptions and social metadata; mark unknown pages as noindex.
- Add a public product research and design-decision register.

### CI and supply-chain safety
- Pin checkout, setup-node and upload-artifact actions to release commit SHAs.
- Capture independent check logs on CI failure, with seven-day artifact retention and no environment/secret collection.

## [0.2.0-alpha.5] - 2026-11-28

### Added
- Staff-only `/案件隊列` command for the official support server, with priority ordering, a 10-ticket limit and data-minimized output.
- Stable Discord role and category ID configuration for support staff authorization and ticket placement.
- Bootstrap workflow output for the actual support role IDs and ticket category ID; those IDs are now configured in `wrangler.toml`.

### Restored
- Add direct `/ban`, `/kick`, `/mute`, `/timeout`, and `/warn` shortcuts while retaining the categorized moderation menu.
- Keep direct shortcuts behind the existing role, native Discord permission, role hierarchy, and audit checks.
- Make `/dashboard` the canonical management URL and redirect legacy `/admin` links without breaking OAuth callback routing.

### Compatibility
- Existing name-based fallback remains available only when the optional ID settings are empty; current production configuration uses stable IDs.

## [0.2.0-alpha.4] - 2026-11-28

### Security
- Apply a shared per-user limit of 30 dashboard mutation requests per 60 seconds.
- Fail closed if the D1 rate-limit store is unavailable; read-only requests are unaffected.
- Reject cross-origin writes before consuming the rate-limit budget.

## [0.2.0-alpha.3] - 2026-11-28

### Security
- Bound admin JSON body reads to 12 KB while streaming, including requests without a Content-Length header.
- Reject malformed UTF-8 and invalid session-cookie formats before processing.

## [0.2.0-alpha.2] - 2026-11-28

### Fixed
- Atomically reserve one active support ticket per guild member, preventing concurrent submissions from creating duplicate tickets or private channels.
- Record ticket creation audit events only after the ticket has successfully transitioned to open.

## [0.2.0-alpha.1] - 2026-11-28

### Added
- Granular dashboard permissions for read-only access, audit review, applications, support cases, suggestions and knowledge-base management.
- Role-aware dashboard navigation and controls; server-side API authorization remains authoritative.
- Deployment preflight validation for optional scoped administrator role IDs.

### Improved
- Support-ticket priority and closure transitions now use conditional database updates.
- Ticket audit events are written only when the corresponding state transition succeeds.
- Concurrent ticket operations return a conflict response rather than reporting a false success.

### Security and compatibility
- Existing ADMIN_ROLE_IDS remains the full-access administrator role.
- Existing deployments keep their current access model until optional scoped role variables are configured.
- No D1 schema migration or production data rewrite is required for these changes.
