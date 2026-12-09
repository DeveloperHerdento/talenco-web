import type { NextConfig } from "next";

const devOrigin = process.env.DEV_ALLOWED_ORIGIN;

const nextConfig: NextConfig = {
  output: "standalone",
  experimental: {
    globalNotFound: true,
  },
  allowedDevOrigins: devOrigin ? [devOrigin] : [],
};

export default nextConfig;
