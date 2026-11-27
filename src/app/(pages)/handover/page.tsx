import type { Metadata } from "next";
import { PublicHandover } from "@/components/public/public-handover";
import "./public-handover.css";

// The page URL carries a one-time token; never send it to other sites in Referer.
export const metadata: Metadata = { referrer: "no-referrer" };

export default async function HandoverPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token = "" } = await searchParams;
  return <PublicHandover token={token} />;
}
