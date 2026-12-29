// Dev launcher: forces x64 for @electron/rebuild so native modules
// (better-sqlite3, edsdk) build against the x64 Electron binary.
// Required on Windows-on-ARM dev machines: forge start would otherwise
// default to arm64, which can't load the x64-only EDSDK DLLs and which the
// installed VS BuildTools can't target (MSB8020 v143/ARM64).
'use strict'
const { spawn } = require('child_process')
const path = require('path')

const proc = spawn('npx', ['electron-forge', 'start'], {
  cwd: path.join(__dirname, '..'),
  stdio: 'inherit',
  shell: true,
  env: {
    ...process.env,
    npm_config_arch: 'x64', // read by @electron/rebuild + electron download
  },
})
proc.on('exit', (code) => process.exit(code ?? 0))
