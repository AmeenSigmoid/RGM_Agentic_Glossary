import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Classic (non cache-components) rendering: every data call in this app is
  // request-time and served from Route Handlers.
  outputFileTracingIncludes: {
    "/api/**/*": ["./data/generated/glossary.json", "./config/**/*"],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
