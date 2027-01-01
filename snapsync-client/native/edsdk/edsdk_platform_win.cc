// SnapSync EDSDK native wrapper — Windows platform implementation.
//
// Windows: EDSDK dispatches camera callbacks via the Win32 message loop of
// the thread that called EdsInitializeSDK, so PumpMessages pumps that loop.
// Capture signalling uses a Win32 manual-reset event — the exact mechanism
// the committed Windows-only wrapper used.

#include "edsdk_platform.h"

#include <windows.h>

namespace edsdk {
namespace platform {

void PumpMessages() {
  MSG msg;
  while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }
}

void SleepMs(int ms) { Sleep(ms); }

struct CaptureSignal::Impl {
  HANDLE event = CreateEventW(nullptr, TRUE /*manual reset*/, FALSE, nullptr);
  ~Impl() { if (event) CloseHandle(event); }
};

CaptureSignal::CaptureSignal() : impl_(new Impl()) {}
CaptureSignal::~CaptureSignal() { delete impl_; }

void CaptureSignal::Reset() { ResetEvent(impl_->event); }
void CaptureSignal::Set() { SetEvent(impl_->event); }

bool CaptureSignal::Wait(int timeout_ms) {
  auto start = GetTickCount();
  while (GetTickCount() - start < static_cast<DWORD>(timeout_ms)) {
    if (WaitForSingleObject(impl_->event, 100) != WAIT_TIMEOUT) return true;
    PumpMessages(); // deliver callbacks while waiting
  }
  return false;
}

} // namespace platform
} // namespace edsdk
