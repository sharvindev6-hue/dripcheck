'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { LockIcon } from '@/components/icons'
import { safeNextPath } from '@/lib/redirect'

interface Factor {
  id: string
  friendly_name: string | null
  status: string
  created_at: string
}

interface Assurance {
  currentLevel: string | null
  nextLevel: string | null
}

interface Enrollment {
  factorId: string
  secret: string
  uri: string
  qrCode: string
}

/**
 * Security screen for TOTP.
 *
 * Two jobs: turn the second factor on, and satisfy it when middleware sends a
 * session here. Codes are verified by a server route so the session cookie
 * stays HttpOnly and is promoted to aal2 on the response.
 */
export default function MfaPage() {
  const [loading, setLoading] = useState(true)
  const [factors, setFactors] = useState<Factor[]>([])
  const [assurance, setAssurance] = useState<Assurance | null>(null)
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/account/mfa')
      const payload = await response.json().catch(() => null)
      if (!response.ok) throw new Error('load failed')
      setFactors(Array.isArray(payload?.factors) ? (payload.factors as Factor[]) : [])
      setAssurance(payload?.assurance ?? null)
    } catch {
      setError('Could not load your two-factor settings. Try again.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const verified = factors.filter(factor => factor.status === 'verified')
  const stepUp = Boolean(assurance?.nextLevel === 'aal2' && assurance?.currentLevel !== 'aal2')
  const activeFactor = verified[0] ?? null

  const startEnrollment = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const response = await fetch('/api/account/mfa/enroll', { method: 'POST' })
      const payload = await response.json().catch(() => null)
      if (response.status === 429) {
        setError('Too many attempts. Wait a few minutes and try again.')
        return
      }
      if (!response.ok) {
        setError(
          payload?.error === 'mfa_not_enabled'
            ? 'TOTP is not enabled for this Supabase project. Enable it under Authentication → Providers/MFA.'
            : 'Could not start setup. Try again.'
        )
        return
      }
      setEnrollment(payload as Enrollment)
      setCode('')
    } catch {
      setError('Could not reach the server. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const verify = async (factorId: string) => {
    if (busy || code.replace(/\s+/g, '').length !== 6) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const response = await fetch('/api/account/mfa/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ factorId, code }),
      })
      const payload = await response.json().catch(() => null)
      if (response.status === 429) {
        setError('Too many codes. Wait a few minutes and try again.')
        return
      }
      if (!response.ok) {
        setError(
          payload?.error === 'invalid_code'
            ? 'That code did not match. Check the clock on your phone and try the next code.'
            : 'Could not verify that code. Try again.'
        )
        return
      }

      // Full reload: the verify response carried aal2 cookies and every screen
      // must re-render behind the new session.
      const next = safeNextPath(new URLSearchParams(window.location.search).get('next'))
      window.location.assign(next)
    } catch {
      setError('Could not reach the server. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const remove = async (factorId: string) => {
    if (busy) return
    if (!window.confirm('Remove this authenticator? You will only need the magic link again.')) {
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const response = await fetch(`/api/account/mfa?factorId=${encodeURIComponent(factorId)}`, {
        method: 'DELETE',
      })
      if (!response.ok) throw new Error('remove failed')
      setEnrollment(null)
      setNotice('Authenticator removed.')
      await load()
    } catch {
      setError('Could not remove that authenticator. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const cancelSetup = async (factorId: string) => {
    setEnrollment(null)
    await remove(factorId)
  }

  const signOut = async () => {
    try {
      await fetch('/api/auth/signout', { method: 'POST' })
    } catch {
      // The cookie is HttpOnly; only the server can clear it.
    }
    window.location.assign('/login')
  }

  if (loading) {
    return (
      <section className="scr on">
        <div className="tbar">Security</div>
        <div className="scroll">
          <div className="empty">
            <p className="empty-eyebrow">Security</p>
            <h2>Checking your second factor…</h2>
          </div>
        </div>
      </section>
    )
  }

  return (
    <section className="scr on">
      <div className="tbar">Security</div>
      <div className="scroll">
        <div className="lt">
          <h1 className="ttl">
            <mark className="hl">Two-factor</mark>
          </h1>
          <p>A six-digit code from an authenticator app, on top of the magic link.</p>
        </div>

        {error ? (
          <p className="add-status err" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? <p className="add-status">{notice}</p> : null}

        {stepUp && activeFactor ? (
          <div className="grp">
            <div className="rw">
              <div className="t">
                Enter your code
                <small>{activeFactor.friendly_name ?? 'Authenticator app'}</small>
              </div>
            </div>
            <label className="field">
              <span>Six-digit code</span>
              <input
                value={code}
                onChange={event => setCode(event.target.value)}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={7}
                placeholder="123456"
                aria-label="Six-digit authenticator code"
              />
            </label>
            <button
              type="button"
              className="btn pri"
              disabled={busy || code.replace(/\s+/g, '').length !== 6}
              onClick={() => void verify(activeFactor.id)}
            >
              {busy ? 'Checking…' : 'Verify and continue'}
            </button>
            <button type="button" className="btn sec" onClick={() => void signOut()}>
              Sign out instead
            </button>
          </div>
        ) : enrollment ? (
          <div className="grp">
            <div className="rw">
              <div className="t">
                Scan this with your authenticator
                <small>Google Authenticator, 1Password, Authy or any TOTP app</small>
              </div>
            </div>
            {/* Supabase returns a self-contained SVG data URI. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={enrollment.qrCode}
              alt="QR code for the authenticator app"
              width={180}
              height={180}
              style={{ alignSelf: 'center', borderRadius: 12 }}
            />
            <div className="rw">
              <div className="t">
                Or type this key
                <small>Keep it somewhere safe. Supabase does not issue recovery codes.</small>
              </div>
              <code style={{ wordBreak: 'break-all' }}>{enrollment.secret}</code>
            </div>
            <label className="field">
              <span>Six-digit code</span>
              <input
                value={code}
                onChange={event => setCode(event.target.value)}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={7}
                placeholder="123456"
                aria-label="Six-digit authenticator code"
              />
            </label>
            <button
              type="button"
              className="btn pri"
              disabled={busy || code.replace(/\s+/g, '').length !== 6}
              onClick={() => void verify(enrollment.factorId)}
            >
              {busy ? 'Turning on…' : 'Turn on two-factor'}
            </button>
            <button
              type="button"
              className="btn sec"
              disabled={busy}
              onClick={() => void cancelSetup(enrollment.factorId)}
            >
              Cancel setup
            </button>
          </div>
        ) : activeFactor ? (
          <div className="grp">
            <div className="rw">
              <div className="t">
                Two-factor authentication is on
                <small>{activeFactor.friendly_name ?? 'Authenticator app'} · this session is verified</small>
              </div>
              <span className="v">On</span>
            </div>
            <button
              type="button"
              className="rw danger"
              disabled={busy}
              onClick={() => void remove(activeFactor.id)}
            >
              <div className="t">
                Remove authenticator
                <small>Going back to a magic link only</small>
              </div>
            </button>
          </div>
        ) : (
          <div className="grp">
            <div className="rw">
              <div className="t">
                No authenticator yet
                <small>Recommended for any account you care about</small>
              </div>
            </div>
            <p className="week-why">
              A stolen email inbox is enough to read this closet. A second factor makes the stolen
              magic link useless on its own.
            </p>
            <button type="button" className="btn pri" disabled={busy} onClick={() => void startEnrollment()}>
              {busy ? 'Starting…' : 'Set up an authenticator app'}
            </button>
          </div>
        )}

        <div className="priv">
          <LockIcon size={22} />
          <span>
            The secret and QR code are returned once, by the server, and never written to the
            database or logs. Codes are checked server-side, and this session must reach aal2
            before any screen or API will answer.
          </span>
        </div>

        <Link href="/you" className="btn sec">
          Back to You
        </Link>
      </div>
    </section>
  )
}
