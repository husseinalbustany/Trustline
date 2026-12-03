import type { NextConfig } from "next";

const apiUrl = process.env.API_URL ?? "http://localhost:3001";

const nextConfig: NextConfig = {
  // The production image (apps/web/Dockerfile) runs the minimal server that
  // `standalone` writes; `next dev` and `next start` are unchanged.
  ...(process.env.NEXT_OUTPUT_STANDALONE === "1" && { output: "standalone" as const }),
  cacheComponents: true,
  partialPrefetching: true,
  // Sent by the app itself, so they hold in every deployment, behind any
  // proxy (security review 34, L6): HTTPS only for a year, no sniffing, never
  // framed by another site.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
  // The browser calls the API through this app, so both share one origin and
  // session cookies need no cross-site allowances.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/api/:path*` }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
