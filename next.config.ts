import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server (`node server.js`) for the Cloud Run container image.
  output: "standalone",
  serverExternalPackages: ["@prisma/client", "bcryptjs"],
  // A separate build folder for test builds, so they never touch the .next folder a running `npm run dev` uses.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  experimental: {
    // Invoice uploads (project Invoices tab) are up to 8 MB; the default server-action body limit is 1 MB.
    serverActions: { bodySizeLimit: "9mb" },
  },
};

export default nextConfig;
