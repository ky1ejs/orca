# Agent-loop repository settings

## Repository

- Repository: ky1ejs/orca [inferred from origin]
- Main branch: main [inferred from origin]
- Agent guidance: AGENTS.md [inferred from repository]
- Build and test: scripts/setup <backend|web>; scripts/test <backend|web>; scripts/build <backend|web> [inferred from CI and AGENTS.md]
- Required pull request check: status [inferred from main branch rules]
- Require branches up to date: no [main rules allow non-strict checks]
- Merge method: merge commit [inferred from recent merged pull requests]
- Reverts after main failures: ask Kyle first [default]
- PR media: none yet [inferred from CI artifacts]
- Ask first: adding dependencies, changing public APIs or database schemas, changing GitHub workflows, production deploy commands, and changes to repository secrets, environments, administration settings, or branch protection [AGENTS.md and workflow permissions]

## Tracker

- Tracker: Orca [inferred from project workflow]
- Workspace slug: orca [inferred from the project URL]
- Status mapping: TODO is ready, IN_PROGRESS is in progress, IN_REVIEW is in review, DONE is done, and CANCELLED is cancelled. Use task dependencies to show blocked work.
- Task assignment: use the loop-owned label when the tracker has no agent account [default]
- Resolve workspace, project, label, and decider records by name or slug at intake. Do not store account-specific IDs in this shared repository.

## Merge safeguards

At intake, record whether a merge deploys with `- merging-deploys: yes` or `- merging-deploys: no` in GOAL.md, regardless of merge permission. The harness defaults a missing value to no. Record permission separately with `- may-merge-deploys: yes` only when the human explicitly authorizes deployment-triggering merges. Both settings must be yes for the merge gate to allow such a merge.
- deny: `flyctl[[:space:]]+deploy` [inferred from .github/workflows/deploy-backend.yml]
- deny: `(^|[[:space:]])(bunx|npx)[[:space:]]+wrangler(@[^[:space:]]+)?[[:space:]]+deploy|(^|[[:space:]])wrangler(@[^[:space:]]+)?[[:space:]]+deploy` [inferred from .github/workflows/deploy-web-app.yml]
- gate-workflow: .github/workflows/auto-approve.yml [inferred from workflow behavior]
- gate-workflow: .github/workflows/ci.yml [inferred from the required status check]
- Check required CI and review resolution with the merge gate before each merge. Branch rules currently require `status` but do not require review threads to be resolved or prevent the repository administrator from bypassing rules.

## Verification

- Main checks run on pushes to main. CI includes engineering checks, affected backend and web validation, Docker backend validation, and native x64 checks.
- Backend validation uses scripts/setup backend and scripts/test backend.
- Web validation uses scripts/setup and scripts/test web, plus scripts/build web and browser tests.
- The `status` job is the required aggregate check for pull requests.
- Production backend deployment runs after backend changes reach main. Web deployment runs after relevant web changes reach main when the configured hostname is present.
