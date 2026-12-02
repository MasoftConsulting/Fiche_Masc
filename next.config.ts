import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Les signatures sont transmises en dataURL base64 dans les Server Actions :
  // la limite par défaut (1 Mo) est trop juste pour deux tracés haute densité.
  // Les scans de fiches papier (4 Mo max) passent aussi par une Server Action.
  experimental: {
    serverActions: {
      bodySizeLimit: "5mb",
    },
  },
};

export default nextConfig;
