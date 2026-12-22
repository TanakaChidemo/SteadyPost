import React, { Suspense } from "react";
import { InquiriesManager } from "../../../components/InquiriesManager";

export const metadata = {
  title: "Inquiries & Orders — SteadyPost",
  description: "Track leads, orders, and Telegram or phone conversions captured from your posts.",
};

export default function InquiriesPage() {
  return (
    <Suspense fallback={<div className="p-6 text-xs text-muted">Loading inquiries…</div>}>
      <InquiriesManager />
    </Suspense>
  );
}
