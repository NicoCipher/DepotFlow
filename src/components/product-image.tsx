"use client";
import { useState, type ReactNode } from "react";
import { trustedProductImageUrl } from "@/domain/product-images";

/**
 * Show only an owner-approved real product photo.
 * An optional generic illustration must not look like a real packshot.
 */
export function ProductImage({
  src,
  name,
  fallback,
}: {
  src: string | null;
  name: string;
  fallback?: ReactNode;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!src || !trustedProductImageUrl(src) || failedUrl === src) {
    return fallback ?? (
      <div
        className="grid h-full min-h-20 w-full place-items-center bg-stone-100 p-2 text-center text-xs font-medium text-stone-700"
        role="img"
        aria-label={`No actual product photo yet for ${name}`}
      >
        <span>{name}</span>
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={name}
      width={240}
      height={240}
      loading="lazy"
      referrerPolicy="no-referrer"
      className="h-full w-full object-contain"
      onError={() => setFailedUrl(src)}
    />
  );
}
