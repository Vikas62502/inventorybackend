/**
 * API entry point with optional load balancing.
 * WEB_CONCURRENCY=1 (default) runs the normal single server.
 * WEB_CONCURRENCY>1 starts that many workers behind a least-connections proxy.
 */
import 'dotenv/config';
import { fork, type ChildProcess } from 'child_process';
import http from 'http';
import net from 'net';
import os from 'os';
import path from 'path';

const requested = Number.parseInt(process.env.WEB_CONCURRENCY || '1', 10);
const workers = Number.isFinite(requested) ? Math.max(1, Math.min(requested, os.cpus().length)) : 1;

if (workers <= 1) {
  require('./server');
} else {
  startLoadBalancer(workers);
}

type Upstream = { index: number; port: number; child: ChildProcess | null; ready: boolean; active: number };

function startLoadBalancer(count: number): void {
  const port = Number(process.env.PORT) || 3000;
  const basePort = Number(process.env.CLUSTER_BASE_PORT) || 4100;
  const poolMax = Math.max(4, Math.floor((Number(process.env.DB_POOL_MAX) || 20) / count));
  const agent = new http.Agent({ keepAlive: true, maxSockets: 256 });
  const upstreams: Upstream[] = Array.from({ length: count }, (_, index) => ({
    index,
    port: basePort + index,
    child: null,
    ready: false,
    active: 0
  }));
  let stopping = false;
  let cursor = 0;

  const spawn = (up: Upstream) => {
    const child = fork(path.join(__dirname, 'server.js'), [], {
      env: {
        ...process.env,
        PORT: String(up.port),
        CLUSTER_WORKER_INDEX: String(up.index),
        DB_POOL_MAX: String(poolMax),
        DB_POOL_MIN: '1'
      }
    });
    up.child = child;
    child.on('message', (message: any) => {
      if (message?.__ready) {
        up.ready = true;
        return;
      }
      if (message?.__bus) {
        for (const other of upstreams) {
          if (other !== up && other.child?.connected) other.child.send(message);
        }
      }
    });
    child.on('exit', (code) => {
      up.ready = false;
      up.child = null;
      if (stopping) {
        if (upstreams.every((u) => !u.child)) process.exit(0);
        return;
      }
      console.error(`API worker ${up.index} exited (${code}); restarting`);
      setTimeout(() => spawn(up), 1000);
    });
  };

  const pick = (url: string): Upstream | null => {
    // Socket.IO sessions live in one process, so pin them to the first worker.
    if (url.startsWith('/socket.io')) return upstreams[0].ready ? upstreams[0] : null;
    let best: Upstream | null = null;
    for (let i = 0; i < upstreams.length; i++) {
      const up = upstreams[(cursor + i) % upstreams.length];
      if (up.ready && (!best || up.active < best.active)) best = up;
    }
    cursor = (cursor + 1) % upstreams.length;
    return best;
  };

  const forwardHeaders = (req: http.IncomingMessage): http.OutgoingHttpHeaders => {
    const headers = { ...req.headers };
    const remote = req.socket.remoteAddress || '';
    const prior = headers['x-forwarded-for'];
    headers['x-forwarded-for'] = prior ? `${prior}, ${remote}` : remote;
    return headers;
  };

  const server = http.createServer((req, res) => {
    const up = pick(req.url || '/');
    if (!up) {
      res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '2' });
      res.end(JSON.stringify({ success: false, error: { code: 'SYS_503', message: 'Server is starting' } }));
      return;
    }
    up.active += 1;
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
      up.active -= 1;
    };
    const proxied = http.request(
      { host: '127.0.0.1', port: up.port, method: req.method, path: req.url, headers: forwardHeaders(req), agent },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
        upstreamRes.pipe(res);
        upstreamRes.on('end', release);
        upstreamRes.on('error', () => {
          release();
          res.destroy();
        });
      }
    );
    proxied.on('error', () => {
      release();
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: { code: 'SYS_502', message: 'Upstream unavailable' } }));
      } else {
        res.destroy();
      }
    });
    res.on('close', () => {
      release();
      if (!res.writableFinished) proxied.destroy();
    });
    req.pipe(proxied);
  });

  server.on('upgrade', (req, socket, head) => {
    const up = pick(req.url || '/');
    if (!up) {
      socket.destroy();
      return;
    }
    const target = net.connect(up.port, '127.0.0.1', () => {
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (const [key, value] of Object.entries(forwardHeaders(req))) {
        if (value === undefined) continue;
        for (const v of Array.isArray(value) ? value : [value]) lines.push(`${key}: ${v}`);
      }
      target.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head.length) target.write(head);
      socket.pipe(target).pipe(socket);
    });
    target.on('error', () => socket.destroy());
    socket.on('error', () => target.destroy());
  });

  upstreams.forEach(spawn);
  server.listen(port, '0.0.0.0', () => console.log(`Load balancer on :${port} with ${count} workers`));

  const shutdown = (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    server.close();
    for (const up of upstreams) up.child?.kill(signal);
    setTimeout(() => process.exit(0), 9_500).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
