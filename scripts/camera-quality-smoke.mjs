import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/operations/camera-quality.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { evaluateFrameQuality } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);
const width = 60;
const height = 40;

function frame(value) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let offset = 0; offset < data.length; offset += 4) {
    data[offset] = data[offset + 1] = data[offset + 2] = value;
    data[offset + 3] = 255;
  }
  return data;
}

assert.equal(evaluateFrameQuality(frame(10), width, height), "too_dark");
assert.equal(evaluateFrameQuality(frame(245), width, height), "too_bright");

const blurry = frame(128);
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  const value = (x + y) % 2 ? 127 : 129;
  const offset = (y * width + x) * 4;
  blurry[offset] = blurry[offset + 1] = blurry[offset + 2] = value;
}
assert.equal(evaluateFrameQuality(blurry, width, height), "too_blurry");

const sharp = frame(128);
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  const value = (x + y) % 2 ? 20 : 235;
  const offset = (y * width + x) * 4;
  sharp[offset] = sharp[offset + 1] = sharp[offset + 2] = value;
}
assert.equal(evaluateFrameQuality(sharp, width, height), "ready");

console.log("Camera quality smoke test passed.");
