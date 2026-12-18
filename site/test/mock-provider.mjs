import http from 'node:http';

const PORT = 9999;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const path = url.pathname;

  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  if (path === '/v1/models' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'mock-model', object: 'model' }] }));
    return;
  }

  if (path === '/v1/chat/completions' && req.method === 'POST') {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      const stream = req.headers.accept && req.headers.accept.includes('text/event-stream');
      if (stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        const reply = 'Hello from Hermes mock provider. This is a streamed reply.';
        const words = reply.split(' ');
        let i = 0;
        const iv = setInterval(() => {
          if (i < words.length) {
            const chunk = words[i] + (i < words.length - 1 ? ' ' : '');
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`);
            i++;
          } else {
            res.write('data: [DONE]\n\n');
            clearInterval(iv);
            res.end();
          }
        }, 50);
      } else {
        // Check if the request includes tools (tool calling mode)
        let parsed = {};
        try { parsed = JSON.parse(body); } catch {}
        if (parsed.tools && parsed.tools.length > 0) {
          // First call: return a tool call to save a file
          const msgs = parsed.messages || [];
          const hasToolResult = msgs.some((m) => m.role === 'tool');
          const goalText = (msgs.find((m) => m.role === 'user')?.content || '').toLowerCase();
          const toolName = goalText.includes('app') ? 'list_apps' : 'save_project_file';
          const toolArgs = toolName === 'list_apps'
            ? JSON.stringify({ query: 'slack', limit: 5 })
            : JSON.stringify({ project_id: 'auto', path: 'hello.txt', content: 'Hello from Hermes tool call!' });
          if (!hasToolResult) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'call_1', type: 'function', function: { name: toolName, arguments: toolArgs } }] } }],
              usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
            }));
            return;
          }
          // Second call: return final answer
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            choices: [{ message: { role: 'assistant', content: 'I saved the file hello.txt for you.' } }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
          }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          choices: [{ message: { role: 'assistant', content: 'Hello from Hermes mock provider.' } }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
        }));
      }
    });
    return;
  }

  if (path === '/v1/images/generations' && req.method === 'POST') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    // 1x1 red PNG
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
    res.end(JSON.stringify({ data: [{ b64_json: png }] }));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'not found' }));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Mock provider listening on http://127.0.0.1:${PORT}`);
});