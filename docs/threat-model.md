# Threat model

A short, maintained model beats a large stale one. Review this when a feature adds a new trust
boundary: file upload, URL fetch, sharing, payments, or a new third party.

## Assets

| Asset | Why it matters | Where it lives |
|---|---|---|
| Wardrobe photos | Can reveal home, body, location (EXIF), daily routine | Supabase Storage, private bucket |
| Email address | Account recovery and identity | Supabase Auth, `public.users` |
| Item + outfit history | Behavioural profile: when someone is home, what they wear | Postgres |
| City / timezone | Approximate physical location | `public.users` |
| Session tokens | Full account access | Browser cookies (JS-readable, see residual risks) |
| Model API keys | Operator spend, potential data egress | Server env only |

## Trust boundaries

1. **Browser → Next.js.** Everything from the client is untrusted: headers, cookies, JSON, files,
   `next` parameters.
2. **Next.js → Supabase (PostgREST/Storage/Auth).** The anon key is public; RLS and storage
   policies are the real authorization boundary. The service-role key bypasses both and is
   server-only.
3. **Next.js → model/weather providers.** Outbound only, with server-held keys. Image bytes and
   prompts cross a processor boundary.
4. **Operator → hosting/Supabase consoles.** Standing access; the highest-value credential set.
5. **CI → production.** A compromised action or dependency executes with repository credentials.

## Adversaries

| Adversary | Capability | Goal |
|---|---|---|
| Opportunistic scanner | Automated probes, known CVEs | Any foothold, exposed bucket, default creds |
| Authenticated abuser | Own account, scripted requests | Another user's data, free compute, denial of service |
| Phisher | Email/SMS, lookalike domain | Session or magic-link theft |
| Malicious dependency | Install-time or runtime code | Credential and data exfiltration |
| Insider / stolen laptop | Operator session | Bulk data access |

## STRIDE

| Threat | Concrete path | Control |
|---|---|---|
| **Spoofing** | Stolen session cookie; lookalike domain; forged `Host` | Session revoke; `PUBLIC_ORIGIN` host rejection (421); HSTS; no password to phish, but email is the factor |
| **Tampering** | Direct PostgREST write to `items.image_path`; outfit with another user's item | RLS + `guard_item_image_path` trigger + `validate_outfit_items` trigger |
| **Repudiation** | "It wasn't me" on deletes or exports | Structured audit events with pseudonymised actor + request id |
| **Information disclosure** | Cross-tenant storage read; signed URL leak; EXIF; logs | Storage root-folder policies; 1 h signed URLs; metadata re-encode; redacted logs |
| **Denial of service** | Parallel AI/cutout calls; oversized uploads; magic-link floods | Shared atomic limits; global AI budget; upload `Content-Length` required; edge rate rules |
| **Elevation of privilege** | Mass assignment of `user_id`; service key in client bundle | Explicit field mapping; no `user_id` in schemas; service client imported server-only |
| **XSS → ATO** | Any HTML sink or malicious dependency reads the session cookie | Nonce CSP + `strict-dynamic`; no user text in SVG sinks; Trusted Types in report-only |
| **Supply chain** | Typosquat, compromised maintainer, moved action tag | Lockfile, `npm ci`, audit gate, Dependabot, SHA-pinned Actions, SBOM, secret scan |

## Highest-risk paths, ranked

1. **Session theft via XSS.** The Supabase SSR token is readable by JavaScript, so any script
   execution is full account takeover. Compensating controls: strict CSP, no third-party script,
   no user-text HTML sink, session revoke. **Residual risk: medium.** Moving all data access
   server-side would allow `HttpOnly` cookies; that is the structural fix.
2. **Abuse of paid model calls.** A single account can spend the operator's key. Controls: shared
   per-route limits, 300 model calls/day per user, alert on repeated rate-limit trips.
   **Residual risk: low-medium** — a distributed set of accounts is still possible without
   CAPTCHA/device attestation.
3. **Direct PostgREST abuse.** The browser client talks to Supabase directly, so RLS is the only
   gate. Policies are owner-scoped and reviewed; `0002` closes the historical `image_path` hole.
   **Residual risk: low**, contingent on migrations actually being applied.
4. **Operator account compromise.** Standing access to Supabase and hosting. Controls: MFA on
   both consoles, no shared logins, least-privilege project roles, secret rotation runbook.
   **Residual risk: unknown** — outside the repository.
5. **Backup loss / ransomware.** No repository control. Controls: PITR, encrypted backups,
   separate key, quarterly restore drill. **Residual risk: unknown** until the drill is recorded.

## What this model deliberately excludes

- Multi-tenant team accounts, sharing and public profiles (not product features yet).
- Payments/PCI scope (no payment surface).
- Native mobile clients.
- Legal basis for processing; see the privacy page for the data inventory, and counsel for the
  lawful-basis analysis.
