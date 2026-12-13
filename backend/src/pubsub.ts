import { createPubSub } from 'graphql-yoga';
import type { Decision, Task, Project, Initiative } from './__generated__/prisma/client.js';

export const pubsub = createPubSub<{
  taskChanged: [Task];
  /** A task was deleted (by the public API's purge). */
  taskDeleted: [{ id: string; workspaceId: string }];
  projectChanged: [Project];
  initiativeChanged: [Initiative];
  decisionChanged: [Decision];
}>();
