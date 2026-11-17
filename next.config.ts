import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@prisma/client", "bcryptjs"],
  // A separate build folder for test builds, so they never touch the .next folder a running `npm run dev` uses.
  distDir: process.env.NEXT_DIST_DIR || ".next",
};

export default nextConfig;
