-- Task planner: todos, explicit due date and done flag per task

alter table public.tasks
  add column todos jsonb not null default '[]'::jsonb check (jsonb_typeof(todos) = 'array'),
  add column due_date date,
  add column done boolean not null default false;

-- Personal tasks: not part of any project, visible to their owner only
create table public.personal_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  title text not null,
  due_date date,
  done boolean not null default false,
  todos jsonb not null default '[]'::jsonb check (jsonb_typeof(todos) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index personal_tasks_user_id_idx on public.personal_tasks (user_id);

create trigger personal_tasks_updated_at
  before update on public.personal_tasks
  for each row execute function public.update_updated_at();

alter table public.personal_tasks enable row level security;

create policy "Users manage own personal tasks"
  on public.personal_tasks for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());
