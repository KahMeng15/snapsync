// Test: simulate the packaged app environment and verify the compiled
// backend resolves the addon from process.resourcesPath/edsdk-staging.
// Run with x64 node: node scripts/test-packaged-paths.js
'use strict'
const path = require('path')
const fs = require('fs')

// Fake the packaged electron context BEFORE loading the backend.
process.resourcesPath = path.join(__dirname, '..', 'out', 'snapsync Booth-win32-x64', 'resources')
const electronPath = path.join(process.resourcesPath, 'app.asar')

// Minimal electron stub for the compiled module.
const Module = require('module')
const origLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return { app: { getPath: () => path.join(require('os').homedir(), 'AppData', 'Roaming', 'snapsync Booth') } }
  }
  return origLoad.apply(this, arguments)
}

// Extract the compiled backend from the packaged asar.
const asar = require('@electron/asar')
const src = asar.extractFile(electronPath, 'dist/main/edsdk/edsdkCamera.js')

// The compiled module references ../native/... candidates that don't exist in
// the packaged layout — that's fine, candidates are tried in order and the
// resourcesPath candidate wins. Load it with a __dirname matching the asar.
const tmpFile = path.join(require('os').tmpdir(), 'edsdkCamera-asar-test.js')
fs.writeFileSync(tmpFile, src)

const mod = { exports: {} }
// __dirname inside the packaged app is <asar>/dist/main/edsdk —
// the candidate builder walks up two levels from there, which in the real
// packaged layout is the resources dir; our fake mirrors that.
const fakeAsarDir = path.join(process.resourcesPath, 'app.asar', 'dist', 'main', 'edsdk')
new Function('module', 'exports', 'require', '__dirname', String(src))(
  mod, mod.exports, require, fakeAsarDir,
)

const EdsdkCamera = mod.exports.default || mod.exports.EdsdkCamera
console.log('exports:', Object.keys(mod.exports))
console.log('available:', typeof EdsdkCamera.available === 'function' ? EdsdkCamera.available() : 'n/a')

// Also verify the DLLs are staged next to the addon.
const staging = path.join(process.resourcesPath, 'edsdk-staging')
console.log('staging contents:', fs.readdirSync(staging))

// Smoke: load the addon the way the backend would, including DLL preload.
const winLoadLibrary = path.join(staging, 'EDSDK.dll')
const addon = require(path.join(staging, 'edsdk.node'))
console.log('addon exports:', Object.keys(addon))
console.log('loadLibrary via staging:', addon.loadLibrary(winLoadLibrary))
process.exit(0)
