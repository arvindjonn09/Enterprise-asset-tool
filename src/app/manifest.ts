import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  const androidPackage = process.env.ANDROID_PACKAGE_NAME?.trim();
  return {
    id: "/",
    name: "Asset Management",
    short_name: "Asset Inventory",
    description: "Every asset. Accounted for.",
    start_url: "/overview",
    scope: "/",
    display: "standalone",
    background_color: "#f4f6f8",
    theme_color: "#0055B9",
    orientation: "any",
    categories: ["business", "productivity"],
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    shortcuts: [
      { name: "Dispatch", url: "/dispatch" },
      { name: "Handovers", url: "/handovers" },
      { name: "Stocktakes", short_name: "Stocktakes", url: "/stocktakes" },
      { name: "Assets", short_name: "Assets", url: "/assets" },
    ],
    related_applications: [
      ...(androidPackage ? [{ platform: "play", id: androidPackage, url: `https://play.google.com/store/apps/details?id=${androidPackage}` }] : []),
    ],
    prefer_related_applications: Boolean(androidPackage),
  };
}
