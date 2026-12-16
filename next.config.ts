import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Room for up to four phone photos, which PhotoPicker shrinks to a few
    // hundred KB each. Vercel caps request bodies at 4.5 MB.
    serverActions: { bodySizeLimit: "4mb" },
  },
};

export default nextConfig;
