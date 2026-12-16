/** @type {import('tailwindcss').Config} */
// Theme tokens: each reads a CSS variable set in globals.css, so one class
// works in both themes. `<alpha-value>` keeps opacity modifiers (bg-surface/80).
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

module.exports = {
  // `dark:` variants follow the theme attribute the toggle sets on <html>.
  darkMode: ["selector", '[data-theme="dark"]'],
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        canvas: token("canvas"),
        surface: token("surface"),
        "surface-2": token("surface-2"),
        line: token("line"),
        fg: token("fg"),
        muted: token("muted"),
        subtle: token("subtle"),
        accent: token("accent"),
        "accent-fg": token("accent-fg"),
        "accent-soft": token("accent-soft"),
        brand: {
          50: "#eef2ff",
          100: "#e0e7ff",
          200: "#c7d2fe",
          300: "#a5b4fc",
          400: "#818cf8",
          500: "#6366f1",
          600: "#4f46e5",
          700: "#4338ca",
          800: "#3730a3",
          900: "#312e81",
          950: "#1e1b4b",
        },
        social: {
          twitter: "#1da1f2",
          instagram: "#e1306c",
          linkedin: "#0a66c2",
          facebook: "#1877f2",
        },
      },
    },
  },
  plugins: [],
};
