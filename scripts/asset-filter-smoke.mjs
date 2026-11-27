import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
import { createRequire } from "node:module";

const source = fs.readFileSync(new URL("../src/components/assets/asset-filters.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source.replace('import "./asset-filters.css";', ""), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const exports = {};
new Function("require", "exports", compiled)(createRequire(import.meta.url), exports);
const rows = [
  { id: "1", assetType: "Laptop", status: "Available", location: "CHENNAI", condition: "" },
  { id: "2", assetType: "Laptop", status: "Assigned", location: "SYDNEY", condition: "Good" },
  { id: "3", assetType: "Monitor", status: "Available", location: "SYDNEY", condition: "Good" },
];
assert.equal(exports.filterAssetRows(rows, {}).length, 3);
assert.deepEqual(exports.filterAssetRows(rows, { assetType: "Laptop", status: "Available" }).map(row => row.id), ["1"]);
assert.equal(exports.filterAssetRows(rows, { condition: "Unknown" })[0].id, "1");
assert.equal(exports.filterAssetRows(rows, { location: "missing" }).length, 0);
assert.equal(exports.filterAssetRows(rows.slice(1), { status: "Available" })[0].id, "3");
assert.equal(exports.filterAssetRows(rows, { status: "" }).length, 3);
console.log("Asset filter smoke passed: combined filters, search subset, unknown values, no matches, and reset.");
