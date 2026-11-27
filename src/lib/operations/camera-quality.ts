export type QualityResult = "too_dark" | "too_bright" | "too_blurry" | "ready";

export type QualityConfig = {
  minBrightness: number;
  maxBrightness: number;
  minBlurVariance: number;
};

export const defaultQualityConfig: QualityConfig = {
  minBrightness: 40,
  maxBrightness: 220,
  minBlurVariance: 100,
};

export function evaluateFrameQuality(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  config: QualityConfig = defaultQualityConfig,
): QualityResult {
  if (width < 3 || height < 3 || data.length < width * height * 4) return "too_blurry";

  const luminance = new Float32Array(width * height);
  let luminanceSum = 0;
  for (let pixel = 0, offset = 0; pixel < luminance.length; pixel++, offset += 4) {
    const value = 0.299 * data[offset] + 0.587 * data[offset + 1] + 0.114 * data[offset + 2];
    luminance[pixel] = value;
    luminanceSum += value;
  }

  const brightness = luminanceSum / luminance.length;
  if (brightness < config.minBrightness) return "too_dark";
  if (brightness > config.maxBrightness) return "too_bright";

  let laplacianSum = 0;
  let laplacianSquaredSum = 0;
  let samples = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const pixel = y * width + x;
      const laplacian = luminance[pixel - width] + luminance[pixel + width]
        + luminance[pixel - 1] + luminance[pixel + 1] - 4 * luminance[pixel];
      laplacianSum += laplacian;
      laplacianSquaredSum += laplacian * laplacian;
      samples++;
    }
  }

  const mean = laplacianSum / samples;
  const variance = Math.max(0, laplacianSquaredSum / samples - mean * mean);
  return variance < config.minBlurVariance ? "too_blurry" : "ready";
}
