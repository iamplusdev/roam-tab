/**
 * 极简只读 Docker 代理（v0.2 方案 4.2）
 * 默认拒绝，仅放行 GET /containers/json；通过 unix socket 访问 Docker Engine。
 * 不映射主机端口，只挂在 compose 内网供 RoamTab 访问。
 */
import http from 'node:http';

const SOCKET_PATH = process.env.DOCKER_SOCKET ?? '/var/run/docker.sock';
const PORT = Number(process.env.PROXY_PORT ?? 2375);
const ALLOW = 'GET /containers/json';

const server = http.createServer((req, res) => {
  const path = (req.url ?? '').split('?')[0];
  if (`${req.method} ${path}` !== ALLOW) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }).end('forbidden');
    return;
  }

  const upstream = http.request(
    { socketPath: SOCKET_PATH, path: req.url, method: 'GET', headers: { Host: 'docker' } },
    (r) => {
      res.writeHead(r.statusCode || 502, { 'content-type': 'application/json; charset=utf-8' });
      r.pipe(res);
    },
  );
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'docker socket unavailable' }));
  });
  upstream.end();
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[docker-proxy] listening on :${PORT}, allow only "${ALLOW}"`);
});
