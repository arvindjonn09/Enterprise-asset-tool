"use client";

import { useId, useMemo, useRef, useState, type KeyboardEvent, type Ref } from "react";

export type ComboboxOption = { id: string; label: string; detail?: string };

// Styled replacement for <input list> + <datalist>: same contract (the typed text is the value, and an option is
// "selected" when the text equals its label), but the popup follows the app theme, matches every word anywhere in
// the label or detail, and behaves the same in every browser. ARIA combobox pattern with keyboard support:
// ArrowDown/ArrowUp move, Enter picks, Escape closes.
export function Combobox({
  options, value, onChange, label, placeholder, required = false, name, id, inputRef, emptyText = "No matches", limit = 50, type = "text",
}: {
  options: ComboboxOption[];
  value: string;
  onChange: (text: string, option?: ComboboxOption) => void;
  label: string;
  placeholder?: string;
  required?: boolean;
  name?: string;
  id?: string;
  inputRef?: Ref<HTMLInputElement>;
  emptyText?: string;
  limit?: number;
  type?: "text" | "email" | "search";
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const blurTimer = useRef<number | undefined>(undefined);
  const matches = useMemo(() => {
    const words = value.toLowerCase().split(/\s+/).filter(Boolean);
    const exact = options.some((option) => option.label === value);
    const pool = !words.length || exact ? options : options.filter((option) => {
      const text = `${option.label} ${option.detail || ""}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
    return pool.slice(0, limit);
  }, [options, value, limit]);

  function pick(option: ComboboxOption) {
    onChange(option.label, option);
    setOpen(false);
  }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) { setOpen(true); setActive(0); return; }
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((index) => (index + step + matches.length) % Math.max(matches.length, 1));
    } else if (event.key === "Enter" && open && matches[active]) {
      event.preventDefault();
      pick(matches[active]);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  }

  const showList = open && options.length > 0;
  return <div className="combobox">
    <input
      ref={inputRef}
      id={id}
      name={name}
      type={type}
      role="combobox"
      aria-label={label}
      aria-autocomplete="list"
      aria-expanded={showList}
      aria-controls={listId}
      aria-activedescendant={showList && matches[active] ? `${listId}-${active}` : undefined}
      autoComplete="off"
      required={required}
      placeholder={placeholder}
      value={value}
      onChange={(event) => { onChange(event.target.value); setOpen(true); setActive(0); }}
      onFocus={() => setOpen(true)}
      onClick={() => setOpen(true)}
      onBlur={() => { blurTimer.current = window.setTimeout(() => setOpen(false), 120); }}
      onKeyDown={onKeyDown}
    />
    {showList && <ul className="combobox-list" id={listId} role="listbox" aria-label={`${label} suggestions`}>
      {matches.map((option, index) => <li
        key={option.id}
        id={`${listId}-${index}`}
        role="option"
        aria-selected={index === active}
        className={index === active ? "active" : undefined}
        onMouseEnter={() => setActive(index)}
        // mousedown keeps focus in the input, so blur does not close the list before the pick.
        onMouseDown={(event) => { event.preventDefault(); window.clearTimeout(blurTimer.current); pick(option); }}
      >
        <span>{option.label}</span>{option.detail && <small>{option.detail}</small>}
      </li>)}
      {!matches.length && <li className="combobox-empty" role="presentation">{emptyText}</li>}
    </ul>}
  </div>;
}
