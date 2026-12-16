import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import type { AstroIntegration } from "astro";
import { defineConfig } from "astro/config";
import { DEFAULT_LOCALE, LOCALES } from "./src/lib/i18n";

const sitemapLocales = Object.fromEntries(LOCALES.map((l) => [l, l]));

const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "::1"];

// Refuse to start when the server would be reachable from other devices.
// The --host CLI flag is already merged into config.server.host here.
function forbidNetworkHost(): AstroIntegration {
  return {
    name: "forbid-network-host",
    hooks: {
      "astro:config:setup": ({ config }) => {
        const { host } = config.server;
        if (host && !LOOPBACK_HOSTS.includes(String(host))) {
          throw new Error(
            `Network access is disabled for this project (host: ${host}). Remove --host / server.host.`,
          );
        }
      },
    },
  };
}

export default defineConfig({
  site: "https://ruoshin.wang",
  i18n: {
    locales: [...LOCALES],
    defaultLocale: DEFAULT_LOCALE,
    routing: {
      prefixDefaultLocale: false,
    },
  },
  integrations: [
    forbidNetworkHost(),
    react(),
    sitemap({
      i18n: {
        defaultLocale: DEFAULT_LOCALE,
        locales: sitemapLocales,
      },
    }),
  ],
  // Astro 7 defaults to "jsx", which drops whitespace between inline elements.
  compressHTML: true,
  vite: {
    // Vite 8 targets esnext by default and would strip prefixes such as -webkit-backdrop-filter.
    build: {
      cssTarget: ["chrome111", "edge111", "firefox114", "safari16.4", "ios16.4"],
    },
    plugins: [tailwindcss()],
  },
});
