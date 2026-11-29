# Deployment attestation checklist

This is the console-side half of the security scorecard. The repository can enforce code controls; it
cannot prove that a WAF rule, a TLS floor, or a backup window exists on the account that serves the
app. Each row below produces evidence you can attach to a ticket or drop into
`docs/attestations/<date>/`.

**Rule for the score:** a row counts only when it has a date, an owner, and a link or command output
in the ledger at the bottom. A setting you remember turning on is not evidence. Do not raise §17 of
the scorecard until the evidence column is filled.

Current state (2026-11-29): **92 / 100**. The code-side authentication gaps are closed. The rows in
this checklist are worth roughly **+3.3** weighted points; the assurance rows are worth about
**+0.6**; the rest of the gap to 100 is product/code depth listed in §17.8 of the scorecard. A
perfect 100 means every domain is 5.0 — not just that this checklist is complete.

---

## 0. Before you start

- [ ] Confirm which edge provider fronts the domain (Cloudflare, Fastly, CloudFront, Vercel). The
      steps below name Cloudflare; every control has an equivalent elsewhere.
- [ ] Confirm the hosting plan supports what you are enabling (PITR and log drains are paid
      Supabase features; WAF rate limiting rules and Logpush are paid Cloudflare features).
- [ ] Create `docs/attestations/YYYY-MM-DD/` and store screenshots and command output there.
- [ ] Never paste a secret, token, database password, or full connection string into the ledger.

---

## 1. Edge / WAF (Cloudflare)

Console path: **Security → WAF**, **Security → Bots**, **SSL/TLS**, **Logs**.

### 1.1 Managed rules

- [ ] **Security → WAF → Managed rules**: enable **Cloudflare Managed Ruleset** and **OWASP Core
      Ruleset**.
- [ ] Start both in **Log** for 24 hours, review false positives on `/api/*` and static assets, then
      switch to **Block**.
- [ ] Record the ruleset version and the date blocking was enabled.

### 1.2 Rate limiting rules

Create these as **Security → WAF → Rate limiting rules**. Use the client IP as the counting
characteristic and a 10-minute or 1-minute period as noted.

| Rule | Expression | Limit | Action |
|---|---|---|---|
| Magic link | `http.request.method eq "POST" and http.request.uri.path eq "/api/auth/magic-link"` | 10 requests / 10 min / IP | Block (429/403) |
| Model + upload | `http.request.method eq "POST" and http.request.uri.path in {"/api/uploads" "/api/vision" "/api/cutout" "/api/extract"}` | 20 requests / 5 min / IP | Block |
| API ceiling | `starts_with(http.request.uri.path, "/api/")` | 120 requests / 1 min / IP | Block |
| Sign-in page | `http.request.uri.path eq "/login"` | 20 requests / 1 min / IP | Managed Challenge |

- [ ] Create all four rules.
- [ ] Test the magic-link rule with the command in §7.1; expect a 429 (app) or 403 (edge) before
      request 12.
- [ ] Test the challenge rule by refreshing `/login` more than 20 times in a minute; expect a
      challenge, not a block, for a normal browser.

> The app still enforces its own Postgres-backed limits. The edge rule is the volumetric ceiling;
> the app rule is the per-account control. Keep both.

### 1.3 Bot and upload protection

- [ ] **Security → Bots**: enable **Bot Fight Mode** (or Super Bot Fight Mode on paid plans).
      Set "Definitely automated" to **Managed Challenge**, not Block, for the first week.
- [ ] Confirm the app caps uploads at 6 MB and re-encodes images (`src/app/api/uploads/route.ts`).
      The edge cannot inspect multipart body size on every plan; the app cap is the control.
- [ ] If the plan offers it, add a WAF rule blocking requests with `Content-Length` greater than
      `6291456` on the four upload routes.

### 1.4 TLS and origin

- [ ] **SSL/TLS → Overview**: encryption mode **Full (strict)**.
- [ ] **SSL/TLS → Edge Certificates**:
  - [ ] **Always Use HTTPS**: on.
  - [ ] **Minimum TLS Version**: TLS 1.2.
  - [ ] **TLS 1.3**: on.
  - [ ] **Automatic HTTPS Rewrites**: on.
  - [ ] **HSTS**: on, max-age at least 15552000 (6 months), include subdomains. Enable **preload**
        only after every subdomain is HTTPS-only, then submit at `hstspreload.org`.
