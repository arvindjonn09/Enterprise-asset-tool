import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/operations/device-label.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { deviceLabelEvidence, lenovoBoxSerials } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);

assert.equal(deviceLabelEvidence("ordinary office wall and chair"), "");
assert.equal(deviceLabelEvidence("Lenovo ThinkPad T14 Gen 5"), "brand or model");
assert.equal(deviceLabelEvidence("Dell Latitude 7450"), "brand or model");
assert.equal(deviceLabelEvidence("Dell Dock WD22TB4"), "brand or model");
assert.equal(deviceLabelEvidence("Type 40B0 Universal USB-C Dock"), "dock");
assert.equal(deviceLabelEvidence("Service Tag: 8ABC123"), "serial number");
assert.equal(deviceLabelEvidence("CustomBook ZX9000", ["CustomBook ZX9000"]), "configured model");
assert.equal(deviceLabelEvidence("", [], true), "barcode");

assert.deepEqual(lenovoBoxSerials("ThinkVision T27h-30\nS/N\n\nV5RRP531\nMTM 63A3GAR1AU", []).values, ["V5RRP531"]);
assert.deepEqual(lenovoBoxSerials("(S)Serial Number\nV5RRP531", []).values, ["V5RRP531"]);
assert.deepEqual(lenovoBoxSerials("(1S) MT/MOD.Serial Number 63A3GAR1AUV5RRP531", []).values, ["V5RRP531"]);
assert.deepEqual(lenovoBoxSerials("ThinkVision", ["SV5RRP531", "1S63A3GAR1AUV5RRP531", "V5RRP531"]).values, ["V5RRP531"]);
assert.deepEqual(lenovoBoxSerials("", ["1S63A3GAR1AUV5RRP531"]), { values: ["V5RRP531"], hasBarcode: true });
assert.deepEqual(lenovoBoxSerials("S/N V5RRP531\nMT/MOD. Serial Number 63A3GARIAUV5RRPS31", []),
  { values: ["V5RRP531"], hasBarcode: false });
assert.deepEqual(lenovoBoxSerials("ThinkVision S/N V5RRP531", ["SV5RRP532"]).values, ["V5RRP532", "V5RRP531"]);
assert.deepEqual(lenovoBoxSerials("ThinkVision\nMTM 63A3GAR1AU", ["31P63A3GAR1AU", "94BDBE109D7F"]).values, []);
assert.deepEqual(lenovoBoxSerials("ThinkPad S/N PF123456", ["PF123456"]).values, []);
assert.deepEqual(lenovoBoxSerials("Service Tag: SV5RRP531", ["SV5RRP531"]).values, []);

for (const [part, serial] of [
  ["64A5MAR6AU", "V90FWYV1"],
  ["64A5MAR6AU", "V90FWYVL"],
  ["4X31R64400", "KT501BMA"],
  ["40B00300AU", "ZDHQ6J3Y"],
]) {
  const label = "Lenovo P/N: " + part + " S/N: " + serial + " Model SK-8823";
  assert.deepEqual(lenovoBoxSerials(label, ["1P" + part, "S" + serial]).values, [serial]);
  assert.deepEqual(lenovoBoxSerials("(S)S/N:\n" + serial, []).values, [serial]);
  assert.deepEqual(lenovoBoxSerials("(1S)P/N,SN:" + part + serial, []).values, [serial]);
  assert.deepEqual(lenovoBoxSerials("(1S)P/N, S/N: " + part + " " + serial, []).values, [serial]);
  assert.deepEqual(lenovoBoxSerials("", ["1S" + part + serial]).values, [serial]);
}
assert.deepEqual(lenovoBoxSerials("(1S) SERIAL NUMBER 64A5MAR6AU V90FWYVL", []).values, ["V90FWYVL"]);
assert.deepEqual(lenovoBoxSerials("Lenovo P/N: 40B00300AU", ["1P40B00300AU", "GMC014612231"]).values, []);
assert.equal(lenovoBoxSerials("ThinkVision S/N V90FWYV1", ["SV90FWYVL"]).values.length, 2);

console.log("Device label recognition smoke test passed.");
