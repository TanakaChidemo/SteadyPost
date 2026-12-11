"use client";

import React from "react";
import { Navbar } from "../../components/Navbar";
import { Sidebar } from "../../components/Sidebar";

export default function DashboardLayout({ children }) {
  return (
    <div className="min-h-screen bg-slate-950 flex flex-col">
      <Navbar />
      <div className="flex-1 flex max-w-[1600px] w-full mx-auto">
        <Sidebar />
        {/* overflow-x-clip, not overflow-auto: a scroll container here would stop
            the sidebar and the studio's right column from staying in place. */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 overflow-x-clip max-w-full">
          {children}
        </main>
      </div>
    </div>
  );
}
