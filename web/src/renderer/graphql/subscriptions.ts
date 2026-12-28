export const InitiativeChangedDocument = /* GraphQL */ `
  subscription InitiativeChanged($workspaceId: ID!) {
    initiativeChanged(workspaceId: $workspaceId) {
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

export const ProjectChangedDocument = /* GraphQL */ `
  subscription ProjectChanged($workspaceId: ID!) {
    projectChanged(workspaceId: $workspaceId) {
      id
      name
      description
      defaultDirectory
      workspaceId
      initiativeId
      tasks {
        id
        displayId
        title
        status
      }
      doneWhen {
        text
        met
      }
      completedAt
      archivedAt
      createdAt
      updatedAt
    }
  }
`;

export const TaskDeletedDocument = /* GraphQL */ `
  subscription TaskDeleted($workspaceId: ID!) {
    taskDeleted(workspaceId: $workspaceId)
  }
`;

export const TaskChangedDocument = /* GraphQL */ `
  subscription TaskChanged($workspaceId: ID!) {
    taskChanged(workspaceId: $workspaceId) {
      id
      attachments {
        id
        filename
        mimeType
        kind
        byteSize
      }
      displayId
      title
      description
      status
      finishedAt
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
      pullRequestsChangedAt
      pullRequestCount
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
      archivedAt
      createdAt
      updatedAt
    }
  }
`;

export const DecisionChangedDocument = /* GraphQL */ `
  subscription DecisionChanged($workspaceId: ID!) {
    decisionChanged(workspaceId: $workspaceId) {
      ...DecisionDetail
    }
  }
`;

export const MyDecisionChangedDocument = /* GraphQL */ `
  subscription MyDecisionChanged {
    myDecisionChanged {
      decision {
        ...DecisionDetail
      }
    }
  }
`;
