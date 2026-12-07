'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const JXA_SOURCE = `
function run(argv) {
  ObjC.import("Foundation");
  ObjC.import("Vision");
  ObjC.import("CoreImage");
  ObjC.import("CoreGraphics");

  var inputPath = argv[0];
  var outputPath = argv[1];

  var inURL = $.NSURL.fileURLWithPath(inputPath);
  var outURL = $.NSURL.fileURLWithPath(outputPath);

  var ciImg = $.CIImage.imageWithContentsOfURL(inURL);
  if (!ciImg || ciImg.isNil()) {
    throw new Error("Failed to load CIImage: " + inputPath);
  }

  var req = $.VNGenerateForegroundInstanceMaskRequest.alloc.init;
  var handler = $.VNImageRequestHandler.alloc.initWithCIImageOptions(ciImg, $({}));

  var ok = handler.performRequestsError($([req]), null);
  if (!ok) {
    throw new Error("VNImageRequestHandler.performRequestsError failed");
  }

  var results = req.results;
  if (!results || results.count === 0) {
    throw new Error("No foreground instances detected");
  }

  var obs = results.objectAtIndex(0);
  var pixelBuf = obs.generateMaskedImageOfInstancesFromRequestHandlerCroppedToInstancesExtentError(
    obs.allInstances,
    handler,
    false,
    null
  );
  if (!pixelBuf || (typeof pixelBuf.isNil === "function" && pixelBuf.isNil())) {
    throw new Error("generateMaskedImage returned null");
  }

  var maskedCI = $.CIImage.imageWithCVPixelBuffer(pixelBuf);
  var ctx = $.CIContext.context;
  var cs = $.CGColorSpaceCreateWithName($.kCGColorSpaceSRGB);
  var wrote = ctx.writePNGRepresentationOfImageToURLFormatColorSpaceOptionsError(
    maskedCI,
    outURL,
    $.kCIFormatRGBA8,
    cs,
    $({}),
    null
  );
  if (!wrote) {
    throw new Error("writePNGRepresentation failed");
  }
  return "OK_JXA: instances=" + obs.allInstances.count;
}
`;

const OBJC_SOURCE = `
#import <Foundation/Foundation.h>
#import <Vision/Vision.h>
#import <CoreImage/CoreImage.h>
#import <CoreGraphics/CoreGraphics.h>

int main(int argc, const char * argv[]) {
    @autoreleasepool {
        if (argc < 3) {
            fprintf(stderr, "Usage: cdp-canva-vision-bg <input> <output>\\n");
            return 1;
        }
        NSString *inPath = [NSString stringWithUTF8String:argv[1]];
        NSString *outPath = [NSString stringWithUTF8String:argv[2]];
        NSURL *inURL = [NSURL fileURLWithPath:inPath];
        NSURL *outURL = [NSURL fileURLWithPath:outPath];

        CIImage *ciImg = [CIImage imageWithContentsOfURL:inURL];
        if (!ciImg) {
            fprintf(stderr, "Failed to load input CIImage\\n");
            return 2;
        }

        if (@available(macOS 14.0, *)) {
            VNGenerateForegroundInstanceMaskRequest *req = [[VNGenerateForegroundInstanceMaskRequest alloc] init];
            VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCIImage:ciImg options:@{}];
            NSError *err = nil;
            if (![handler performRequests:@[req] error:&err]) {
                fprintf(stderr, "Vision perform failed: %s\\n", err.localizedDescription.UTF8String);
                return 3;
            }
            VNInstanceMaskObservation *obs = req.results.firstObject;
            if (!obs) {
                fprintf(stderr, "No foreground instances detected\\n");
                return 4;
            }
            CVPixelBufferRef px = [obs generateMaskedImageOfInstances:obs.allInstances
                                                  fromRequestHandler:handler
                                            croppedToInstancesExtent:NO
                                                               error:&err];
            if (!px) {
                fprintf(stderr, "generateMaskedImage failed: %s\\n", err.localizedDescription.UTF8String);
                return 5;
            }
            CIImage *maskedCI = [CIImage imageWithCVPixelBuffer:px];
            CVPixelBufferRelease(px);

            CIContext *ctx = [CIContext context];
            CGColorSpaceRef cs = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
            BOOL ok = [ctx writePNGRepresentationOfImage:maskedCI
                                                   toURL:outURL
                                                  format:kCIFormatRGBA8
                                              colorSpace:cs
                                                 options:@{}
                                                   error:&err];
            CGColorSpaceRelease(cs);
            if (!ok) {
                fprintf(stderr, "writePNGRepresentation failed: %s\\n", err.localizedDescription.UTF8String);
                return 6;
            }
            printf("OK_OBJC: instances=%lu\\n", (unsigned long)obs.allInstances.count);
            return 0;
        } else {
            fprintf(stderr, "macOS 14.0+ required\\n");
            return 7;
        }
    }
}
`;

function readImageDimensions(filePath) {
  const out = execFileSync('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', filePath], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const wMatch = out.match(/pixelWidth:\s*(\d+)/);
  const hMatch = out.match(/pixelHeight:\s*(\d+)/);
  return {
    width: wMatch ? Number(wMatch[1]) : null,
    height: hMatch ? Number(hMatch[1]) : null,
  };
}

/**
 * Remove complex scene background via Apple Vision (macOS 14+), preserving original pixel canvas size.
 * Uses JXA osascript first, then falls back to cached Objective-C binary compiled with clang.
 */
function removeForegroundBgVision(inputPath, outputPath) {
  const t0 = Date.now();
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });

  const tmpDir = '/tmp/cdp-canva-vision-bg';
  fs.mkdirSync(tmpDir, { recursive: true });
  const jxaPath = path.join(tmpDir, 'vision-remove-bg.jxa.js');
  const objcPath = path.join(tmpDir, 'vision-remove-bg.m');
  const binPath = path.join(tmpDir, 'vision-remove-bg');

  if (!fs.existsSync(jxaPath) || fs.readFileSync(jxaPath, 'utf8') !== JXA_SOURCE) {
    fs.writeFileSync(jxaPath, JXA_SOURCE, 'utf8');
  }

  let mode = 'jxa';
  let stdout = '';
  try {
    stdout = execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', jxaPath, inputPath, outputPath], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (jxaErr) {
    mode = 'objc';
    if (!fs.existsSync(binPath)) {
      fs.writeFileSync(objcPath, OBJC_SOURCE, 'utf8');
      execFileSync('/usr/bin/clang', [
        '-fobjc-arc',
        '-O2',
        '-framework', 'Foundation',
        '-framework', 'Vision',
        '-framework', 'CoreImage',
        '-framework', 'CoreGraphics',
        objcPath,
        '-o', binPath,
      ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    }
    stdout = execFileSync(binPath, [inputPath, outputPath], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  }

  const instMatch = stdout.match(/instances=(\d+)/);
  const dims = readImageDimensions(outputPath);
  const stat = fs.statSync(outputPath);
  return {
    mode,
    instances: instMatch ? Number(instMatch[1]) : null,
    width: dims.width,
    height: dims.height,
    outputPath,
    bytes: stat.size,
    elapsedMs: Date.now() - t0,
  };
}

if (require.main === module) {
  const [inputPath, outputPath] = process.argv.slice(2);
  if (!inputPath || !outputPath) {
    console.error('Usage: node vision-bg-remove.cjs <input.png> <output.png>');
    process.exit(1);
  }
  console.log(JSON.stringify(removeForegroundBgVision(inputPath, outputPath), null, 2));
}

module.exports = {
  removeForegroundBgVision,
  readImageDimensions,
};
