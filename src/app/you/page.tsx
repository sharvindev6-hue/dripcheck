'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useToast } from '@/components/Toast'
import { CheckIcon, LockIcon } from '@/components/icons'
import { normalizeItem, normalizeOutfit } from '@/lib/items'
import { buildStats } from '@/lib/stats'
import { getTodayLocalDateString } from '@/lib/date'
import type { Item, Outfit } from '@/types'

type Size = 'XS' | 'S' | 'M' | 'L' | 'XL' | 'XXL'
type Silhouette = 'tailored' | 'relaxed' | 'oversized'

interface Profile {
  id: string
  email: string
  size: Size | null
  silhouette: Silhouette | null
  city: string | null
}

const SIZES: Size[] = ['XS', 'S', 'M', 'L', 'XL', 'XXL']

const SILHOUETTES: { value: Silhouette; label: string; hint: string }[] = [
  { value: 'tailored', label: 'Tailored', hint: 'Closer to the body' },
  { value: 'relaxed', label: 'Relaxed', hint: 'Room to move' },
  { value: 'oversized', label: 'Oversized', hint: 'Loose all over' },
]

function initials(email: string): string {
  const name = email.split('@')[0] ?? ''
  const parts = name.split(/[._-]/).filter(Boolean)
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  return (name.slice(0, 2) || 'YO').toUpperCase()
}

