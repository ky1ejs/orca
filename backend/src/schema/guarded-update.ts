import { GraphQLError } from 'graphql';
import { Prisma } from '../__generated__/prisma/client.js';
import { invalidInput } from './errors.js';

/**
 * Helpers for the parts of updateTask and updateProject that agents rely on
 * when several of them write to the same row: appending to a description
 * without rewriting it, and refusing an update made from a stale copy.
 */

const MAX_DESCRIPTION_APPEND_LENGTH = 20_000;
const NEWLINE = '\n';

type Table = 'Task' | 'Project' | 'Decision';

/** Table names can't be query parameters; these are the only ones used. */
const TABLES: Record<Table, Prisma.Sql> = {
  Decision: Prisma.raw('"Decision"'),
  Task: Prisma.raw('"Task"'),
  Project: Prisma.raw('"Project"'),
};

/** The text `descriptionAppend` asks to add, checked, or undefined when there is none. */
export function descriptionAppendText(input: {
  description?: string | null;
  descriptionAppend?: string | null;
}): string | undefined {
  const text = input.descriptionAppend;
  if (text == null) return undefined;
  if (input.description !== undefined) {
    throw invalidInput("description and descriptionAppend can't be given together");
  }
  if (!text.trim()) throw invalidInput("descriptionAppend can't be empty");
  if (text.length > MAX_DESCRIPTION_APPEND_LENGTH) {
    throw invalidInput(
      `descriptionAppend is longer than ${MAX_DESCRIPTION_APPEND_LENGTH} characters`,
    );
  }
  return text;
}

/**
 * Locks the row until the transaction ends, so the changes that follow read
 * and write it without another update landing in between. When `ifUpdatedAt`
 * is given, refuses with CONFLICT unless the row's updatedAt still equals it.
 */
export async function lockForUpdate(
  tx: Prisma.TransactionClient,
  table: Table,
  id: string,
  ifUpdatedAt?: Date | null,
): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ updatedAt: Date }>>`
    SELECT "updatedAt" FROM ${TABLES[table]} WHERE "id" = ${id} FOR UPDATE`;
  if (rows.length === 0) {
    throw new GraphQLError(`${table} not found`, { extensions: { code: 'NOT_FOUND' } });
  }
  const current = rows[0].updatedAt;
  if (ifUpdatedAt && current.getTime() !== ifUpdatedAt.getTime()) {
    throw new GraphQLError(
      `The ${table.toLowerCase()} changed after ${ifUpdatedAt.toISOString()}: it was last updated at ${current.toISOString()}. Read it again, then retry with that ifUpdatedAt.`,
      { extensions: { code: 'CONFLICT', updatedAt: current.toISOString() } },
    );
  }
}

/**
 * Adds `text` to the end of the row's description, on a new line, in one
 * statement, so two appends at once both land. Call it under lockForUpdate.
 */
export async function appendDescription(
  tx: Prisma.TransactionClient,
  table: 'Task' | 'Project',
  id: string,
  text: string,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE ${TABLES[table]}
    SET "description" = CASE
        WHEN coalesce("description", '') = '' THEN ${text}::text
        WHEN right("description", 1) = ${NEWLINE}::text THEN "description" || ${text}::text
        ELSE "description" || ${NEWLINE}::text || ${text}::text
      END,
      "updatedAt" = ${new Date()}
    WHERE "id" = ${id}`;
}
