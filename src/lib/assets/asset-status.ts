import { sydneyDate } from "../../components/dashboard/warranty-summary.ts";

export const decommissionRetirementDeadline = "30 December 2026 (Sydney time)";

export function canMoveDecommissionedToRetired(status: unknown, now = new Date()) {
  return status === "Decommissioned" && sydneyDate(now) <= "2026-12-30";
}

export const assetStatusDescriptions: Readonly<Record<string, string>> = {
  Assigned: "Currently issued to a user.",
  Retired: "Unusable and still held in office stock.",
  Decommissioned: "Retired and donated, scrapped or given away.",
  Reserved: "Set aside for a user whose identity is yet to be confirmed.",
  Available: "Held in IT stock and available for use.",
};
