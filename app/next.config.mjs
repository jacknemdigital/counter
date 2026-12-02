import path from "path";
import { fileURLToPath } from "url";
const here = path.dirname(fileURLToPath(import.meta.url));
/** @type {import('next').NextConfig} */
export default {
  experimental: { externalDir: true, outputFileTracingRoot: path.join(here, ".."), outputFileTracingIncludes: { "/api/universe": ["../intel/data/universe.json"], "/api/ohlcv": ["../intel/data/universe.json"] } },
  webpack: (config) => {
    // intel/ lives outside app/: make its imports resolve against app/node_modules
    config.resolve.modules = [path.join(here, "node_modules"), "node_modules"];
    config.resolve.alias = { ...config.resolve.alias, "@solana-mobile/wallet-adapter-mobile": path.join(here, "src/lib/mobile-stub.js") };
    config.resolve.fallback = { ...config.resolve.fallback, fs: false, path: false, os: false, crypto: false };
    return config;
  },
};
