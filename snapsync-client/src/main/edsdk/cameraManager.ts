// Camera backend selection: EDSDK when available (built addon + SDK present),
// otherwise gphoto2. Both satisfy the same call surface used by ipc.ts —
// the gphoto2 DslrManager is the reference implementation.
//
// The proxy forwards every property access to the active backend, so callers
// keep using the DslrManager API unchanged.
import { DslrManager } from '../gphoto2'
import { EdsdkCamera } from './edsdkCamera'

export type CameraBackend = 'edsdk' | 'gphoto2'

let activeBackend: CameraBackend = 'gphoto2'
let edsdkCamera: EdsdkCamera | null = null

export function getActiveBackend(): CameraBackend {
  return activeBackend
}

export function getEdsdkCamera(): EdsdkCamera | null {
  return edsdkCamera
}

/**
 * Pick the camera backend at startup. EDSDK wins when the native addon was
 * built (i.e. this machine has the user-supplied SDK); gphoto2 is the
 * universal fallback so the app still runs on machines without the SDK.
 */
export function createCameraManager(): DslrManager | EdsdkCamera {
  const available = EdsdkCamera.available()
  if (available) {
    edsdkCamera = new EdsdkCamera()
    activeBackend = 'edsdk'
    console.log('[cameraManager] backend: EDSDK (Canon native)')
    return edsdkCamera as unknown as DslrManager
  }
  activeBackend = 'gphoto2'
  console.log('[cameraManager] backend: gphoto2 (EDSDK addon not built — docs/EDSDK-SETUP.md)')
  return new DslrManager()
}
