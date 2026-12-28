import { defineConfig } from 'vite';

function normalizeBase(raw) {
  if (!raw || raw === './' || raw === '.') return './';
  let b = raw.trim();
  if (!b.startsWith('/')) b = `/${b}`;
  if (!b.endsWith('/')) b = `${b}/`;
  return b;
}

function buildManifest(base) {
  const scope = base === './' ? './' : base;
  const asset = (file) => (base === './' ? `./${file}` : `${base}${file}`);
  return {
    id: base === './' ? '/Telegram-Archive-Analysis/' : base,
    name: 'TAA | TG Archive Analyzer',
    short_name: 'TAA',
    description: 'تحلیل محلی و آفلاین آرشیوهای تلگرام (گروه، پی‌وی و کانال)',
    lang: 'fa',
    dir: 'rtl',
    start_url: scope,
    scope,
    display: 'standalone',
    orientation: 'any',
    background_color: '#0c0d10',
    theme_color: '#0c0d10',
    categories: ['utilities', 'productivity'],
    icons: [
      {
        src: asset('favicon.svg'),
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'any',
      },
      {
        src: asset('icon-192.png'),
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: asset('icon-512.png'),
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: asset('icon-maskable-512.png'),
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}

function isolatedPwaManifestPlugin(base) {
  const manifestJson = JSON.stringify(buildManifest(base), null, 2);
  return {
    name: 'taa-isolated-pwa-manifest',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url && req.url.endsWith('/manifest.webmanifest')) {
          res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          res.end(manifestJson);
          return;
        }
        next();
      });
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.webmanifest',
        source: manifestJson,
      });
    },
  };
}

const base = normalizeBase(process.env.VITE_BASE_PATH || './');

export default defineConfig({
  base,
  plugins: [isolatedPwaManifestPlugin(base)],
  worker: {
    format: 'es',
  },
  build: {
    target: 'esnext',
    outDir: 'dist',
  },
});
