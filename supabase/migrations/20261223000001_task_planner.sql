-- Task planner: todos, explicit due date and done flag per task

alter table public.tasks
  add column todos jsonb not null default '[]'::jsonb check (jsonb_typeof(todos) = 'array'),
  add column due_date date,
  add column done boolean not null default false;
