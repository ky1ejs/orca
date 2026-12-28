import { attachmentResolvers } from './attachments.js';
import { createSchema } from 'graphql-yoga';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ServerContext } from '../context.js';
import type { Resolvers } from '../__generated__/graphql.js';
import { authResolvers } from './auth.js';
import { initiativeResolvers } from './initiative.js';
import { membershipResolvers } from './membership.js';
import { projectResolvers } from './project.js';
import { homeResolvers } from './home.js';
import { labelResolvers } from './label.js';
import { DateTimeScalar } from './scalars.js';
import { taskResolvers } from './task.js';
import { workspaceResolvers } from './workspace.js';
import { pullRequestFieldResolvers, pullRequestMutationResolvers } from './pull-request.js';
import { workspaceSettingsResolvers } from './workspace-settings.js';
import { githubInstallationResolvers } from './github-installation.js';
import { auditEventResolvers } from './audit-event.js';
import { apiKeyResolvers } from './api-key.js';
import { taskAttachmentResolvers } from './task-attachment.js';
import { notificationSettingsResolvers } from './notification-settings.js';
import { taskGraphQueryResolvers } from './task-graph.js';
import { decisionResolvers } from './decision.js';
import { commentResolvers } from './comment.js';
import { webhookResolvers } from './webhook.js';
import { changeFeedResolvers } from './change-feed.js';
import {
  taskRelationshipFieldResolvers,
  taskRelationshipMutationResolvers,
  taskRelationshipQueryResolvers,
  taskRelationshipTypeResolvers,
} from './task-relationship.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const typeDefs = readFileSync(resolve(__dirname, 'schema.graphql'), 'utf-8');

// Merge resolvers
const resolvers: Resolvers = {
  DateTime: DateTimeScalar,
  Query: {
    ...authResolvers.Query,
    ...homeResolvers.Query,
    ...workspaceResolvers.Query,
    ...initiativeResolvers.Query,
    ...projectResolvers.Query,
    ...taskResolvers.Query,
    ...labelResolvers.Query,
    ...githubInstallationResolvers.Query,
    ...membershipResolvers.Query,
    ...auditEventResolvers.Query,
    ...taskRelationshipQueryResolvers,
    ...taskGraphQueryResolvers,
    ...apiKeyResolvers.Query,
    ...taskAttachmentResolvers.Query,
    ...attachmentResolvers.Query,
    ...notificationSettingsResolvers.Query,
    ...decisionResolvers.Query,
    ...webhookResolvers.Query,
    ...changeFeedResolvers.Query,
  },
  Mutation: {
    ...authResolvers.Mutation,
    ...homeResolvers.Mutation,
    ...workspaceResolvers.Mutation,
    ...initiativeResolvers.Mutation,
    ...projectResolvers.Mutation,
    ...taskResolvers.Mutation,
    ...attachmentResolvers.Mutation,
    ...labelResolvers.Mutation,
    ...membershipResolvers.Mutation,
    ...workspaceSettingsResolvers.Mutation,
    ...githubInstallationResolvers.Mutation,
    ...pullRequestMutationResolvers,
    ...taskRelationshipMutationResolvers,
    ...apiKeyResolvers.Mutation,
    ...notificationSettingsResolvers.Mutation,
    ...decisionResolvers.Mutation,
    ...commentResolvers.Mutation,
    ...webhookResolvers.Mutation,
  },
  Subscription: {
    ...initiativeResolvers.Subscription,
    ...projectResolvers.Subscription,
    ...taskResolvers.Subscription,
    ...decisionResolvers.Subscription,
  },
  Workspace: workspaceResolvers.Workspace,
  Initiative: {
    ...initiativeResolvers.Initiative,
    ...auditEventResolvers.Initiative,
  },
  Project: {
    ...projectResolvers.Project,
    ...auditEventResolvers.Project,
    ...commentResolvers.Project,
  },
  Task: {
    ...taskResolvers.Task,
    ...pullRequestFieldResolvers,
    ...taskRelationshipFieldResolvers,
    ...auditEventResolvers.Task,
    ...taskAttachmentResolvers.Task,
    ...decisionResolvers.Task,
    ...commentResolvers.Task,
  },
  Decision: { ...decisionResolvers.Decision, ...commentResolvers.Decision },
  DecisionAnswer: decisionResolvers.DecisionAnswer,
  Comment: commentResolvers.Comment,
  Webhook: webhookResolvers.Webhook,
  ChangeEvent: changeFeedResolvers.ChangeEvent,
  TaskRelationship: taskRelationshipTypeResolvers,
  AuditEvent: auditEventResolvers.AuditEvent,
  ApiKey: apiKeyResolvers.ApiKey,
  TaskAttachment: taskAttachmentResolvers.TaskAttachment,
  AuditActor: {
    __resolveType: (obj) => {
      if ('label' in obj) return 'SystemActor';
      return 'User';
    },
  },
  AddMemberResult: {
    __resolveType: (obj) => {
      if ('member' in obj) return 'MemberAdded';
      if ('invitation' in obj) return 'InvitationCreated';
      return null;
    },
  },
};

export const schema = createSchema<ServerContext>({
  typeDefs,
  resolvers,
});
