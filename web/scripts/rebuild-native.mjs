#!/usr/bin/env node
// Rebuilds native modules (better-sqlite3, node-pty) for Electron's Node ABI.

import { execSync } from 'node:child_process';
import { readFileSync, existsSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(__dirname, '..');
const prebuildInstall = resolve(webRoot, 'node_modules/.bin/prebuild-install');

const electronPkg = JSON.parse(
  readFileSync(resolve(webRoot, 'node_modules/electron/package.json'), 'utf-8'),
);
const electronVersion = electronPkg.version;
// The release builds the x64 app on an arm64 runner, so it names the target
// architecture; otherwise build for this machine.
const arch = process.env.ORCA_NATIVE_ARCH || process.arch;

const modules = [
  { name: 'better-sqlite3', dir: resolve(webRoot, 'node_modules/better-sqlite3') },
  { name: 'node-pty', dir: resolve(webRoot, 'node_modules/node-pty') },
];

for (const mod of modules) {
  if (!existsSync(mod.dir)) {
    console.log(`Skipping ${mod.name} (not installed).`);
    continue;
  }

  // `bun install` compiled the module for this machine. When building for
  // another architecture, remove that output so no host binary is packaged:
  // prebuild-install replaces only the main .node file and leaves the rest
  // (better-sqlite3's test_extension.node) built for the host.
  if (arch !== process.arch) {
    rmSync(resolve(mod.dir, 'build'), { recursive: true, force: true });
  }

  console.log(`Rebuilding ${mod.name} for Electron ${electronVersion} (${arch})...`);
  try {
    execSync(`"${prebuildInstall}" --runtime electron --target ${electronVersion} --arch ${arch}`, {
      cwd: mod.dir,
      stdio: 'inherit',
    });
    console.log(`${mod.name} rebuild complete.`);
  } catch {
    console.log(`prebuild-install failed for ${mod.name}, falling back to node-gyp...`);
    try {
      execSync(
        `npx node-gyp@12 rebuild --target=${electronVersion} --arch=${arch} --dist-url=https://electronjs.org/headers`,
        { cwd: mod.dir, stdio: 'inherit' },
      );
      console.log(`${mod.name} rebuild complete.`);
    } catch (e) {
      // Check if prebuilds exist as a last resort
      const prebuildDir = resolve(mod.dir, 'prebuilds', `${process.platform}-${arch}`);
      if (existsSync(prebuildDir)) {
        console.warn(
          `WARNING: node-gyp rebuild also failed for ${mod.name}, but prebuilds exist at ${prebuildDir}. Continuing with prebuilds (may not work with Electron).`,
        );
      } else {
        throw e;
      }
    }
  }
}
