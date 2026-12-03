// Runs the production reverse proxy (image deploy/caddy, config scripts/perf/Caddyfile) in Docker in front of a server
// on this machine, so `pnpm perf` measures the site the way production serves it: HTTPS, HTTP/2, Caddy's compression.
//
// The standalone server listens on "localhost" (IPv6 ::1 on Windows, see server.ts), which a container can't reach;
// Docker Desktop forwards host.docker.internal to the host's 127.0.0.1, so a small TCP relay on 127.0.0.1 passes the
// connections on unchanged. Nothing listens beyond the loopback interface.
import { execFile, spawn } from 'node:child_process';
import { request } from 'node:https';
import { createConnection, createServer, type AddressInfo, type Server } from 'node:net';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ROOT } from './env.ts';

const run = promisify(execFile);
export const CADDY_IMAGE = 'galaxy-star-caddy:latest'; // the name deploy/docker-compose.prod.yml builds
const LABEL = 'galaxy-star.perf=1';

async function docker(args: string[], timeoutMs = 120_000): Promise<string> {
  const { stdout } = await run('docker', args, { timeout: timeoutMs, maxBuffer: 1 << 24 });
  return stdout.trim();
}

/** Builds deploy/caddy once (Caddy + Brotli); later runs reuse the image. */
async function ensureImage(): Promise<void> {
  try {
    await docker(['image', 'inspect', CADDY_IMAGE]);
    return;
  } catch {
    // not built yet
  }
  console.log(`Building ${CADDY_IMAGE} from deploy/caddy (first run only)…`);
  await new Promise<void>((done, fail) => {
    const p = spawn('docker', ['build', '-t', CADDY_IMAGE, join(ROOT, 'deploy', 'caddy')], { stdio: 'inherit' });
    p.once('exit', (code) => (code === 0 ? done() : fail(new Error(`docker build exited with ${code}`))));
  });
}

/** A TCP relay 127.0.0.1:<random> → host:port. */
async function relay(host: string, port: number): Promise<Server> {
  const server = createServer((client) => {
    const upstream = createConnection({ host, port });
    client.pipe(upstream).pipe(client);
    const close = () => {
      client.destroy();
      upstream.destroy();
    };
    client.on('error', close);
    upstream.on('error', close);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return server;
}

/** GET over HTTPS, accepting Caddy's internal certificate. */
export function httpsGet(
  url: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: Record<string, string | string[] | undefined> }> {
  return new Promise((done, fail) => {
    const req = request(url, { rejectUnauthorized: false, headers, timeout: 10_000 }, (res) => {
      res.resume();
      res.once('end', () => done({ status: res.statusCode ?? 0, headers: res.headers }));
    });
    req.once('timeout', () => req.destroy(new Error('timeout')));
    req.once('error', fail);
    req.end();
  });
}

export type RunningProxy = { origin: string; stop: () => Promise<void> };

/**
 * Starts Caddy on https://localhost:<port> proxying to http://<upstreamHost>:<upstreamPort>.
 * Removes containers left behind by an interrupted run first; `stop()` removes this one.
 */
export async function startCaddy({
  upstreamHost = 'localhost',
  upstreamPort,
  port,
}: {
  upstreamHost?: string;
  upstreamPort: number;
  port: number;
}): Promise<RunningProxy> {
  try {
    await docker(['version', '--format', '{{.Server.Version}}'], 20_000);
  } catch {
    throw new Error('Docker is not running. `pnpm perf` measures through Caddy in Docker: start Docker Desktop.');
  }
  const stale = await docker(['ps', '-aq', '--filter', `label=${LABEL}`]);
  if (stale) await docker(['rm', '-f', ...stale.split(/\s+/)]);
  await ensureImage();

  const tcp = await relay(upstreamHost, upstreamPort);
  const relayPort = (tcp.address() as AddressInfo).port;
  const name = `galaxy-star-perf-caddy-${process.pid}`;
  let started = false;
  const stop = async () => {
    if (started) await docker(['rm', '-f', name]).catch(() => undefined);
    started = false;
    await new Promise<void>((done) => tcp.close(() => done()));
  };
  try {
    await docker([
      'run',
      '-d',
      '--name',
      name,
      '--label',
      LABEL,
      '--add-host=host.docker.internal:host-gateway',
      '-p',
      `127.0.0.1:${port}:443`,
      '-e',
      `UPSTREAM=host.docker.internal:${relayPort}`,
      '-v',
      `${join(ROOT, 'scripts', 'perf', 'Caddyfile')}:/etc/caddy/Caddyfile:ro`,
      CADDY_IMAGE,
    ]);
    started = true;
    const origin = `https://localhost:${port}`;
    const deadline = Date.now() + 60_000;
    for (;;) {
      try {
        if ((await httpsGet(`${origin}/robots.txt`)).status === 200) break;
      } catch {
        // Caddy is still starting (or issuing its internal certificate)
      }
      if (Date.now() > deadline) {
        const logs = await docker(['logs', '--tail', '30', name]).catch(() => '');
        throw new Error(`Caddy did not answer on ${origin} within 60 s.\n${logs}`);
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    return { origin, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
