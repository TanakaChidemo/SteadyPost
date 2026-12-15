import React from "react";
import { FacebookIcon, InstagramIcon, TwitterIcon, LinkedInIcon, GoogleIcon, SparklesIcon } from "./Icons";
import { normalizePlatformId } from "../lib/draftFeed";

const ICONS = {
  facebook: [FacebookIcon, "text-blue-500"],
  instagram: [InstagramIcon, "text-pink-500"],
  twitter: [TwitterIcon, "text-sky-500"],
  linkedin: [LinkedInIcon, "text-blue-600 dark:text-blue-400"],
  gbp: [GoogleIcon, "text-amber-500"],
};

/** A platform's icon in its colour. */
export function PlatformIcon({ platform, className = "w-4 h-4" }) {
  const [Icon, color] = ICONS[normalizePlatformId(platform)] || [SparklesIcon, "text-subtle"];
  return <Icon className={`${className} ${color}`} />;
}
