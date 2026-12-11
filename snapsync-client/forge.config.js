const { execSync } = require('child_process')
const path = require('path')
const fs = require('fs')

const gphoto2WinPath = path.join(__dirname, 'vendor', 'gphoto2-win')
const extraResource = fs.existsSync(gphoto2WinPath) ? ['./vendor/gphoto2-win'] : []

module.exports = {
  packagerConfig: {
    name: 'snapsync Booth',
    executableName: 'snapsync-booth',
    asar: true,
    icon: './assets/icons/icon',
    appBundleId: 'com.snapsync.booth',
    osxSign: {},
    osxNotarize: undefined,
    extraResource,
  },
  makers: [
    {
      name: '@electron-forge/maker-dmg',
      config: {},
    },
    {
      name: '@electron-forge/maker-squirrel',
      config: {
        name: 'snapsync-booth',
        iconUrl: 'https://raw.githubusercontent.com/snapsync/booth/main/assets/icons/icon.ico',
        setupIcon: './assets/icons/icon.ico',
      },
    },
    {
      name: '@electron-forge/maker-zip',
      platforms: ['darwin', 'linux'],
    },
    {
      name: '@electron-forge/maker-deb',
      config: {
        options: {
          icon: './assets/icons/icon.png',
        },
      },
    },
  ],
  plugins: [
    {
      name: '@electron-forge/plugin-auto-unpack-natives',
      config: {},
    },
  ],
  hooks: {
    prePackage: async () => {
      execSync('npx tsc', { cwd: __dirname, stdio: 'inherit' })
      execSync('npx esbuild src/renderer/app.ts --bundle --outfile=dist/renderer/app.js --platform=browser --format=iife --global-name=BoothApp', { cwd: __dirname, stdio: 'inherit' })
    },
  },
}
