"use client";

import { useRef, useState } from "react";
import { Download, Upload, X } from "lucide-react";
import { assetTypes } from "@/lib/assets/asset-specs";
import { AccessibleDialog } from "@/components/shared/accessible-dialog";

type AllocationInput = { rowNumber: number; employeeEmail: string; assetType: string; serialNumber: string };
type AllocationPreview = AllocationInput & {
  status: string;
  message: string;
  employeeName?: string;
  assetTag?: string;
  currentOwner?: string;
};
type PreviewResult = { rows: AllocationPreview[]; ready: number; needsAttention: number };
const columns = ["Employee Email", "Asset Type", "Serial Number"];
const normalise = (value: unknown) => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");

export function BulkAllocationDialog({ close, saved }: { close: () => void; saved: (count: number, emailed: boolean) => Promise<void> }) {
  const [rows, setRows] = useState<AllocationInput[]>([]);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyMessage, setBusyMessage] = useState("");
  const input = useRef<HTMLInputElement>(null);

  async function downloadTemplate() {
    setError("");
    try {
      const { default: writeXlsxFile } = await import("write-excel-file/browser");
      await writeXlsxFile([
        {
          sheet: "Instructions",
          data: [
            [{ value: "Bulk allocation template", fontWeight: "bold" }],
            ["Enter rows on the Allocations sheet without changing the column headings."],
            ["Employee Email must match an active employee. Asset Type and Serial Number must match an available asset already registered in the application."],
            ["Blank cells can be completed in the upload preview. Saving creates allocations and the usual handover records."],
          ],
          columns: [{ width: 110 }],
          stickyRowsCount: 1,
        },
        {
          sheet: "Allocations",
          data: [columns.map((value) => ({ value, fontWeight: "bold" as const }))],
          columns: columns.map((value) => ({ width: value === "Employee Email" ? 36 : 24 })),
          stickyRowsCount: 1,
        },
      ]).toFile("bulk-allocation-template.xlsx");
    } catch {
      setError("Unable to create the Excel template.");
    }
  }

  async function review(nextRows = rows) {
    if (!nextRows.length) return;
    setBusy(true);
    setBusyMessage("Checking allocation rows…");
    setError("");
    try {
      const response = await fetch("/api/assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "previewBulkAllocation", rows: nextRows }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Unable to preview the spreadsheet.");
      setPreview(result.result);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : "Unable to preview the spreadsheet.");
    } finally {
      setBusy(false);
      setBusyMessage("");
    }
  }

  async function readFile(file?: File) {
    setRows([]);
    setPreview(null);
    setError("");
    setFileName(file?.name || "");
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".xlsx")) {
      setError("Choose an Excel (.xlsx) file created from the bulk allocation template.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("Choose a spreadsheet smaller than 10 MB.");
      return;
    }
    setBusy(true);
    setBusyMessage("Reading spreadsheet…");
    try {
      const { readSheet } = await import("read-excel-file/browser");
      let table: unknown[][];
      try { table = await readSheet(file, "Allocations"); }
      catch { table = await readSheet(file, 1); }
      if (table.length < 2) throw new Error("The spreadsheet has no allocation rows.");
      const headers = table[0].map(normalise);
      const indexes = columns.map((column) => headers.indexOf(normalise(column)));
      if (indexes.some((index) => index < 0)) throw new Error("The file must include Employee Email, Asset Type, and Serial Number headings from the template.");
      const mapped = table.slice(1)
        .map((row, index) => ({ row, rowNumber: index + 2 }))
        .filter(({ row }) => row.some((value) => value != null && String(value).trim()))
        .map(({ row, rowNumber }) => ({
          rowNumber,
          employeeEmail: String(row[indexes[0]] ?? "").trim(),
          assetType: String(row[indexes[1]] ?? "").trim(),
          serialNumber: String(row[indexes[2]] ?? "").trim(),
        }));
      if (!mapped.length) throw new Error("The spreadsheet has no allocation rows.");
      if (mapped.length > 1000) throw new Error("Upload up to 1,000 allocation rows at a time.");
      setRows(mapped);
      await review(mapped);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : "Unable to read the spreadsheet.");
    } finally {
      setBusy(false);
      setBusyMessage("");
    }
  }

  function edit(index: number, key: keyof AllocationInput, value: string) {
    setRows((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, [key]: value } : row));
  }

  async function save() {
    setBusy(true);
    setBusyMessage("Saving assignments…");
    setError("");
    try {
      const response = await fetch("/api/assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "bulkAssign", rows }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (result.result) setPreview(result.result);
        throw new Error(result.error || "Unable to save the allocations.");
      }
      await saved(result.result.imported, result.result.handoverEmailSent);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : "Unable to save the allocations.");
    } finally {
      setBusy(false);
      setBusyMessage("");
    }
  }

  const previewMatches = Boolean(preview && preview.rows.length === rows.length && preview.rows.every((row, index) =>
    row.employeeEmail === rows[index].employeeEmail.trim().toLowerCase() && row.assetType.toLowerCase() === rows[index].assetType.trim().toLowerCase() && row.serialNumber === rows[index].serialNumber.trim().toUpperCase(),
  ));
  const canSave = previewMatches && preview?.needsAttention === 0;

  return (
    <AccessibleDialog labelledBy="bulk-allocation-title" close={close} className="dialog import-dialog bulk-allocation-dialog">
      <header className="dialog-head">
        <h2 id="bulk-allocation-title">Bulk Assign</h2>
        <button type="button" onClick={close} aria-label="Close bulk allocation"><X size={18} /></button>
      </header>
      <div className="import">
        <p>Upload allocations by employee email, asset type, and serial number. Devices must already be registered and available.</p>
        <div className="import-steps">
          <button type="button" onClick={() => void downloadTemplate()}><Download size={16} />Download Excel template</button>
          <button type="button" onClick={() => input.current?.click()} disabled={busy}><Upload size={16} />Import Excel</button>
          <input ref={input} className="bulk-allocation-file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void readFile(file); }} aria-label="Import bulk allocation Excel file" />
        </div>
        {fileName && <small>Selected file: <strong>{fileName}</strong></small>}
        {error && <p className="error" role="alert">{error}</p>}
        {busyMessage && <p role="status">{busyMessage}</p>}
        {rows.length > 0 && <>
          {preview && previewMatches ? <>
          <div className="import-summary" aria-live="polite">
            <span><strong>{preview.rows.length}</strong>Rows</span>
            <span><strong>{preview.ready}</strong>Ready for new assignment</span>
            <span className={preview.needsAttention ? "has-errors" : ""}><strong>{preview.needsAttention}</strong>Needs attention</span>
          </div>
          </> : preview && <p role="status">Rows changed. Refresh the preview before saving.</p>}
          <p className="form-note">Assets marked ready are already in the register. Edit missing or incorrect values, then refresh the preview. Already assigned devices cannot be assigned again.</p>
          <div className="import-preview bulk-allocation-preview">
            <table>
              <thead><tr><th>Employee Email</th><th>Asset Type</th><th>Serial Number</th><th>Preview</th><th><span className="import-sr-only">Row actions</span></th></tr></thead>
              <tbody>{rows.map((row, index) => {
                const status = preview?.rows[index];
                return <tr key={`${row.rowNumber}-${index}`}>
                  <td><input aria-label={`Row ${row.rowNumber} employee email`} type="email" value={row.employeeEmail} onChange={(event) => edit(index, "employeeEmail", event.target.value)} /></td>
                  <td><select aria-label={`Row ${row.rowNumber} asset type`} value={assetTypes.find((type) => type.toLowerCase() === row.assetType.toLowerCase()) || ""} onChange={(event) => edit(index, "assetType", event.target.value)}><option value="">Select type</option>{assetTypes.map((type) => <option key={type}>{type}</option>)}</select></td>
                  <td><input aria-label={`Row ${row.rowNumber} serial number`} value={row.serialNumber} onChange={(event) => edit(index, "serialNumber", event.target.value)} /></td>
                  <td><strong>{previewMatches ? status?.status === "Ready to assign" ? "Already added · Ready to assign" : status?.status || "Review changes" : "Review changes"}</strong><small>{previewMatches ? `${status?.assetTag ? `${status.assetTag} · ` : ""}${status?.message || "Select Review Preview to check edited values."}` : "Select Review Preview to check edited values."}</small></td>
                  <td><button type="button" className="table-action" onClick={() => setRows((current) => current.filter((_, rowIndex) => rowIndex !== index))} aria-label={`Remove row ${row.rowNumber}`}>Remove</button></td>
                </tr>;
              })}</tbody>
            </table>
          </div>
          <div className="dialog-actions">
            <button type="button" onClick={() => void review()} disabled={busy || !rows.length}>Refresh Preview</button>
            <button type="button" className="primary" onClick={() => void save()} disabled={busy || !canSave}>Save {preview?.ready || 0} assignment{preview?.ready === 1 ? "" : "s"}</button>
          </div>
        </>}
      </div>
    </AccessibleDialog>
  );
}
