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
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';

const gzipAsync = promisify(gzip);

// Serverless/phone tuning for the CCTV catalog. Upstream's default catalog
// is 7,350 cameras and its /api/cctv/sources JSON is about 5.5 MB, which
// exceeds Vercel's 4.5 MB unstreamed function-response limit; the client
// then silently falls back to 18 seed cameras with no real frames. A
// 3,000-camera round-robin catalog keeps every region represented at about
// 2.2 MB before gzip. Tarktee is disabled because its catalog lane waits
// out a 30 s timeout and holds every other camera hostage on a cold start.
process.env.CCTV_MAX_SOURCES ||= '3000';
process.env.CCTV_TARKTEE_ENABLED ||= '0';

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

/**
 * The camera catalog is public, changes slowly, and is the heaviest JSON
 * the phone downloads. Buffer just this one response so it can be gzipped
 * and CDN-cached for five minutes; frames/media keep their live no-store
 * behavior untouched.
 */
function prepareCctvCatalogResponse(req, res, pathname) {
  if (req.method !== 'GET' || pathname !== '/api/cctv/sources') return;

  const chunks = [];
  let status = 200;
  let headers = {};
  const originalWriteHead = res.writeHead.bind(res);
  const originalWrite = res.write.bind(res);
  const originalEnd = res.end.bind(res);

  res.writeHead = (nextStatus, nextHeaders) => {
    status = nextStatus;
    if (nextHeaders && typeof nextHeaders === 'object') {
      headers = { ...headers, ...nextHeaders };
    }
    return res;
  };
  res.write = (chunk, encoding, callback) => {
    if (chunk) {
      chunks.push(
        Buffer.isBuffer(chunk)
          ? chunk
          : Buffer.from(chunk, typeof encoding === 'string' ? encoding : undefined),
      );
    }
    if (typeof encoding === 'function') encoding();
    if (typeof callback === 'function') callback();
    return true;
  };
  res.end = (chunk, encoding, callback) => {
    if (chunk && typeof chunk !== 'function') {
      chunks.push(
        Buffer.isBuffer(chunk)
          ? chunk
          : Buffer.from(chunk, typeof encoding === 'string' ? encoding : undefined),
      );
    }
    const done =
      typeof chunk === 'function'
        ? chunk
        : typeof encoding === 'function'
          ? encoding
          : callback;

    res.writeHead = originalWriteHead;
    res.write = originalWrite;
    res.end = originalEnd;

    void (async () => {
      let body = Buffer.concat(chunks);
      const responseHeaders = { ...headers };
      if (status === 200) {
        responseHeaders['Cache-Control'] =
          'public, max-age=0, s-maxage=300, stale-while-revalidate=600';
        responseHeaders.Vary = 'Accept-Encoding';
        if (/\bgzip\b/i.test(String(req.headers?.['accept-encoding'] || ''))) {
          body = await gzipAsync(body);
          responseHeaders['Content-Encoding'] = 'gzip';
        }
      }
      responseHeaders['Content-Length'] = String(body.length);
      originalWriteHead(status, responseHeaders);
      originalEnd(body, done);
    })().catch(() => {
      if (!res.writableEnded) {
        originalWriteHead(502, { 'Content-Type': 'application/json' });
        originalEnd(JSON.stringify({ error: 'Camera catalog unavailable' }), done);
      }
    });
    return res;
  };
}

export default async function handler(req, res) {
  const routes = await getRoutes();
  const originalUrl = req.url || '/';
  const { pathname } = new URL(originalUrl, 'http://localhost');
  prepareCctvCatalogResponse(req, res, pathname);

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
