import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Installer and container builds need a self-contained production server.
  // Normal development/Sites builds keep their existing output shape.
  ...(process.env.NOVI_STANDALONE === "1" ? { output: "standalone" as const } : {}),
};

export default nextConfig;
