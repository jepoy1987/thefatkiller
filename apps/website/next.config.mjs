import { localBuildDeterminism } from '../../packages/config/web-build-identity.mjs';
import { createWebSecurityHeaders } from '../../packages/config/web-security-headers.mjs';

/** @type {import('next').NextConfig} */
const nextConfig = {
  ...localBuildDeterminism('website'),
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return createWebSecurityHeaders('marketing');
  },
};

export default nextConfig;
