// SQL helpers. Table and column names come from the code, never from a request;
// values travel as one JSON parameter that Postgres converts to the column
// types. Answers are built as JSON by Postgres, in the format of PostgREST.
import { ApiError } from './errors.js';

const invalid = (message) => new ApiError(400, 'invalid_body', message);

export const checkObject = (value, allowed) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid('Expected an object');
  const unknown = Object.keys(value).find((key) => !allowed.includes(key));
  if (unknown !== undefined) throw invalid(`Unknown field: ${unknown.slice(0, 50)}`);
  return value;
};

export const checkList = (value, max) => {
  if (!Array.isArray(value)) throw invalid('Expected a list');
  if (value.length > max) throw new ApiError(413, 'too_large', 'Too many rows');
  return value;
};

export const checkRows = (value, allowed, max) => checkList(value, max).map((row) => checkObject(row, allowed));

/** A list of rows as JSON text. */
export const list = async (query, sql, values) =>
  (await query(`select coalesce(json_agg(r), '[]')::text as body from (${sql}) r`, values))[0].body;

/** One row as JSON text, or null. */
export const one = async (query, sql, values) =>
  (await query(`select row_to_json(r)::text as body from (${sql}) r`, values))[0]?.body ?? null;

/** The rows a write returns, as JSON text. */
export const returned = async (query, sql, values) =>
  (await query(`with r as (${sql}) select coalesce(json_agg(r), '[]')::text as body from r`, values))[0].body;

// Only the fields that were sent, so that the others keep their default or value
const fields = (rows) => [...new Set(rows.flatMap(Object.keys))];

const insertInto = (table, columns, source) => `insert into public.${table} (${columns.join(', ')})
  select ${columns.join(', ')} from ${source}(null::public.${table}, $1::json)`;

/** `[sql, values]` for one row or a list of rows. */
export const insert = (table, rows) => [
  insertInto(table, fields([rows].flat()), Array.isArray(rows) ? 'json_populate_recordset' : 'json_populate_record'),
  [JSON.stringify(rows)],
];

export const upsert = (table, rows, key = 'id') => {
  const [sql, values] = insert(table, rows);
  const set = fields([rows].flat()).map((column) => `${column} = excluded.${column}`).join(', ');
  return [`${sql} on conflict (${key}) do update set ${set}`, values];
};

/** Changes one row by id. Without any change there is no statement. */
export const update = (table, changes, id) => {
  const columns = Object.keys(changes);
  if (!columns.length) return null;
  return [
    `update public.${table} t set ${columns.map((column) => `${column} = r.${column}`).join(', ')}
      from json_populate_record(null::public.${table}, $1::json) r where t.id = $2`,
    [JSON.stringify(changes), id],
  ];
};
