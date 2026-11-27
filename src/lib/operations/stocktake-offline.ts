"use client";

export type QueuedStocktakeItem = {
  id: string;
  scope: string;
  stocktakeId: string;
  kind: "observation" | "photo";
  payload: Record<string, string | number>;
  file?: Blob;
  fileName?: string;
  createdAt: string;
  error?: string;
};

const databaseName = "asset-management-stocktake";
const storeName = "queue";

function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const request = action(tx.objectStore(storeName));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    tx.oncomplete = () => db.close();
  });
}

export async function queueStocktakeItem(item: QueuedStocktakeItem) {
  await transaction("readwrite", (store) => store.put(item));
  window.dispatchEvent(new CustomEvent("stocktake-queue-changed", { detail: { stocktakeId: item.stocktakeId } }));
}

export async function queuedStocktakeItems(scope: string, stocktakeId?: string) {
  const rows = await transaction<QueuedStocktakeItem[]>("readonly", (store) => store.getAll());
  return rows.filter((row) => row.scope === scope && (!stocktakeId || row.stocktakeId === stocktakeId))
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

export async function removeQueuedStocktakeItem(id: string, stocktakeId: string) {
  await transaction("readwrite", (store) => store.delete(id));
  window.dispatchEvent(new CustomEvent("stocktake-queue-changed", { detail: { stocktakeId } }));
}

export async function markQueuedStocktakeError(item: QueuedStocktakeItem, error: string) {
  await transaction("readwrite", (store) => store.put({ ...item, error }));
  window.dispatchEvent(new CustomEvent("stocktake-queue-changed", { detail: { stocktakeId: item.stocktakeId } }));
}

export async function sendQueuedStocktakeItem(item: QueuedStocktakeItem) {
  if (item.kind === "photo") {
    if (!item.file) throw new Error("The queued photo is unavailable.");
    const form = new FormData();
    for (const [key, value] of Object.entries(item.payload)) form.set(key, String(value));
    form.set("photo", new File([item.file], item.fileName || "stocktake.jpg", { type: item.file.type || "image/jpeg" }));
    const response = await fetch("/api/stocktake-photos", { method: "POST", body: form });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Unable to upload the queued photo.");
    return result;
  }
  const response = await fetch("/api/operations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(item.payload),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Unable to save the queued scan.");
  return result;
}
