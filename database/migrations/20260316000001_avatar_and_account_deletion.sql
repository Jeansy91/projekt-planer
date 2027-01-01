-- ============================================================================
-- Add avatar_url to profiles + avatars storage bucket + account deletion
-- ============================================================================

-- 1. Avatar column on profiles
alter table public.profiles add column if not exists avatar_url text;

-- 2. Avatars storage bucket
-- Only with the Supabase storage service, which creates these tables. Without
-- it the app server keeps the pictures (ADR 0011)
do $$
begin
  if to_regclass('storage.buckets') is not null and to_regclass('storage.objects') is not null then
    insert into storage.buckets (id, name, public)
    values ('avatars', 'avatars', true)
    on conflict (id) do nothing;

    -- Storage policies: users can manage their own avatar
    create policy "Users can upload own avatar"
      on storage.objects for insert
      to authenticated
      with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

    create policy "Users can update own avatar"
      on storage.objects for update
      to authenticated
      using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

    create policy "Users can delete own avatar"
      on storage.objects for delete
      to authenticated
      using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

    create policy "Anyone can view avatars"
      on storage.objects for select
      to public
      using (bucket_id = 'avatars');
  end if;
end $$;
