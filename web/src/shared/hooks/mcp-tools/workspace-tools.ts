import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod/v4';
import { type McpToolsDeps, runGraphqlTool, toolError } from './helpers.js';

const WORKSPACE_FIELDS = 'id name slug role';
const MEMBER_FIELDS = 'id role user { id name } createdAt';
const INVITATION_FIELDS = 'id email role expiresAt createdAt';
const ROLE_ENUM = z.enum(['OWNER', 'MEMBER']);
const SLUG_RULES =
  '3-64 characters: lowercase letters, numbers and single hyphens, starting and ending with a letter or number.';

export function registerWorkspaceTools(server: McpServer, deps: McpToolsDeps): void {
  // ── create_workspace ──────────────────────────────────────────────────
  server.registerTool(
    'create_workspace',
    {
      description:
        'Create a workspace. You become its owner. A user can belong to at most 10 workspaces.',
      inputSchema: {
        name: z.string().describe('Workspace name'),
        slug: z
          .string()
          .describe(`Workspace URL slug, also the prefix of task display IDs. ${SLUG_RULES}`),
      },
    },
    async ({ name, slug }) =>
      runGraphqlTool(
        deps,
        'create workspace',
        `mutation CreateWorkspace($input: CreateWorkspaceInput!) {
          createWorkspace(input: $input) { ${WORKSPACE_FIELDS} }
        }`,
        { input: { name, slug } },
        'createWorkspace',
      ),
  );

  // ── update_workspace ──────────────────────────────────────────────────
  server.registerTool(
    'update_workspace',
    {
      description:
        "Rename a workspace or change its slug. Owners only. Changing the slug changes every task's display ID prefix (e.g. OLD-12 becomes NEW-12).",
      inputSchema: {
        id: z.string().describe('The workspace ID'),
        name: z.string().optional().describe('New workspace name'),
        slug: z.string().optional().describe(`New workspace slug. ${SLUG_RULES}`),
      },
    },
    async ({ id, name, slug }) => {
      if (name === undefined && slug === undefined) return toolError('Provide name or slug.');
      return runGraphqlTool(
        deps,
        'update workspace',
        `mutation UpdateWorkspace($id: ID!, $input: UpdateWorkspaceInput!) {
          updateWorkspace(id: $id, input: $input) { ${WORKSPACE_FIELDS} }
        }`,
        { id, input: { name, slug } },
        'updateWorkspace',
      );
    },
  );

  // ── delete_workspace ──────────────────────────────────────────────────
  server.registerTool(
    'delete_workspace',
    {
      description:
        'Delete a workspace for every member. Owners only, and not your only workspace. Its initiatives, projects, tasks and labels become unreachable and cannot be restored through the API. Pass the current slug as confirmSlug to prove you mean this workspace.',
      inputSchema: {
        id: z.string().describe('The workspace ID'),
        confirmSlug: z.string().describe("The workspace's current slug, as a safety check"),
      },
    },
    async ({ id, confirmSlug }) =>
      runGraphqlTool(
        deps,
        'delete workspace',
        'mutation DeleteWorkspace($id: ID!, $confirmSlug: String) { deleteWorkspace(id: $id, confirmSlug: $confirmSlug) }',
        { id, confirmSlug },
        'deleteWorkspace',
        () => ({ deleted: true, id, slug: confirmSlug }),
      ),
  );

  // ── invite_workspace_member ───────────────────────────────────────────
  server.registerTool(
    'invite_workspace_member',
    {
      description:
        'Invite someone to a workspace by email. Owners only. The invitation lasts 7 days: an existing Orca user accepts it in Orca (or with respond_to_invitation), and someone without an account joins when they sign up with that email.',
      inputSchema: {
        workspaceId: z.string().describe('The workspace ID'),
        email: z.string().describe('Email address to invite'),
        role: ROLE_ENUM.optional().describe('Role to give them (default MEMBER)'),
      },
    },
    async ({ workspaceId, email, role }) =>
      runGraphqlTool(
        deps,
        'invite member',
        `mutation AddMember($input: AddMemberInput!) {
          addMember(input: $input) {
            __typename
            ... on InvitationCreated { message invitation { ${INVITATION_FIELDS} } }
            ... on MemberAdded { message member { ${MEMBER_FIELDS} } }
          }
        }`,
        { input: { workspaceId, email, role } },
        'addMember',
      ),
  );

  // ── remove_workspace_member ───────────────────────────────────────────
  server.registerTool(
    'remove_workspace_member',
    {
      description:
        "Remove a member from a workspace, or leave it by passing your own user ID. Removing someone else needs owner role. The last owner can't be removed. Tasks assigned to them keep their assignee.",
      inputSchema: {
        workspaceId: z.string().describe('The workspace ID'),
        userId: z.string().describe('The user ID, from list_workspace_members'),
      },
    },
    async ({ workspaceId, userId }) =>
      runGraphqlTool(
        deps,
        'remove member',
        'mutation RemoveMember($workspaceId: ID!, $userId: ID!) { removeMember(workspaceId: $workspaceId, userId: $userId) }',
        { workspaceId, userId },
        'removeMember',
        () => ({ removed: true, workspaceId, userId }),
      ),
  );

  // ── update_workspace_member_role ──────────────────────────────────────
  server.registerTool(
    'update_workspace_member_role',
    {
      description: "Change a member's role. Owners only. The last owner can't be demoted.",
      inputSchema: {
        workspaceId: z.string().describe('The workspace ID'),
        userId: z.string().describe('The user ID, from list_workspace_members'),
        role: ROLE_ENUM.describe('The new role'),
      },
    },
    async ({ workspaceId, userId, role }) =>
      runGraphqlTool(
        deps,
        'update member role',
        `mutation UpdateMemberRole($input: UpdateMemberRoleInput!) {
          updateMemberRole(input: $input) { ${MEMBER_FIELDS} }
        }`,
        { input: { workspaceId, userId, role } },
        'updateMemberRole',
      ),
  );

  // ── list_workspace_invitations ────────────────────────────────────────
  server.registerTool(
    'list_workspace_invitations',
    {
      description:
        "List a workspace's pending invitations. Owners only: other members get an empty list.",
      inputSchema: {
        workspaceSlug: z.string().describe('The workspace slug'),
      },
    },
    async ({ workspaceSlug }) =>
      runGraphqlTool(
        deps,
        'list invitations',
        `query WorkspaceInvitations($slug: String!) {
          workspace(slug: $slug) { invitations { ${INVITATION_FIELDS} invitedBy { id name } } }
        }`,
        { slug: workspaceSlug },
        'workspace',
        (workspace) => (workspace as { invitations: unknown[] }).invitations,
      ),
  );

  // ── cancel_workspace_invitation ───────────────────────────────────────
  server.registerTool(
    'cancel_workspace_invitation',
    {
      description: 'Cancel a pending invitation. Owners only.',
      inputSchema: {
        id: z.string().describe('The invitation ID, from list_workspace_invitations'),
      },
    },
    async ({ id }) =>
      runGraphqlTool(
        deps,
        'cancel invitation',
        'mutation CancelInvitation($id: ID!) { cancelInvitation(id: $id) }',
        { id },
        'cancelInvitation',
        () => ({ cancelled: true, id }),
      ),
  );

  // ── list_my_invitations ───────────────────────────────────────────────
  server.registerTool(
    'list_my_invitations',
    {
      description: 'List pending invitations to workspaces addressed to your email.',
      inputSchema: {},
    },
    async () =>
      runGraphqlTool(
        deps,
        'list invitations',
        `query { pendingInvitations { ${INVITATION_FIELDS} workspace { id name slug } invitedBy { id name } } }`,
        {},
        'pendingInvitations',
      ),
  );

  // ── respond_to_invitation ─────────────────────────────────────────────
  server.registerTool(
    'respond_to_invitation',
    {
      description:
        'Accept or decline an invitation addressed to you. Accepting adds you to the workspace with the invited role.',
      inputSchema: {
        id: z.string().describe('The invitation ID, from list_my_invitations'),
        accept: z.boolean().describe('true to join the workspace, false to decline'),
      },
    },
    async ({ id, accept }) =>
      accept
        ? runGraphqlTool(
            deps,
            'accept invitation',
            `mutation AcceptInvitation($id: ID!) { acceptInvitation(id: $id) { ${WORKSPACE_FIELDS} } }`,
            { id },
            'acceptInvitation',
          )
        : runGraphqlTool(
            deps,
            'decline invitation',
            'mutation DeclineInvitation($id: ID!) { declineInvitation(id: $id) }',
            { id },
            'declineInvitation',
            () => ({ declined: true, id }),
          ),
  );
}
