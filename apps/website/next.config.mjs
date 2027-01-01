import { createWebSecurityHeaders } from '../../packages/config/web-security-headers.mjs';

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return createWebSecurityHeaders('marketing');
  },
};

export default nextConfig;
