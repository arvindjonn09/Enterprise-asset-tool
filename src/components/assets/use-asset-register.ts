"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export function useAssetRegister<T>(empty: T) {
  const [data, setData] = useState(empty);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const inFlight = useRef<AbortController | null>(null);
  const validator = useRef<string | null>(null);

  const load = useCallback(async () => {
    inFlight.current?.abort();
    const request = new AbortController();
    inFlight.current = request;
    const etag = validator.current;
    setLoading(!etag);
    setError("");
    try {
      const response = await fetch("/api/assets", {
        cache: "no-store",
        signal: request.signal,
        headers: etag ? { "If-None-Match": etag } : undefined,
      });
      if (request.signal.aborted || (response.status === 304 && etag)) return;
      if (response.status === 401 || response.status === 403) {
        validator.current = null;
        setData(empty);
      }
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result?.error || "Unable to load Asset Management.");
      }
      const result: T = await response.json();
      if (request.signal.aborted) return;
      validator.current = response.headers.get("etag");
      setData(result);
    } catch (reason) {
      if (!request.signal.aborted) setError(reason instanceof Error ? reason.message : "Unable to load Asset Management.");
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }, [empty]);

  useEffect(() => () => inFlight.current?.abort(), []);

  return { data, loading, error, load };
}
