"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  SparklesIcon,
  InstagramIcon,
  FacebookIcon,
  TwitterIcon,
  LinkedInIcon,
  GoogleIcon,
} from "../components/Icons";
import { UserMenu } from "../components/UserMenu";
import { FeatureCarousel } from "../components/FeatureCarousel";
import { ThemeToggle } from "../components/ThemeToggle";
import { Footer } from "../components/Footer";
import { useAppStore } from "../lib/store";

// Every channel SteadyPost can publish to (see Social Accounts).
const PLATFORMS = [
  { name: "Instagram", icon: InstagramIcon, color: "text-pink-600 dark:text-pink-400" },
  { name: "Facebook", icon: FacebookIcon, color: "text-blue-600 dark:text-blue-400" },
  { name: "X", icon: TwitterIcon, color: "text-fg" },
  { name: "LinkedIn", icon: LinkedInIcon, color: "text-sky-700 dark:text-sky-400" },
  { name: "Google Business", icon: GoogleIcon, color: "text-emerald-700 dark:text-emerald-400" },
];

export default function HomePage() {
  const { user, authReady, isAuthModalOpen, setAuthModalOpen } = useAppStore();
  const router = useRouter();
  // Where to go once signed in, when a link that needs an account was clicked signed out.
  const [afterSignIn, setAfterSignIn] = useState(null);

  useEffect(() => {
    if (user && afterSignIn) router.push(afterSignIn);
  }, [user, afterSignIn, router]);

  useEffect(() => {
    // Closing the sign-in box without signing in drops the pending link.
    if (!isAuthModalOpen && !user) setAfterSignIn(null);
  }, [isAuthModalOpen, user]);

  function requireSignIn(e) {
    if (user) return;
    e.preventDefault();
    const href = e.currentTarget.getAttribute("href");
    setAfterSignIn(href);
    // Google sign-in leaves the page, so the modal keeps the destination too.
    setAuthModalOpen(true, href);
  }

  return (
    // On desktop the page fits the window, footer included.
    <div className="min-h-dvh bg-canvas text-fg flex flex-col selection:bg-indigo-500 selection:text-white">
      {/* Top Navbar */}
      <header className="shrink-0 h-16 max-w-7xl mx-auto w-full px-4 sm:px-6 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl gradient-brand flex items-center justify-center">
            <SparklesIcon className="w-5 h-5 text-white" />
          </div>
          <span className="font-bold text-lg tracking-tight text-fg">SteadyPost</span>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <ThemeToggle />
          {/* Nothing until the saved login is checked, so "Sign In" doesn't flash for signed-in users. */}
          {authReady &&
            (user ? (
              <UserMenu />
            ) : (
              <button
                onClick={() => setAuthModalOpen(true)}
                className="text-xs font-semibold text-fg px-3 py-2 rounded-lg border border-line hover:border-subtle transition"
              >
                Sign in
              </button>
            ))}
        </div>
      </header>

      {/* Hero Section */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-6 text-center space-y-5 flex flex-col justify-center">
        <h1 className="text-[2rem] sm:text-5xl xl:text-6xl font-extrabold text-fg tracking-tight leading-tight max-w-4xl mx-auto">
          One place to <span className="bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-600 dark:from-indigo-400 dark:via-purple-400 dark:to-pink-400 bg-clip-text text-transparent">draft, generate and publish</span> across your networks
        </h1>

        <p className="text-sm sm:text-base text-muted max-w-2xl mx-auto leading-relaxed">
          Create platform-perfect content for every channel you run.
          Generate on-brand copy with AI, and publish instantly to your connected accounts.
        </p>

        {/* CTA: signed out, it asks you to sign in and then opens the dashboard */}
        <div className="flex items-center justify-center">
          <Link
            href="/dashboard"
            onClick={requireSignIn}
            className="w-full sm:w-auto px-8 py-3.5 rounded-lg gradient-brand text-white font-bold text-sm hover:opacity-95 transition"
          >
            Open your dashboard
          </Link>
        </div>

        {/* Supported Platforms */}
        <ul aria-label="Supported platforms" className="flex flex-wrap items-center justify-center gap-x-6 gap-y-3 text-xs font-medium">
          {PLATFORMS.map(({ name, icon: Icon, color }) => (
            <li key={name} className={`flex items-center gap-1.5 ${color}`}>
              <Icon className="w-4 h-4" /> {name}
            </li>
          ))}
        </ul>

        <FeatureCarousel />
      </main>

      <Footer sections={false} />
    </div>
  );
}
