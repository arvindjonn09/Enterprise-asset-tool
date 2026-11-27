import type { Metadata } from "next";
import { PublicInfoPage } from "@/components/public/public-info-page";

export const metadata: Metadata = { title: "Data and account requests" };

export default function DataRequestPage() {
  return <PublicInfoPage title="Data and account requests" intro="Workplace accounts and records are controlled by the organisation that invited the user.">
    <section><h2>Request access, correction, export, or deletion</h2><ol><li>Contact your organisation administrator using your verified work address.</li><li>State whether the request concerns your login account, employee record, custody acknowledgements, or another record.</li><li>The administrator verifies identity, applies the organisation&apos;s retention obligations, and confirms the outcome.</li></ol></section>
    <section><h2>What deletion means</h2><p>An account can be deactivated immediately. Some custody, security, financial, backup, or audit records may need to remain for accountability or legal obligations and will be restricted rather than silently altered.</p></section>
    <section><h2>No organisation contact?</h2><p>Use the developer contact displayed on the Google Play listing and include the organisation name and invited email address. Do not send passwords, authentication codes, or equipment photographs.</p></section>
  </PublicInfoPage>;
}
