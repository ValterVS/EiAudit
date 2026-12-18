import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  {
    key: "Content-Security-Policy",
    value: "base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'",
  },
];

const config: NextConfig = {
  agentRules: false,
  experimental: { agentUpgrade: false },
  poweredByHeader: false,
  serverExternalPackages: ["pdfkit"],
  outputFileTracingIncludes: {
    "/api/audits/*/pdf": ["./node_modules/@fontsource/dm-sans/files/dm-sans-latin-{400,700}-normal.woff"],
  },
  transpilePackages: ["@eiaudit/database", "@eiaudit/security", "@eiaudit/shared"],
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      ...["/audits/:path*", "/account", "/dashboard"].map((source) => ({
        source, headers: [{ key: "Cache-Control", value: "private, no-store" }],
      })),
    ];
  },
};
export default config;
