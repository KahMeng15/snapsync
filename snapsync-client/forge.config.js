const { execSync } = require('child_process')
const path = require('path')
const fs = require('fs')

const gphoto2WinPath = path.join(__dirname, 'vendor', 'gphoto2-win')

// Canon EDSDK native addon — built only on machines where the user-supplied
// SDK exists (native/edsdk/sdk/, gitignored). The addon statically links
// EDSDK.lib and needs EDSDK.dll + EdsImage.dll next to it at runtime.
// NOTE: the built addon and the DLLs are runtime artifacts derived from the
// SDK — they are NOT committed and must never be redistributed with the
// installer unless Canon's license terms are honored. The staging step only
// includes them when the developer built them locally, for local/private
// deployments. See docs/EDSDK-SETUP.md.
const EDSDK_FILES = ['edsdk.node', 'EDSDK.dll', 'EdsImage.dll']
const edsdkBuildDir = path.join(__dirname, 'native', 'edsdk', 'build', 'Release')
const edsdkStagingDir = path.join(__dirname, 'edsdk-staging') // outside dist/ — must NOT enter the asar

function stageEdsdk() {
  if (!fs.existsSync(path.join(edsdkBuildDir, 'edsdk.node'))) {
    console.log('[forge] EDSDK addon not built — packaging gphoto2-only build')
    return false
  }
  fs.mkdirSync(edsdkStagingDir, { recursive: true })
  for (const f of EDSDK_FILES) {
    const src = path.join(edsdkBuildDir, f)
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(edsdkStagingDir, f))
      console.log(`[forge] staged EDSDK artifact: ${f}`)
    } else {
      console.warn(`[forge] EDSDK artifact missing (non-fatal): ${f}`)
    }
  }
  return true
}

const hasEdsdk = stageEdsdk()
const extraResource = [
  ...(fs.existsSync(gphoto2WinPath) ? ['./vendor/gphoto2-win'] : []),
  ...(hasEdsdk ? ['./dist/edsdk-staging'] : []),
]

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
    // Keep build artifacts, SDK remnants, and the staging dir out of the asar.
    ignore: [
      /^\/native\/edsdk\/sdk($|\/)/,        // Canon SDK — never packaged
      /^\/native\/edsdk\/build($|\/)/,      // built addon — staged separately
      /^\/edsdk-staging($|\/)/,             // staging — ships via extraResource
      /^\/out($|\/)/,
      /^\/dist\/edsdk-staging($|\/)/,       // legacy staging location
      /^\/scripts($|\/)/,
    ],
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
    packageAfterCopy: async (_config, _buildPath, _electronVersion, platform, arch) => {
      // The Canon EDSDK DLL set is x64-only. On Windows-on-ARM dev machines
      // electron-forge would default to arm64 and produce a package whose
      // camera support silently fails to load (WinError 193). Pin x64 here.
      if (platform === 'win32' && arch !== 'x64') {
        throw new Error(
          `[forge] refusing to package Windows ${arch}: the Canon EDSDK DLLs are x64-only. ` +
          'Run `npm run make` / `npm run package` (they pass --arch=x64), or explicitly ' +
          '`electron-forge package --arch=x64`.'
        )
      }
    },
  },
}
