import React from "react";
import Link from "next/link";
import { SparklesIcon } from "./Icons";
import { ThemeToggle } from "./ThemeToggle";
import { Footer } from "./Footer";
import { LEGAL } from "../lib/legal";

/** The shared layout of the Privacy and Terms pages, readable signed in or not. */
export function LegalPage({ title, intro, children }) {
  return (
    <div className="min-h-screen bg-canvas text-fg flex flex-col">
      <header className="border-b border-line bg-surface/85">
        <div className="max-w-3xl mx-auto h-16 px-4 sm:px-6 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl gradient-brand flex items-center justify-center">
              <SparklesIcon className="w-4 h-4 text-white" />
            </span>
            <span className="font-bold text-fg tracking-tight">{LEGAL.product}</span>
          </Link>
          <ThemeToggle />
        </div>
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-4 sm:px-6 py-10">
        <h1 className="text-3xl font-bold tracking-tight text-fg">{title}</h1>
        <p className="mt-2 text-sm text-subtle">Effective {LEGAL.effectiveDate}</p>
        {intro && <p className="mt-6 text-base text-muted leading-relaxed">{intro}</p>}
        <div className="mt-8 space-y-8">{children}</div>
      </main>

      <Footer sections={false} />
    </div>
  );
}

/** A numbered-free section: a heading and its paragraphs or lists. */
export function LegalSection({ id, title, children }) {
  return (
    <section id={id} className="scroll-mt-20">
      <h2 className="text-lg font-semibold text-fg">{title}</h2>
      <div className="mt-3 space-y-3 text-sm text-muted leading-relaxed [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1.5 [&_strong]:text-fg [&_a]:text-accent-fg [&_a]:underline">
        {children}
      </div>
    </section>
  );
}
