import type { Client } from 'urql';
import {
  TaskByDisplayIdDocument,
  type TaskByDisplayIdQuery,
} from '../graphql/__generated__/generated.js';
import { graphQLErrorMessage } from './graphql-error.js';

type FoundTask = NonNullable<TaskByDisplayIdQuery['taskByDisplayId']>;

/** Finds a task by the display ID a person typed, e.g. "cut-12". */
export async function lookupTaskByDisplayId(
  client: Client,
  typed: string,
  workspaceId: string,
): Promise<{ task: FoundTask } | { error: string }> {
  const displayId = typed.trim().toUpperCase();
  const result = await client
    .query(TaskByDisplayIdDocument, { displayId, workspaceId })
    .toPromise();
  if (result.error) return { error: graphQLErrorMessage(result.error) };
  const task = result.data?.taskByDisplayId;
  return task ? { task } : { error: `Task "${displayId}" not found in this workspace` };
}
