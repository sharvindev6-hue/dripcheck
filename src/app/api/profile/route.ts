import { NextRequest, NextResponse } from 'next/server'
import {
  badRequest,
  getAuth,
  logServerError,
  serverError,
  unauthorized,
} from '@/lib/api'
import { profileUpdateSchema } from '@/lib/schemas'
import { readJsonBody } from '@/lib/http'

export const dynamic = 'force-dynamic'

export async function GET() {
  const auth = await getAuth()
  if (!auth) return unauthorized()

  const { data, error } = await auth.supabase
    .from('users')
    .select('*')
    .eq('id', auth.user.id)
    .maybeSingle()

  if (error) {
    logServerError('profile:get', error)
    return serverError('could_not_load')
  }

  // The auth email is the fallback for an account that has never saved a
  // profile row; the browser no longer holds a session it can read.
  return NextResponse.json({ profile: data ?? null, email: auth.user.email ?? null })
}

export async function PATCH(req: NextRequest) {
  const auth = await getAuth()
  if (!auth) return unauthorized()

  const body = await readJsonBody(req)
  if (!body.ok) {
    return NextResponse.json({ error: body.error }, { status: body.status })
  }

  const parsed = profileUpdateSchema.safeParse(body.data)
  if (!parsed.success) return badRequest('invalid_profile')

  const { data, error } = await auth.supabase
    .from('users')
    .upsert(
      {
        id: auth.user.id,
        email: auth.user.email ?? '',
        ...parsed.data,
      },
      { onConflict: 'id' }
    )
    .select('*')
    .single()

  if (error) {
    logServerError('profile:update', error)
    return serverError('could_not_save')
  }

  return NextResponse.json({ profile: data })
}
