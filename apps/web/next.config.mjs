import { localBuildDeterminism } from '../../packages/config/web-build-identity.mjs';
import { createWebSecurityHeaders } from '../../packages/config/web-security-headers.mjs';

/** @type {import('next').NextConfig} */
const nextConfig = {
  ...localBuildDeterminism('web'),
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return createWebSecurityHeaders('member');
  },
};

export default nextConfig;
