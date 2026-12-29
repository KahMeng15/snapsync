// Pre-load a DLL by absolute path (Windows). Used to resolve dependent DLLs
// (EDSDK.dll, EdsImage.dll) that ship next to the edsdk.node addon but are
// outside the default loader search path.
//
// Implemented through the edsdk addon itself, which exports `loadLibrary`
// alongside `submit` — a one-line LoadLibraryW wrapper.
module.exports = function winLoadLibrary(absoluteDllPath) {
  const path = require('path')
  // The addon lives in the same directory as the DLLs in packaged builds;
  // in dev builds resolve it from the project tree.
  const candidates = [
    path.join(path.dirname(absoluteDllPath), 'edsdk.node'),
    path.resolve(__dirname, '..', '..', '..', 'native', 'edsdk', 'build', 'Release', 'edsdk.node'),
  ]
  let addon = null
  const fs = require('fs')
  for (const c of candidates) {
    if (fs.existsSync(c)) { addon = require(c); break }
  }
  if (!addon || typeof addon.loadLibrary !== 'function') {
    // No addon or older addon without loadLibrary — caller falls back to
    // default PATH-based resolution.
    return false
  }
  return addon.loadLibrary(String(absoluteDllPath))
}
