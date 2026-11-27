"use client";

import { useState } from "react";

export function ProductBrand({ name = "Asset Management" }: { name?: string }) {
  const [logoUnavailable, setLogoUnavailable] = useState(false);
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true">
        {logoUnavailable ? <span>AM</span> : (
          // Use the original logo file without cropping or altering its artwork.
          // eslint-disable-next-line @next/next/no-img-element
          <img src="/logo.png" alt="" width={512} height={512} onError={() => setLogoUnavailable(true)} />
        )}
      </span>
      <span className="brand-copy"><strong>{name}</strong></span>
    </div>
  );
}
