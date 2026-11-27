"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="route-state">
      <div className="route-state-card" role="alert">
        <span className="route-state-mark danger" aria-hidden="true">!</span>
        <h1>Something went wrong</h1>
        <p>Your changes were not discarded. Try loading this page again.</p>
        <button onClick={reset}>Try again</button>
      </div>
    </main>
  );
}
