-- ============================================================================
-- Security hardening (DB-1 .. DB-7)
-- ============================================================================

-- Helper: is user admin of project (bypasses project_members RLS)
create or replace function public.is_project_admin(p_project_id uuid, p_user_id uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.project_members
    where project_id = p_project_id and user_id = p_user_id and role = 'admin'
  );
$$;

-- Helper: may the current user see this profile? (own profile or shared project)
create or replace function public.can_view_profile(p_profile_id uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select
    p_profile_id = auth.uid()
    -- profile is owner of a project I am a member of
    or exists (
      select 1 from public.projects pr
      join public.project_members m on m.project_id = pr.id
      where pr.owner_id = p_profile_id and m.user_id = auth.uid()
    )
    -- profile is member of a project I own
    or exists (
      select 1 from public.projects pr
      join public.project_members m on m.project_id = pr.id
      where pr.owner_id = auth.uid() and m.user_id = p_profile_id
    )
    -- profile is co-member of a project I am a member of
    or exists (
      select 1 from public.project_members m1
      join public.project_members m2 on m2.project_id = m1.project_id
      where m1.user_id = auth.uid() and m2.user_id = p_profile_id
    );
$$;

-- ---------------------------------------------------------------------------
-- DB-1: resolve_pending_invites only for the authenticated caller, verified email
-- ---------------------------------------------------------------------------
create or replace function public.resolve_pending_invites(p_user_id uuid, p_email text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
begin
  if v_uid is null or p_user_id is distinct from v_uid then
    raise exception 'Not authorized';
  end if;

  -- p_email is ignored; use the verified email of the caller
  select lower(u.email) into v_email
  from auth.users u
  where u.id = v_uid and u.email_confirmed_at is not null;

  if v_email is null then
    return;
  end if;

  insert into public.project_members (project_id, user_id, role)
  select pi.project_id, v_uid, pi.role
  from public.pending_invites pi
  where lower(pi.email) = v_email
    and not exists (select 1 from public.projects p where p.id = pi.project_id and p.owner_id = v_uid)
  on conflict (project_id, user_id) do nothing;

  delete from public.pending_invites where lower(email) = v_email;
end;
$$;

revoke execute on function public.resolve_pending_invites(uuid, text) from public, anon;
grant execute on function public.resolve_pending_invites(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- DB-2 / DB-3: pending_invites policies
-- ---------------------------------------------------------------------------
drop policy if exists "Users can view their pending invites" on public.pending_invites;
drop policy if exists "Project owners can manage pending invites" on public.pending_invites;

create policy "Users can view their pending invites"
  on public.pending_invites for select to authenticated
  using (lower(email) = lower(auth.jwt()->>'email'));

create policy "Project owners can manage pending invites"
  on public.pending_invites for all to authenticated
  using (
    public.get_project_owner(project_id) = auth.uid()
    or public.is_project_admin(project_id, auth.uid())
  )
  with check (
    public.get_project_owner(project_id) = auth.uid()
    or public.is_project_admin(project_id, auth.uid())
  );

-- ---------------------------------------------------------------------------
-- DB-4: owner_id may only change via SECURITY DEFINER functions
-- ---------------------------------------------------------------------------
create or replace function public.prevent_owner_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.owner_id is distinct from old.owner_id
     and current_user in ('authenticated', 'anon') then
    raise exception 'Changing owner_id is not allowed';
  end if;
  return new;
end;
$$;

drop trigger if exists projects_prevent_owner_change on public.projects;
create trigger projects_prevent_owner_change
  before update on public.projects
  for each row execute function public.prevent_owner_change();

-- ---------------------------------------------------------------------------
-- DB-5: only owner or admin may insert members
-- ---------------------------------------------------------------------------
drop policy if exists "Owner or admin can manage members" on public.project_members;
create policy "Owner or admin can manage members"
  on public.project_members for insert to authenticated
  with check (
    public.get_project_owner(project_id) = auth.uid()
    or public.is_project_admin(project_id, auth.uid())
  );

-- ---------------------------------------------------------------------------
-- DB-6: invite_member must not override admin roles unless owner
-- ---------------------------------------------------------------------------
create or replace function public.invite_member(p_project_id uuid, p_email text, p_role text default 'editor')
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_profile public.profiles;
  v_is_owner boolean;
begin
  if p_role is null or p_role not in ('viewer', 'editor', 'admin') then
    raise exception 'Invalid role';
  end if;

  v_is_owner := exists (
    select 1 from public.projects where id = p_project_id and owner_id = auth.uid()
  );

  -- Check caller is owner or admin
  if not v_is_owner and not exists (
    select 1 from public.project_members where project_id = p_project_id and user_id = auth.uid() and role = 'admin'
  ) then
    raise exception 'Not authorized';
  end if;

  -- Find user by email
  select id into v_user_id from public.profiles where email = p_email;

  if v_user_id is null then
    insert into public.pending_invites (project_id, email, role, invited_by)
    values (p_project_id, p_email, p_role, auth.uid())
    on conflict (project_id, email) do update set role = p_role;

    return json_build_object('success', true, 'pending', true, 'email', p_email);
  end if;

  if v_user_id = auth.uid() then
    return json_build_object('success', false, 'error', 'cannot_invite_self');
  end if;

  -- Admins may not modify other admins (only the owner can)
  if not v_is_owner and exists (
    select 1 from public.project_members
    where project_id = p_project_id and user_id = v_user_id and role = 'admin'
  ) then
    raise exception 'Not authorized';
  end if;

  insert into public.project_members (project_id, user_id, role)
  values (p_project_id, v_user_id, p_role)
  on conflict (project_id, user_id) do update set role = p_role;

  select * into v_profile from public.profiles where id = v_user_id;

  return json_build_object(
    'success', true,
    'pending', false,
    'member', json_build_object('user_id', v_user_id, 'email', v_profile.email, 'display_name', v_profile.display_name, 'role', p_role)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- DB-7: profiles visibility and email immutability for clients
-- ---------------------------------------------------------------------------
drop policy if exists "Users can view any profile" on public.profiles;
drop policy if exists "Users can view own or shared profiles" on public.profiles;
create policy "Users can view own or shared profiles"
  on public.profiles for select to authenticated
  using (public.can_view_profile(id));

create or replace function public.prevent_profile_email_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.email is distinct from old.email
     and current_user in ('authenticated', 'anon') then
    raise exception 'Changing email is not allowed';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_prevent_email_change on public.profiles;
create trigger profiles_prevent_email_change
  before update on public.profiles
  for each row execute function public.prevent_profile_email_change();