- [ ] **Origin protection**: Cloudflare Tunnel, or Authenticated Origin Pulls plus a firewall that
      accepts only Cloudflare IP ranges. Direct-to-origin requests must fail.
- [ ] Run the TLS checks in §7.2 and save the output.

### 1.5 Edge logs

- [ ] **Logs → Logpush** (or Logpull): ship to R2/S3/your SIEM.
- [ ] Retention at least 90 days hot, 400 days archive.
- [ ] Confirm the dataset includes `http_requests` and WAF events.
- [ ] Save a sample query that returns one request from the last hour.

---

## 2. Supabase project

Console path: **Project Settings**, **Database**, **Authentication**, **Storage**, **Advisors**.

### 2.1 Database network and TLS

- [ ] **Project Settings → Database → Network Restrictions**: enable. Allow only the app's egress
      addresses.
  - If the host has no static egress (for example a serverless platform), document the exception:
      use the Supavisor pooler over TLS with a strong rotated password, keep RLS as the boundary,
      and record why an IP allowlist is not possible. Do not leave the database open and call it
      restricted.
- [ ] **SSL enforcement**: on. Verify the connection string uses `sslmode=require` (or stronger).
- [ ] Rotate the database password after any teammate leaves or any exposure is suspected.
- [ ] **Database → Roles**: confirm the app uses the anon/publishable key plus RLS, and the service
      role exists only in server-side secrets.
- [ ] **Advisors → Security Advisor**: zero critical findings. Save the report date.

### 2.2 Backups and PITR

- [ ] **Database → Backups**: confirm daily backups are running; record the plan and retention.
- [ ] Enable **Point-in-Time Recovery** (Pro plan or above) and choose a window of at least 7 days.
- [ ] Record the RPO target (15 minutes) and the actual PITR granularity shown in the console.
- [ ] Confirm the storage bucket is covered by your own object backup/versioning plan; Supabase
      database backups do **not** include Storage objects. Enable object versioning or a scheduled
      copy to a separate bucket/account.
- [ ] Save a screenshot of the backup list with timestamps.

### 2.3 Auth and sessions

- [ ] **Authentication → URL Configuration**: Site URL is the production origin; redirect allowlist
      contains only exact callback URLs (`https://your-domain/auth/callback`). No wildcards, no
      `http` in production.
- [ ] **Authentication → Sessions**: JWT expiry ≤ 3600 s; refresh token rotation on; session timebox
      ≤ 30 days; inactivity timeout ≤ 7 days if the product allows it.
- [ ] **Authentication → Multi-Factor Authentication**: TOTP enroll and verify are enabled
      (this project already has both on). Require TOTP for every operator/admin account.
- [ ] **Authentication → Emails**: custom SMTP, not the shared sender. Record the sender domain and
      the SPF/DKIM/DMARC status.
- [ ] **Authentication → Rate limits**: email sends at or below the app's own limits.

### 2.4 Storage

- [ ] **Storage → Buckets**: `wardrobe-items` is **private**.
- [ ] File size limit 4 MB; MIME allowlist `image/jpeg,image/png,image/webp`.
- [ ] Confirm no public bucket policy exists. A signed URL must expire.

### 2.5 Supabase logs

- [ ] **Logs → Log Drains** (Team/Enterprise) or the equivalent export: ship auth, postgres, storage
      and edge logs to the same sink as the app.
- [ ] Alert on: repeated `auth.mfa.verified` failures, `authz.mfa_required` spikes, and
      `ops.rate_limit_store_unavailable`.
- [ ] Save a screenshot of the drain configuration (redact the endpoint token).

---

## 3. Restore drill

Do this on a **separate** project, never on production. One drill per quarter is enough; the point
is to prove the backup is usable, not to practice clicking.

### 3.1 Prepare

- [ ] Note the drill timestamp `T` (UTC) and the target RTO (4 hours).
- [ ] Record source counts immediately before `T`:

```sql
select 'auth.users' as table_name, count(*) from auth.users
union all select 'public.items', count(*) from public.items
union all select 'public.outfits', count(*) from public.outfits
union all select 'storage.objects', count(*) from storage.objects where bucket_id = 'wardrobe-items';
```

