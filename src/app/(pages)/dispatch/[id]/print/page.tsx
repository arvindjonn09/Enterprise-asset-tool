import "./print.css";

import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AssetManagementNotFoundError,
  getDispatchPackingSlip,
} from "@/lib/assets/asset-management";
import { requireAuthenticatedAppAccess } from "@/lib/auth/page-auth";
import { PrintButton } from "@/components/shared/print-button";

export default async function DispatchPackingSlip({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [user, { id }] = await Promise.all([
    requireAuthenticatedAppAccess(),
    params,
  ]);
  let dispatch;
  try {
    dispatch = getDispatchPackingSlip(id, user);
  } catch (error) {
    if (error instanceof AssetManagementNotFoundError) notFound();
    throw error;
  }
  return (
    <main className="packing-page">
      <div className="packing-actions">
        <Link href="/assets?view=dispatch">Back to Dispatch</Link>
        <PrintButton />
      </div>
      <article className="packing-slip">
        <header>
          <div>
            <small>Asset Management</small>
            <h1>Device Dispatch</h1>
          </div>
          <strong>PACKING SLIP</strong>
        </header>
        <section className="packing-summary">
          <div><span>Employee</span><strong>{dispatch.employeeName}</strong></div>
          <div><span>Location</span><strong>{dispatch.employeeLocation}</strong></div>
          <div><span>Dispatch date</span><strong>{dispatch.dispatchedAt}</strong></div>
          <div><span>Courier</span><strong>{dispatch.courierName}</strong></div>
          <div className="tracking"><span>Tracking ID</span><strong>{dispatch.trackingId}</strong></div>
          <div className="tracking-link"><span>Tracking link</span><a href={dispatch.trackingUrl}>{dispatch.trackingUrl}</a></div>
        </section>
        <section className="packing-devices">
          <h2>Devices ({dispatch.devices.length})</h2>
          {dispatch.devices.map((device) => (
            <article key={device.allocationId}>
              <h3>{device.assetTag}</h3>
              <dl>
                <div><dt>Type</dt><dd>{device.assetType}</dd></div>
                <div><dt>Brand / model</dt><dd>{[device.brand, device.model].filter(Boolean).join(" ") || "—"}</dd></div>
                <div><dt>Processor</dt><dd>{device.processor || "—"}</dd></div>
                <div><dt>RAM</dt><dd>{device.ram || "—"}</dd></div>
                <div><dt>Storage</dt><dd>{device.ssd || "—"}</dd></div>
              </dl>
            </article>
          ))}
        </section>
        <footer>This packing slip intentionally excludes serial numbers and confidential asset data.</footer>
      </article>
    </main>
  );
}
