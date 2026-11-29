# Security

DripCheck stores someone's wardrobe, photos and daily routine. Treat a breach here as a privacy
incident, not just an outage.

## Reporting a vulnerability

Report privately. Do not open a public issue for a suspected vulnerability.

- Contact: set `SECURITY_CONTACT` in production; it is published at
  `/.well-known/security.txt`.
- Include: affected URL or file, reproduction steps, impact, and whether you accessed any data
  that is not yours.
- Expect an acknowledgement within 3 business days and a remediation plan within 10 for anything
  that can read another user's data or take over an account.

Please do not run automated scanners against production, use real accounts you do not own, or
access, modify or retain other people's data while testing.

## What is implemented in this repository

| Area | Control | Where |
|---|---|---|
| Authentication | Supabase magic link, server-side send with shared per-IP and per-address limits | `src/app/api/auth/magic-link/route.ts` |
| Sessions | `SameSite=Lax`, `Secure`, `Path=/`; global revoke ("sign out of every device") | `src/middleware.ts`, `src/app/api/account/sessions/route.ts` |
| Authorization | Every query scoped by session `user_id`; outfit ownership + slot checks in route **and** DB trigger | `src/app/api/**`, `supabase/migrations/0001_recovery.sql` |
| Tenancy | RLS on every app table; storage pinned to `<uid>/`; `image_path` pinned by trigger; `anon` revoked | `supabase/migrations/0001…0003` |
| CSRF | Origin + `Sec-Fetch-Site` checks, JSON-only mutations, no GET state changes | `src/middleware.ts` |
| Input | zod `.strict()` everywhere, bounded JSON reader, upload magic-byte sniffing | `src/lib/schemas.ts`, `src/lib/http.ts`, `src/lib/vision.ts` |
| Output/XSS | React escaping; nonce CSP with `strict-dynamic`; no user text in `dangerouslySetInnerHTML` | `src/lib/csp.ts`, `src/middleware.ts` |
| Uploads | Server-only, 4 MB cap, 40 MP decode limit, EXIF/GPS stripped, WebP re-encode, random path | `src/lib/images.ts`, `src/app/api/uploads/route.ts` |
| Abuse | Shared atomic rate limits (Postgres), per-user daily AI budget, upload body-length requirement | `src/lib/rate-limit.ts`, `supabase/migrations/0003_security_program.sql` |
| Logging | Structured JSON audit events, pseudonymised actors, controlled vocabulary | `src/lib/audit.ts` |
| Detection | Six thresholds (auth failures, authz denials, rate limits, bulk deletes, CSP violations, server errors) with webhook alerts | `src/lib/rate-limit.ts` (`recordSecuritySignal`) |
| Privacy | Private bucket, 1 h signed URLs, no analytics, data export, account deletion | `src/app/api/account/**` |
| Supply chain | Lockfile, `npm ci`, audit gate, Dependabot, CodeQL, Gitleaks, SBOM | `.github/**` |
| Assurance | Unit tests incl. security fixtures, migration apply-twice job, manual ZAP baseline | `src/**/*.test.ts`, `.github/workflows/**`, `scripts/**` |

## Environment

Required in production:

```
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY
PUBLIC_ORIGIN              # https://your-domain
AUDIT_HASH_SALT            # long random value; changing it breaks log correlation
SECURITY_ALERT_WEBHOOK     # Slack/Discord/PagerDuty-compatible
SECURITY_CONTACT           # mailto: or https://
```

Never commit a real value. `.env*` is ignored except `.env.example`; secrets belong in the
platform's secret store (see `docs/deployment-security.md`).

## Operating documents

- [Threat model](docs/threat-model.md)
- [Incident response runbook](docs/incident-response.md)
- [Deployment and hosting security](docs/deployment-security.md)

## Scope and honesty

This repository can enforce the controls above. It cannot prove WAF rules, TLS configuration,
database network exposure, backup retention or a restore drill — those live in the hosting
provider and Supabase project settings. `docs/deployment-security.md` is the checklist for them,
and `scripts/security-smoke.mjs` verifies the edge-visible ones against a running deployment.
