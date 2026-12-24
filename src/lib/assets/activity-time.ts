const formatter = new Intl.DateTimeFormat("en-AU", {
  timeZone: "Australia/Sydney", day:"2-digit", month:"2-digit", year:"numeric", hour:"numeric", minute:"2-digit", second:"2-digit",
});
export function activityTimestamp(value: string) {
  return value && Number.isFinite(Date.parse(value)) ? formatter.format(new Date(value)) : "—";
}
