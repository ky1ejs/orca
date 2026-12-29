export const MeQueryDocument = /* GraphQL */ `
  query Me {
    me {
      id
      email
      name
    }
  }
`;

export const WorkspacesQueryDocument = /* GraphQL */ `
  query Workspaces {
    workspaces {
      id
      name
      slug
      role
      createdAt
      updatedAt
    }
  }
`;

export const ProjectsOverviewQueryDocument = /* GraphQL */ `
  query ProjectsOverview {
    me {
      id
    }
    workspaces {
      id
      name
      slug
      initiatives {
        id
        name
      }
      projects {
        id
        name
        updatedAt
        completedAt
        doneWhen {
          met
        }
        blockingDecisions {
          ...ProjectAttentionDecision
        }
        tasks {
          id
          status
          updatedAt
          pullRequestsChangedAt
          blockingDecisions {
            ...ProjectAttentionDecision
          }
        }
      }
    }
  }
`;

export const ProjectAttentionDecisionFragmentDocument = /* GraphQL */ `
  fragment ProjectAttentionDecision on Decision {
    id
    status
    decider {
      id
    }
  }
`;

export const WorkspaceQueryDocument = /* GraphQL */ `
  query Workspace($slug: String!) {
    workspace(slug: $slug) {
      id
      name
      slug
      role
      initiatives {
        id
        name
        description
        projects {
          id
          name
          description
          defaultDirectory
          initiativeId
          tasks {
            id
            displayId
            title
            status
            isBlocked
            priority
            assignee {
              id
              name
            }
            labels {
              id
              name
              color
            }
            pullRequestCount
            pullRequests {
              id
              number
              status
              draft
              checkStatus
              createdAt
            }
          }
          completedAt
          archivedAt
          createdAt
          updatedAt
        }
        archivedAt
        createdAt
        updatedAt
      }
      projects {
        id
        name
        description
        defaultDirectory
        initiativeId
        tasks {
          id
          displayId
          title
          status
          isBlocked
          priority
          assignee {
            id
            name
          }
          labels {
            id
            name
            color
          }
          pullRequestCount
          pullRequests {
            id
            number
            status
            draft
            checkStatus
            createdAt
          }
        }
        completedAt
        archivedAt
        createdAt
        updatedAt
      }
      tasks(unassociatedOnly: true) {
        id
        displayId
        title
        status
        isBlocked
        priority
        assignee {
          id
          name
        }
        labels {
          id
          name
          color
        }
        pullRequestCount
        pullRequests {
          id
          number
          status
          draft
          checkStatus
          createdAt
        }
      }
      createdAt
      updatedAt
    }
  }
`;

export const WorkspaceMembersQueryDocument = /* GraphQL */ `
  query WorkspaceMembers($slug: String!) {
    workspace(slug: $slug) {
      id
      name
      role
      members {
        id
        user {
          id
          name
          email
        }
        role
        createdAt
      }
      invitations {
        id
        email
        role
        invitedBy {
          id
          name
        }
        expiresAt
        createdAt
      }
    }
  }
`;

export const PendingInvitationsQueryDocument = /* GraphQL */ `
  query PendingInvitations {
    pendingInvitations {
      id
      email
      role
      workspace {
        id
        name
        slug
      }
      invitedBy {
        id
        name
      }
      expiresAt
      createdAt
    }
  }
`;

export const InitiativeQueryDocument = /* GraphQL */ `
  query Initiative($id: ID!) {
    initiative(id: $id) {
      id
      name
      description
      workspaceId
      projects {
        id
        name
        description
        defaultDirectory
        initiativeId
        tasks {
          id
          displayId
          title
          status
          priority
          assignee {
            id
            name
          }
          labels {
            id
            name
            color
          }
          pullRequestCount
          createdAt
          updatedAt
        }
        completedAt
        archivedAt
        createdAt
        updatedAt
      }
      archivedAt
      createdAt
      updatedAt
    }
  }
`;

export const ProjectQueryDocument = /* GraphQL */ `
  query Project($id: ID!) {
    project(id: $id) {
      doneWhen {
        text
        met
      }
      attachments {
        id
        filename
        mimeType
        kind
        byteSize
        reference
      }
      id
      name
      description
      defaultDirectory
      workspaceId
      initiativeId
      initiative {
        id
        name
      }
      tasks {
        id
        displayId
        title
        status
        isBlocked
        priority
        assignee {
          id
          name
        }
        labels {
          id
          name
          color
        }
        pullRequestCount
        createdAt
        updatedAt
      }
      completedAt
      archivedAt
      createdAt
      updatedAt
    }
  }
`;

