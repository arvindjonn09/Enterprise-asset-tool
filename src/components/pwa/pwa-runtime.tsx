"use client";

import { useEffect, useState } from "react";
import { AppUpdatePrompt } from "./app-update-prompt";

export async function clearOfflineCache() {
  if (!("caches" in window)) return;
  const names = await caches.keys();
  const legacy = names.filter((name) => !name.startsWith("asset-management-static-") && (name.startsWith("asset-management-") || name.startsWith("assethalo-")));
  await Promise.all(legacy.map((name) => caches.delete(name)));
}

export function PwaRuntime() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const android = navigator.userAgent.includes("AssetHaloAndroid/") || navigator.userAgent.includes("AssetManagementAndroid/");
    const native = android || navigator.userAgent.includes("AssetHaloWindows/");
    const keepInApp = (event: MouseEvent) => {
      if (!native && !standalone) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (link && !link.hasAttribute("download") && link.origin === location.origin) link.target = "_self";
    };
    document.addEventListener("click", keepInApp, true);
    document.documentElement.dataset.appMode = native ? "native" : standalone ? "standalone" : "browser";
    const connectivityTimer = window.setTimeout(() => setOffline(!navigator.onLine));
    const online = () => setOffline(false);
    const offlineListener = () => setOffline(true);
    window.addEventListener("online", online);
    window.addEventListener("offline", offlineListener);

    const relatedApps = (navigator as Navigator & { getInstalledRelatedApps?: () => Promise<Array<{ platform: string; id?: string }>> }).getInstalledRelatedApps;
    if (relatedApps) void relatedApps.call(navigator).then((apps) => {
      if (apps.some((app) => app.platform === "play" && (!process.env.NEXT_PUBLIC_ANDROID_PACKAGE_NAME || app.id === process.env.NEXT_PUBLIC_ANDROID_PACKAGE_NAME))) document.documentElement.dataset.nativeInstalled = "true";
    }).catch(() => undefined);

    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" })
      .catch(() => undefined);
    return () => {
      document.removeEventListener("click", keepInApp, true);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offlineListener);
      window.clearTimeout(connectivityTimer);
    };
  }, []);

  return <>{offline && <div className="connectivity-banner" role="status">Offline · saved work will sync when connection returns</div>}<AppUpdatePrompt /></>;
}
