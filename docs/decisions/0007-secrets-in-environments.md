# 0007: Deploy and signing secrets live in environments restricted to main

- **Date:** 2026-12-12
- **Status:** accepted

## Context

The release workflow holds the macOS signing certificate and Apple credentials, and the deploy workflows hold the Fly.io and Cloudflare tokens. As repository secrets, any workflow job on any branch can read them, including a job a pull request adds.

## Decision

Workflows get a read-only `GITHUB_TOKEN` by default (`permissions: contents: read`); a job that needs more asks for it itself. The release build job runs in the `release` environment and the deploy jobs in `production`. Both environments are to allow only `main` and hold the secrets, not the repository's secrets. GitHub creates each environment, unprotected, the first time a job uses it; until the owner restricts it and moves the secrets in, the jobs still read the repository secrets.

## Reason

A key that can sign or deploy should be usable only by code that has been reviewed and merged. Environments restricted to `main` enforce that in GitHub, not in workflow logic a pull request could change.

## Would reopen it

Releases or deploys from branches other than `main`, such as a beta channel.
