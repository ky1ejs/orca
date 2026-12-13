# 0013: `channel_binding=require` is met with a verified certificate

- **Date:** 2026-12-13
- **Status:** accepted; supersedes the `channel_binding=require` clause of 0012

## Context

0012 refused `DATABASE_URL`s with `channel_binding=require`, because node-postgres uses channel binding (SCRAM-SHA-256-PLUS) when the server offers it but has no way to refuse a server that doesn't. Neon's connection strings carry `sslmode=require&channel_binding=require` by default, so the production URL was refused and the server exited on every machine after the Prisma 7 deploy on 2026-12-13.

## Decision

`prismaPgArgs()` accepts `channel_binding=require`. It turns channel binding on, as for `prefer`, and makes the connection verify the server's certificate: `sslmode=prefer` and `sslmode=require` become `verify-full`, while `verify-ca` and `verify-full` stay as written. It refuses `channel_binding=require` when the URL has no TLS (`sslmode=disable`, or no `sslmode` on a loopback host) or says `sslaccept=accept_invalid_certs`, since then nothing would stop a man in the middle.

## Reason

`channel_binding=require` asks for protection against a man in the middle who terminates TLS with their own certificate. libpq gives it by failing when the server skips channel binding; node-postgres can't, but a verified certificate gives the same protection, as long as the CA is trusted. Neon's certificates come from a public CA, so its default URL now works unchanged. A server whose certificate isn't publicly trusted fails the startup query with a TLS error, which stops the deploy (0014) rather than connecting unprotected; such a URL needs `sslrootcert`.

## Would reopen it

node-postgres gaining a way to require channel binding, or a database whose certificate can't be verified and that must still use `channel_binding=require`.
