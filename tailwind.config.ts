/**
 * Tailwind theme tokens for the Agnes desktop renderer.
 *
 * The design uses utility classes for layout while keeping product-specific
 * colors centralized here instead of scattering arbitrary values everywhere.
 */

import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        agnes: {
          canvas: "#070b12",
          rail: "#08111c",
          surface: "#0d1522",
          raised: "#111c2b",
          soft: "#142132",
          line: "rgba(145, 168, 196, 0.18)",
          ink: "#d9e4ef",
          strong: "#f7fbff",
          muted: "#8fa0b3",
          cyan: "#29d3e8",
          blue: "#2e7df6",
          violet: "#7a4df2",
          warm: "#f59e0b",
        },
      },
      borderRadius: {
        agnes: "8px",
      },
      boxShadow: {
        agnes: "0 26px 70px rgba(0, 0, 0, 0.42)",
      },
    },
  },
  plugins: [],
};

export default config;
