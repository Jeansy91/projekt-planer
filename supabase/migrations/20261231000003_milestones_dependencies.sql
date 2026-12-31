-- Milestones and finish-to-start dependencies of tasks

alter table public.tasks
  add column milestone boolean not null default false,
  add column depends_on jsonb not null default '[]'::jsonb check (jsonb_typeof(depends_on) = 'array');
