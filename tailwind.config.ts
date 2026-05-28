import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        ink: "#111827",
        slatefog: "#667085",
        paper: "#f7f4ee",
        clay: "#e4572e",
        teal: "#0f766e",
        navy: "#1f2937",
        brass: "#b88a2d",
      },
      boxShadow: {
        panel: "0 18px 42px rgba(17, 24, 39, 0.08)",
        card: "0 8px 22px rgba(17, 24, 39, 0.06)",
      },
      keyframes: {
        rise: {
          "0%": { opacity: "0", transform: "translateY(18px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        sweep: {
          "0%": { transform: "translateX(-16%)" },
          "100%": { transform: "translateX(16%)" },
        },
      },
      animation: {
        rise: "rise 620ms ease-out both",
        sweep: "sweep 7s ease-in-out infinite alternate",
      },
    },
  },
  plugins: [],
};

export default config;
