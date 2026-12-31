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
  -- Fields are read from the record: turning a whole row with its notes into
  -- jsonb would cost a bulk upload far more
  r record;
  v_project uuid;
  v_old_project uuid;
  v_id uuid;
  v_user uuid;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;

  if tg_table_name = 'project_members' then
    v_project := r.project_id;
    v_user := r.user_id;
    -- A membership given to someone else, or to another project, ends the former
    if tg_op = 'UPDATE' then
      if old.user_id is distinct from new.user_id or old.project_id is distinct from new.project_id then
        perform pg_catalog.pg_notify('live_changes', pg_catalog.json_build_object(
          't', tg_table_name, 'o', 'DELETE', 'p', old.project_id, 'i', null, 'u', old.user_id)::text);
      end if;
    end if;
  elsif tg_table_name = 'projects' then
    v_project := r.id;
    v_id := r.id;
  elsif tg_table_name = 'lanes' then
    v_id := r.id;
    -- Gone if the Lane goes with its Team or project. The event of the Team
    -- or project covers it, so nothing has to be announced.
    select t.project_id into v_project from public.teams t where t.id = r.team_id;
    if tg_op = 'UPDATE' then
      if old.team_id is distinct from new.team_id then
        select t.project_id into v_old_project from public.teams t where t.id = old.team_id;
      end if;
    end if;
  else
    v_project := r.project_id;
    v_id := r.id;
    if tg_op = 'UPDATE' then v_old_project := old.project_id; end if;
  end if;

  -- A row moved to another project is gone from the former one
  if v_old_project is distinct from v_project and v_old_project is not null then
    perform pg_catalog.pg_notify('live_changes', pg_catalog.json_build_object(
      't', tg_table_name, 'o', 'DELETE', 'p', v_old_project, 'i', v_id, 'u', v_user)::text);
  end if;

  if v_project is not null then
    perform pg_catalog.pg_notify('live_changes', pg_catalog.json_build_object(
      't', tg_table_name,
      'o', case when v_old_project is distinct from v_project and v_old_project is not null then 'INSERT' else tg_op end,
      'p', v_project, 'i', v_id, 'u', v_user)::text);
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
