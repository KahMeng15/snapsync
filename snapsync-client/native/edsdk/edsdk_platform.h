// SnapSync EDSDK native wrapper — platform abstraction layer.
//
// Each OS implements this interface in its own translation unit
// (edsdk_platform_win.cc / edsdk_platform_mac.cc) so the shared wrapper
// contains no #ifdefs. This file is our own code; it contains no Canon
// SDK material.

#ifndef SNAPSYNC_EDSDK_PLATFORM_H
#define SNAPSYNC_EDSDK_PLATFORM_H

namespace edsdk {
namespace platform {

// Deliver pending EDSDK/camera events on the SDK thread. Windows: pumps the
// Win32 message loop of the thread that called EdsInitializeSDK (EDSDK
// dispatches callbacks through it). macOS: EDSDK requires explicit polling
// via EdsGetEvent().
void PumpMessages();

// Blocking sleep on the SDK thread.
void SleepMs(int ms);

// Capture-completion signalling. The object-event handler calls Set() when
// the camera requests an image transfer; CaptureTask Reset()s before firing
// the shutter and Wait()s for the event, pumping events while it waits.
// Semantics mirror a Win32 manual-reset event (a Set() before Wait() is not
// lost), but Wait() must keep pumping on every platform.
class CaptureSignal {
public:
  CaptureSignal();
  ~CaptureSignal();
  CaptureSignal(const CaptureSignal&) = delete;
  CaptureSignal& operator=(const CaptureSignal&) = delete;

  void Reset();
  void Set();
  // Returns true when Set() has been observed. Pumps events while waiting.
  bool Wait(int timeout_ms);

private:
  struct Impl;
  Impl* impl_;
};

} // namespace platform
} // namespace edsdk

#endif // SNAPSYNC_EDSDK_PLATFORM_H
