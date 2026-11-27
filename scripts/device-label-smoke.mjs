import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/operations/device-label.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { deviceLabelEvidence } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);

assert.equal(deviceLabelEvidence("ordinary office wall and chair"), "");
assert.equal(deviceLabelEvidence("Lenovo ThinkPad T14 Gen 5"), "brand or model");
assert.equal(deviceLabelEvidence("Dell Latitude 7450"), "brand or model");
assert.equal(deviceLabelEvidence("Dell Dock WD22TB4"), "brand or model");
assert.equal(deviceLabelEvidence("Type 40B0 Universal USB-C Dock"), "dock");
assert.equal(deviceLabelEvidence("Service Tag: 8ABC123"), "serial number");
assert.equal(deviceLabelEvidence("CustomBook ZX9000", ["CustomBook ZX9000"]), "configured model");
assert.equal(deviceLabelEvidence("", [], true), "barcode");

console.log("Device label recognition smoke test passed.");
