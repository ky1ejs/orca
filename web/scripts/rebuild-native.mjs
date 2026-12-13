#!/usr/bin/env node
// Builds node-pty for Electron's Node ABI and the architecture being packaged.
//
// better-sqlite3 needs no build: from v13 it is a Node-API module and ships a
// prebuilt binary for every platform it supports in its prebuilds/ folder,
// which loads in Node and Electron alike and is picked by the running
// process's architecture.

import { execSync } from 'node:child_process';
import { readFileSync, existsSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(__dirname, '..');

const electronPkg = JSON.parse(
  readFileSync(resolve(webRoot, 'node_modules/electron/package.json'), 'utf-8'),
);
const electronVersion = electronPkg.version;
// The release builds the x64 app on an arm64 runner, so it names the target
// architecture; otherwise build for this machine.
const arch = process.env.ORCA_NATIVE_ARCH || process.arch;

// better-sqlite3 loads a binary compiled into its build/ folder ahead of its
// prebuilt one. Nothing here compiles it, so one there is stale or built for
// the wrong architecture: remove it so the prebuilt binary is used.
rmSync(resolve(webRoot, 'node_modules/better-sqlite3/build'), { recursive: true, force: true });

const nodePtyDir = resolve(webRoot, 'node_modules/node-pty');
if (!existsSync(nodePtyDir)) {
  console.log('Skipping node-pty (not installed).');
  process.exit(0);
}

// `bun install` may have compiled node-pty for this machine. When building for
// another architecture, remove that output so no host binary is packaged.
if (arch !== process.arch) {
  rmSync(resolve(nodePtyDir, 'build'), { recursive: true, force: true });
}

console.log(`Rebuilding node-pty for Electron ${electronVersion} (${arch})...`);
try {
  execSync(
    `npx node-gyp@12 rebuild --target=${electronVersion} --arch=${arch} --dist-url=https://electronjs.org/headers`,
    { cwd: nodePtyDir, stdio: 'inherit' },
  );
  console.log('node-pty rebuild complete.');
} catch (e) {
  // Check if prebuilds exist as a last resort
  const prebuildDir = resolve(nodePtyDir, 'prebuilds', `${process.platform}-${arch}`);
  if (existsSync(prebuildDir)) {
    console.warn(
      `WARNING: node-gyp rebuild failed for node-pty, but prebuilds exist at ${prebuildDir}. Continuing with prebuilds (may not work with Electron).`,
    );
  } else {
    throw e;
  }
}
