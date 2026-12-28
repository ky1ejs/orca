import type { CodegenConfig } from '@graphql-codegen/cli';

const config: CodegenConfig = {
  schema: 'src/schema/schema.graphql',
  generates: {
    'src/__generated__/graphql.ts': {
      plugins: ['typescript', 'typescript-resolvers'],
      config: {
        contextType: '../context.js#ServerContext',
        scalars: {
          DateTime: 'Date',
        },
        mappers: {
          Workspace: '../schema/workspace.js#WorkspaceParent as WorkspaceModel',
          Initiative: './prisma/client.js#Initiative as InitiativeModel',
          Project: './prisma/client.js#Project as ProjectModel',
          Task: './prisma/client.js#Task as TaskModel',
          Label: './prisma/client.js#Label as LabelModel',
          PullRequest: './prisma/client.js#PullRequest as PullRequestModel',
          GitHubInstallation: './prisma/client.js#GitHubInstallation as GitHubInstallationModel',
          WorkspaceSettings: './prisma/client.js#WorkspaceSettings as WorkspaceSettingsModel',
          WorkspaceMember: './prisma/client.js#WorkspaceMembership as WorkspaceMembershipModel',
          WorkspaceInvitation: './prisma/client.js#WorkspaceInvitation as WorkspaceInvitationModel',
          AuditEvent: './prisma/client.js#AuditEvent as AuditEventModel',
          ApiKey: './prisma/client.js#ApiKey as ApiKeyModel',
          TaskAttachment: './prisma/client.js#TaskAttachment as TaskAttachmentModel',
          Decision: './prisma/client.js#Decision as DecisionModel',
          DecisionAnswer: './prisma/client.js#DecisionAnswer as DecisionAnswerModel',
          Home: '../schema/home.js#HomeParent',
          Comment: './prisma/client.js#Comment as CommentModel',
          Webhook: './prisma/client.js#OutgoingWebhook as OutgoingWebhookModel',
          ChangeEvent: './prisma/client.js#ChangeEvent as ChangeEventModel',
          WebhookDelivery:
            './prisma/client.js#OutgoingWebhookDelivery as OutgoingWebhookDeliveryModel',
          TaskRelationship:
            '../schema/task-relationship.js#TaskRelationshipParent as TaskRelationshipParent',
        },
        enumValues: {
          WorkspaceRole: './prisma/client.js#WorkspaceRole',
          TaskStatus: './prisma/client.js#TaskStatus',
          PullRequestStatus: './prisma/client.js#PullRequestStatus',
          ReviewStatus: './prisma/client.js#ReviewStatus',
          CheckStatus: './prisma/client.js#CheckStatus',
          AuditEntityType: './prisma/client.js#AuditEntityType',
          AuditAction: './prisma/client.js#AuditAction',
          AuditActorType: './prisma/client.js#AuditActorType',
          TaskRelationshipType: './prisma/client.js#TaskRelationshipType',
          ApiKeyScope: './prisma/client.js#ApiKeyScope',
          DecisionStatus: './prisma/client.js#DecisionStatus',
          DecisionAskerType: './prisma/client.js#DecisionAskerType',
          WebhookEventType: './prisma/client.js#WebhookEventType',
          WebhookDeliveryStatus: './prisma/client.js#WebhookDeliveryStatus',
          AttachmentKind: '../attachments/file-types.js#AttachmentKind',
        },
        useIndexSignature: true,
      },
    },
  },
};

export default config;
