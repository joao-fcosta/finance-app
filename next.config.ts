import type { NextConfig } from "next";

/*
 * Cabeçalhos de segurança aplicados a todas as respostas.
 *
 * A CSP aqui é parcial de propósito: só diretivas que não dependem de
 * scripts/estilos (uma CSP completa com o Next exige nonce por página).
 * Nada abaixo afeta o login com Google, que é feito por redirecionamento.
 */
const cabecalhosDeSeguranca = [
  // Ninguém pode abrir o app dentro de um <iframe> (clickjacking).
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
  },
  // Só HTTPS por 2 anos (sem includeSubDomains: não afeta outros subdomínios).
  { key: "Strict-Transport-Security", value: "max-age=63072000" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  // Não anunciar a tecnologia do servidor (X-Powered-By: Next.js).
  poweredByHeader: false,

  async headers() {
    return [
      {
        source: "/:caminho*",
        headers: cabecalhosDeSeguranca,
      },
      {
        // O service worker nunca fica em cache: atualizações valem na hora.
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;
