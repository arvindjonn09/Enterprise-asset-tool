import { sydneyDate } from "../../components/dashboard/warranty-summary.ts";

export function contractorManagerOptional(now = new Date()) {
  return sydneyDate(now) <= "2027-01-10";
}
