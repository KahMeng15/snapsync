{
  "targets": [
    {
      "target_name": "edsdk",
      "sources": ["edsdk_wrapper.cc"],
      "include_dirs": [
        "<!(node \"find-sdk.js\" include)",
        "<!(node -e \"process.stdout.write(require('path').resolve(require.resolve('node-addon-api')))\" | sed 's/index.js//')",
        "<!(node -e \"process.stdout.write(require('path').join(process.execPath,'..','..'))\")/include/node"
      ],
      "conditions": [
        ["OS=='win'", { "sources": ["edsdk_platform_win.cc"] }],
        ["OS=='mac'", { "sources": ["edsdk_platform_mac.cc"] }],
        [
          "OS=='win'",
          {
            "libraries": [
              "<!(node \"find-sdk.js\" lib)/EDSDK.lib"
            ],
            "msvs_settings": {
              "VCCLCompilerTool": {
                "ExceptionHandling": 1
              }
            },
            "copies": [
              {
                "destination": "<(PRODUCT_DIR)",
                "files": [
                  "<!(node -e \"const p=require('path'),c=require('child_process');process.stdout.write(c.execSync('node find-sdk.js lib').toString().trim())\")/EDSDK.dll"
                ]
              }
            ]
          }
        ],
        [
          "OS=='mac'",
          {
            "defines": ["__MACOS__=1"],
            "xcode_settings": {
              "GCC_ENABLE_CPP_EXCEPTIONS": "YES",
              "OTHER_CFLAGS": ["-DNODE_ADDON_API_CPP_EXCEPTIONS"],
              "OTHER_LDFLAGS": [
                "-F<!(node \"find-sdk.js\" framework)",
                "-framework EDSDK",
                "-framework CoreFoundation",
                "-rpath <!(node \"find-sdk.js\" framework)"
              ],
              "CLANG_CXX_LIBRARY": "libc++"
            }
          }
        ]
      ]
    }
  ]
}
