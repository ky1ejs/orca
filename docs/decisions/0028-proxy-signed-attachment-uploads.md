# 0028: Proxy signed attachment uploads through the API

- **Date:** 2026-12-27
- **Status:** accepted

## Context

Orca gave clients upload links on the shared Tigris origin. Agents using an
outbound allowlist had to permit that entire origin to upload an attachment.

## Decision

Issue signed upload links on the Orca API origin for every storage backend. The
API validates each ticket and writes the bytes to the same private staging key
that finalization already reads.

## Reason

Agents can allow outbound requests to an Orca-owned domain without allowing
access to a storage origin shared by unrelated tenants. Released desktop apps
already allow connections to their API origin.

## Consequences

The bytes pass through the API server, which takes on the corresponding
bandwidth and buffering. Upload limits and finalization checks still apply.
Outstanding storage links continue to work until they expire. Keep the bucket
CORS rule during that window.

Revisit this if the API can no longer support the bandwidth or buffering at
Orca’s current upload limits.
