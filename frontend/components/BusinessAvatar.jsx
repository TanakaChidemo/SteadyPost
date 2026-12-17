"use client";

import React, { useState } from "react";
import { StoreIcon } from "./Icons";
import { businessLogoSrc } from "../lib/businessLogo";

/**
 * A business's logo, or a shop icon until it has one. The logo comes from
 * the business's logoUrl (meant for Cloudinary uploads).
 */
export function BusinessAvatar({ business, className = "w-6 h-6" }) {
  const src = businessLogoSrc(business?.logoUrl);
  const [failed, setFailed] = useState(false);

  if (src && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt=""
        onError={() => setFailed(true)}
        className={`${className} shrink-0 rounded-md object-cover bg-surface border border-line`}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`${className} shrink-0 rounded-md bg-accent-soft border border-accent/25 flex items-center justify-center text-accent-fg`}
    >
      <StoreIcon className="w-3.5 h-3.5" />
    </span>
  );
}
