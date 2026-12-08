/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    serverActions: {
      // Alineado con el tope de 5 MB del formulario y del motor (margen para multipart/FormData).
      bodySizeLimit: '6mb',
    },
  },
};

export default nextConfig;
