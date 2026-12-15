import "./globals.css";
import { ToastContainer } from "../components/Toast";
import { AuthModal } from "../components/AuthModal";
import { AuthHydrator } from "../components/AuthHydrator";
import { DEFAULT_THEME, THEME_INIT_SCRIPT } from "../lib/theme";

// viewport-fit=cover lets the phone tab bar pad itself above the iPhone home indicator.
export const viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const metadata = {
  title: "SteadyPost - AI Content Studio for Instagram & Facebook",
  description:
    "Draft content, generate AI-assisted captions and hashtags, and publish instantly to Instagram and Facebook.",
};

export default function RootLayout({ children }) {
  return (
    // The inline script sets the saved theme before paint, so <html>'s
    // data-theme may differ from the server's; React is told not to mind.
    <html lang="en" data-theme={DEFAULT_THEME} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-slate-950 text-slate-100 antialiased selection:bg-indigo-500 selection:text-white">
        <AuthHydrator />
        {children}
        <ToastContainer />
        <AuthModal />
      </body>
    </html>
  );
}
