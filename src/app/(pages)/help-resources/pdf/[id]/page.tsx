import { notFound } from "next/navigation";
import { requireAuthenticatedAppAccess } from "@/lib/auth/page-auth";
import { getDb } from "@/lib/database/assets-db";
import { getItem, visible, migrateHelpResources } from "@/lib/help-resources/core.mjs";
import { PdfViewer } from "@/components/help-resources/pdf-viewer";

export const metadata = { title: "Document preview", robots: { index: false, follow: false } };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireAuthenticatedAppAccess({ allowFinancial: true });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = getDb(); migrateHelpResources(db);
  try { const item = getItem(db, user, id); if (item.kind !== "file" || item.mime !== "application/pdf" || !visible(db, user, item)) notFound(); }
  catch { notFound(); }
  return <PdfViewer id={id} />;
}
