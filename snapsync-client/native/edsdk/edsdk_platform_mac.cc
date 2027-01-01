// SnapSync EDSDK native wrapper — macOS platform implementation.
//
// macOS quirks (verified on EDSDK 13.21.10 with an EOS 80D over USB):
//  - EDSDK delivers events only when the host polls EdsGetEvent(); there is
//    no message loop. Never call EdsGetEvent() after EdsTerminateSDK — it
//    blocks indefinitely (the wrapper guards with g_state.initialized).
//  - EdsTerminateSDK deadlocks off the main thread, and camera enumeration
//    finds zero cameras off the main thread — enforced by Task::
//    RunOnMainThread() in edsdk_wrapper.h, not here.
//
// Capture signalling uses a condition_variable polled with pumping, since
// EdsGetEvent() must be called repeatedly for the callback to arrive.

#include "edsdk_platform.h"

#include <chrono>
#include <condition_variable>
#include <mutex>
#include <unistd.h>

#include <EDSDK.h>

namespace edsdk {
namespace platform {

void PumpMessages() { EdsGetEvent(); }

void SleepMs(int ms) { usleep(ms * 1000); }

struct CaptureSignal::Impl {
  std::mutex mutex;
  std::condition_variable cv;
  bool set = false;
};

CaptureSignal::CaptureSignal() : impl_(new Impl()) {}
CaptureSignal::~CaptureSignal() { delete impl_; }

void CaptureSignal::Reset() {
  std::lock_guard<std::mutex> lock(impl_->mutex);
  impl_->set = false;
}

void CaptureSignal::Set() {
  std::lock_guard<std::mutex> lock(impl_->mutex);
  impl_->set = true;
  impl_->cv.notify_all();
}

bool CaptureSignal::Wait(int timeout_ms) {
  auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeout_ms);
  while (true) {
    PumpMessages(); // EdsGetEvent() — the object-event handler calls Set()
    {
      std::lock_guard<std::mutex> lock(impl_->mutex);
      if (impl_->set) return true;
    }
    if (std::chrono::steady_clock::now() >= deadline) return false;
    SleepMs(50);
  }
}

} // namespace platform
} // namespace edsdk
