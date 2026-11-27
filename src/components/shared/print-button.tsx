"use client";

import { Printer } from "lucide-react";

export function PrintButton() {
  return (
    <button className="packing-print" onClick={() => window.print()}>
      <Printer size={17} />
      Print packing slip
    </button>
  );
}
