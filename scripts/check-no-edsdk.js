#!/usr/bin/env node
/**
 * Guard: prevent Canon EDSDK material from entering the repository.
 *
 * Canon's EDSDK license forbids redistribution, so no SDK headers, libraries,
 * DLLs, frameworks, docs, or license text may ever be committed. This script
 * scans the files about to be committed (pre-commit) or the whole tracked tree
 * (CI, --all) and hard-fails if anything looks like EDSDK material.
 *
 * Usage:
 *   node scripts/check-no-edsdk.js        # scan staged files (pre-commit)
 *   node scripts/check-no-edsdk.js --all  # scan every tracked file (CI)
 */
'use strict'

const { execSync } = require('child_process')
const path = require('path')

// Filenames / patterns that must never appear as tracked files.
const FILE_PATTERNS = [
  /(^|\/)EDSDK\.h$/i,
  /(^|\/)EDSDKTypes\.h$/i,
  /(^|\/)EDSDKErrors\.h$/i,
  /(^|\/)EDSDK(?:_)?(?:\d[\d.]*\.[^.]+)?\.lib$/i,
  /(^|\/)EDSDK(?:_)?(?:\d[\d.]*\.[^.]+)?\.dll$/i,
  /(^|\/)EDSDK\.framework\//i,
  /(^|\/)libEDSDK.*\.dylib$/i,
  /(^|\/)EdsImage\.dll$/i,
  /(^|\/)edcsdk/i, // older Canon SDK naming
]

// Text signatures that indicate SDK content inside an otherwise innocuous file.
// Matched case-sensitively against files under a size cap.
const CONTENT_SIGNATURES = [
  /Copyright\s*(?:\(c\)|©)?\s*CANON INC\./,
  /EOS\s*Digital\s*SDK/,
  /EdsInitializeSDK/,
  /EDSDK\s*License\s*Agreement/i,
]

const MAX_SCAN_BYTES = 2 * 1024 * 1024

// First-party paths whose content legitimately discusses the EDSDK (docs,
// wrapper code, this guard). Content signatures are skipped for these — the
// files are ours, reviewed in the open, and contain no SDK material.
// FILENAME rules still apply to them without exemption.
const FIRST_PARTY_CONTENT_EXEMPT = [
  /^docs\/EDSDK-SETUP\.md$/,
  /^scripts\/check-no-edsdk\.js$/,
  /^snapsync-client\/native\/edsdk\/(?!sdk\/)/, // our wrapper code, never the SDK dir
]

function listFiles() {
  const all = process.argv.includes('--all')
  if (all) {
    return execSync('git ls-files', { encoding: 'utf8' })
      .split('\n')
      .filter(Boolean)
  }
  // Staged files (added/copied/renamed); deleted files have no content to check.
  const out = execSync('git diff --cached --name-only --diff-filter=ACMR', {
    encoding: 'utf8',
  })
  return out.split('\n').filter(Boolean)
}

function isTextCandidate(buf) {
  if (buf.length > MAX_SCAN_BYTES) return false
  if (buf.includes(0)) return false // binary — filename rules already cover it
  return true
}

function main() {
  const files = listFiles()
  const offenders = []

  for (const f of files) {
    const norm = f.replace(/\\/g, '/')
    const contentExempt = FIRST_PARTY_CONTENT_EXEMPT.some((re) => re.test(norm))
    let hitFile = FILE_PATTERNS.some((re) => re.test(norm))
    let hitContent = false

    if (!hitFile && !contentExempt) {
      try {
        const buf = execSync(`git show ":${norm.replace(/'/g, `'\\''`)}"`, {
          maxBuffer: 16 * 1024 * 1024,
        })
        if (isTextCandidate(buf)) {
          const text = buf.toString('utf8')
          hitContent = CONTENT_SIGNATURES.some((re) => re.test(text))
        }
      } catch {
        // missing from index — skip
      }
    }
    if (hitFile || hitContent) offenders.push({ file: f, hitFile, hitContent })
  }

  if (offenders.length === 0) {
    if (process.env.EDSDK_GUARD_VERBOSE) {
      console.log('[edsdk-guard] clean — no SDK material detected')
    }
    process.exit(0)
  }

  console.error(
    '\n[edsdk-guard] COMMIT BLOCKED — Canon EDSDK material detected.\n' +
      'Canon prohibits redistribution of the EDSDK. These files must NOT be committed:\n'
  )
  for (const o of offenders) {
    console.error(
      `  ${o.file}  (${o.hitFile ? 'SDK filename' : 'SDK content signature'})`
    )
  }
  console.error(
    '\nFix: remove the file(s) from the commit, e.g.\n' +
      '  git rm --cached <file>\n' +
      'and rely on .gitignore (sdk/ lives under snapsync-client/native/edsdk/sdk/).\n' +
      'If you believe this is a false positive, adjust the signatures in\n' +
      'scripts/check-no-edsdk.js — but never weaken the filename rules.\n'
  )
  process.exit(1)
}

main()