export const TaskQueryDocument = /* GraphQL */ `
  query Task($id: ID!) {
    task(id: $id) {
      id
      displayId
      title
      description
      isExternal
      attachments {
        id
        filename
        mimeType
        kind
        byteSize
      }
      status
      isBlocked
      priority
      projectId
      project {
        id
        name
        defaultDirectory
      }
      assignee {
        id
        name
        email
      }
      labels {
        id
        name
        color
      }
      pullRequests {
        id
        number
        title
        url
        status
        reviewStatus
        checkStatus
        repository
        headBranch
        author
        draft
        createdAt
        updatedAt
      }
      relationships {
        id
        type
        displayType
        relatedTask {
          id
          displayId
          title
          status
          isBlocked
          archivedAt
        }
        createdAt
      }
      parentId
      parent {
        id
        displayId
        title
        status
        isBlocked
      }
      subTasks {
        id
        displayId
        title
        status
        isBlocked
        parentId
      }
      blockingDecisions {
        activeBlockedTaskCount
        id
        displayId
        question
        ...DecisionMetadata
        updatedAt
        status
        options {
          key
          title
        }
        recommendedOption
        decider {
          id
          name
        }
        blockedTasks {
          id
        }
      }
      archivedAt
      createdAt
      updatedAt
      pullRequestsChangedAt
    }
  }
`;

export const TaskGraphQueryDocument = /* GraphQL */ `
  query TaskGraph($taskId: ID!, $depth: Int!) {
    taskGraph(taskId: $taskId, depth: $depth) {
      rootTaskId
      truncated
      nodes {
        id
        displayId
        title
        status
        isBlocked
        priority
        archivedAt
      }
      edges {
        id
        kind
        sourceTaskId
        targetTaskId
      }
    }
  }
`;

export const TaskByDisplayIdQueryDocument = /* GraphQL */ `
  query TaskByDisplayId($displayId: String!, $workspaceId: ID!) {
    taskByDisplayId(displayId: $displayId, workspaceId: $workspaceId) {
      id
      displayId
      title
      status
      parentId
      projectId
      project {
        id
        name
      }
    }
  }
`;

export const WorkspaceIntegrationsQueryDocument = /* GraphQL */ `
  query WorkspaceIntegrations($slug: String!) {
    workspace(slug: $slug) {
      id
      role
      githubInstallation {
        id
        installationId
        accountLogin
        accountType
        repositories
        observedRepositories
        createdAt
      }
      settings {
        id
        autoCloseOnMerge
        autoInReviewOnPrOpen
        autoCleanupWorktree
      }
    }
  }
`;

export const GitHubAppInstallUrlQueryDocument = /* GraphQL */ `
  query GitHubAppInstallUrl($workspaceId: ID!) {
    githubAppInstallUrl(workspaceId: $workspaceId)
  }
`;

export const GitHubOAuthUrlQueryDocument = /* GraphQL */ `
  query GitHubOAuthUrl($workspaceId: ID!) {
    githubOAuthUrl(workspaceId: $workspaceId)
  }
`;

export const ActivityConnectionFragmentDocument = /* GraphQL */ `
  fragment ActivityConnection on AuditEventConnection {
    edges {
      node {
        id
        action
        actorType
        actor {
          ... on User {
            id
            name
          }
          ... on SystemActor {
            label
          }
        }
        changes {
          field
          oldValue
          newValue
        }
        createdAt
      }
      cursor
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
`;

export const TaskActivityQueryDocument = /* GraphQL */ `
  query TaskActivity($taskId: ID!, $first: Int, $after: String) {
    task(id: $taskId) {
      id
      pullRequests {
        id
        number
        title
        url
        status
        updatedAt
      }
      activity(first: $first, after: $after) {
        ...ActivityConnection
      }
    }
  }
`;

export const ProjectActivityQueryDocument = /* GraphQL */ `
  query ProjectActivity($projectId: ID!, $first: Int, $after: String) {
    project(id: $projectId) {
      id
      activity(first: $first, after: $after) {
        ...ActivityConnection
      }
    }
  }
`;

export const InitiativeActivityQueryDocument = /* GraphQL */ `
  query InitiativeActivity($initiativeId: ID!, $first: Int, $after: String) {
    initiative(id: $initiativeId) {
      id
      activity(first: $first, after: $after) {
        ...ActivityConnection
      }
    }
  }
`;

export const LabelsQueryDocument = /* GraphQL */ `
  query Labels($workspaceId: ID!) {
    labels(workspaceId: $workspaceId) {
      id
      name
      color
      workspaceId
      createdAt
      updatedAt
    }
  }
`;

