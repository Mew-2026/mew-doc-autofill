/** @type {import('next').NextConfig} */
const nextConfig = {
  // the .docx templates are read from disk at runtime; ship them with the API functions
  outputFileTracingIncludes: {
    "/api/generate": ["./templates/**/*"],
  },
};

export default nextConfig;
