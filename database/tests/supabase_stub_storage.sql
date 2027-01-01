-- What the Supabase storage service creates, as far as the migrations use it
set role postgres;
create table storage.buckets (
  id text primary key, name text not null, public boolean default false
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets(id),
  name text,
  owner uuid
);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1]
$$;
grant all on all tables in schema storage to anon, authenticated, service_role;
reset role;
