"use client";

import { type FormEvent, useEffect, useState } from "react";
import { Plus, X } from "lucide-react";

export function AssetModels({ brands, modelsByBrand, onAdd, onRemove }: {
  brands: string[];
  modelsByBrand: Record<string, string[]>;
  onAdd: (form: HTMLFormElement) => Promise<void>;
  onRemove: (model: string) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string }>();
  const brandNames = new Map(brands.map(brand => [brand.toLowerCase(), brand]));
  const groups = new Map<string, { label: string; models: string[] }>();
  for (const [brand, models] of Object.entries(modelsByBrand)) {
    if (!models.length) continue;
    const key = brand.toLowerCase();
    const existing = groups.get(key);
    if (existing) existing.models.push(...models);
    else groups.set(key, { label: (brandNames.get(key) ?? brand) || "No brand", models: [...models] });
  }
  const sortedGroups = [...groups].sort(([, left], [, right]) => left.label.localeCompare(right.label));

  useEffect(() => {
    if (message?.kind !== "success") return;
    const timer = window.setTimeout(() => setMessage(undefined), 2500);
    return () => window.clearTimeout(timer);
  }, [message]);

  async function addModel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const model = String(new FormData(form).get("name") || "").trim();
    setMessage(undefined);
    setSaving(true);
    try {
      await onAdd(form);
      setMessage({ kind: "success", text: `Added ${model}.` });
    } catch (error) {
      setMessage({ kind: "error", text: error instanceof Error ? error.message : "Unable to add asset model." });
    } finally {
      setSaving(false);
    }
  }

  return <>
    <form className="reference-form" onSubmit={addModel}>
      <input name="type" type="hidden" value="model" />
      <label>
        Asset Brand
        <select name="brand" required defaultValue="" disabled={saving}>
          <option value="" disabled>Select brand</option>
          {brands.map(brand => <option key={brand}>{brand}</option>)}
        </select>
      </label>
      <label>Asset Model<input name="name" required maxLength={100} disabled={saving} /></label>
      <button className="primary" disabled={saving}>
        <Plus size={16} aria-hidden="true" />{saving ? "Adding…" : "Add Asset Model"}
      </button>
      <p className="asset-model-feedback" data-error={message?.kind === "error"} role="status">{message?.text}</p>
    </form>
    <div className="asset-model-groups">
      {sortedGroups.length ? sortedGroups.map(([key, { label, models }]) => (
        <details key={key}>
          <summary>
            {label}
            <small>{models.length} {models.length === 1 ? "model" : "models"}</small>
          </summary>
          <div className="reference-values">
            {models.sort((left, right) => left.localeCompare(right)).map(model => (
              <span key={model}>
                {model}
                <button type="button" aria-label={`Remove ${model}`} title={`Remove ${model}`} onClick={() => onRemove(model)}>
                  <X size={13} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        </details>
      )) : <small>None added</small>}
    </div>
  </>;
}
