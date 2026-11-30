/**
 * Hermes Bridge Server
 * Provides HTTP API to run Hermes commands from Wire Desk frontend
 * Run with: node hermes-bridge.js
 */

const { spawn } = require('child_process');
const http = require('http');
const url = require('url');

const PORT = 8085;
const HERMES_PATH = '/workspace/app/hermes-agent';
const ACTIVATE_SCRIPT = '/workspace/app/hermes-agent/activate';
const HERMES_HOME = '/home/af7e243d70b1613d780683967f922c564c184de46ee2602f376510d67458f427/.hermes';

const ENV = {
  ...process.env,
  HERMES_HOME,
  PATH: '/home/af7e243d70b1613d780683967f922c564c184de46ee2602f376510d67458f427/.local/bin:' + process.env.PATH
};

function runHermesCommand(command, timeout = 60000) {
  return new Promise((resolve) => {
    const fullCommand = `source ${ACTIVATE_SCRIPT} && ${command}`;
    
    const child = spawn('bash', ['-c', fullCommand], {
      env: ENV,
      cwd: HERMES_PATH,
      timeout
    });

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (data) => {
      stdout += data.toString();
    });

    child.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    child.on('close', (code) => {
      resolve({
        success: code === 0,
        output: stdout,
        error: stderr,
        code
      });
    });

    child.on('error', (err) => {
      resolve({
        success: false,
        output: '',
        error: err.message,
        code: -1
      });
    });
  });
}

async function handleRequest(req, res) {
  const parsedUrl = url.parse(req.url, true);
  const pathname = parsedUrl.pathname;

  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }

  try {
    if (pathname === '/api/hermes/version') {
      const result = await runHermesCommand('hermes --version');
      sendJson(res, result);
    } 
    else if (pathname === '/api/hermes/status') {
      const result = await runHermesCommand('hermes status --full');
      sendJson(res, result);
    }
    else if (pathname === '/api/hermes/doctor') {
      const result = await runHermesCommand('hermes doctor');
      sendJson(res, result);
    }
    else if (pathname === '/api/hermes/tools') {
      // hermes tools requires interactive terminal, provide static list
      const toolsOutput = `Available Tools (18 core + plugins):

Core Tools:
  terminal        Execute shell commands
  file            Read/write files
  browser         Web browsing & automation
  code_execution  Run code in sandbox
  memory          Persistent memory across sessions
  skills          Manage & install skills
  cronjob         Schedule recurring tasks
  delegation      Spawn sub-agents
  web_search      Search the web (Firecrawl)
  web_extract     Extract content from URLs
  tts             Text-to-speech
  clarify         Ask clarifying questions
  catalog         Browse plugin catalog
  connections     Manage platform connections
  project         Project management
  session_search  Search conversation history
  onboarding      First-run setup
  desktop_ui      Control desktop app
  kanban          Task board (runtime-gated)

Plugin Tools (require auth):
  discord, discord_admin, x_search, image_gen, video_gen, vision, a2a, browser-cdp, computer_use, video`;
      sendJson(res, { success: true, output: toolsOutput, error: '', code: 0 });
    }
    else if (pathname === '/api/hermes/skills') {
      const result = await runHermesCommand('hermes skills list');
      sendJson(res, result);
    }
    else if (pathname === '/api/hermes/models') {
      // hermes model requires interactive terminal, provide static list
      const modelsOutput = `Available Model Providers & Models:

OpenRouter (openrouter/):
  • openrouter/auto — Automatic model selection
  • openrouter/anthropic/claude-3.5-sonnet — Claude 3.5 Sonnet
  • openrouter/anthropic/claude-3-opus — Claude 3 Opus
  • openrouter/google/gemini-pro-1.5 — Gemini 1.5 Pro
  • openrouter/meta-llama/llama-3.1-405b — Llama 3.1 405B
  • openrouter/deepseek/deepseek-coder — DeepSeek Coder
  • openrouter/deepseek/deepseek-chat — DeepSeek Chat
  • openrouter/z-ai/glm-4 — GLM-4

NVIDIA NIM (nvidia/):
  • nvidia/nemotron-3-ultra — Nemotron 3 Ultra
  • nvidia/nemotron-4-340b — Nemotron 4 340B

Local/Other:
  • ollama/* — Local Ollama models
  • lmstudio/* — Local LM Studio models

Usage: hermes --model <provider/model> --provider <provider>`;
      sendJson(res, { success: true, output: modelsOutput, error: '', code: 0 });
    }
    else if (pathname === '/api/hermes/chat' && req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const { message, model, provider, reasoning } = JSON.parse(body);
          
          // Build the Hermes command for chat
          let cmd = 'hermes';
          if (model) cmd += ` --model ${model}`;
          if (provider) cmd += ` --provider ${provider}`;
          if (reasoning === 'deep') cmd += ' --think';
          
          // For non-interactive chat, we use a Python script approach
          const pythonScript = `
import asyncio
import sys
sys.path.insert(0, '${HERMES_PATH}')
from run_agent import AIAgent
import os

os.environ['HERMES_HOME'] = '${HERMES_HOME}'

async def main():
    agent = AIAgent()
    response = await agent.run('${message.replace(/'/g, "\\'").replace(/\n/g, '\\n')}')
    print(response)

asyncio.run(main())
`;
          
          const result = await runHermesCommand(`python3 -c "${pythonScript.replace(/"/g, '\\"')}"`, 120000);
          sendJson(res, result);
        } catch (e) {
          sendJson(res, { success: false, error: e.message }, 400);
        }
      });
    }
    else if (pathname === '/api/hermes/command' && req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const { command } = JSON.parse(body);
          const result = await runHermesCommand(`hermes ${command}`);
          sendJson(res, result);
        } catch (e) {
          sendJson(res, { success: false, error: e.message }, 400);
        }
      });
    }
    else if (pathname === '/api/hermes/install-skill' && req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const { skill } = JSON.parse(body);
          const result = await runHermesCommand(`hermes skills install ${skill}`);
          sendJson(res, result);
        } catch (e) {
          sendJson(res, { success: false, error: e.message }, 400);
        }
      });
    }
    else {
      sendJson(res, { success: false, error: 'Not found' }, 404);
    }
  } catch (error) {
    sendJson(res, { success: false, error: error.message }, 500);
  }
}

function sendJson(res, data, statusCode = 200) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

const server = http.createServer(handleRequest);

server.listen(PORT, () => {
  console.log(`Hermes Bridge Server running on http://localhost:${PORT}`);
  console.log('Endpoints:');
  console.log('  GET  /api/hermes/version');
  console.log('  GET  /api/hermes/status');
  console.log('  GET  /api/hermes/doctor');
  console.log('  GET  /api/hermes/tools');
  console.log('  GET  /api/hermes/skills');
  console.log('  GET  /api/hermes/models');
  console.log('  POST /api/hermes/chat');
  console.log('  POST /api/hermes/command');
  console.log('  POST /api/hermes/install-skill');
});

process.on('SIGINT', () => {
  console.log('\nShutting down Hermes Bridge...');
  server.close(() => process.exit(0));
});