export const ApiKeysQueryDocument = /* GraphQL */ `
  query ApiKeys($workspaceId: ID!) {
    apiKeys(workspaceId: $workspaceId) {
      id
      name
      displayHint
      scopes
      revokedAt
      createdAt
      createdBy {
        id
        name
      }
    }
  }
`;

export const NotificationSettingsQueryDocument = /* GraphQL */ `
  query NotificationSettings {
    me {
      id
      email
    }
    notificationSettings {
      notifyByEmail
      emailAvailable
    }
  }
`;

export const DecisionMetadataFragmentDocument = /* GraphQL */ `
  fragment DecisionMetadata on Decision {
    title
    kind
  }
`;

export const DecisionSummaryFragmentDocument = /* GraphQL */ `
  fragment DecisionSummary on Decision {
    ...DecisionBasics
    ...DecisionMetadata
  }
`;

export const DecisionBasicsFragmentDocument = /* GraphQL */ `
  fragment DecisionBasics on Decision {
    id
    displayId
    question
    status
    workspace {
      id
      name
      slug
    }
    askedBy {
      type
      name
    }
    decider {
      id
      name
    }
    blockedTasks {
      id
    }
    answeredAt
    createdAt
  }
`;

export const MyDecisionsQueryDocument = /* GraphQL */ `
  query MyDecisions($status: DecisionStatus) {
    myDecisions(status: $status, first: 200) {
      ...DecisionSummary
      updatedAt
    }
  }
`;

export const WorkspaceDecisionsQueryDocument = /* GraphQL */ `
  query WorkspaceDecisions($workspaceId: ID!, $status: DecisionStatus, $first: Int) {
    decisions(workspaceId: $workspaceId, status: $status, first: $first) {
      ...DecisionSummary
    }
  }
`;

export const DecisionQueueQueryDocument = /* GraphQL */ `
  query DecisionQueue {
    home(includeFullDecisionQueue: true) {
      needsYou {
        items {
          blockedTaskCount
          decision {
            id
            displayId
            ...DecisionMetadata
            status
            updatedAt
            createdAt
            workspace {
              id
              name
            }
            askedBy {
              type
              name
            }
          }
        }
      }
    }
  }
`;

export const DecisionEditsQueryDocument = /* GraphQL */ `
  query DecisionEdits($id: ID!) {
    decision(id: $id) {
      id
      askerChangedFieldsSinceReopen
    }
  }
`;

export const DecisionDetailFragmentDocument = /* GraphQL */ `
  fragment DecisionDetail on Decision {
    ...DecisionBasics
    number
    attachments {
      id
      filename
      mimeType
      kind
      byteSize
    }
    background
    options {
      key
      title
      consequence
    }
    recommendedOption
    recommendationReason
    askedBy {
      type
      name
      user {
        id
        name
      }
    }
    chosenOption
    answer
    noneOfTheOptions
    answeredBy {
      id
      name
    }
    acknowledgedAt
    acknowledgedBy {
      id
      name
    }
    earlierAnswers {
      attachments {
        id
        filename
        mimeType
        kind
        byteSize
      }
      id
      chosenOption
      chosenOptionTitle
      answer
      noneOfTheOptions
      answeredBy {
        id
        name
      }
      answeredAt
      reopenedBy {
        id
        name
      }
      reopenedAt
    }
    blockedTasks {
      id
      displayId
      title
      status
      isBlocked
    }
    updatedAt
  }
`;

export const DecisionQueryDocument = /* GraphQL */ `
  query Decision($id: ID!) {
    decision(id: $id) {
      ...DecisionDetail
      ...DecisionMetadata
    }
  }
`;

export const CommentFieldsFragmentDocument = /* GraphQL */ `
  fragment CommentFields on Comment {
    attachments {
      id
      filename
      mimeType
      kind
      byteSize
    }
    id
    body
    headline
    authorLabel
    createdAt
    author {
      id
      name
    }
  }
`;

export const TaskCommentsDocument = /* GraphQL */ `
  query TaskComments($id: ID!, $first: Int!) {
    task(id: $id) {
      id
      comments(first: $first) {
        ...CommentFields
      }
    }
  }
`;

export const ProjectCommentsDocument = /* GraphQL */ `
  query ProjectComments($id: ID!, $first: Int!) {
    project(id: $id) {
      id
      comments(first: $first) {
        ...CommentFields
      }
    }
  }
`;

export const DecisionCommentsDocument = /* GraphQL */ `
  query DecisionComments($id: ID!, $first: Int!) {
    decision(id: $id) {
      id
      comments(first: $first) {
        ...CommentFields
      }
    }
  }
`;

