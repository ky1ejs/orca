import { createPubSub } from 'graphql-yoga';
import type {
  Comment,
  Decision,
  Task,
  Project,
  Initiative,
} from './__generated__/prisma/client.js';

/** What each topic carries. writeChanges (changes.ts) publishes them. */
export type ChangeTopics = {
  taskChanged: [Task];
  /** A task was deleted (by the public API's purge), and the project it was in. */
  taskDeleted: [{ id: string; workspaceId: string; projectId: string | null }];
  projectChanged: [Project];
  initiativeChanged: [Initiative];
  decisionChanged: [Decision];
  /** A comment was added. Its subject's changed event is published too. */
  commentAdded: [Comment];
};

export const pubsub = createPubSub<ChangeTopics>();
