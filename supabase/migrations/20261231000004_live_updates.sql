-- Live updates: every change of a project is announced on the channel
-- live_changes, which the app server listens on (server/live/). A notification
-- holds ids only: it is limited to 8000 bytes and bypasses RLS, so the server
-- reads the rows with the rights of each subscriber.
--
-- t: table, o: INSERT | UPDATE | DELETE, p: project, i: row, u: member

create or replace function public.notify_live_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_project uuid;
  v_old_project uuid;
begin
  if tg_table_name = 'projects' then
    v_project := (v_row ->> 'id')::uuid;
    v_old_project := v_project;
  elsif tg_table_name = 'lanes' then
    -- Gone if the Lane goes with its Team or project. The event of the Team
    -- or project covers it, so nothing has to be announced.
    select t.project_id into v_project from public.teams t where t.id = (v_row ->> 'team_id')::uuid;
    v_old_project := v_project;
    if tg_op = 'UPDATE' and v_old ->> 'team_id' is distinct from v_new ->> 'team_id' then
      select t.project_id into v_old_project from public.teams t where t.id = (v_old ->> 'team_id')::uuid;
    end if;
  else
    v_project := (v_row ->> 'project_id')::uuid;
    v_old_project := coalesce((v_old ->> 'project_id')::uuid, v_project);
  end if;

  -- A row moved to another project is gone from the former one
  if tg_op = 'UPDATE' and v_old_project is distinct from v_project and v_old_project is not null then
    perform pg_catalog.pg_notify('live_changes', pg_catalog.json_build_object(
      't', tg_table_name, 'o', 'DELETE', 'p', v_old_project, 'i', v_old ->> 'id', 'u', v_old ->> 'user_id')::text);
  end if;

  if v_project is not null then
    perform pg_catalog.pg_notify('live_changes', pg_catalog.json_build_object(
      't', tg_table_name,
      'o', case when tg_op = 'UPDATE' and v_old_project is distinct from v_project then 'INSERT' else tg_op end,
      'p', v_project, 'i', v_row ->> 'id', 'u', v_row ->> 'user_id')::text);
  end if;
  return null;
end;
$$;

revoke all on function public.notify_live_change() from public, anon, authenticated;

create or replace trigger projects_live
  after update or delete on public.projects
  for each row execute function public.notify_live_change();

create or replace trigger teams_live
  after insert or update or delete on public.teams
  for each row execute function public.notify_live_change();

create or replace trigger lanes_live
  after insert or update or delete on public.lanes
  for each row execute function public.notify_live_change();

create or replace trigger tasks_live
  after insert or update or delete on public.tasks
  for each row execute function public.notify_live_change();

-- Removed members lose their subscription
create or replace trigger project_members_live
  after insert or update or delete on public.project_members
  for each row execute function public.notify_live_change();
