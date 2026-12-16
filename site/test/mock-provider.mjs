#!/usr/bin/env node
// Mock OpenAI-compatible provider for testing WIRE live paths.
// Run: node mock-provider.mjs
// Serves: /v1/models, /v1/chat/completions (SSE streaming), /v1/images/generations
import http from 'node:http';

const PORT = 9999;

const server = http.createServer((req, res) => {
  if (req.url === '/v1/models') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'mock-model', object: 'model' }] }));
    return;
  }
  if (req.url === '/v1/chat/completions') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      const deltas = ['Hello', ' from', ' mock', ' provider.'];
      for (const d of deltas) {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: d } }] })}\n\n`);
      }
      res.write('data: [DONE]\n\n');
      res.end();
    });
    return;
  }
  if (req.url === '/v1/images/generations') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' }] }));
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

server.listen(PORT, () => console.log(`Mock provider on port ${PORT}`));
