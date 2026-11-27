import type { Metadata } from "next";
import { PublicInfoPage } from "@/components/public/public-info-page";

export const metadata: Metadata = { title: "Privacy" };

export default function PrivacyPage() {
  return <PublicInfoPage title="Privacy" intro="Asset Management is an invitation-only workplace asset system. This notice describes the information the service uses.">
    <section><h2>Information handled</h2><p>Asset Management stores invited user identity and authentication records, employee directory details supplied by an organisation, equipment identifiers, custody and lifecycle history, stocktake photos, operational notes, audit events, and optional financial records.</p></section>
    <section><h2>Why it is used</h2><p>Information is used to operate asset assignment, return, stocktake, repair, dispatch, handover, reporting, security, and support workflows. It is not sold or used for advertising.</p></section>
    <section><h2>Connected services</h2><p>An organisation may enable Microsoft Entra, Intune, email, Teams, or Power BI integrations. Entra and Intune observations are reconciled for review and do not silently replace Asset Management custody history.</p></section>
    <section><h2>Security and retention</h2><p>Access is organisation-scoped and permission-controlled. Sessions, audit history, backups, and uploaded stocktake evidence are retained according to the organisation&apos;s operational and legal requirements.</p></section>
    <section><h2>Your choices</h2><p>Contact your organisation administrator to correct workplace records, request access, deactivate an account, or start a data request. See the Data and account requests page for the request path.</p></section>
  </PublicInfoPage>;
}