- [ ] Save the output as `source-counts.txt`.

### 3.2 Restore

- [ ] **Database → Backups → Point in Time**: choose `T`, restore to a **new project**.
      On the CLI: `supabase restore --project-ref <new-ref> --timestamp <T>` if your plan exposes it.
- [ ] Wait until the new project reports healthy.
- [ ] Apply migrations in order, twice, to prove idempotency:

```bash
for pass in 1 2; do
  psql "$RESTORE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/0001_recovery.sql
  psql "$RESTORE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/0002_security_hardening.sql
  psql "$RESTORE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/0003_security_program.sql
done
```

If `psql` is unavailable, run the same files in the SQL editor in the same order.

### 3.3 Verify

- [ ] Schema parity:

```sql
select tablename, rowsecurity from pg_tables where schemaname = 'public' order by tablename;
select proname, proacl from pg_proc where proname in ('consume_rate_limit', 'current_user_id');
select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'wardrobe-items';
```

- [ ] Data parity: rerun the counts from §3.1 against the restore. `auth.users`, `items` and
      `outfits` must match the source counts at `T` (or be within the documented replication lag).
- [ ] Storage parity: list a sample of objects and open one through a signed URL. Database restore
      alone does not restore object bytes; if storage is not backed up, this step proves the gap and
      must be recorded as a failure.
- [ ] Application smoke: point a staging deployment at the restore project, sign in with a test
      account, load `/closet`, save an item, export data.
- [ ] Record the wall-clock restore duration and the actual data-loss window (`T` minus the newest
      restored row).

### 3.4 Record and tear down

- [ ] Fill the restore-drill row in the ledger.
- [ ] State pass/fail against RTO 4 h and RPO 15 min.
- [ ] Delete the restore project after the evidence is saved, or keep it for 7 days and then delete.
      A forgotten restore project is a second copy of personal data with a stale password.

---

## 4. Evidence ledger

Copy this table into the ticket. One row per control. `Status` is only `PASS` when the evidence
link opens and shows the setting or output.

| ID | Control | Console path | Proof to capture | Unlocks | Date | Owner | Status |
|---|---|---|---|---|---|---|---|
| E1 | Managed WAF rules blocking | Security → WAF → Managed rules | ruleset + action screenshot | Infra | | | |
| E2 | Four rate-limit rules | Security → WAF → Rate limiting rules | rule list + §7.1 output | Infra | | | |
| E3 | Bot protection on sign-in | Security → Bots | mode + challenge screenshot | Infra | | | |
| E4 | TLS 1.2 floor + HSTS | SSL/TLS → Edge Certificates | §7.2 output | Infra | | | |
| E5 | Origin locked to the edge | Tunnel / Authenticated Origin Pulls + firewall | direct-origin refusal output | Infra | | | |
| E6 | DB network restrictions | Project Settings → Database | allowlist screenshot or documented exception | Infra | | | |
| E7 | SSL enforcement | Project Settings → Database | setting screenshot | Infra | | | |
| E8 | PITR on + retention | Database → Backups | backup list screenshot | Infra | | | |
| E9 | Storage backed up separately | Storage / external job | job config + one restored object | Data | | | |
| E10 | Auth URL + session policy | Authentication | URL list + session settings | AuthN | | | |
| E11 | TOTP enabled for operators | Authentication → MFA | factor list for an operator | AuthN | | | |
| E12 | Edge + Supabase log sink | Logs → Logpush / Log Drains | drain config (redacted) | Logging | | | |
| E13 | Alert delivered to a monitored channel | Webhook/SIEM | test event screenshot | Logging | | | |
| E14 | Restore drill | §3 | `source-counts.txt`, restore counts, duration | Logging/DR | | | |
| E15 | `security-smoke.mjs` on the real origin | terminal | `18/18` output | Assurance | | | |
| E16 | Authenticated ZAP context | CI/DAST | scan report with session | Assurance | | | |
| E17 | External penetration test | vendor | report + remediation tracker | Assurance | | | |
| E18 | Signed SBOM / provenance | CI | attestation artifact | Supply | | | |

