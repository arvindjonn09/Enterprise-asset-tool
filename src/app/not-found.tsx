import Link from "next/link";

export default function NotFoundPage() {
  return (
    <main className="route-state">
      <div className="route-state-card">
        <span className="route-state-mark" aria-hidden="true">404</span>
        <h1>Page not found</h1>
        <p>The page may have moved or you may not have access to it.</p>
        <Link href="/overview">Return to overview</Link>
      </div>
    </main>
  );
}
