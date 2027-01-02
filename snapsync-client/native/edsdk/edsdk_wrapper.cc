// SnapSync EDSDK native wrapper — implementation.
//
// Our own code. Canon EDSDK material (headers/libs/dll) is loaded from the
// gitignored ./sdk/ directory and is never redistributed.
//
// Threading model: one dedicated SDK thread owns the EDSDK lifecycle and
// pumps EDSDK events so camera callbacks fire (Windows delivers callbacks
// via the thread's message loop; macOS delivers them on EdsGetEvent calls).
// Node submits named tasks; each resolves a promise on the JS thread via a
// ThreadSafeFunction. All OS-specific code lives in edsdk_platform_*.cc.

#include "edsdk_wrapper.h"
#include "edsdk_platform.h"

#include <chrono>
#include <condition_variable>
#include <deque>
#include <map>
#include <mutex>
#include <napi.h>
#include <string>
#include <thread>
#include <vector>

#include <EDSDK.h>

namespace edsdk {
namespace {

// ---------------------------------------------------------------------------
// SDK thread state
// ---------------------------------------------------------------------------

struct SdkState {
  bool initialized = false;
  EdsCameraRef camera = nullptr;
  bool sessionOpen = false;

  // Liveview objects
  EdsStreamRef evfStream = nullptr;
  EdsImageRef evfImage = nullptr;
  bool liveviewActive = false;

  // Capture event handling
  EdsDirectoryItemRef pendingItem = nullptr; // set by DirItemRequestTransfer
  platform::CaptureSignal captureSignal;     // signalled when pendingItem set

  // Task queue
  std::mutex queueMutex;
  std::condition_variable queueCv;
  std::deque<Task*> queue;
  bool quit = false;

