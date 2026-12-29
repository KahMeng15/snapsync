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
        ]
      ]
    }
  ]
}
