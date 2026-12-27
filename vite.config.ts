import { copyFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { APP_DESCRIPTION, APP_NAME } from './src/config-static.ts';

/** Strict policy, injected at build time only: the dev server needs inline scripts for hot reload. */
function csp(allowLocal: boolean): Plugin {
  const local = allowLocal ? ' ws://localhost:* http://localhost:*' : '';
  const localMedia = allowLocal ? ' http://localhost:*' : '';
  const policy = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    // Style attributes are needed for per-author colours. Style elements stay blocked.
    "style-src-attr 'unsafe-inline'",
    "font-src 'self'",
    `img-src 'self' data: blob: https:${localMedia}`,
    `media-src 'self' blob: https:${localMedia}`,
    `connect-src 'self' https: wss:${local}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return {
    name: 'inject-csp',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' },
    ],
  };
}

/** A static host has no rewrites: unknown addresses get 404.html, which is the app itself. */
function staticHost(): Plugin {
  let out = '';
  return {
    name: 'static-host',
    apply: 'build',
    configResolved: (c) => void (out = resolve(c.root, c.build.outDir)),
    closeBundle: {
      order: 'post',
      sequential: true,
      handler() {
        copyFileSync(`${out}/index.html`, `${out}/404.html`);
        writeFileSync(`${out}/.nojekyll`, '');
      },
    },
  };
}

interface Graph {
  getModuleInfo(id: string): { importers: readonly string[] } | null;
}
/**
 * One file for each part of the app instead of one for each screen: fewer to fetch, above all in an update.
 * What the first screen needs is found by following the imports from the start, so that nothing else ends up in it.
 */
function part(id: string, graph: Graph): string | null {
  // Fonts are fetched only by the look that uses them.
  if (id.includes('@fontsource')) return null;
  const lib = id.includes('/node_modules/') || id.startsWith('\0');
  if (first(id, graph)) return lib ? 'libraries' : 'app';
  if (/bip39|wordlists|nip06|bip32/.test(id)) return 'words';
  if (lib || id.includes('/src/nostr/')) return 'signing';
  const feature = /\/src\/features\/(\w+)\//.exec(id)?.[1];
  if (feature) return feature;
  return id.includes('/src/') ? 'extras' : null;
}
/** Whether the start of the app imports this, directly or through others. */
function first(id: string, graph: Graph, seen = new Set<string>()): boolean {
  if (seen.has(id)) return false;
  seen.add(id);
  const info = graph.getModuleInfo(id);
  return !!info && (/\/src\/main\.tsx$|index\.html$/.test(id) || info.importers.some((i) => first(i, graph, seen)));
}

export default defineConfig(({ mode, command, isPreview }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  /** The folder the site lives in. Set VITE_BASE to serve it from somewhere else. */
  const base = env['VITE_BASE'] || (command === 'build' || isPreview ? '/yeti/' : '/');
  return {
    base,
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    server: { port: 5173, strictPort: true },
    preview: { port: 4173, strictPort: true },
    worker: { format: 'es' },
    build: { target: ['es2022', 'safari16.4'], manifest: true, reportCompressedSize: false, rolldownOptions: { output: { codeSplitting: { includeDependenciesRecursively: false, groups: [{ name: part }] } } } },
    plugins: [
      react(),
      { name: 'app-name', transformIndexHtml: (html) => html.replaceAll('%APP_NAME%', APP_NAME).replaceAll('%APP_DESCRIPTION%', APP_DESCRIPTION) },
      csp(env['VITE_ALLOW_LOCAL'] === '1'),
      staticHost(),
      VitePWA({
        strategies: 'injectManifest',
        srcDir: 'src',
        filename: 'sw.ts',
        registerType: 'prompt',
        injectRegister: false,
        injectManifest: { globPatterns: ['**/*.{js,css,html,svg,woff2}', 'favicon.png', 'flock/*.webp', 'mascot/still.webp'], globIgnores: ['404.html', '**/*-{cyrillic,cyrillic-ext,vietnamese,latin-ext,extra}-wght*'] },
        // The system fetches its icons itself, once, and the app never shows them.
        includeManifestIcons: false,
        manifest: {
          id: base,
          name: APP_NAME,
          short_name: APP_NAME,
          description: APP_DESCRIPTION,
          start_url: base,
          scope: base,
          display: 'standalone',
          orientation: 'portrait',
          background_color: '#10162F',
          theme_color: '#10162F',
          icons: [
            { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
      }),
    ],
  };
});
