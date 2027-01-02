// What all tools share: input types, results and the answers to errors.
import { z } from 'zod';
import { ApiError, describeError } from '../api/errors.js';

/** A refusal whose message is meant for the client. */
export class ToolError extends Error {}

export const refuse = (message) => { throw new ToolError(message); };

// Also the answer for what the policies hide, so that it does not confirm that it exists
export const noTask = () => refuse('Task not found or no right to change it.');
export const noProject = () => refuse('Project not found or no right to change it.');

// Any id Postgres accepts as uuid, also those of imported data
export const id = z.guid();
export const title = z.string().trim().min(1).max(500);
export const date = z.iso.date().refine((value) => value >= '1970-01-01' && value <= '2999-12-31', 'Year out of range')
  .describe('Calendar date YYYY-MM-DD');
export const limit = z.int().min(1).max(200).default(100);
export const offset = z.int().min(0).max(1_000_000).default(0);
export const newTodos = z.array(z.strictObject({ title, due_date: date.nullable().optional() })).max(100);
export const todoChanges = z.array(z.strictObject({
  id: z.string().min(1).max(100),
  title: title.optional(),
  status: z.enum(['open', 'in_progress', 'done']).optional(),
  due_date: date.nullable().optional(),
})).max(100);

const READ = { readOnlyHint: true, openWorldHint: false };
export const CREATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
// Overwrites values, and added Todos add up when a call is repeated
export const UPDATE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };

const text = (value) => ({ content: [{ type: 'text', text: value }] });

const failure = (name, error, log) => {
  if (error instanceof ToolError || error instanceof ApiError) return error.message;
  if (error.code === '42501') return 'You have no permission to do this.';
  const { status } = describeError(error);
  // Refusals are answers, not failures
  if (status < 500) return 'The database refused the request as invalid or conflicting.';
  log(`[mcp] ${name} ${error.code ?? ''}:`, error);
  return 'Something went wrong on the server. Please try again later.';
};

/**
 * Registers tools for one request. `work` gets `{ query, claims, args }` inside
 * one transaction as the user, so that the row level security policies decide.
 */
export const createRegistrar = ({ server, database, claims, log }) => {
  const add = (name, { input, annotations, description }, work) => {
    const readOnly = annotations.readOnlyHint;
    server.registerTool(name, { description, inputSchema: z.strictObject(input), annotations }, async (args) => {
      try {
        const result = await database.run({ claims, readOnly }, (query) => work({ query, claims, args }));
        return text(JSON.stringify(result));
      } catch (error) {
        return { ...text(failure(name, error, log)), isError: true };
      }
    });
  };
  return {
    read: (name, config, work) => add(name, { ...config, annotations: READ }, work),
    write: add,
  };
};
