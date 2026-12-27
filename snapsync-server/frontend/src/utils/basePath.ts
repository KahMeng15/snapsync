// Runtime base path, injected by the server into index.html as
// window.__env__.VITE_BASE_PATH (from OPERATOR_BASE_PATH in .env).
// Falls back to the build-time Vite base so local dev still works.
function normalize(p: string | undefined): string {
  if (!p || p === '.' || p === './') return ''
  return ('/' + p).replace(/\/+/g, '/').replace(/\/+$/, '')
}

export const basePath: string = normalize(
  (window as any).__env__?.VITE_BASE_PATH ?? import.meta.env.BASE_URL ?? ''
)

// Public base URL of the guest share page, injected by the server as
// window.__env__.VITE_SHARE_BASE_URL (from SHARE_BASE_URL in .env).
// Fallback: strip the trailing /operator segment off the operator URL and append /share,
// so https://host/apps/snapsync/operator -> https://host/apps/snapsync/share.
export function getShareBaseUrl(): string {
  const injected = (window as any).__env__?.VITE_SHARE_BASE_URL
  if (injected) return injected.replace(/\/+$/, '')
  const op = basePath
  const stripped = op.replace(/\/operator(\/|$)/i, '/').replace(/\/+$/, '')
  return `${window.location.origin}${stripped}/share`
}
