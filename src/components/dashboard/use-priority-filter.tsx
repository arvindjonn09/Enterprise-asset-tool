"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { priorityPeriod, priorityStatus } from "@/lib/dashboard/user-priorities";

export function usePriorityFilter(work: "onboarding" | "offboarding", records: unknown) {
  const params = useSearchParams();
  const status = priorityStatus(params.get("priority"));
  const active = params.has("priority");
  const query = new URLSearchParams(params.toString());
  query.set("work", work);
  const key = query.toString();
  const [result, setResult] = useState<{ key: string; records: unknown; ids?: string[]; error?: boolean } | null>(null);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    fetch(`/api/overview/users/priorities?${key}`, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("Unable to load priority filter");
        const data = await response.json();
        if (!Array.isArray(data.matchingIds)) throw new Error("Missing priority matches");
        if (!controller.signal.aborted) setResult({ key, records, ids: data.matchingIds });
      })
      .catch(() => { if (!controller.signal.aborted) setResult({ key, records, error: true }); });
    return () => controller.abort();
  }, [active, key, records]);
  const current = result?.key === key && result.records === records;
  const loading = active && !current;
  const error = active && current && result.error;
  const location = params.get("column") || params.get("site") || params.get("area") || params.get("country") || params.get("region") || "All regions";
  return {
    active,
    matches: (id: string) => !active || Boolean(current && result.ids?.includes(id)),
    banner: active ? <div role="status"><p>{location} · {status || "Invalid priority"} · {priorityPeriod(params.get("period"))}. <Link href={`/${work}`}>Clear priority filter</Link></p>{loading ? <p>Loading matching requests…</p> : error ? <p role="alert">Priority filter could not be loaded. Refresh to try again.</p> : !result?.ids?.length ? <p>No matching requests.</p> : <p>{result.ids.length} matching requests.</p>}</div> : null,
  };
}
