import { NextRequest, NextResponse } from 'next/server'
import {
  badRequest,
  getAuth,
  logServerError,
  notFound,
  serverError,
  unauthorized,
} from '@/lib/api'
import { itemUpdateSchema, uuidSchema } from '@/lib/schemas'
import { normalizeItem } from '@/lib/items'
import { readJsonBody } from '@/lib/http'
import { createAdminClient } from '@/lib/supabase-server'
import { SECURITY_EVENTS, audit } from '@/lib/audit'
import { recordSecuritySignal } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

interface Context {
  params: Promise<{ id: string }>
}

export async function PATCH(req: NextRequest, { params }: Context) {
  const { id } = await params
  const auth = await getAuth()
  if (!auth) return unauthorized()

  if (!uuidSchema.safeParse(id).success) return badRequest('bad_id')

  const body = await readJsonBody(req)
  if (!body.ok) {
    return NextResponse.json({ error: body.error }, { status: body.status })
  }

  const parsed = itemUpdateSchema.safeParse(body.data)
  if (!parsed.success) return badRequest('invalid_item')

  const { data, error } = await auth.supabase
    .from('items')
    .update(parsed.data)
    .eq('id', id)
    .eq('user_id', auth.user.id)
    .select('*')
    .maybeSingle()

  if (error) {
    logServerError('items:update', error)
    return serverError('could_not_update')
  }
  if (!data) return notFound('item_not_found')

  return NextResponse.json({ item: normalizeItem(data as Record<string, unknown>) })
}

export async function DELETE(_req: NextRequest, { params }: Context) {
  const { id } = await params
  const auth = await getAuth()
  if (!auth) return unauthorized()

  if (!uuidSchema.safeParse(id).success) return badRequest('bad_id')

  const { data: row, error: readError } = await auth.supabase
    .from('items')
    .select('id, image_path')
    .eq('id', id)
    .eq('user_id', auth.user.id)
    .maybeSingle()

  if (readError) {
    logServerError('items:delete-read', readError)
    return serverError('could_not_delete')
  }
  if (!row) return notFound('item_not_found')

  const { error } = await auth.supabase
    .from('items')
    .delete()
    .eq('id', id)
    .eq('user_id', auth.user.id)

  if (error) {
    logServerError('items:delete', error)
    return serverError('could_not_delete')
  }

  // Remove the private object too. A failed cleanup must not resurrect the row.
  // The admin client can remove legacy root objects whose storage policy
  // depended on this item row; without a service key, owner-folder objects
  // still delete through the user-scoped client.
  if (row.image_path) {
    const storage = createAdminClient() ?? auth.supabase
    const { error: storageError } = await storage.storage
      .from('wardrobe-items')
      .remove([row.image_path])
    if (storageError) logServerError('items:delete-object', storageError)
  }

  await audit(SECURITY_EVENTS.itemDeleted, {
    outcome: 'success',
    actor: auth.user.id,
    route: 'items',
    meta: { count: 1 },
  })
  // Bulk deletion is the destructive pattern worth alerting on.
  await recordSecuritySignal('bulk_delete', auth.user.id, { route: 'items' })

  return NextResponse.json({ ok: true })
}
