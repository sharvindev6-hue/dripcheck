# Incident response runbook

One page, usable at 03:00. Fill in the owner and contact before launch; an unassigned runbook is
a document, not a capability.

**Incident owner:** _name / handle_  **Backup:** _name_  **Status channel:** _private channel_

## Severity

| Level | Definition | Response | Examples |
|---|---|---|---|
| **SEV1** | Confirmed or likely cross-tenant data access, account takeover, or destructive loss | Page immediately, all hands, customer/regulator clocks start | Storage policy bypass, stolen session deleting accounts, database exposed |
| **SEV2** | Single-account compromise, paid-resource abuse, auth bypass without data access | Respond within 1 h business / 4 h out of hours | Magic-link flood, AI budget drained, one account taken over |
| **SEV3** | Vulnerability with no evidence of exploitation, control degradation | Next business day | CSP reports from a bad deploy, dependency CVE with no reachable path |
| **SEV4** | Hardening opportunity, policy gap | Backlog with an owner and date | Missing header on a non-sensitive route |

## 1. Detect and validate (0–30 min)

Sources, in order of signal:

- `security.alert` events from `SECURITY_ALERT_WEBHOOK` (auth failures, authz denials, rate-limit
  trips, bulk deletes, CSP violations, server errors).
- Provider alerts: Supabase logs and advisors, hosting error rate, spend anomaly.
- A report to the address in `/.well-known/security.txt`.

Write down: first evidence timestamp (UTC), what was observed, which accounts/environments, and
whether data was read, changed or deleted. Do not speculate in writing; label uncertainty.

## 2. Contain (first hour)

Pick the narrowest action that stops the harm:

| Situation | Action |
|---|---|
| Stolen session | Supabase → Authentication → user → **Sign out all sessions**; or the user's "Sign out of every device" |
| Compromised account | Disable the user in Supabase Auth; revoke sessions; rotate their email if attacker-controlled |
| Leaked service-role key | Rotate in Supabase → Settings → API; redeploy with the new key; audit `storage` and Postgres logs for the exposure window |
| Leaked model/provider key | Revoke at the provider, issue a new key, set it in the platform secret store, redeploy |
| Bad deploy / XSS report | Roll back to the previous deployment; keep the nonce CSP in place; preserve logs |
| Active abuse | Tighten the per-user limits or disable the affected route; block at the edge if available |
| Database exposure | Enable network restrictions, rotate the database password, review `pg_stat_activity` |

Preserve evidence **before** cleanup: export the relevant log range, the audit lines for the
window, `storage.objects` rows for affected paths, and the deployment SHA.

## 3. Eradicate and recover

- Fix the root cause, not the symptom. Add a regression test that fails on the old behaviour.
- Apply pending migrations (`supabase/migrations/0002`, `0003`) and re-run the migration job.
- Force a global sign-out only for affected accounts unless the mechanism is app-wide.
- Verify recovery with `node scripts/security-smoke.mjs https://your-domain` and a manual check of
  sign-in, upload, export and delete.
- If data was destroyed, restore to a separate project first, verify, then cut over.

## 4. Notify

Clocks start at **awareness**, not at confirmation.

| Obligation | Clock | Notes |
|---|---|---|
| GDPR → supervisory authority | 72 h | Unless unlikely to result in risk; document the reasoning either way |
| GDPR → data subjects | Without undue delay | Required for high risk; say what happened, what data, what you did, what they should do |
| CCPA/CPRA → consumers | Most expedient time, no unreasonable delay | Plus AG notice if >500 CA residents |
| SEC (if applicable) | 4 business days from materiality determination | Only for public companies |
| Processor → controller | Per contract, usually 24–48 h | Supabase/hosting notify you; you notify your users |

Templates: keep a short factual paragraph plus a specific action (sign out everywhere, rotate the
email password, watch for phishing). Never speculate about the attacker or scope.

## 5. Learn (within 5 business days)

Blameless postmortem: timeline, root cause, what detection did or did not catch, time to
detect/contain/recover, and 3–5 actions with owners and dates. Add a detection if the incident was
found by a customer. Update this runbook and the threat model.

## Standing checks

- [ ] `SECURITY_ALERT_WEBHOOK` points at a channel someone reads, tested monthly.
- [ ] `PUBLIC_ORIGIN`, `AUDIT_HASH_SALT` set in production.
- [ ] Both consoles have MFA and named accounts (no shared login).
- [ ] Backup restore drill recorded in the last 90 days.
- [ ] Secrets rotation list current: Supabase service role, anon key (if rotated), model keys,
      weather key, webhook URL.
