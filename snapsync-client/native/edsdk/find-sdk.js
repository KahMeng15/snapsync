#!/usr/bin/env node
/**
 * Locates the local Canon EDSDK copy for the native build (binding.gyp
 * invokes this to compute include_dirs / library paths).
 *
 * The EDSDK is NOT in the repository — Canon's license forbids redistribution.
 * Download it from Canon's developer portal and extract it to ./sdk/ (see
 * docs/EDSDK-SETUP.md). This script never copies or outputs SDK contents; it
 * only resolves paths on the machine that has the SDK.
 */
'use strict'
const fs = require('fs')
const path = require('path')

const mode = process.argv[2] || 'include' // "include" | "lib" | "check"

const CANDIDATE_HEADERS = [
  'sdk/Windows/EDSDK_64/Header',
  'sdk/Windows/EDSDK/Header',
  'sdk/Macintosh/EDSDK/Header',
  'sdk/Macintosh/EDSDK/Framework/Header',
]
const CANDIDATE_LIBS = [
  'sdk/Windows/EDSDK_64/Library/EDSDK.lib',
  'sdk/Windows/EDSDK/Library/EDSDK.lib',
]
const CANDIDATE_FRAMEWORKS = [
  'sdk/Macintosh/EDSDK/Framework',
  'sdk/Macintosh/EDSDK/Framework/EDSDK.framework/Versions/A',
]

function findExisting(candidates) {
  for (const c of candidates) {
    if (fs.existsSync(path.join(__dirname, c))) return c
  }
  return null
}

const FAIL_MSG = `
============================================================
 ERROR: Canon EDSDK not found.
============================================================
 SnapSync's Canon support needs the Canon EDSDK, which cannot
 be distributed with this repository (Canon license).

 1. Download EDSDK from Canon's developer portal:
    https://developercommunity.usa.canon.com
 2. Extract it so this path exists:
    snapsync-client/native/edsdk/sdk/Windows/EDSDK_64/Header/EDSDK.h
    (the 32-bit or macOS layout also works — see docs/EDSDK-SETUP.md)
 3. Re-run the build.

 NEVER commit the sdk/ directory — it is gitignored, and a
 pre-commit + CI guard (scripts/check-no-edsdk.js) will block
 any commit containing SDK material.
============================================================
`

const headerDir = findExisting(CANDIDATE_HEADERS)
const libFile = findExisting(CANDIDATE_LIBS)

if (mode === 'check') {
  if (!headerDir) {
    process.stderr.write(FAIL_MSG)
    process.exit(1)
  }
  console.log(`EDSDK found: ${headerDir}`)
  process.exit(0)
}

if (mode === 'lib') {
  if (!libFile) {
    process.stderr.write(FAIL_MSG)
    process.exit(1)
  }
  process.stdout.write(path.resolve(__dirname, path.dirname(libFile)))
  process.exit(0)
}

if (mode === 'framework') {
  const fw = findExisting(CANDIDATE_FRAMEWORKS)
  if (!fw) {
    process.stderr.write(FAIL_MSG)
    process.exit(1)
  }
  process.stdout.write(path.resolve(__dirname, fw))
  process.exit(0)
}

// include
if (!headerDir) {
  process.stderr.write(FAIL_MSG)
  process.exit(1)
}
process.stdout.write(path.resolve(__dirname, headerDir))
