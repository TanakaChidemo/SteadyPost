"use client";

import React from "react";
import { usePathname } from "next/navigation";
import { Navbar } from "../../components/Navbar";
import { Sidebar } from "../../components/Sidebar";
import { Footer } from "../../components/Footer";
import { MobileNav } from "../../components/MobileNav";
import { isThemedRoute } from "../../lib/theme";

export default function DashboardLayout({ children }) {
  // Pages not yet restyled for the light theme keep their dark look: their
  // area is pinned dark whatever the toggle says.
  const themed = isThemedRoute(usePathname());
  return (
    <div className="min-h-screen bg-canvas text-fg flex flex-col">
      <Navbar />
      <div className="flex-1 flex max-w-[1600px] w-full mx-auto">
        <Sidebar />
        {/* On phones, room at the bottom for the tab bar. */}
        <div className="flex-1 min-w-0 flex flex-col pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0">
          {/* overflow-x-clip, not overflow-auto: a scroll container here would stop
              the sidebar and the studio's right column from staying in place. */}
          <main
            data-theme={themed ? undefined : "dark"}
            className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 overflow-x-clip max-w-full bg-canvas text-fg"
          >
            {children}
          </main>
          {/* In the content column, so it never pushes the sticky sidebar up. */}
          <Footer />
        </div>
      </div>
      <MobileNav />
    </div>
  );
}
