/**
 * Install the native binding for a CROSS-target before packaging for it.
 *
 * `@napi-rs/canvas` ships its Skia binary as one optionalDependency per
 * platform, and npm installs only the one matching the HOST. So a Windows or
 * macOS package built on Linux gets `skia.linux-x64-gnu.node` and no other —
 * and nothing complains. The app still builds, still installs, still converts;
 * it just returns ZERO images from every PDF, silently, because that is the
 * one thing Skia is used for.
 *
 * This was shipped: the Windows installer built on 2026-09-07 produced a
 * 166 KB markdown file from the handbook where the Linux build produced 2.8 MB
 * with 13 images. Nothing in the build log hinted at it.
 *
 *   node scripts/native-for-target.mjs win32-x64-msvc
 *
 * Wired to `prebuild:win`, `prebuild:mac` and `prebuild:linux`, so no
 * `npm run build:<platform>` can forget — and since installing one target's
 * binding can remove another, every platform checks its own, in any order. Building each
 * platform on its own CI runner would make this unnecessary — that is the real
 * fix, and this is the guard until it exists.
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const given = process.argv[2]
if (!given) {
  console.error('usage: node scripts/native-for-target.mjs <napi-target-triple>')
  process.exit(2)
}
// The prebuild:<platform> scripts name the x64 triple. A build for arm64 sets
// DOCCONV_TARGET_ARCH=arm64 (build-linux.sh and build-windows.ps1 do, on an
// Arm machine) and gets the arm64 one: without it an Arm build installed the
// x64 binding, which may displace the machine's own.
const arch = process.env.DOCCONV_TARGET_ARCH
const target = arch ? given.replace(/-(x64|arm64)(?=-|$)/, `-${arch}`) : given

const { version } = require('@napi-rs/canvas/package.json')
const pkg = `@napi-rs/canvas-${target}`
const dir = new URL(`../node_modules/${pkg}/`, import.meta.url)

if (existsSync(dir)) {
  console.log(`${pkg}@${version} already present`)
  process.exit(0)
}

// --force is required, not optional: npm refuses a package whose `os`/`cpu`
// does not match the host, which is exactly the case we are creating on
// purpose. --no-save keeps it out of package.json and the lockfile, because it
// is a build input for one target, not a dependency of the app.
console.log(`installing ${pkg}@${version} for the ${target} package…`)
// npm is npm.cmd on Windows, which Node starts only through a shell.
const win = process.platform === 'win32'
execFileSync(win ? 'npm.cmd' : 'npm', ['install', '--no-save', '--force', `${pkg}@${version}`], { stdio: 'inherit', shell: win })
