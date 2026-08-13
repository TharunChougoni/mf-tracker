/** @type {import('next').NextConfig} */
const nextConfig = {
  // Native modules (better-sqlite3) must run in Node, not be bundled.
  serverExternalPackages: ["better-sqlite3", "pg"],
};

export default nextConfig;
