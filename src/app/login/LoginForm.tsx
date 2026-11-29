'use client'

import { useEffect, useState } from 'react'
import { HangerIcon } from '@/components/icons'
import { hasPublicEnv } from '@/lib/env'
import { safeNextPath } from '@/lib/redirect'

export default function LoginForm() {
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [nextPath, setNextPath] = useState('/')
  const configured = hasPublicEnv()
  const isDevelopment = process.env.NODE_ENV === 'development'

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    setNextPath(safeNextPath(params.get('next')))

    const errorCode = params.get('error')
    if (errorCode) {
      setError(
        errorCode === 'demo'
          ? 'Demo sign-in is unavailable. Check the local Supabase and demo env values.'
          : 'That sign-in link did not work. Send a fresh one.'
      )
    }
  }, [])

  const sendLink = async (event: React.FormEvent) => {
    event.preventDefault()
    if (loading || !email.trim()) return
    setLoading(true)
    setMessage(null)
    setError(null)

    try {
      // Server-side send: shared per-IP/per-address limits and an audit trail.
      // The response is identical for every address, so it cannot be used to
      // discover which emails have accounts.
      const response = await fetch('/api/auth/magic-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), next: nextPath }),
      })

      if (response.status === 429) {
        setError('Too many links requested. Wait a few minutes and try again.')
        return
      }
      if (!response.ok) throw new Error('send failed')

      setMessage('Check your inbox for the magic link. It signs you in on this device.')
      setEmail('')
    } catch {
      setError('Could not send the link. Check your email address and try again.')
    } finally {
      setLoading(false)
    }
  }

  if (!configured) {
    return (
      <main className="login">
        <div className="login-inner">
          <div className="login-brand">
            <span className="login-mark">
              <HangerIcon size={30} />
            </span>
            <span className="login-word">
              Drip<em>Check</em>
            </span>
          </div>
          <h1 className="login-title">Connect Supabase first.</h1>
          <p className="login-sub">
            Copy <code>.env.example</code> to <code>.env.local</code> and set the project URL and
            anon key, then restart the dev server. The app needs them for sign-in and storage.
          </p>
          <div className="login-card">
            <p className="login-fine">
              Apply <code>supabase/migrations/0001_recovery.sql</code> in the Supabase SQL editor,
              then enable Email magic links under Authentication.
            </p>
          </div>
        </div>
      </main>
    )
  }

  return (
    <main className="login">
      <div className="login-inner">
        <div className="login-brand">
          <span className="login-mark">
            <HangerIcon size={30} />
          </span>
          <span className="login-word">
            Drip<em>Check</em>
          </span>
        </div>

        <h1 className="login-title">
          Get dressed
          <br />
          <em>without the</em>
          <br />
          decision fatigue.
        </h1>
        <p className="login-sub">
          Digitize your closet once. Every morning, a complete look for the weather and whatever
          you are doing.
        </p>

        <div className="login-card">
          <form onSubmit={(event) => void sendLink(event)}>
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={event => setEmail(event.target.value)}
              placeholder="you@email.com"
              autoComplete="email"
              required
              disabled={loading}
            />
            <button
              type="submit"
              className="btn pri login-btn"
              disabled={loading || !email.trim()}
            >
              {loading ? 'Sending…' : 'Send magic link'}
            </button>
          </form>

          {message ? (
            <p className="login-msg" role="status">
              {message}
            </p>
          ) : null}
          {error ? (
            <p className="login-msg err" role="alert">
              {error}
            </p>
          ) : null}

          {isDevelopment ? (
            <div className="login-demo">
              <p className="login-demo-or">or</p>
              <form action="/api/auth/demo" method="post">
                <button type="submit" className="btn sec login-demo-btn">
                  Use the demo closet
                </button>
              </form>
              <p className="login-fine">
                Development only. Signs in as the seeded demo account.
              </p>
            </div>
          ) : null}

          <p className="login-fine">
            No password. The link signs you in on this device. Photos stay in a private bucket only
            your account can read.
          </p>
        </div>

        <p className="login-foot">Private closet · Private photos · Only your clothes</p>
      </div>
    </main>
  )
}
