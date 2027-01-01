// SnapSync EDSDK native wrapper — minimal N-API addon around Canon EDSDK.
//
// This file is our own code; it contains no Canon SDK material. The Canon
// EDSDK headers/libs live in ./sdk/ (gitignored — never commit or redistribute).
//
// Architecture notes (from verified hardware testing on EOS 80D):
//  - EDSDK on Windows dispatches camera callbacks via the Win32 message loop
//    of the thread that called EdsInitializeSDK. This addon therefore runs a
//    dedicated SDK thread that owns: initialize, session, message pump, and
//    all camera calls. Node requests are marshalled onto that thread and each
//    resolves a promise on the JS thread via a ThreadSafeFunction.
//  - Never call EdsGetPropertyDesc (access-violates on 80D); value tables are
//    hardcoded in the TypeScript backend instead.

#ifndef SNAPSYNC_EDSDK_WRAPPER_H
#define SNAPSYNC_EDSDK_WRAPPER_H

#include <napi.h>
#include <string>

namespace edsdk {

// Result state captured by Task::Run() on the SDK thread, read by the
// BuildResult family on the JS thread.
struct TaskResult {
  bool ok = false;
  std::string error;      // human-readable failure
  unsigned long code = 0; // raw EdsError (0 == OK)
};

// JS-side completion state: the promise to resolve. Owned by the task
// between Submit() and resolution.
struct Pending {
  Napi::Promise::Deferred deferred;
  explicit Pending(Napi::Promise::Deferred d) : deferred(std::move(d)) {}
};

// One unit of work executed on the SDK thread.
class Task {
public:
  virtual ~Task() { delete pending; }
  virtual void Run() = 0;
  // macOS quirks (verified on 13.21.10 with an EOS 80D over USB):
  //  - EdsTerminateSDK deadlocks when called from a non-main thread.
  //  - Camera enumeration (EdsGetCameraList) finds zero cameras when run
  //    from a non-main thread, even though the same calls succeed on the
  //    main thread of the same process. EdsInitializeSDK itself works on a
  //    worker thread, but every camera-visible call after it must run on
  //    the main thread.
  // Therefore on macOS ALL tasks run on the JS/main thread via a blocking
  // TSFN call; the dedicated SDK thread only serializes/queues work there.
  // Windows keeps the worker-thread model (its message pump must own the
  // thread that called EdsInitializeSDK).
  // __MACOS__ is defined by binding.gyp only for the wrapper's own TUs
  // (EDSDK.h also uses it internally; the platform .cc files rely on the
  // build selecting edsdk_platform_<os>.cc, not on this flag).
  virtual bool RunOnMainThread() {
#ifdef __MACOS__
    return true;
#else
    return false;
#endif
  }

  // Build the JS value the promise resolves with. Default: {ok: bool} plus
  // error detail on failure (tasks with meaningful results override this).
  virtual Napi::Value BuildValue(Napi::Env env) {
    Napi::Object e = Napi::Object::New(env);
    e.Set("ok", Napi::Boolean::New(env, result.ok));
    if (!result.ok) {
      e.Set("code", Napi::Number::New(env, static_cast<double>(result.code)));
      e.Set("message", result.error);
    }
    return e;
  }

  // Resolve the promise on the JS thread.
  void BuildAndResolve(Napi::Env env) {
    try {
      Napi::Value v = BuildValue(env);
      if (pending) {
        pending->deferred.Resolve(v);
        pending = nullptr; // Task dtor frees the rest
      }
    } catch (const std::exception& e) {
      fprintf(stderr, "[edsdk] resolve failed: %s\n", e.what());
    } catch (...) {
      fprintf(stderr, "[edsdk] resolve failed: unknown\n");
    }
  }

  TaskResult result;
  Pending* pending = nullptr;
};

// Thread-safe call dispatcher: submit(name, args, callback) -> Promise is
// exported as "submit" from the module (defined in the .cc file's anonymous
// namespace; not declared here to keep the header implementation-free).

// Pre-load a dependent DLL (EDSDK.dll, EdsImage.dll) by absolute path so the
// loader resolves it when edsdk.node is loaded from a packaged resources dir.
// Exported as "loadLibrary"; Windows-only (returns false elsewhere).
Napi::Value LoadLibraryByPath(const Napi::CallbackInfo& info);

Napi::Object InitModule(Napi::Env env, Napi::Object exports);

} // namespace edsdk

#endif // SNAPSYNC_EDSDK_WRAPPER_H