export const PrepareAttachmentUploadMutationDocument = /* GraphQL */ `
  mutation PrepareAttachmentUpload(
    $targetType: String!
    $targetId: ID!
    $filename: String!
    $mimeType: String
    $byteSize: Int!
  ) {
    prepareAttachmentUpload(
      targetType: $targetType
      targetId: $targetId
      filename: $filename
      mimeType: $mimeType
      byteSize: $byteSize
    ) {
      uploadId
      uploadUrl
      requiredHeaders {
        contentType
      }
    }
  }
`;

export const FinalizeAttachmentUploadMutationDocument = /* GraphQL */ `
  mutation FinalizeAttachmentUpload($uploadId: ID!) {
    finalizeAttachmentUpload(uploadId: $uploadId) {
      id
    }
  }
`;

export const DeleteAttachmentMutationDocument = /* GraphQL */ `
  mutation DeleteAttachment($id: ID!) {
    deleteAttachment(id: $id)
  }
`;

// Keep optional relationship fields separate from existing page and write documents
// so the app can load during an independent backend rollout.
export const ProjectDecisionLinksQueryDocument = /* GraphQL */ `
  query ProjectDecisionLinks($id: ID!) {
    project(id: $id) {
      id
      blockingDecisions {
        id
        displayId
        question
        ...DecisionMetadata
        status
        decider {
          id
          name
        }
        blockedProjects {
          id
        }
      }
    }
  }
`;

export const DecisionProjectLinksQueryDocument = /* GraphQL */ `
  query DecisionProjectLinks($id: ID!) {
    decision(id: $id) {
      id
      blockedProjects {
        id
        name
      }
    }
  }
`;

export const ProjectGoalDecisionFragment = /* GraphQL */ `
  fragment ProjectGoalDecision on Decision {
    id
    displayId
    question
    title
    background
    recommendationReason
    recommendedOption
    options {
      key
      title
    }
    decider {
      id
    }
    status
    updatedAt
    activeBlockedTaskCount
  }
`;

export const ProjectGoalQueryDocument = /* GraphQL */ `
  query ProjectGoal($id: ID!) {
    project(id: $id) {
      id
      blockingDecisions {
        ...ProjectGoalDecision
      }
      tasks {
        id
        finishedAt
        metadata {
          key
          value
        }
        blockingDecisions {
          ...ProjectGoalDecision
        }
        relationships {
          id
          displayType
          relatedTask {
            id
            displayId
            status
            archivedAt
          }
        }
        pullRequests {
          id
          number
          url
          status
          draft
        }
      }
    }
  }
`;

export const HomeNeedCountQueryDocument = /* GraphQL */ `
  query HomeNeedCount {
    home(limit: 1) {
      needsYou {
        totalCount
      }
    }
  }
`;

export const QuickCreateProjectsQueryDocument = /* GraphQL */ `
  query QuickCreateProjects($slug: String!) {
    workspace(slug: $slug) {
      id
      projects {
        id
        name
      }
    }
  }
`;

export const HomeOverviewDocument = /* GraphQL */ `
  query HomeOverview($workspaceId: ID, $limit: Int!) {
    home(workspaceId: $workspaceId, limit: $limit) {
      asOf
      visitToken
      waitingTotal
      needsYou {
        totalCount
      }
      decisions {
        totalCount
        items {
          ...HomeDecisionRow
        }
      }
      actions {
        totalCount
        items {
          ...HomeDecisionRow
        }
      }
      moving {
        items {
          projectId
          workspaceId
          name
          doneCount
          taskCount
          latestTask {
            displayId
            title
            status
          }
        }
      }
      goneQuiet {
        items {
          id
          workspaceId
          kind
          title
          quietForSeconds
          doneCount
          taskCount
          displayId
          status
        }
      }
      sinceLastVisit {
        totalCount
        items {
          id
          workspaceId
          kind
          title
          completedAt
          number
          url
        }
      }
    }
  }

  fragment HomeDecisionRow on HomeDecision {
    blockedTaskCount
    decision {
      id
      displayId
      ...DecisionMetadata
      status
      updatedAt
      createdAt
      recommendationReason
      recommendedOption
      options {
        key
        title
      }
      workspace {
        id
        slug
        name
      }
    }
  }
`;

export const HomeCompletionPageDocument = /* GraphQL */ `
  query HomeCompletionPage($workspaceId: ID, $after: String) {
    homeCompletionPage(workspaceId: $workspaceId, after: $after) {
      nextCursor
      visitToken
      items {
        id
        workspaceId
        kind
        title
        completedAt
        number
        url
      }
    }
  }
`;
