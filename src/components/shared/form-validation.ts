// Whole-form validation for forms marked noValidate: reports every incomplete field at once, by its visible label,
// instead of the browser's one-at-a-time native bubbles. Invalid controls get aria-invalid and the first is focused.
// Returns "" when the form is valid.
export function validateWholeForm(form: HTMLFormElement): string {
  const controls = Array.from(form.elements).filter(
    (element): element is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
      element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement,
  );
  for (const control of controls) control.removeAttribute("aria-invalid");
  const invalid = controls.filter((control) => !control.disabled && !control.checkValidity());
  if (!invalid.length) return "";
  const names: string[] = [];
  const notes: string[] = [];
  for (const control of invalid) {
    control.setAttribute("aria-invalid", "true");
    const label = fieldLabel(control);
    if (label && !names.includes(label)) names.push(label);
    if (control.validity.customError && !notes.includes(control.validationMessage)) notes.push(control.validationMessage);
  }
  invalid[0].focus();
  const list = new Intl.ListFormat("en", { type: "conjunction" }).format(names);
  return [names.length ? `Complete ${list}.` : "", ...notes].filter(Boolean).join(" ");
}

/** Clears the invalid marker as soon as the person edits a flagged field. */
export function clearInvalidOnInput(event: { target: EventTarget | null }) {
  if (event.target instanceof Element) event.target.removeAttribute("aria-invalid");
}

function fieldLabel(control: HTMLElement) {
  const labelled = control.getAttribute("aria-labelledby");
  // A control's own name wins over its group label (a select named "Instock asset" inside "Find an instock asset").
  const text = (labelled && control.ownerDocument.getElementById(labelled)?.textContent)
    || control.getAttribute("aria-label")
    || control.closest("label, .combobox-field, .field")?.querySelector(":scope > span")?.textContent
    || control.closest("fieldset")?.querySelector("legend")?.textContent
    || (control as HTMLInputElement).labels?.[0]?.textContent
    || control.getAttribute("name")
    || "";
  return text.replace(/\*/g, "").replace(/\s+/g, " ").trim();
}
