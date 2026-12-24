"use client";

import { useState } from "react";
import { blocksAssignment, conditionChoices } from "@/lib/assets/desktop-register";

export function ReturnConditionFields({ initialCondition }: { initialCondition: string }) {
  const [condition, setCondition] = useState(initialCondition);
  const [status, setStatus] = useState("Available");
  function changeCondition(value: string) {
    setCondition(value);
    if (blocksAssignment(value) && status === "Available") setStatus("In Repair");
  }
  return <>
    <label><span>Condition at return</span><select name="conditionAtReturn" value={condition} onChange={event => changeCondition(event.target.value)}>
      {conditionChoices.map(value => <option key={value}>{value}</option>)}
    </select></label>
    <label><span>Status after return</span><select name="resultingStatus" value={status} onChange={event => setStatus(event.target.value)}>
      <option value="Available" disabled={blocksAssignment(condition)}>Available (instock)</option>
      <option value="In Repair">Send for repair</option>
      <option value="Lost">Mark as lost</option>
    </select></label>
  </>;
}
