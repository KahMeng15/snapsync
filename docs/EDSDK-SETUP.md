# Canon EDSDK Setup (Local-Only)

SnapSync supports Canon cameras via Canon's official **EDSDK** (EOS Digital SDK).
The EDSDK **is not included in this repository.** This repo contains only
our own wrapper code (bindings + integration); you must supply the SDK yourself.

## 1. Download the SDK

1. Sign up / log in at Canon's developer community portal
   (<https://developercommunity.usa.canon.com> or your regional Canon developer site).
2. Accept the EDSDK license agreement.
3. Download the EDSDK package for your platform (Windows and/or macOS).
4. Extract the zip **locally only**.

## 2. Place it here

Extract the zip as-is so the tree looks like this (the same layout the
downloaded zip uses, which `find-sdk.js` searches):

```
snapsync-client/native/edsdk/sdk/
├── Windows/
│   ├── EDSDK_64/
│   │   ├── Header/       EDSDK.h, EDSDKTypes.h, EDSDKErrors.h, …
│   │   └── Library/      EDSDK.lib, EDSDK.dll, EdsImage.dll
│   └── EDSDK/            (32-bit variant, optional)
└── Macintosh/
    └── EDSDK/
        └── Framework/    EDSDK.framework (or libEDSDK.dylib), Header/
```

A slightly different layout is fine — the build script searches several
candidates and will tell you what it found. The whole `sdk/` folder is
gitignored; if you extracted elsewhere, the filename-based ignore rules
(`EDSDK.h`, `EDSDK.lib`, `EDSDK.dll`, `EDSDK.framework/`, `libEDSDK.dylib`)
are a safety net, but **do not** copy the SDK anywhere else in the repo.

## 3. Build the native addon

```bash
cd snapsync-client/native/edsdk
npx node-gyp configure build
```

The build fails with instructions if `sdk/` is missing or doesn't contain the
expected header/lib. On success it produces `build/Release/edsdk.node`, which is
also gitignored (it statically links `EDSDK.lib`).

At runtime the app also needs `EDSDK.dll` (Windows) or the framework/dylib
(macOS) next to the executable or on the system search path. Copy it from
`sdk/lib/` — same rule: never commit it.

## 4. Guard rails (already in place)

- `.gitignore` ignores `snapsync-client/native/edsdk/sdk/`, the built addon,
  and EDSDK filenames anywhere in the repo.
- `scripts/check-no-edsdk.js` runs on every commit and in CI: it scans staged
  files for EDSDK header signatures, binary/lib artifacts, and Canon license
  text, and **hard-fails the commit** if any appear.
  The pre-commit hook lives at `scripts/hooks/pre-commit`; enable it once per
  clone with:
  ```bash
  git config core.hooksPath scripts/hooks
  ```
- CI additionally verifies no tracked file matches EDSDK patterns.

If a commit is ever blocked by this check, that is the guard working — the
matched file is SDK material and must stay out of git.
