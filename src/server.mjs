#!/usr/bin/env node
// Local Node 22+ dev server wrapping the exact same handleRequest as the Worker.
import { createServer } from 'node:http';
import { handleRequest } from './app.mjs';

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const env = {
  COINGECKO_API_KEY: process.env.COINGECKO_API_KEY || '',
  SOLANA_RPC_URL: process.env.SOLANA_RPC_URL || 'https://solana-rpc.publicnode.com',
};

const server = createServer(async (req, res) => {
  const url = `http://${req.headers.host || `${HOST}:${PORT}`}${req.url}`;
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const request = new Request(url, {
    method: req.method,
    headers: req.headers,
    body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
  });
  try {
    const response = await handleRequest(request, env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (e) {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'internal', reason: String(e?.message || e) }));
  }
});

server.listen(PORT, HOST, () => {
  const addr = server.address();
  console.log(`CROSSBOOK listening on http://${HOST}:${addr.port} (mode=${env.COINGECKO_API_KEY ? 'live-capable' : 'demo'})`);
});
