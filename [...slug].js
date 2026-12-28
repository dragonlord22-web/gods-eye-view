// Vercel adapter for Dennis's phone-app copy of God's Eye View.
//
// Upstream, the API proxies are Vite middleware plugins (connect-style
// `middlewares.use('/api/...', handler)`), normally served by the local dev
// server. On Vercel the static client is served from dist/ and this single
// Node function replays the same middleware stack for /api/* requests.
//
// Deliberately excluded on a public deployment:
// - gev-key-setup: writes provider keys to .env; loopback-only upstream.
// - openai/gemini voice proxies: need paid keys; none are configured.
// - local-receivers: talks to hardware on the host's LAN; meaningless here.
// No provider keys are configured, so every layer that runs is keyless.

import fs from 'node:fs';

// Provider disk caches resolve under process.cwd()/.gev-cache. Vercel's
// filesystem is read-only outside /tmp, so run from there.
try {
  fs.mkdirSync('/tmp/.gev-cache', { recursive: true });
  process.chdir('/tmp');
} catch {
  // Local runs keep their cwd; caches are best-effort either way.
}

const EXCLUDED = new Set([
  'gev-key-setup',
  'openai-realtime-proxy',
  'gemini-live-proxy',
  'local-receivers-proxy',
]);

let routesPromise = null;

async function loadRoutes() {
  const { localProviderPlugins } = await import(
    '../server/providers/local.js'
  );
  const routes = [];
  const middlewares = {
    use(mount, handler) {
      if (typeof mount === 'function') {
        routes.push({ mount: '/', handler: mount });
      } else {
        routes.push({ mount, handler });
      }
    },
  };
  const fakeServer = { middlewares, httpServer: null };
  for (const plugin of localProviderPlugins({
    nominatimStorageDir: '/tmp/.gev-cache/nominatim',
    layerCountWarmup: false,
  })) {
    if (!plugin || EXCLUDED.has(plugin.name)) continue;
    const install = plugin.configureServer;
    if (typeof install === 'function') install(fakeServer);
  }
  return routes;
}

function getRoutes() {
  routesPromise ??= loadRoutes();
  return routesPromise;
}

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  const routes = await getRoutes();
  const originalUrl = req.url || '/';
  const { pathname } = new URL(originalUrl, 'http://localhost');

  let index = 0;
  const dispatch = async () => {
    while (index < routes.length) {
      const route = routes[index++];
      const { mount } = route;
      const matches =
        mount === '/' ||
        pathname === mount ||
        pathname.startsWith(`${mount}/`);
      if (!matches) continue;
      // Connect strips the mount prefix before calling the handler.
      const stripped =
        mount === '/' ? originalUrl : originalUrl.slice(mount.length) || '/';
      req.url = stripped.startsWith('/') ? stripped : `/${stripped}`;
      let nextCalled = false;
      await route.handler(req, res, () => {
        nextCalled = true;
      });
      req.url = originalUrl;
      if (res.writableEnded) return;
      if (!nextCalled) return; // Handler owns the response (may be streaming).
    }
    if (!res.writableEnded) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ error: 'Not found' }));
    }
  };

  try {
    await dispatch();
  } catch (error) {
    console.error('gev api adapter error', error);
    if (!res.headersSent && !res.writableEnded) {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ error: 'Upstream provider error' }));
    }
  }
}
