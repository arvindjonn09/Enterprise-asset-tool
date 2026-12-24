"use client";

import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { assetModelCategories, assetModelKey, displayAssetModel, modelNameError, type AssetModelEntry } from "@/lib/assets/asset-model-name";

const columns = [
  ["name", "Model"], ["brand", "Brand"], ["category", "Category"], ["assetsInUse", "Assets in use"],
] as const;
type SortKey = typeof columns[number][0];
const brandLabel = (brand: string) => brand || "No brand";

function Highlight({ value, terms }: { value: string; terms: string[] }) {
  if (!terms.length) return value;
  const pattern = terms.map(term => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return value.split(new RegExp(`(${pattern})`, "gi")).map((part, index) =>
    index % 2 ? <mark key={index}>{part}</mark> : part);
}

export function AssetModels({ brands, models, onAdd, onCategorize, onRefresh, onRemove }: {
  brands: string[];
  models: AssetModelEntry[];
  onAdd: (brand: string, name: string, category: string) => Promise<void>;
  onCategorize: (model: AssetModelEntry, category: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  onRemove: (model: AssetModelEntry) => void;
}) {
  const pending = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const feedbackId = useId();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string; field?: "brand" | "name" }>();
  const [query, setQuery] = useState("");
  const [brandFilter, setBrandFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; descending: boolean }>({ key: "brand", descending: false });
  const [changing, setChanging] = useState("");
  const [categoryError, setCategoryError] = useState("");
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const brandNames = new Map(brands.map(brand => [assetModelKey(brand), brand]));
  const entries = models.map(model => ({
    ...model,
    displayName: displayAssetModel(model.name, model.brand),
    displayBrand: brandLabel(brandNames.get(assetModelKey(model.brand)) ?? model.brand),
  }));
  const filterBrands = [...new Set(entries.map(model => model.displayBrand))].sort((a, b) => a.localeCompare(b));
  const filtered = entries.filter(model => {
    const text = [model.name, model.displayName, model.displayBrand, model.category || "Uncategorised"].join(" ").toLowerCase();
    return (!brandFilter || model.displayBrand === brandFilter)
      && (!categoryFilter || (model.category || "Uncategorised") === categoryFilter)
      && terms.every(term => text.includes(term));
  });
  const groups = new Map<string, typeof filtered>();
  for (const model of filtered.sort((a, b) => {
    const comparison = sort.key === "assetsInUse" ? a.assetsInUse - b.assetsInUse
      : sort.key === "brand" ? a.displayBrand.localeCompare(b.displayBrand)
      : sort.key === "name" ? a.displayName.localeCompare(b.displayName)
      : a.category.localeCompare(b.category);
    return comparison * (sort.descending ? -1 : 1) || a.displayName.localeCompare(b.displayName) || a.displayBrand.localeCompare(b.displayBrand);
  })) {
    const group = sort.key === "brand" ? model.displayBrand : "";
    const rows = groups.get(group);
    if (rows) rows.push(model);
    else groups.set(group, [model]);
  }

  useEffect(() => {
    if (message?.kind !== "success") return;
    const timer = window.setTimeout(() => setMessage(undefined), 2500);
    return () => window.clearTimeout(timer);
  }, [message]);

  useEffect(() => {
    if (!saving && message?.field === "name") nameInput.current?.focus();
  }, [message, saving]);

  async function addModel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const brand = event.currentTarget.elements.namedItem("brand") as HTMLSelectElement;
    const name = nameInput.current!;
    const data = new FormData(event.currentTarget);
    const selectedBrand = brand.value;
    const model = name.value.trim();
    const error = selectedBrand ? modelNameError(name.value) : "Choose a brand for this model.";
    if (error) {
      setMessage({ kind: "error", text: error, field: selectedBrand ? "name" : "brand" });
      (selectedBrand ? name : brand).focus();
      return;
    }
    pending.current = true;
    setMessage(undefined);
    setSaving(true);
    try {
      await onAdd(selectedBrand, model, String(data.get("category") || ""));
      name.value = "";
      setMessage({ kind: "success", text: `Added ${model}.` });
      await onRefresh();
    } catch (error) {
      setMessage({ kind: "error", text: error instanceof Error ? error.message : "Unable to add asset model.", field: "name" });
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  async function categorize(model: AssetModelEntry, category: string) {
    setChanging(model.id);
    setCategoryError("");
    try {
      await onCategorize(model, category);
      await onRefresh();
    } catch (error) {
      setCategoryError(error instanceof Error ? error.message : "Unable to save model category.");
    } finally {
      setChanging("");
    }
  }

  function table(rows: typeof filtered, label: string) {
    return <div className="asset-model-table-scroll">
      <table className="asset-model-table" aria-label={label}>
        <thead><tr>{columns.map(([key, title]) => (
          <th key={key} scope="col" aria-sort={sort.key === key ? sort.descending ? "descending" : "ascending" : undefined}>
            <button type="button" onClick={() => setSort(current => ({ key, descending: current.key === key && !current.descending }))}>
              {title}{sort.key === key && <span aria-hidden="true">{sort.descending ? " ↓" : " ↑"}</span>}
            </button>
          </th>
        ))}<th scope="col">Actions</th></tr></thead>
        <tbody>{rows.map(model => (
          <tr key={model.id}>
            <th scope="row" title={model.name}><Highlight value={model.displayName} terms={terms} /></th>
            <td><Highlight value={model.displayBrand} terms={terms} /></td>
            <td>
              <select aria-label={`Category for ${model.displayBrand} ${model.displayName}`} disabled={!!changing}
                className={terms.some(term => (model.category || "Uncategorised").toLowerCase().includes(term)) ? "asset-model-hit" : undefined}
                value={model.category} onChange={event => void categorize(model, event.currentTarget.value)}>
                <option value="">Uncategorised</option>
                {assetModelCategories.map(category => <option key={category}>{category}</option>)}
              </select>
            </td>
            <td>{model.assetsInUse}</td>
            <td><button type="button" aria-label={`Remove ${model.name}`} disabled={model.assetsInUse > 0}
              title={model.assetsInUse ? "This model is referenced by assets" : undefined}
              onClick={() => onRemove(model)}>Remove</button></td>
          </tr>
        ))}</tbody>
      </table>
    </div>;
  }

  return <>
    <div className="reference-form asset-model-filters">
      <label>Search models<input type="search" value={query} onChange={event => setQuery(event.currentTarget.value)}
        placeholder="Model, brand or category" /></label>
      <label>Filter by brand<select value={brandFilter} onChange={event => setBrandFilter(event.currentTarget.value)}>
        <option value="">All brands</option>
        {filterBrands.map(brand => <option key={brand}>{brand}</option>)}
      </select></label>
      <label>Filter by category<select value={categoryFilter} onChange={event => setCategoryFilter(event.currentTarget.value)}>
        <option value="">All categories</option>
        {assetModelCategories.map(category => <option key={category}>{category}</option>)}
        <option>Uncategorised</option>
      </select></label>
      <label>Sort by<select value={sort.key} onChange={event => setSort({ key: event.currentTarget.value as SortKey, descending: false })}>
        {columns.map(([key, title]) => <option key={key} value={key}>{title}</option>)}
      </select></label>
    </div>
    <form className="reference-form asset-model-form" onSubmit={addModel} noValidate>
      <label>
        Asset Brand
        <select name="brand" required defaultValue="" disabled={saving}
          aria-invalid={message?.field === "brand"} aria-describedby={message?.field === "brand" ? feedbackId : undefined}>
          <option value="" disabled>Select brand</option>
          {brands.map(brand => <option key={brand}>{brand}</option>)}
        </select>
      </label>
      <label>Asset Model<input name="name" ref={nameInput} required disabled={saving}
        aria-invalid={message?.field === "name"} aria-describedby={message?.field === "name" ? feedbackId : undefined}
        onPaste={event => {
          const text = event.clipboardData.getData("text/plain");
          if (!/[\t\r\n\u2028\u2029]/.test(text.trim())) return;
          event.preventDefault();
          setMessage({ kind: "error", text: "Paste one model at a time.", field: "name" });
        }}
      /></label>
      <label>Asset Category<select name="category" disabled={saving} defaultValue="">
        <option value="">Uncategorised</option>
        {assetModelCategories.map(category => <option key={category}>{category}</option>)}
      </select></label>
      <button type="submit" className="primary" disabled={saving}>
        <Plus size={16} aria-hidden="true" />{saving ? "Adding…" : "Add Asset Model"}
      </button>
      <p id={feedbackId} className="asset-model-feedback" role="status">{message?.kind === "error" ? message.text : ""}</p>
    </form>
    <p className="asset-model-toast" role="status">{message?.kind === "success" ? message.text : ""}</p>
    {categoryError && <p className="asset-model-feedback" role="alert">{categoryError}</p>}
    <div className="asset-model-groups">
      {!groups.size && <small>{models.length ? "No models match your filters." : "No models added."}</small>}
      {[...groups].map(([brand, rows]) => brand ? <details key={JSON.stringify([brand, query, brandFilter, categoryFilter])}
        open={!!(terms.length || brandFilter || categoryFilter)}>
        <summary><Highlight value={brand} terms={terms} /><small>{rows.length} {rows.length === 1 ? "model" : "models"}</small></summary>
        {table(rows, `${brand} models`)}
      </details> : <div key="all-models">{table(rows, "Asset models")}</div>)}
    </div>
  </>;
}
