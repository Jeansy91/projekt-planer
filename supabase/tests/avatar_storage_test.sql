-- The avatar migration creates bucket and policies only where the storage
-- service exists
do $$
declare
  policies int := (select count(*) from pg_policies where schemaname = 'storage');
  buckets int := 0;
begin
  if to_regclass('storage.objects') is null then
    assert policies = 0, 'no policies without the storage tables';
  else
    execute 'select count(*) from storage.buckets where id = ''avatars'' and public' into buckets;
    assert buckets = 1, 'the avatars bucket exists';
    assert policies = 4, 'the four avatar policies exist';
  end if;
  assert exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'avatar_url'), 'profiles has avatar_url';
end $$;
