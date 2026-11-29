-- DripCheck security hardening (idempotent).
--
-- Run after 0001_recovery.sql. Re-running is safe.
--
-- Fixes a cross-tenant hole in the storage policies. The legacy fallback
-- allowed a user to read (and delete) any root-level object whose path matched
-- one of their item rows. Because `items.image_path` could be repointed
-- through direct PostgREST access, an authenticated user could claim another
-- user's object by pointing their own item at it.
--
-- Two changes close it:
--   1. `items.image_path` is pinned to the owner's folder once it is set. A
--      legacy root-level path that arrived with the row may stay, but it can
--      never be changed to a different path, and new rows may only use
--      `<uid>/<file>`.
--   2. The storage fallback only applies to root-level names (no `/`), so a
--      `<uid>/<file>` object is reachable only by its owner folder.

-- ---------------------------------------------------------------------------
-- 1. Pin image_path to the owner folder
-- ---------------------------------------------------------------------------
create or replace function public.guard_item_image_path()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.image_path is not null
     and new.image_path not like new.user_id::text || '/%'
     and (tg_op = 'INSERT' or new.image_path is distinct from old.image_path) then
    raise exception 'image_path must live under the owner folder';
  end if;
  return new;
end;
$$;

drop trigger if exists items_guard_image_path on public.items;
create trigger items_guard_image_path
  before insert or update of image_path, user_id on public.items
  for each row execute function public.guard_item_image_path();

-- ---------------------------------------------------------------------------
-- 2. Storage policies: owner folder, or a root-level legacy object
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.objects') is not null then
    drop policy if exists "Wardrobe: owner can read" on storage.objects;
    create policy "Wardrobe: owner can read" on storage.objects
      for select to authenticated
      using (
        bucket_id = 'wardrobe-items'
        and (
          (storage.foldername(name))[1] = auth.uid()::text
          or (
            strpos(name, '/') = 0
            and exists (
              select 1 from public.items i
              where i.user_id = auth.uid() and i.image_path = name
            )
          )
        )
      );

    drop policy if exists "Wardrobe: owner can update" on storage.objects;
    create policy "Wardrobe: owner can update" on storage.objects
      for update to authenticated
      using (
        bucket_id = 'wardrobe-items'
        and (
          (storage.foldername(name))[1] = auth.uid()::text
          or (
            strpos(name, '/') = 0
            and exists (
              select 1 from public.items i
              where i.user_id = auth.uid() and i.image_path = name
            )
          )
        )
      )
      with check (
        bucket_id = 'wardrobe-items'
        and (storage.foldername(name))[1] = auth.uid()::text
      );

    drop policy if exists "Wardrobe: owner can delete" on storage.objects;
    create policy "Wardrobe: owner can delete" on storage.objects
      for delete to authenticated
      using (
        bucket_id = 'wardrobe-items'
        and (
          (storage.foldername(name))[1] = auth.uid()::text
          or (
            strpos(name, '/') = 0
            and exists (
              select 1 from public.items i
              where i.user_id = auth.uid() and i.image_path = name
            )
          )
        )
      );
  end if;
end $$;
