"use strict";

const path = require("node:path");
const { createWorker } = require("tesseract.js");
const { fingerprintTransactions, parseTransactionLine } = require("./credit-card-analyzer");

const MAX_SCREENSHOTS = 5;
const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_SCREENSHOT_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 20_000_000;
const JPEG_STANDALONE_MARKERS = new Set([0xd8, 0xd9, 0x01, 0xd0, 0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7]);
const JPEG_SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const LANGUAGE_DATA_PATH = path.join(
  path.dirname(require.resolve("@tesseract.js-data/eng")),
  "4.0.0_best_int",
);

function requestError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function imageDimensions(bytes, mimeType) {
  if (mimeType === "image/png") {
    if (bytes.length < 24 || bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
      throw requestError("One of the selected screenshots is not a valid PNG image.");
    }
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (mimeType !== "image/jpeg" || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw requestError("Choose PNG or JPEG screenshots.");
  }

  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1];
    offset += 2;
    if (JPEG_STANDALONE_MARKERS.has(marker)) continue;
    if (offset + 2 > bytes.length) break;
    const segmentLength = bytes.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > bytes.length) break;
    if (JPEG_SOF_MARKERS.has(marker)) {
      if (segmentLength < 7) break;
      return { height: bytes.readUInt16BE(offset + 3), width: bytes.readUInt16BE(offset + 5) };
    }
    offset += segmentLength;
  }
  throw requestError("One of the selected screenshots is not a valid JPEG image.");
}

function validateScreenshots(images) {
  if (!Array.isArray(images) || images.length < 1 || images.length > MAX_SCREENSHOTS) {
    throw requestError(`Choose between 1 and ${MAX_SCREENSHOTS} screenshots.`);
  }
  let totalBytes = 0;
  const validated = images.map((image, index) => {
    if (!image || typeof image !== "object" || typeof image.mimeType !== "string" || !Buffer.isBuffer(image.bytes)) {
      throw requestError(`Screenshot ${index + 1} could not be read.`);
    }
    if (image.bytes.length < 8 || image.bytes.length > MAX_SCREENSHOT_BYTES) {
      throw requestError("Each screenshot must be no larger than 5 MB.");
    }
    totalBytes += image.bytes.length;
    if (totalBytes > MAX_TOTAL_SCREENSHOT_BYTES) {
      throw requestError("The selected screenshots must total no more than 20 MB.");
    }
    const { width, height } = imageDimensions(image.bytes, image.mimeType);
    if (!width || !height || width * height > MAX_IMAGE_PIXELS) {
      throw requestError("Each screenshot must be a valid image no larger than 20 megapixels.");
    }
    return image.bytes;
  });
  return validated;
}

async function analyzeCardScreenshots(images) {
  const screenshotBytes = validateScreenshots(images);
  const worker = await createWorker("eng", 1, {
    langPath: LANGUAGE_DATA_PATH,
    cacheMethod: "none",
    logger: () => {},
  });
  try {
    const transactions = [];
    for (const bytes of screenshotBytes) {
      const { data } = await worker.recognize(bytes);
      transactions.push(...data.text.split(/\r?\n/).map(parseTransactionLine).filter(Boolean));
    }
    if (!transactions.length) {
      throw requestError("No transaction rows could be read from these screenshots. Check the image quality and statement layout.", 422);
    }
    if (transactions.length > 2000) {
      throw requestError("These screenshots contain too many transaction rows to review at once.", 422);
    }
    return { transactions, fingerprint: fingerprintTransactions(transactions) };
  } finally {
    await worker.terminate();
  }
}

module.exports = {
  MAX_SCREENSHOT_BYTES,
  MAX_SCREENSHOTS,
  MAX_TOTAL_SCREENSHOT_BYTES,
  analyzeCardScreenshots,
};
