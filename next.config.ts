import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["@google-cloud/firestore", "@google/genai"],
  poweredByHeader: false,
};

export default nextConfig;
