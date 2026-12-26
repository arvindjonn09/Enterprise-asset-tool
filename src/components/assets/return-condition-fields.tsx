"use client";

import { useState } from "react";
import { blocksAssignment, conditionChoices } from "@/lib/assets/desktop-register";

function ConfirmChange({ prior, current }: { prior: string; current: string }) {
  if (!prior || prior === current) return null;
  return <label><input key={current} type="checkbox" required aria-label="Confirm condition change" />
    Confirm condition change from {prior} to {current}
  </label>;
}

export function AssignmentConditionField({ initialCondition }: { initialCondition: string }) {
  const [condition, setCondition] = useState<string>(conditionChoices.find(value => value === initialCondition) ?? "");
  return <>
    <label><span>Condition</span><select required name="conditionAtAssignment" value={condition} onChange={event => setCondition(event.target.value)}>
      <option value="" disabled>Select condition</option>
      {conditionChoices.filter(value => !blocksAssignment(value)).map(value => <option key={value}>{value}</option>)}
    </select></label>
    <ConfirmChange prior={initialCondition} current={condition} />
  </>;
}

export function ReturnConditionFields({ initialCondition }: { initialCondition: string }) {
  const [condition, setCondition] = useState<string>(conditionChoices.find(value => value === initialCondition) ?? "");
  const [status, setStatus] = useState(blocksAssignment(initialCondition) ? "In Repair" : "Available");
  function changeCondition(value: string) {
    setCondition(value);
    if (blocksAssignment(value) && status === "Available") setStatus("In Repair");
  }
  return <>
    <label><span>Condition at return</span><select required name="conditionAtReturn" value={condition} onChange={event => changeCondition(event.target.value)}>
      <option value="" disabled>Select condition</option>
      {conditionChoices.map(value => <option key={value}>{value}</option>)}
    </select></label>
    <ConfirmChange prior={initialCondition} current={condition} />
    <label><span>Status after return</span><select name="resultingStatus" value={status} onChange={event => setStatus(event.target.value)}>
      <option value="Available" disabled={blocksAssignment(condition)}>Available (instock)</option>
      <option value="In Repair">Send for repair</option>
      <option value="Lost">Mark as lost</option>
    </select></label>
  </>;
}