  // Handler trampoline must stay registered for the session lifetime.
  EdsObjectEventHandler objectHandler = nullptr;
};

SdkState g_state;
std::thread g_sdkThread;
bool g_threadStarted = false;
bool g_tsfnReleased = false;

// Single TSFN marshalling completed tasks back to the JS thread. Created in
// InitModule; all promises resolve through it.
Napi::ThreadSafeFunction g_resultTsfn;

const char* ErrText(EdsError err) {
  switch (err) {
    case EDS_ERR_OK: return "ok";
    case EDS_ERR_DEVICE_BUSY: return "device busy";
    case EDS_ERR_COMM_USB_BUS_ERR: return "communication error";
    case EDS_ERR_OBJECT_NOTREADY: return "object not ready";
    case EDS_ERR_TAKE_PICTURE_CARD_NG: return "card write failed";
    case EDS_ERR_LOW_BATTERY: return "low battery";
    default: return "edsdk error";
  }
}

std::string Hex(EdsError e) {
  char b[16];
  snprintf(b, sizeof(b), "0x%08lX", static_cast<unsigned long>(e));
  return std::string(b);
}

bool Check(EdsError err, TaskResult& res, const char* what) {
  if (err == EDS_ERR_OK) return true;
  res.code = err;
  res.error = std::string(what) + " failed: " + ErrText(err) + " (" + Hex(err) + ")";
  return false;
}

// ---------------------------------------------------------------------------
// Object event handler (capture download notification)
// ---------------------------------------------------------------------------

EdsError EDSCALLBACK OnObjectEvent(EdsObjectEvent event, EdsBaseRef object, EdsVoid* /*context*/) {
  if (event == kEdsObjectEvent_DirItemRequestTransfer && object != nullptr) {
    // We take ownership of this ref until download completes — retain it so
    // the SDK doesn't recycle it before the capture task picks it up.
    EdsRetain(object);
    g_state.pendingItem = static_cast<EdsDirectoryItemRef>(object);
    g_state.captureSignal.Set();
  } else if (object != nullptr) {
    // Any other object event carrying a ref (e.g. DirItemCreated) must be
    // released or the SDK leaks refs and eventually stalls.
    EdsRelease(object);
  }
  return EDS_ERR_OK;
}

// ---------------------------------------------------------------------------
// Pending-transfer drain helpers
// ---------------------------------------------------------------------------

void PumpFor(int ms); // defined below with the pump shims

// Download a pending DirItemRequestTransfer ref to a throwaway host file (or
// discard it). MUST call EdsDownloadComplete or the camera's transfer cache
// keeps the item queued — on an EOS 80D that wedges the camera into a "PC
// FULL" state where every later TakePicture fails with CARD_NG (0x8D07),
// surviving power cycles until one successful transfer happens.
static bool DrainItemTo(EdsDirectoryItemRef item, const char* path, TaskResult& res) {
  bool ok = false;
  do {
    EdsDirectoryItemInfo info{};
    if (!Check(EdsGetDirectoryItemInfo(item, &info), res, "EdsGetDirectoryItemInfo")) break;
    EdsStreamRef stream = nullptr;
    if (!Check(EdsCreateFileStream(path, kEdsFileCreateDisposition_CreateAlways, kEdsAccess_ReadWrite, &stream), res, "EdsCreateFileStream")) break;
    EdsError dlErr = EdsDownload(item, info.size, stream);
    EdsDownloadComplete(item); // MANDATORY — see comment above
    EdsRelease(stream);
    if (!Check(dlErr, res, "EdsDownload")) break;
    ok = true;
    res.ok = true;
  } while (false);
  EdsRelease(item);
  return ok;
}

// If an unhandled DirItemRequestTransfer is sitting in g_state (event fired
// outside an active capture wait — e.g. a leftover shot from a crashed
// session, or the user shot on the camera), download it to a scratch file so
// the camera's transfer queue clears. Without this the camera wedges with
// "PC FULL" and all subsequent host captures fail with 0x8D07.
static void DrainPendingItem() {
  if (!g_state.pendingItem) return;
  EdsDirectoryItemRef item = g_state.pendingItem;
  g_state.pendingItem = nullptr;
  TaskResult scratch; // reuse Check plumbing; failures are logged, not fatal
  DrainItemTo(item, "/tmp/snapsync-drain.jpg", scratch);
}

// Self-heal a CARD_NG (0x8D07): the camera's host-transfer queue is wedged.
// A successful save-to-card shot flushes it — verified on EOS 80D. Fire one
// SaveTo=Card shot (image lands on the SD card, no download needed) then
// restore SaveTo=Host. Returns true when the flush path ran cleanly.
static bool FlushCardNg() {
  EdsUInt32 saveTo = kEdsSaveTo_Camera;
  if (EdsSetPropertyData(g_state.camera, kEdsPropID_SaveTo, 0, 4, &saveTo) != EDS_ERR_OK) return false;
  // Fire and pump so any resulting events are delivered; a CARD_NG here too
  // means the camera is wedged beyond self-heal (report to user).
  EdsError err = EdsSendCommand(g_state.camera, kEdsCameraCommand_TakePicture, 0);
  PumpFor(500);
  EdsUInt32 host = kEdsSaveTo_Host;
  EdsSetPropertyData(g_state.camera, kEdsPropID_SaveTo, 0, 4, &host);
  return err == EDS_ERR_OK;
}

// ---------------------------------------------------------------------------
// Pump helpers (thin shims over the platform layer)
// ---------------------------------------------------------------------------

void PumpFor(int ms) {
  auto start = std::chrono::steady_clock::now();
  while (std::chrono::duration_cast<std::chrono::milliseconds>(
           std::chrono::steady_clock::now() - start)
           .count() < ms) {
    platform::PumpMessages();
    platform::SleepMs(20);
  }
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

class InitTask : public Task {
  void Run() override {
    if (g_state.initialized) { result.ok = true; return; }
    if (!Check(EdsInitializeSDK(), result, "EdsInitializeSDK")) return;
    g_state.objectHandler = OnObjectEvent;
    // NOTE: handler registration on a NULL camera ref returns UNIMPLEMENTED
    // (0x61) on EDSDK 13.21.10 — we register per-camera in OpenSessionTask.
    g_state.initialized = true;
    result.ok = true;
  }
};

class TerminateTask : public Task {
  void Run() override {
    if (g_state.sessionOpen && g_state.camera) {
      EdsCloseSession(g_state.camera);
      g_state.sessionOpen = false;
    }
    if (g_state.camera) { EdsRelease(g_state.camera); g_state.camera = nullptr; }
    if (g_state.evfImage) { EdsRelease(g_state.evfImage); g_state.evfImage = nullptr; }
    if (g_state.evfStream) { EdsRelease(g_state.evfStream); g_state.evfStream = nullptr; }
    g_state.liveviewActive = false;
    if (g_state.initialized) {
      EdsTerminateSDK();
      g_state.initialized = false;
    }
    result.ok = true;
  }
};

void ReadModel(Napi::Env env, Napi::Object& o) {
  if (!g_state.camera) return;
  EdsDeviceInfo info{};
  if (EdsGetDeviceInfo(g_state.camera, &info) == EDS_ERR_OK) {
    o.Set("model", Napi::String::New(env, info.szDeviceDescription));
  }
}

class OpenSessionTask : public Task {
  void Run() override {
    if (!g_state.initialized) { result.error = "SDK not initialized"; return; }
    if (g_state.sessionOpen) { result.ok = true; return; }

    EdsCameraListRef list = nullptr;
    bool haveList = Check(EdsGetCameraList(&list), result, "EdsGetCameraList");
    if (!haveList) return;

    EdsUInt32 count = 0;
    do {
      if (!Check(EdsGetChildCount(list, &count), result, "EdsGetChildCount")) break;
      if (count == 0) { result.error = "no camera found"; break; }

      EdsCameraRef cam = nullptr;
      if (!Check(EdsGetChildAtIndex(list, 0, &cam), result, "EdsGetChildAtIndex")) break;
      g_state.camera = cam;

      if (!Check(EdsOpenSession(cam), result, "EdsOpenSession")) {
        g_state.camera = nullptr;
        EdsRelease(cam);
        break;
      }
      g_state.sessionOpen = true;

      // Re-register the object handler on the camera ref (camera-scoped
      // handlers are the reliable path; the NULL-camera registration covers
      // pre-session events).
      EdsSetObjectEventHandler(cam, kEdsObjectEvent_All, g_state.objectHandler, nullptr);

      // Keep the USB session alive during long booth sessions.
      EdsSendCommand(cam, kEdsCameraCommand_ExtendShutDownTimer, 0);

      // Pump briefly so a leftover DirItemRequestTransfer from a crashed
      // session (or a shot fired on the camera body itself) is delivered,
      // then drain it — otherwise the camera stays wedged with "PC FULL"
      // and every host capture fails with CARD_NG (0x8D07).
      PumpFor(500);
      DrainPendingItem();
      result.ok = true;
    } while (false);

    EdsRelease(list);
  }
  Napi::Value BuildValue(Napi::Env env) override {
    Napi::Object o = Napi::Object::New(env);
    o.Set("connected", Napi::Boolean::New(env, result.ok && g_state.sessionOpen));
    if (result.ok) ReadModel(env, o);
    else { o.Set("code", Napi::Number::New(env, static_cast<double>(result.code))); o.Set("message", result.error); }
    return o;
  }
};

class CloseSessionTask : public Task {
  void Run() override {
    if (g_state.liveviewActive && g_state.camera) {
      // Return display to camera TFT (leaving it on stalls the next session).
      EdsUInt32 tft = 1;
      EdsSetPropertyData(g_state.camera, kEdsPropID_Evf_OutputDevice, 0, 4, &tft);
      PumpFor(300);
      if (g_state.evfImage) { EdsRelease(g_state.evfImage); g_state.evfImage = nullptr; }
      if (g_state.evfStream) { EdsRelease(g_state.evfStream); g_state.evfStream = nullptr; }
      g_state.liveviewActive = false;
    }
    if (g_state.sessionOpen && g_state.camera) {
      EdsCloseSession(g_state.camera);
      g_state.sessionOpen = false;
      EdsRelease(g_state.camera);
      g_state.camera = nullptr;
    }
    result.ok = true;
  }
};

class GetStatusTask : public Task {
  void Run() override { result.ok = true; }
  Napi::Value BuildValue(Napi::Env env) override {
    Napi::Object o = Napi::Object::New(env);
    o.Set("sdkInitialized", Napi::Boolean::New(env, g_state.initialized));
    o.Set("sessionOpen", Napi::Boolean::New(env, g_state.sessionOpen));
    o.Set("liveviewActive", Napi::Boolean::New(env, g_state.liveviewActive));
    o.Set("connected", Napi::Boolean::New(env, g_state.sessionOpen));
    ReadModel(env, o);
    if (g_state.camera) {
      EdsUInt32 battery = 0, size = 4;
      if (EdsGetPropertyData(g_state.camera, kEdsPropID_BatteryLevel, 0, size, &battery) == EDS_ERR_OK) {
        o.Set("battery", Napi::Number::New(env, battery));
      }
    }
    return o;
  }
};

class GetPropU32Task : public Task {
public:
  EdsPropertyID prop;
  explicit GetPropU32Task(EdsPropertyID p) : prop(p) {}
  EdsUInt32 value = 0;
  void Run() override {
    if (!g_state.sessionOpen) { result.error = "session not open"; return; }
    EdsUInt32 size = 4;
    if (!Check(EdsGetPropertyData(g_state.camera, prop, 0, size, &value), result, "EdsGetPropertyData")) return;
    result.ok = true;
  }
  Napi::Value BuildValue(Napi::Env env) override {
    Napi::Object o = Napi::Object::New(env);
    o.Set("ok", Napi::Boolean::New(env, result.ok));
    if (result.ok) o.Set("value", Napi::Number::New(env, value));
    else { o.Set("code", Napi::Number::New(env, static_cast<double>(result.code))); o.Set("message", result.error); }
    return o;
  }
};

class SetPropU32Task : public Task {
public:
  EdsPropertyID prop;
  EdsUInt32 value;
  SetPropU32Task(EdsPropertyID p, EdsUInt32 v) : prop(p), value(v) {}
  void Run() override {
    if (!g_state.sessionOpen) { result.error = "session not open"; return; }
    if (!Check(EdsSetPropertyData(g_state.camera, prop, 0, 4, &value), result, "EdsSetPropertyData")) return;
    result.ok = true;
  }
};

class SendCommandTask : public Task {
public:
  EdsCameraCommand cmd;
  EdsInt32 param;
  SendCommandTask(EdsCameraCommand c, EdsInt32 p) : cmd(c), param(p) {}
  void Run() override {
    if (!g_state.sessionOpen) { result.error = "session not open"; return; }
    if (!Check(EdsSendCommand(g_state.camera, cmd, param), result, "EdsSendCommand")) return;
    result.ok = true;
  }
};

// Full capture sequence: SaveTo=Host, SetCapacity, fire shutter, wait for
// DirItemRequestTransfer, download to a host path. Mirrors the verified
// end-to-end hardware sequence.
class CaptureTask : public Task {
public:
  std::string targetPath;
  explicit CaptureTask(std::string path) : targetPath(std::move(path)) {}

  void Run() override {
    if (!g_state.sessionOpen) { result.error = "session not open"; return; }

    EdsUInt32 saveTo = kEdsSaveTo_Host;
    if (!Check(EdsSetPropertyData(g_state.camera, kEdsPropID_SaveTo, 0, 4, &saveTo), result, "Set SaveTo")) return;

    EdsCapacity cap{0x7FFFFFFF, 512, 0x7FFFFFFF};
    if (!Check(EdsSetCapacity(g_state.camera, cap), result, "EdsSetCapacity")) return;

    // No retry backoff here. On macOS every task runs on the JS main thread
    // (Task::RunOnMainThread() == true), so a PumpFor-backed retry loop would
    // block the whole app for up to ~14 s per shot. Verified on EOS 80D:
    // TakePicture succeeds first try while liveview is continuously active
    // (no stop/restart cycle around capture). Failure codes like
    // TAKE_PICTURE_AF_NG (0x8D01) / DEVICE_BUSY surface to the caller, which
    // shows a friendly error and lets the user retry.
    EdsError tpErr = EdsSendCommand(g_state.camera, kEdsCameraCommand_TakePicture, 0);
    if (tpErr == EDS_ERR_TAKE_PICTURE_CARD_NG) {
      // Misleading code: means the camera's host-transfer queue is wedged
      // ("PC FULL" on the camera screen — a shot is queued for host download
      // that never completes). Self-heal with a save-to-card flush shot, then
      // retry host capture once. Verified live on an EOS 80D: the card shot
      // clears the wedge, the retry then succeeds.
      PumpFor(300); // deliver any queued object events, then drain leftovers
      DrainPendingItem();
      if (!FlushCardNg()) {
        Check(tpErr, result, "TakePicture");
        return;
      }
      tpErr = EdsSendCommand(g_state.camera, kEdsCameraCommand_TakePicture, 0);
    }
    if (!Check(tpErr, result, "TakePicture")) return;

    // Wait for DirItemRequestTransfer (pumped, bounded 10 s).
    g_state.pendingItem = nullptr;
    g_state.captureSignal.Reset();
    if (!g_state.captureSignal.Wait(10000)) {
      // Hardware-verified on EOS 80D: when AF fails to lock during a liveview
      // capture, the camera sometimes reports TakePicture OK but never fires
      // the shutter — no DirItemRequestTransfer event ever arrives (even 60 s
      // later), and sometimes the same condition surfaces as 0x8D01 AF_NG
      // instead. The shot is lost; there is no stranded transfer item. Retrying
      // the TakePicture is the fix (the TS layer does this). To keep the retry
      // from cascading DEVICE_BUSY (0x81) on Set SaveTo, reset the property and
      // pump the camera back to a settled state first.
      PumpFor(500);
      DrainPendingItem();
      EdsUInt32 saveToRetry = kEdsSaveTo_Host;
      EdsSetPropertyData(g_state.camera, kEdsPropID_SaveTo, 0, 4, &saveToRetry);
      PumpFor(200);
      g_state.captureSignal.Reset();
      if (g_state.captureSignal.Wait(2000)) {
        // Late transfer event after all — drain it and report failure as
        // before; the TS retry will produce a fresh, correct shot.
        g_state.pendingItem = nullptr;
      }
      result.error = "capture timed out waiting for image transfer event";
      result.code = EDS_ERR_TAKE_PICTURE_AF_NG;
      return;
    }

    EdsDirectoryItemRef item = g_state.pendingItem;
    g_state.pendingItem = nullptr;
    if (!item) { result.error = "no image item from camera"; return; }

    // DrainItemTo owns `item` (downloads, completes, releases) and returns
    // the result into ours.
    DrainItemTo(item, targetPath.c_str(), result);
  }
  Napi::Value BuildValue(Napi::Env env) override {
    Napi::Object o = Napi::Object::New(env);
    o.Set("success", Napi::Boolean::New(env, result.ok));
    if (result.ok) o.Set("path", Napi::String::New(env, targetPath));
    else { o.Set("error", result.error); o.Set("code", Napi::Number::New(env, static_cast<double>(result.code))); }
    return o;
  }
};

// Liveview start: Evf_Mode THEN Evf_OutputDevice — order is mandatory
// (setting OutputDevice alone reports OK but the sensor stream never starts).
class StartLiveviewTask : public Task {
  void Run() override {
    if (!g_state.sessionOpen) { result.error = "session not open"; return; }
    if (g_state.liveviewActive) { result.ok = true; return; }

    EdsUInt32 mode = 1; // REQUIRED — commonly missed
    if (!Check(EdsSetPropertyData(g_state.camera, kEdsPropID_Evf_Mode, 0, 4, &mode), result, "Set Evf_Mode")) return;

    EdsUInt32 device = 2; // PC
    if (!Check(EdsSetPropertyData(g_state.camera, kEdsPropID_Evf_OutputDevice, 0, 4, &device), result, "Set Evf_OutputDevice")) return;

    PumpFor(1000); // mirror-up + stream start

    if (!Check(EdsCreateMemoryStream(0, &g_state.evfStream), result, "EdsCreateMemoryStream")) return;
    if (!Check(EdsCreateEvfImageRef(g_state.evfStream, &g_state.evfImage), result, "EdsCreateEvfImageRef")) return;
    g_state.liveviewActive = true;
    result.ok = true;
  }
};

// One EVF frame. OBJECT_NOTREADY / DEVICE_BUSY / COMM_ERR are reported as
// retryable, matching the hardware-verified frame loop.
class GetEvfFrameTask : public Task {
public:
  std::vector<uint8_t> jpeg;
  bool retryable = false;

  void Run() override {
    if (!g_state.liveviewActive || !g_state.evfImage) { result.error = "liveview not active"; return; }
    EdsError err = EdsDownloadEvfImage(g_state.camera, g_state.evfImage);
    if (err == EDS_ERR_OBJECT_NOTREADY || err == EDS_ERR_DEVICE_BUSY || err == EDS_ERR_COMM_USB_BUS_ERR) {
      retryable = true;
      result.code = err;
      result.error = ErrText(err);
      return;
    }
    if (!Check(err, result, "EdsDownloadEvfImage")) return;

    EdsUInt64 length = 0;
    if (!Check(EdsGetLength(g_state.evfStream, &length), result, "EdsGetLength")) return;
    if (length == 0) { retryable = true; result.error = "empty frame"; return; }

    void* ptr = nullptr;
    if (!Check(EdsGetPointer(g_state.evfStream, &ptr), result, "EdsGetPointer")) return;
    jpeg.assign(static_cast<uint8_t*>(ptr), static_cast<uint8_t*>(ptr) + length);
    result.ok = true;
  }
  Napi::Value BuildValue(Napi::Env env) override {
    Napi::Object o = Napi::Object::New(env);
    if (result.ok) {
      o.Set("ok", Napi::Boolean::New(env, true));
      o.Set("jpeg", Napi::Buffer<uint8_t>::Copy(env, jpeg.data(), jpeg.size()));
    } else {
      o.Set("ok", Napi::Boolean::New(env, false));
      o.Set("retryable", Napi::Boolean::New(env, retryable));
      o.Set("code", Napi::Number::New(env, static_cast<double>(result.code)));
      o.Set("message", result.error);
    }
    return o;
  }
};

class StopLiveviewTask : public Task {
  void Run() override {
    if (!g_state.liveviewActive) { result.ok = true; return; }
    EdsUInt32 tft = 1; // return display to camera TFT — skipping stalls next session
    EdsSetPropertyData(g_state.camera, kEdsPropID_Evf_OutputDevice, 0, 4, &tft);
    PumpFor(300);
    if (g_state.evfImage) { EdsRelease(g_state.evfImage); g_state.evfImage = nullptr; }
    if (g_state.evfStream) { EdsRelease(g_state.evfStream); g_state.evfStream = nullptr; }
    g_state.liveviewActive = false;
    result.ok = true;
  }
};

class GetPropStringTask : public Task {
public:
  EdsPropertyID prop;
  explicit GetPropStringTask(EdsPropertyID p) : prop(p) {}
  char buf[256] = {};
  void Run() override {
    if (!g_state.sessionOpen) { result.error = "session not open"; return; }
    EdsUInt32 size = sizeof(buf);
    if (!Check(EdsGetPropertyData(g_state.camera, prop, 0, size, buf), result, "EdsGetPropertyData(string)")) return;
    result.ok = true;
  }
  Napi::Value BuildValue(Napi::Env env) override {
    Napi::Object o = Napi::Object::New(env);
    o.Set("ok", Napi::Boolean::New(env, result.ok));
    if (result.ok) o.Set("value", Napi::String::New(env, buf));
    else { o.Set("code", Napi::Number::New(env, static_cast<double>(result.code))); o.Set("message", result.error); }
    return o;
  }
};

// ---------------------------------------------------------------------------
// SDK thread loop
// ---------------------------------------------------------------------------

void SdkThreadLoop() {
  while (true) {
    Task* task = nullptr;
    {
      std::unique_lock<std::mutex> lock(g_state.queueMutex);
      g_state.queueCv.wait(lock, [] { return g_state.quit || !g_state.queue.empty(); });
      if (g_state.quit && g_state.queue.empty()) return;
      task = g_state.queue.front();
      g_state.queue.pop_front();
    }

    if (task->RunOnMainThread()) {
      // macOS: every camera-visible call must run on the main (JS) thread
      // (see edsdk_wrapper.h). Execute inline inside the BlockingCall
      // callback, then resolve the promise. This blocks the SDK thread until
      // the JS thread finishes it.
      Task* t = task;
      g_resultTsfn.BlockingCall([t](Napi::Env env, Napi::Function) {
        t->Run();
        t->BuildAndResolve(env);
        delete t;
      });
    } else {
      task->Run();
      // After EdsTerminateSDK the SDK no longer delivers events; calling
      // EdsGetEvent() past termination blocks indefinitely on macOS. The
      // wrapper-level guard (initialized) applies on both platforms.
      if (g_state.initialized) platform::PumpMessages();

      // Hand the completed task back to the JS thread for promise resolution.
      Task* t = task;
      g_resultTsfn.BlockingCall([t](Napi::Env env, Napi::Function) {
        t->BuildAndResolve(env);
        delete t;
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Submit — JS entry point: submit(name, args, callback) -> Promise
// The callback receives (err, value); the promise resolves the same way.
// ---------------------------------------------------------------------------

Napi::Value Submit(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (info.Length() < 2 || !info[0].IsString() || !info[1].IsObject()) {
    Napi::TypeError::New(env, "submit(name: string, args: object)").ThrowAsJavaScriptException();
    return env.Undefined();
  }
  std::string name = info[0].As<Napi::String>().Utf8Value();
  Napi::Object args = info.Length() > 1 && info[1].IsObject() ? info[1].As<Napi::Object>() : Napi::Object::New(env);

  Task* task = nullptr;
  if (name == "init") task = new InitTask();
  else if (name == "terminate") task = new TerminateTask();
  else if (name == "openSession") task = new OpenSessionTask();
  else if (name == "closeSession") task = new CloseSessionTask();
  else if (name == "getStatus") task = new GetStatusTask();
  else if (name == "startLiveview") task = new StartLiveviewTask();
  else if (name == "stopLiveview") task = new StopLiveviewTask();
  else if (name == "getEvfFrame") task = new GetEvfFrameTask();
  else if (name == "capture") {
    task = new CaptureTask(args.Get("targetPath").ToString().Utf8Value());
  } else if (name == "getPropU32") {
    task = new GetPropU32Task(static_cast<EdsPropertyID>(args.Get("prop").ToNumber().Uint32Value()));
  } else if (name == "setPropU32") {
    task = new SetPropU32Task(
      static_cast<EdsPropertyID>(args.Get("prop").ToNumber().Uint32Value()),
      static_cast<EdsUInt32>(args.Get("value").ToNumber().Uint32Value()));
  } else if (name == "sendCommand") {
    task = new SendCommandTask(
      static_cast<EdsCameraCommand>(args.Get("cmd").ToNumber().Uint32Value()),
      static_cast<EdsInt32>(args.Get("param").ToNumber().Int32Value()));
  } else if (name == "getPropString") {
    task = new GetPropStringTask(static_cast<EdsPropertyID>(args.Get("prop").ToNumber().Uint32Value()));
  } else {
    Napi::TypeError::New(env, "unknown task: " + name).ThrowAsJavaScriptException();
    return env.Undefined();
  }

  Napi::Promise::Deferred deferred = Napi::Promise::Deferred::New(env);
  task->pending = new Pending(deferred);

  {
    std::lock_guard<std::mutex> lock(g_state.queueMutex);
    g_state.queue.push_back(task);
  }
  g_state.queueCv.notify_one();

  return deferred.Promise();
}

} // namespace

// Exported: release the result TSFN before environment teardown. Node
// crashes (segfault) at exit when a ThreadSafeFunction is still registered —
// the JS backend must call this after the final 'terminate' task resolves.
Napi::Value ReleaseTsfn(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (g_tsfnReleased) return Napi::Boolean::New(env, false);
  g_tsfnReleased = true;
  g_resultTsfn.Release();
  // Wake the SDK thread so it can observe the released state and exit, then
  // join it: a joinable std::thread at process teardown triggers
  // std::terminate (abort on exit, exit code 134).
  {
    std::lock_guard<std::mutex> lock(g_state.queueMutex);
    g_state.quit = true;
  }
  g_state.queueCv.notify_all();
  if (g_sdkThread.joinable()) g_sdkThread.join();
  return Napi::Boolean::New(env, true);
}

// Exported: LoadLibraryW wrapper so JS can pre-load EDSDK.dll / EdsImage.dll
// from the addon's own directory before require('edsdk.node') resolves
// dependents. Returns true when the DLL loaded (or was already loaded).
// Windows-only: on macOS the framework is linked via rpath at build time.
Napi::Value LoadLibraryByPath(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (info.Length() < 1 || !info[0].IsString()) {
    Napi::TypeError::New(env, "loadLibrary(path: string)").ThrowAsJavaScriptException();
    return env.Undefined();
  }
#ifdef _WIN32
  std::string utf8 = info[0].As<Napi::String>().Utf8Value();
  int wlen = MultiByteToWideChar(CP_UTF8, 0, utf8.c_str(), -1, nullptr, 0);
  std::wstring wide(static_cast<size_t>(wlen), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, utf8.c_str(), -1, wide.data(), wlen);
  HMODULE mod = LoadLibraryW(wide.c_str());
  return Napi::Boolean::New(env, mod != nullptr);
#else
  (void)info;
  return Napi::Boolean::New(env, true);
#endif
}

namespace detail {
// Dummy JS callback backing the result TSFN — never invoked; tasks carry
// their own Pending (promise + callback) through BuildAndResolve.
Napi::Value ResultTsfnNoop(const Napi::CallbackInfo& info) {
  return info.Env().Undefined();
}
}

Napi::Object InitModule(Napi::Env env, Napi::Object exports) {
  if (!g_threadStarted) {
    Napi::Function noopFn =
      Napi::Function::New<Napi::Value(*)(const Napi::CallbackInfo&)>(env, detail::ResultTsfnNoop);
    g_resultTsfn = Napi::ThreadSafeFunction::New(
      env, noopFn, "edsdk-result", 0, 1, [](Napi::Env) {});
    g_sdkThread = std::thread(SdkThreadLoop);
    g_threadStarted = true;
  }
  exports.Set("submit",
    Napi::Function::New<Napi::Function::Callback>(env, Submit));
  exports.Set("loadLibrary",
    Napi::Function::New<Napi::Function::Callback>(env, LoadLibraryByPath));
  exports.Set("releaseTsfn",
    Napi::Function::New<Napi::Function::Callback>(env, ReleaseTsfn));
  return exports;
}

} // namespace edsdk

// NODE_API_MODULE token-pastes the regfunc name, so it must be a plain
// identifier — hence this shim instead of passing edsdk::InitModule directly.
Napi::Object EdsdkModuleInit(Napi::Env env, Napi::Object exports) {
  return edsdk::InitModule(env, exports);
}

NODE_API_MODULE(edsdk, EdsdkModuleInit)
