import type { Metadata } from "next";
import Link from "next/link";
import { PublicInfoPage } from "@/components/public/public-info-page";

export const metadata: Metadata = { title: "Support" };

export default function SupportPage() {
  return <PublicInfoPage title="Support" intro="Get help with access, scanning, connectivity, or an incorrect asset record.">
    <section><h2>Access</h2><p>Asset Management does not offer public signup. Ask your organisation administrator for an invitation or role change. Password and Microsoft sign-in controls appear only when enabled for your organisation.</p></section>
    <section><h2>Android app</h2><p>The installed app remains in the launcher and may appear in Recents. Deleting the downloaded APK does not uninstall the app. The 2.0.0 signing migration requires one uninstall and reinstall; later versions update in place.</p></section>
    <section><h2>Offline work</h2><p>Stocktake captures show when they are waiting to sync. Keep the app installed and retry after the connection returns; do not clear application storage while work is queued.</p></section>
    <section><h2>Contact</h2><p>Contact your organisation administrator first. Include the time, affected asset tag, screen, and request ID shown with any error—never include a password.</p><p><Link href="/data-request">Data and account request</Link></p></section>
  </PublicInfoPage>;
}
