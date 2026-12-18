import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        obsidian: {
          50: "#f0f2f5",
          100: "#e0e4ea",
          200: "#c1c9d5",
          300: "#a2aec0",
          400: "#7d8d9e",
          500: "#5a6f7e",
          600: "#465766",
          700: "#3a4652",
          800: "#333d47",
          900: "#2d353f",
          950: "#1a2028",
          DEFAULT: "#090D16",
        },
        slate: {
          950: "#020617",
        },
        emerald: {
          500: "#10B981",
          600: "#059669",
        },
        crimson: {
          500: "#EF4444",
          600: "#DC2626",
        },
        amber: {
          500: "#F59E0B",
          600: "#D97706",
        },
        cyan: {
          500: "#06B6D4",
          600: "#0891B2",
        },
      },
      animation: {
        "pulse-slow": "pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite",
        "ring-expand": "ring-expand 5s linear forwards",
        "slide-in": "slide-in 0.3s ease-out",
        "slide-out": "slide-out 0.3s ease-in",
        "fade-in": "fade-in 0.2s ease-out",
        "shake": "shake 0.5s ease-in-out",
      },
      keyframes: {
        "ring-expand": {
          "0%": { strokeDashoffset: "0", opacity: "1" },
          "100%": { strokeDashoffset: "-283", opacity: "0" },
        },
        "slide-in": {
          "0%": { transform: "translateX(100%)", opacity: "0" },
          "100%": { transform: "translateX(0)", opacity: "1" },
        },
        "slide-out": {
          "0%": { transform: "translateX(0)", opacity: "1" },
          "100%": { transform: "translateX(100%)", opacity: "0" },
        },
        "fade-in": {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
        "shake": {
          "0%, 100%": { transform: "translateX(0)" },
          "25%": { transform: "translateX(-4px)" },
          "75%": { transform: "translateX(4px)" },
        },
      },
      boxShadow: {
        "obsidian": "0 4px 24px rgba(0, 0, 0, 0.4), 0 0 0 1px rgba(255, 255, 255, 0.05)",
        "card": "0 2px 12px rgba(0, 0, 0, 0.3), 0 0 0 1px rgba(255, 255, 255, 0.03)",
        "glow-emerald": "0 0 20px rgba(16, 185, 129, 0.3)",
        "glow-crimson": "0 0 20px rgba(239, 68, 68, 0.4)",
        "glow-amber": "0 0 20px rgba(245, 158, 11, 0.3)",
        "glow-cyan": "0 0 20px rgba(6, 182, 212, 0.3)",
      },
    },
  },
  plugins: [],
};

export default config;