export default function YouPage() {
  const router = useRouter()
  const { showToast } = useToast()

  const [profile, setProfile] = useState<Profile | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [outfits, setOutfits] = useState<Outfit[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [cityDraft, setCityDraft] = useState('')
  const [deleteEmail, setDeleteEmail] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [accountBusy, setAccountBusy] = useState<'export' | 'revoke' | 'delete' | null>(null)

  const today = getTodayLocalDateString()

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [profileResponse, itemsResponse, outfitsResponse] = await Promise.all([
        fetch('/api/profile'),
        fetch('/api/items'),
        fetch('/api/outfits?order=desc'),
      ])

      if (
        profileResponse.status === 401 ||
        itemsResponse.status === 401 ||
        outfitsResponse.status === 401
      ) {
        router.replace('/login')
        return
      }
      if (!profileResponse.ok || !itemsResponse.ok || !outfitsResponse.ok) {
        throw new Error('load failed')
      }

      const profilePayload = await profileResponse.json().catch(() => null)
      const itemsPayload = await itemsResponse.json().catch(() => null)
      const outfitsPayload = await outfitsResponse.json().catch(() => null)

      const row = profilePayload?.profile ?? null
      const nextProfile: Profile = {
        id: typeof row?.id === 'string' ? row.id : '',
        email:
          typeof row?.email === 'string' && row.email
            ? row.email
            : typeof profilePayload?.email === 'string'
              ? profilePayload.email
              : '',
        size: SIZES.includes(row?.size as Size) ? (row?.size as Size) : null,
        silhouette:
          row?.silhouette === 'tailored' || row?.silhouette === 'relaxed' || row?.silhouette === 'oversized'
            ? row.silhouette
            : null,
        city: typeof row?.city === 'string' ? row.city : null,
      }

      setProfile(nextProfile)
      setCityDraft(nextProfile.city ?? '')
      setItems(
        Array.isArray(itemsPayload?.items)
          ? itemsPayload.items.map((item: Record<string, unknown>) => normalizeItem(item))
          : []
      )
      setOutfits(
        Array.isArray(outfitsPayload?.outfits)
          ? outfitsPayload.outfits.map((outfit: Record<string, unknown>) => normalizeOutfit(outfit))
          : []
      )
    } catch (loadError) {
      console.error('[dripcheck:you]', loadError)
      setError('Your profile could not load. Try again in a moment.')
    } finally {
      setLoading(false)
    }
  }, [router])

  useEffect(() => {
    void load()
  }, [load])

  const stats = useMemo(() => buildStats(items, outfits, today), [items, outfits, today])

  const save = useCallback(
    async (patch: Partial<Pick<Profile, 'size' | 'silhouette' | 'city'>>) => {
      if (!profile || saving) return
      const previous = profile
      setProfile({ ...profile, ...patch })
      setSaving(true)
      try {
        const response = await fetch('/api/profile', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        })
        const data = await response.json().catch(() => null)
        if (!response.ok || !data?.profile) throw new Error('save failed')
        showToast('Saved.')
      } catch {
        setProfile(previous)
        setCityDraft(previous.city ?? '')
        showToast('Could not save that. Try again.', 'error')
      } finally {
        setSaving(false)
      }
    },
    [profile, saving, showToast]
  )

  const signOut = async () => {
    try {
      await fetch('/api/auth/signout', { method: 'POST' })
    } catch {
      // The session cookie is HttpOnly, so only the server can clear it. The
      // middleware still refuses every request once it expires.
    }
    router.replace('/login')
    router.refresh()
  }

  const revokeSessions = async () => {
    if (accountBusy) return
    setAccountBusy('revoke')
    try {
      const response = await fetch('/api/account/sessions', { method: 'POST' })
      if (!response.ok) throw new Error('revoke failed')
      showToast('Signed out of every device.')
      window.location.assign('/login')
    } catch {
      showToast('Could not sign out other devices. Try again.', 'error')
    } finally {
      setAccountBusy(null)
    }
  }

  const deleteAccount = async () => {
    if (accountBusy || deleteEmail.trim().toLowerCase() !== (profile?.email ?? '').toLowerCase()) {
      return
    }
    setAccountBusy('delete')
    try {
      const response = await fetch('/api/account', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'DELETE', email: deleteEmail.trim() }),
      })
      if (!response.ok) throw new Error('delete failed')
      window.location.assign('/login')
    } catch {
      showToast('Could not delete the account. Nothing was removed.', 'error')
      setAccountBusy(null)
    }
  }

  if (loading) {
    return (
      <section className="scr on">
        <div className="tbar">You</div>
        <div className="scroll">
          <div className="empty">
            <p className="empty-eyebrow">You</p>
            <h2>Loading your fit profile…</h2>
            <p>Pulling your sizes and stats.</p>
          </div>
        </div>
      </section>
    )
  }

  if (error || !profile) {
    return (
      <section className="scr on">
        <div className="tbar">You</div>
        <div className="scroll">
          <div className="empty">
            <p className="empty-eyebrow">Something is offline</p>
            <h2>Your profile did not load.</h2>
            <p>{error ?? 'No profile found.'}</p>
            <button type="button" className="btn pri" onClick={() => void load()}>
              Try again
            </button>
          </div>
        </div>
      </section>
    )
  }

  return (
    <section className="scr on">
      <div className="tbar">You</div>
      <div className="scroll">
        <div className="lt">
          <h1 className="ttl">
            <mark className="hl">You</mark>
          </h1>
        </div>

        <div className="prof">
          <div className="av">{initials(profile.email)}</div>
          <div>
            <b>@you</b>
            <small>{profile.email || 'Signed in'}</small>
          </div>
        </div>

        <div className="stats">
          <div>
            <b>{stats.looks}</b>
            <span>looks saved</span>
          </div>
          <div>
            <b>{stats.pieces}</b>
            <span>pieces</span>
          </div>
          <div>
            <b>{stats.streak}</b>
            <span>day streak</span>
          </div>
        </div>

        <div className="gl">Fit</div>
        <div className="grp">
          <div className="rw">
            <div className="t">
              Size
              <small>Used to keep proportions consistent</small>
            </div>
            <div className="sg">
              {SIZES.map(size => (
                <button
                  key={size}
                  type="button"
                  className={profile.size === size ? 'on' : undefined}
                  onClick={() => void save({ size })}
                  aria-pressed={profile.size === size}
                >
                  {size}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="gl">How you like to wear it</div>
        <div className="grp">
          {SILHOUETTES.map(option => (
            <button
              key={option.value}
              type="button"
              className={profile.silhouette === option.value ? 'rw on' : 'rw'}
              onClick={() => void save({ silhouette: option.value })}
              aria-pressed={profile.silhouette === option.value}
            >
              <div className="t">
                {option.label}
                <small>{option.hint}</small>
              </div>
              <span className="ck">
                <CheckIcon size={15} />
              </span>
            </button>
          ))}
        </div>

        <div className="gl">Weather</div>
        <div className="grp">
          <div className="rw city-row">
            <div className="t">
              City
              <small>Used for today&apos;s temperature</small>
            </div>
            <input
              value={cityDraft}
              onChange={event => setCityDraft(event.target.value)}
              placeholder="Toronto"
              aria-label="City for weather"
              className="cityinput"
            />
          </div>
        </div>
        <button
          type="button"
          className="you-save"
          disabled={saving || cityDraft.trim() === (profile.city ?? '')}
          onClick={() => void save({ city: cityDraft.trim() || null })}
        >
          {saving ? 'Saving…' : 'Save city'}
        </button>

        <div className="gl">Account</div>
        <div className="grp">
          <div className="rw">
            <div className="t">
              Email
              <small>Magic-link sign in</small>
            </div>
            <span className="v">{profile.email || '—'}</span>
          </div>
          <button type="button" className="rw danger" onClick={() => void signOut()}>
            <div className="t">Sign out</div>
          </button>
          <button
            type="button"
            className="rw"
            disabled={accountBusy !== null}
            onClick={() => void revokeSessions()}
          >
            <div className="t">
              Sign out of every device
              <small>Revokes all active sessions for this account</small>
            </div>
          </button>
          <a className="rw" href="/mfa">
            <div className="t">
              Two-factor authentication
              <small>Require a code from your authenticator app</small>
            </div>
          </a>
          <a className="rw" href="/api/account/export">
            <div className="t">
              Export my data
              <small>Download your profile, pieces and looks as JSON</small>
            </div>
          </a>
          <a className="rw" href="/privacy">
            <div className="t">
              Privacy and data
              <small>What is stored, where it lives, who processes it</small>
            </div>
          </a>
          <button
            type="button"
            className="rw danger"
            onClick={() => setConfirmingDelete(value => !value)}
            aria-expanded={confirmingDelete}
          >
            <div className="t">
              Delete account
              <small>Removes your photos, pieces, looks and sign-in</small>
            </div>
          </button>
        </div>

        {confirmingDelete ? (
          <div className="grp">
            <div className="rw city-row">
              <div className="t">
                Type your email to confirm
                <small>This cannot be undone</small>
              </div>
              <input
                value={deleteEmail}
                onChange={event => setDeleteEmail(event.target.value)}
                placeholder={profile.email}
                aria-label="Email to confirm account deletion"
                className="cityinput"
                autoComplete="off"
              />
            </div>
            <button
              type="button"
              className="you-save"
              disabled={
                accountBusy !== null ||
                deleteEmail.trim().toLowerCase() !== profile.email.toLowerCase()
              }
              onClick={() => void deleteAccount()}
            >
              {accountBusy === 'delete' ? 'Deleting…' : 'Delete permanently'}
            </button>
          </div>
        ) : null}

        <div className="priv">
          <LockIcon size={22} />
          <span>
            Wardrobe photos live in a private bucket and are only readable by your signed-in
            account. Item details stay private too, and Milli only ever suggests clothes you
            own.
          </span>
        </div>
      </div>
    </section>
  )
}
