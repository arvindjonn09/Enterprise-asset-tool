const kindOrder = ["procured", "assigned", "returned", "repair", "decommissioned"];

// Assignments, returns and decommissions store a date only; repairs store a full timestamp. Compare the day first.
// ponytail: same-day order between date-only and repair events comes from kindOrder, so a repair closed and reassigned on one day lists the assignment first. Upgrade path: store times on allocations.
export function compareLifecycleEvents(a, b) {
  return a.date.slice(0, 10).localeCompare(b.date.slice(0, 10)) ||
    kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind) ||
    a.date.localeCompare(b.date);
}