**Scoring:** E1–E8 move Infrastructure from 3.0 to 5.0 (+2.8). E12–E14 move Logging/DR from 4.5 to
5.0 (+0.5). E15–E18 move Assurance from 4.0 toward 5.0 (+0.6) and supply chain from 4.9 to 5.0
(+0.2). That is 4.1 weighted points (3.3 deployment + 0.8 assurance/supply). The remaining ~4.3 points are
code/product items: CAPTCHA on sign-in (API abuse), field encryption + automated retention (data
protection), enforced Trusted Types (browser), and the smaller input/CSRF gaps. All of them, plus every row here, are required
before the scorecard can print 100.

---

## 5. Quarterly re-check

- [ ] Rotate the Supabase service-role key, database password, model keys and alert webhook.
- [ ] Re-run E2, E4, E13, E15 and one restore drill.
- [ ] Review operator accounts: named humans only, MFA on, no shared login.
- [ ] Re-run **Security Advisor** and confirm zero criticals.
- [ ] Check the WAF false-positive log; tune only with a recorded reason.

---

## 6. What not to do

- Do not enable HSTS preload before every subdomain is HTTPS-only. Preload is effectively permanent.
- Do not put the service-role key in the browser, a `NEXT_PUBLIC_*` variable, a build log or a
  screenshot.
- Do not call a restore drill passed if Storage objects were not restored. Say what was missing.
- Do not "fix" a WAF false positive by disabling the managed ruleset. Add a documented exception.
- Do not delete the source project's backups while testing the restore.
- Do not mark a row PASS because the console showed a green badge. Open the evidence and check it.

---

## 7. Verification commands

### 7.1 Rate limit / WAF

```bash
DOMAIN="your-domain.example"
for i in $(seq 1 12); do
  curl -s -o /dev/null -w "%{http_code}\n" \
    -X POST "https://$DOMAIN/api/auth/magic-link" \
    -H 'content-type: application/json' \
    -H "origin: https://$DOMAIN" \
    --data '{"email":"waf-probe@example.com"}'
done | sort | uniq -c
```

Expect a 429 (app limit) or 403 (edge block) inside the first 12 requests. A column of twelve 200s
means neither layer is enforcing.

### 7.2 TLS

```bash
DOMAIN="your-domain.example"
curl -sI "https://$DOMAIN" | grep -iE 'strict-transport-security|content-security-policy'
openssl s_client -connect "$DOMAIN:443" -tls1_1 </dev/null 2>&1 | grep -E 'Protocol|alert|error'
openssl s_client -connect "$DOMAIN:443" -tls1_2 </dev/null 2>&1 | grep -E 'Protocol|Verify return code'
```

TLS 1.1 must fail; TLS 1.2 must succeed; HSTS must be present with a max-age of at least six months.

### 7.3 Application smoke

```bash
node scripts/security-smoke.mjs "https://$DOMAIN"
```

Expect `18/18 checks passed`. Then sign in with a test account and confirm `/you` shows the account
and `/mfa` offers TOTP. A smoke script that cannot sign in does not prove the authenticated routes.

### 7.4 Direct-origin refusal

```bash
curl -sS -o /dev/null -w "%{http_code}\n" --resolve "$DOMAIN:443:$ORIGIN_IP" "https://$DOMAIN/"
```

Expect a connection failure or a non-200 from the origin. A 200 means the origin is reachable
without the edge and the WAF is optional for an attacker who knows the IP.

---

## 8. Current exceptions (state them in the ticket)

- **No CAPTCHA on sign-in.** The server-side, Postgres-backed magic-link limits are the current
  control. Enabling Turnstile/hCaptcha is a code change plus a console key.
- **MFA is optional, not enforced.** The app supports TOTP and gates AAL2; it does not require every
  user to enroll. Require it for operators in the console and treat consumer enforcement as a
  product decision.
- **Storage objects need their own backup.** Supabase database backups do not include bucket
  objects. Until E9 is done, a restore drill can pass for rows and fail for photos.
- **GoTrue unenroll bug.** On this project, deleting a verified TOTP factor through the user API
  fails with "Database error locking recovery code set". The app detects the owner at AAL2 and
  completes the same deletion through the admin API. Record this as a provider workaround; remove it
  when GoTrue fixes the lock.
