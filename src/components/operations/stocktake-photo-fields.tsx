"use client";

import { useMemo, useRef, useState } from "react";
import { Copy } from "lucide-react";
import { compatibleModelNames, type AssetModelOption } from "@/lib/assets/asset-model-name";

export type PhotoReferenceData = { assetOwners: string[]; modelOptions: AssetModelOption[] };

export function StocktakeModelField({ brand, deviceType, model, optional, catalogue, onChange }: {
  deviceType: string;
  brand: string;
  model: string;
  optional: boolean;
  catalogue: PhotoReferenceData["modelOptions"] | null | undefined;
  onChange: (model: string) => void;
}) {
  const picker = useRef<HTMLDetailsElement>(null);
  const [query, setQuery] = useState("");
  const models = useMemo(() => catalogue ? compatibleModelNames(catalogue, brand, deviceType) : [], [catalogue, brand, deviceType]);
  const search = query.trim().toLowerCase();
  const matching = models.filter((name) => name.toLowerCase().includes(search));

  return <div className="stocktake-model-field">
    <label><span>{optional ? "Model / device name (optional)" : "Model / device name"}</span>
      <input name="model" required={!optional} value={model} onChange={(event) => onChange(event.target.value)} placeholder={optional ? "Enter if known" : "Enter or select a model"} />
    </label>
    <details ref={picker} className="stocktake-model-picker">
      <summary>Search registered models</summary>
      {!brand.trim() || !deviceType ? <small>Choose a type and enter a brand to see registered models.</small>
        : catalogue === undefined ? <small role="status">Loading registered models…</small>
        : catalogue === null ? <small role="status">Catalogue unavailable. Reload the stocktake page to try again.</small>
        : <>
          <label><span>Search models for {brand.trim()}</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} /></label>
          {matching.length ? <ul className="stocktake-model-options">
            {matching.map((name) => <li key={name}><button type="button" onClick={() => {
              onChange(name);
              setQuery("");
              if (picker.current) picker.current.open = false;
              picker.current?.querySelector("summary")?.focus();
            }}>{name}</button></li>)}
          </ul> : <small role="status">{query.trim() ? "No models match this search." : "No models are registered for this brand and type."}</small>}
        </>}
    </details>
  </div>;
}

export function StocktakePhotoText({ text }: { text: string }) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [feedback, setFeedback] = useState("");

  async function copyText() {
    if (!input.current) return;
    const field = input.current;
    const selected = field.value.slice(field.selectionStart, field.selectionEnd);
    try {
      await navigator.clipboard.writeText(selected || field.value);
      setFeedback(selected ? "Selected text copied." : "Photo text copied.");
    } catch {
      field.focus();
      if (!selected) field.select();
      setFeedback("Use your device’s Copy command to copy the selected text.");
    }
  }

  return <details className="stocktake-photo-text">
    <summary>Text from photo</summary>
    {text.trim() ? <>
      <textarea ref={input} aria-label="Text read from photo" value={text} readOnly rows={5} />
      <button type="button" onClick={() => void copyText()}><Copy size={15} aria-hidden="true" />Copy text</button>
      {feedback && <small role="status">{feedback}</small>}
    </> : <small>No text was captured for this photo.</small>}
  </details>;
}
