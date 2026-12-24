import colors from "tailwindcss/colors";

/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      keyframes: {
        basketBounce: {
          "0%": { transform: "scale(1)" },
          "35%": { transform: "scale(1.08, 0.94)" },
          "60%": { transform: "scale(0.97, 1.03)" },
          "100%": { transform: "scale(1)" },
        },
        shake: {
          "0%, 100%": { transform: "translateX(0)" },
          "25%": { transform: "translateX(-6px)" },
          "75%": { transform: "translateX(6px)" },
        },
        floatUp: {
          "0%": { opacity: "1", transform: "translate(-50%, -50%)" },
          "100%": { opacity: "0", transform: "translate(-50%, -110px)" },
        },
        floatSlow: {
          "0%, 100%": { transform: "translateY(0px)" },
          "50%": { transform: "translateY(-6px)" },
        },
        popIn: {
          "0%": { transform: "scale(0)" },
          "100%": { transform: "scale(1)" },
        },
      },
      colors: {
        // Existing app keys are kept (the palette test relies on their numbered shades).
        // pink.DEFAULT is the storefront's action green, aligned with the brand green below.
        pink: { ...colors.green, DEFAULT: "#0C831F" },
        purple: { ...colors.emerald, DEFAULT: "#14532D" },
        gold: "#D69E2E",
        amber: { ...colors.amber, DEFAULT: "#14532D" },
        ink: "#1C1C1C",
        muted: "#6B7280",
        sand: "#F4F5F7",
        panel: "#F4F5F7",
        border: "#E5E7EB",
        navy: "#173B2A",
        navy2: "#245A3C",
        teal: { ...colors.teal, DEFAULT: "#0F766E" },
        lime: { ...colors.lime, DEFAULT: "#15803D" },
        coral: "#F97316",
        sun: "#FDE68A",
        sky: "#BAE6FD",
        mint: "#BBF7D0",
        // Quick-commerce storefront tokens.
        "brand-yellow": "#F8CB46",
        "brand-yellow-hover": "#EDBB2E",
        "brand-green": "#0C831F",
        "brand-ink": "#1C1C1C",
        "brand-page": "#F4F5F7",
        "brand-line": "#E5E7EB",
      },
      fontFamily: {
        display: ["Inter", "sans-serif"],
        body: ["Inter", "sans-serif"],
        mono: ["Inter", "sans-serif"],
        logo: ["Inter", "sans-serif"],
      },
      borderRadius: { card: "16px" },
    },
  },
  plugins: [],
};
