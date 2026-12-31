// Sharing, profiles, personal tasks, settings and push subscriptions.
import { ApiError } from './errors.js';
import { checkList, checkObject, insert, list, one, returned, update, upsert } from './sql.js';

const PERSONAL = ['id', 'title', 'due_date', 'done', 'todos'];
const MAX_IDS = 10_000;

// A function of our migrations; it checks the rights itself
const call = (query, name, values) => query(`select public.${name}(${values.map((_, i) => `$${i + 1}`)}) as result`, values);

export const userRoutes = (route) => {
  route.read('/memberships', ({ userId }) => ({ query }) =>
    list(query, 'select project_id, role from public.project_members where user_id = $1', [userId]));

  route.read('/projects/:id/membership', ({ params, userId }) => async ({ query }) => await one(query,
    'select role from public.project_members where project_id = $1 and user_id = $2', [params.id, userId]) ?? 'null');

  route.read('/projects/:id/members', ({ params }) => ({ query }) => list(query, `select m.user_id, m.role,
    (select json_build_object('email', p.email, 'display_name', p.display_name, 'avatar_url', p.avatar_url)
      from public.profiles p where p.id = m.user_id) as profiles
    from public.project_members m where m.project_id = $1`, [params.id]));

  route.write('post', '/projects/:id/invitations', ({ body, params }) => {
    const { email, role = 'editor' } = checkObject(body, ['email', 'role']);
    // As text, so that the answer passes unchanged
    return async ({ query }) => (await query('select public.invite_member($1, $2, $3)::text as body', [params.id, email, role]))[0].body;
  });
  route.write('patch', '/projects/:id/members/:userId', ({ body, params }) => {
    const { role } = checkObject(body, ['role']);
    return async ({ query }) => { await call(query, 'update_member_role', [params.id, params.userId, role]); };
  });
  route.write('delete', '/projects/:id/members/:userId', ({ params }) => async ({ query }) => {
    await query('delete from public.project_members where project_id = $1 and user_id = $2', [params.id, params.userId]);
  });
  route.write('post', '/projects/:id/owner', ({ body, params }) => {
    const { user_id: newOwner } = checkObject(body, ['user_id']);
    return async ({ query }) => { await call(query, 'transfer_ownership', [params.id, newOwner]); };
  });

  route.read('/projects/:id/pending-invites', ({ params }) => ({ query }) =>
    list(query, 'select * from public.pending_invites where project_id = $1', [params.id]));
  route.write('patch', '/pending-invites/:id', ({ body, params }) => {
    const statement = update('pending_invites', checkObject(body, ['role']), params.id);
    return async ({ query }) => { if (statement) await query(...statement); };
  });
  route.write('delete', '/pending-invites/:id', ({ params }) => async ({ query }) => {
    await query('delete from public.pending_invites where id = $1', [params.id]);
  });
  // Turns the invitations of the signed-in address into memberships
  route.write('post', '/invitations/resolve', ({ body }) => {
    const { user_id: userId, email } = checkObject(body, ['user_id', 'email']);
    return async ({ query }) => { await call(query, 'resolve_pending_invites', [userId, email]); };
  });

  route.read('/profiles', ({ search }) => {
    const ids = checkList((search.ids ?? '').split(',').filter(Boolean), MAX_IDS);
    return ({ query }) =>
      list(query, 'select id, display_name, email from public.profiles where id = any($1::uuid[])', [ids]);
  });
  route.read('/profiles/:id', ({ params }) => async ({ query }) =>
    await one(query, 'select * from public.profiles where id = $1', [params.id]) ?? 'null');
  route.write('post', '/profiles', ({ body, userId, email }) => {
    // Who the profile is for comes from the token; an id or email sent along is not used
    const row = { ...checkObject(body, ['id', 'email', 'display_name']), id: userId, email };
    const [sql, values] = insert('profiles', row);
    return async ({ query }) => (await returned(query, `${sql} returning *`, values)).slice(1, -1);
  });
  route.write('patch', '/profiles/:id', ({ body, params }) => {
    const statement = update('profiles', checkObject(body, ['display_name']), params.id);
    if (!statement) throw new ApiError(400, 'invalid_body', 'Nothing to change');
    return async ({ query }) => {
      const rows = await returned(query, `${statement[0]} returning t.*`, statement[1]);
      if (rows === '[]') throw new ApiError(404, 'not_found', 'No such profile');
      return rows.slice(1, -1);
    };
  });

  route.read('/settings', ({ userId }) => async ({ query }) =>
    await one(query, 'select * from public.user_settings where user_id = $1', [userId]) ?? 'null');
  route.write('put', '/settings', ({ body, userId }) => {
    const statement = upsert('user_settings', { ...checkObject(body, ['density']), user_id: userId }, 'user_id');
    return async ({ query }) => { await query(...statement); };
  });

  route.read('/personal-tasks', () => ({ query }) =>
    list(query, 'select id, title, due_date, done, todos from public.personal_tasks order by id'));
  route.write('post', '/personal-tasks', ({ body }) => {
    const [sql, values] = insert('personal_tasks', checkObject(body, PERSONAL));
    return ({ query }) => returned(query, `${sql} returning id`, values);
  });
  route.write('patch', '/personal-tasks/:id', ({ body, params }) => {
    const statement = update('personal_tasks', checkObject(body, ['todos', 'due_date', 'done']), params.id);
    if (!statement) throw new ApiError(400, 'invalid_body', 'Nothing to change');
    return ({ query }) => returned(query, `${statement[0]} returning t.id`, statement[1]);
  });
  route.write('delete', '/personal-tasks/:id', ({ params }) => ({ query }) =>
    returned(query, 'delete from public.personal_tasks where id = $1 returning id', [params.id]));

  route.write('post', '/push-subscriptions', ({ body }) => {
    const { endpoint, p256dh, auth, time_zone: timeZone, language } =
      checkObject(body, ['endpoint', 'p256dh', 'auth', 'time_zone', 'language']);
    return async ({ query }) => {
      await call(query, 'save_push_subscription', [endpoint, p256dh, auth, timeZone, language]);
    };
  });
  // The endpoint is a secret URL: it travels in the body, not in the address
  route.write('post', '/push-subscriptions/delete', ({ body }) => {
    const { endpoint } = checkObject(body, ['endpoint']);
    return async ({ query }) => {
      await query('delete from public.push_subscriptions where endpoint = $1', [endpoint]);
    };
  });
};
