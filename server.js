const { createServer } = require('node:http');

const port = Number(process.env.PORT ?? 3000);

createServer((request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  if (path === '/health') {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ status: 'ok' }));
    return;
  }

  if (path === '/') {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>INTEX</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center;
    font: 1rem system-ui, sans-serif; background: #f3f6fa; color: #182b45; }
  main { padding: 2rem; text-align: center; }
</style>
<main><h1>INTEX — Deployment Successful.</h1></main>
</html>`);
    return;
  }

  response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end('Not found');
}).listen(port, '0.0.0.0');
