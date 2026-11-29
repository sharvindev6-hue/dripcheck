# Deployment and hosting security

The repository cannot enforce these. They are the controls that decide whether the app survives a
real attack, and each one leaves evidence you can point at. Do them once, then re-check quarterly.

The step-by-step console checklist, evidence ledger and restore-drill script live in
[deployment-attestation.md](./deployment-attestation.md). Use that file to record evidence; this
file explains why each control matters.

## 1. Environment

| Variable | Required | Notes |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | yes | Project URL; also used to build the CSP allowlist |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | yes | Public by design; RLS is the boundary |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | Server only. Required for shared rate limits and account deletion |
| `PUBLIC_ORIGIN` | yes | `https://your-domain`. Rejects unknown Host with 421 and pins redirects |
| `AUDIT_HASH_SALT` | yes | Long random value. Without it, logs use a fixed salt |
| `SECURITY_ALERT_WEBHOOK` | yes | Slack/Discord/PagerDuty; critical events post here |
| `SECURITY_CONTACT` | yes | `mailto:` or `https://` for security.txt |
| Model/weather keys | optional | Feature degrades without them |

Set them in the platform's secret store, never in the repo. Rotate the service role and model keys
on a schedule and after any suspected exposure.

## 2. Edge / CDN

Put a WAF in front of **every** hostname, including preview and staging.

- Managed OWASP ruleset in blocking mode, then tune false positives.
- Rate rules:
  - `/api/auth/magic-link`: 10 requests / 10 min / IP.
  - `/api/uploads`, `/api/vision`, `/api/cutout`, `/api/extract`: 20 / 5 min / IP.
  - `/api/*`: 120 / min / IP as a volumetric ceiling.
  - Login page: challenge after 20 requests / min / IP.
- Bot protection on sign-in; challenge (not block) first.
- Body size limit 6 MB at the edge, matching the app's upload cap.
- TLS 1.2+ only, HSTS preload, no mixed content. Verify with `curl -I https://your-domain`.
- Redirect `http` → `https` at the edge, before the app.
- Block direct access to the origin (only the CDN may reach it).
- Enable access logs with a retention period ≥ 90 days.

## 3. Supabase project settings

- **Auth → URL configuration:** Site URL is `PUBLIC_ORIGIN`; add exact callback URLs only
  (`https://your-domain/auth/callback`). No wildcards, no `http` in production.
- **Auth → Email:** custom SMTP (not the shared sender), rate limits at or below the app's.
- **Auth → Sessions:** JWT expiry 3600 s or less; refresh token rotation on; session timebox 30
  days; inactivity timeout 7 days if the product allows it.
- **Auth → MFA:** TOTP enroll and verify are enabled, and the app enforces an `aal2` gate
  (`src/middleware.ts`, `/mfa`). Require it for every admin/operator account in the console.
- **Auth → CAPTCHA:** enable Turnstile/hCaptcha for sign-in once traffic justifies it. The
  server-side magic-link route is the place to verify the token.
- **Database:** network restrictions on (allow only the app/hosting egress); SSL enforcement on;
  no public `postgres` password in a browser or repo.
- **Backups:** PITR enabled (Pro plan), 7–30 day window; monthly logical dump to a separate
  account/bucket with a different encryption key.
- **Storage:** `wardrobe-items` private; file size limit 4 MB; MIME allowlist
  `image/jpeg,image/png,image/webp`.
- **Advisors:** run Security and Performance advisors after every migration; zero criticals.
- **Migrations:** apply `0001`, `0002`, `0003`; confirm `0003`'s `rate_limits` and
  `security_events` tables exist, and that `consume_rate_limit` is executable only by
  `service_role`.

## 4. Logging and detection

- Ship stdout to a log sink with ≥ 90 day hot retention and ≥ 400 day archive.
- The app emits one JSON object per line. Alert on:
  - `security.alert` (any) → immediate page.
  - `auth.magic_link.failed` > 20 / 10 min globally → possible spraying.
  - `authz.denied` > 50 / 5 min from one actor hash → probing.
  - `abuse.rate_limited` spike → abuse or a broken client.
  - `ops.rate_limit_store_unavailable` → the shared limiter is degraded; fix before relying on it.
  - `data.account_deleted` outside business hours → possible takeover.
- Keep the webhook URL secret; rotate it if the channel is public.

## 5. Backups and recovery

- **RPO:** 15 min (PITR). **RTO:** 4 h for a full restore, 1 h for a bad deploy rollback.
- Quarterly drill on a **separate** project:
  1. Restore the latest PITR snapshot.
  2. Apply migrations to confirm schema parity.
  3. Sign in with a test account; verify item rows and that storage objects resolve.
  4. Record date, restore duration, data loss window, and who performed it in this file.
- Deploy rollback is one click; keep the previous build available for 30 days.

## 6. Assurance cadence

| Check | Frequency | Evidence |
|---|---|---|
| `npm audit --omit=dev` | every PR + weekly | CI run |
| CodeQL, Gitleaks, SBOM | every PR / weekly | Security workflow artifacts |
| Dependency review | every PR | PR check |
| Migration apply-twice | every migration change | Migrations workflow |
| `security-smoke.mjs` | every deploy | deploy log |
| ZAP baseline | monthly + after new routes | DAST artifact |
| Penetration test | before launch and annually | report + remediation tracker |
| Restore drill | quarterly | section 5 record |
| Access review (Supabase, hosting, GitHub, registrar) | quarterly | named list, MFA confirmed |
| Secret rotation | 90 days + on exposure | rotation log |

## 7. Launch gate

- [ ] All required env vars set; `PUBLIC_ORIGIN` matches the live domain.
- [ ] `npm audit --omit=dev` clean at high/critical.
- [ ] Migrations applied and verified in the target project.
- [ ] `node scripts/security-smoke.mjs https://your-domain` passes every check.
- [ ] WAF rules and rate limits active, tested with `curl`.
- [ ] Alert webhook delivers a test event to a monitored channel.
- [ ] PITR on, and one restore drill recorded.
- [ ] MFA on both consoles; no shared operator login.
- [ ] `security.txt` and the privacy page reachable without signing in.

## 8. Residual gaps to state honestly

- No CAPTCHA/device attestation on sign-in yet; the server-side rate limits are the current
  control.
- TOTP is available and gated at `aal2`, but it is optional for ordinary users. Operators should be
  required to enroll in the console.
- No authenticated DAST context; the ZAP baseline is unauthenticated.
- No external penetration test has been performed.
- GoTrue on this project fails to unenroll a verified TOTP factor through the user API
  ("Database error locking recovery code set"). The app completes the same deletion through the
  admin API only after verifying the session is `aal2` and the factor belongs to the caller. Remove
  the workaround when the provider fixes the lock.
