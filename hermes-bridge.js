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
const ARTEX_PATH = '/workspace/app/artex';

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
    else if (pathname === '/api/artex/skills') {
      // List ARTEX skills from the skills directory
      const fs = require('fs');
      const path = require('path');
      try {
        const skillsDir = path.join(ARTEX_PATH, 'skills');
        const skills = fs.readdirSync(skillsDir, { withFileTypes: true })
          .filter(dirent => dirent.isDirectory())
          .map(dirent => {
            const skillPath = path.join(skillsDir, dirent.name);
            const skillMdPath = path.join(skillPath, 'SKILL.md');
            let description = '';
            let name = dirent.name;
            if (fs.existsSync(skillMdPath)) {
              const content = fs.readFileSync(skillMdPath, 'utf8');
              const descMatch = content.match(/description:\s*"([^"]+)"/);
              if (descMatch) description = descMatch[1];
              const nameMatch = content.match(/name:\s*([^\n]+)/);
              if (nameMatch) name = nameMatch[1].trim();
            }
            return { name, id: dirent.name, description, path: skillPath };
          });
        sendJson(res, { success: true, skills });
      } catch (e) {
        sendJson(res, { success: false, error: e.message }, 500);
      }
    }
    else if (pathname === '/api/artex/status') {
      // Check ARTEX server status
      const http = require('http');
      const req2 = http.get('http://127.0.0.1:8787/api/health', (res2) => {
        let data = '';
        res2.on('data', chunk => data += chunk);
        res2.on('end', () => {
          try {
            const parsed = JSON.parse(data);
            sendJson(res, { success: true, status: 'online', ...parsed });
          } catch (e) {
            sendJson(res, { success: true, status: 'online', data });
          }
        });
      });
      req2.on('error', (e) => {
        sendJson(res, { success: false, status: 'offline', error: e.message });
      });
      req2.setTimeout(5000, () => {
        req2.destroy();
        sendJson(res, { success: false, status: 'timeout', error: 'ARTEX server timeout' });
      });
    }
    else if (pathname === '/api/artex/intercept') {
      // ARTEX interception engine status
      const http = require('http');
      const req2 = http.get('http://127.0.0.1:8787/api/intercept/status', (res2) => {
        let data = '';
        res2.on('data', chunk => data += chunk);
        res2.on('end', () => {
          try {
            const parsed = JSON.parse(data);
            sendJson(res, { success: true, ...parsed });
          } catch (e) {
            sendJson(res, { success: true, data });
          }
        });
      });
      req2.on('error', (e) => {
        sendJson(res, { success: false, error: e.message });
      });
      req2.setTimeout(5000, () => {
        req2.destroy();
        sendJson(res, { success: false, error: 'ARTEX intercept timeout' });
      });
    }
    else if (pathname === '/api/artex/traffic') {
      // ARTEX traffic engine status
      const http = require('http');
      const req2 = http.get('http://127.0.0.1:8787/api/traffic/status', (res2) => {
        let data = '';
        res2.on('data', chunk => data += chunk);
        res2.on('end', () => {
          try {
            const parsed = JSON.parse(data);
            sendJson(res, { success: true, ...parsed });
          } catch (e) {
            sendJson(res, { success: true, data });
          }
        });
      });
      req2.on('error', (e) => {
        sendJson(res, { success: false, error: e.message });
      });
      req2.setTimeout(5000, () => {
        req2.destroy();
        sendJson(res, { success: false, error: 'ARTEX traffic timeout' });
      });
    }
    else if (pathname === '/api/artex/skills/load' && req.method === 'POST') {
      // Load ARTEX skill into Hermes
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const { skill } = JSON.parse(body);
          // Copy skill to Hermes skills directory
          const fs = require('fs');
          const path = require('path');
          const srcPath = path.join(ARTEX_PATH, 'skills', skill);
          const dstPath = path.join(HERMES_HOME, 'skills', skill);
          if (fs.existsSync(srcPath)) {
            if (fs.existsSync(dstPath)) {
              fs.rmSync(dstPath, { recursive: true });
            }
            fs.cpSync(srcPath, dstPath, { recursive: true });
            // Reload Hermes skills
            const result = await runHermesCommand('hermes skills list');
            sendJson(res, { success: true, message: `Loaded ARTEX skill: ${skill}`, output: result.output });
          } else {
            sendJson(res, { success: false, error: `Skill not found: ${skill}` }, 404);
          }
        } catch (e) {
          sendJson(res, { success: false, error: e.message }, 500);
        }
      });
    }
    else if (pathname === '/api/artex/run-skill' && req.method === 'POST') {
      // Run an ARTEX skill via Hermes
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const { skill, args } = JSON.parse(body);
          const result = await runHermesCommand(`hermes skill run ${skill} ${args || ''}`, 300000);
          sendJson(res, result);
        } catch (e) {
          sendJson(res, { success: false, error: e.message }, 500);
        }
      });
    }
    // ========================================================================
    // BROWSER AUTOMATION ENDPOINTS (for Google Client Agent)
    // ========================================================================
    else if (pathname === '/api/hermes/browser/create' && req.method === 'POST') {
      // Create a new browser session using Playwright
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const { headless = false, userDataDir = './browser-profile', args = [] } = JSON.parse(body);
          
          const pythonScript = `
import asyncio
import json
import sys
import os
from playwright.async_api import async_playwright

async def main():
    playwright = await async_playwright().start()
    
    launch_args = ${JSON.stringify(args)}
    if ${headless}:
        launch_args.append('--headless=new')
    
    # Use persistent context for session persistence
    context = await playwright.chromium.launch_persistent_context(
        user_data_dir='${userDataDir}',
        headless=${headless},
        args=launch_args
    )
    
    page = context.pages[0] if context.pages else await context.new_page()
    
    # Store browser info
    browser_info = {
        'browserId': id(context),
        'pageId': id(page),
        'contextId': id(context),
        'playwright': playwright
    }
    
    # Save to global registry (in practice, use a proper registry)
    global.browser_registry = global.browser_registry or {}
    global.browser_registry[browser_info['browserId']] = {
        'playwright': playwright,
        'context': context,
        'page': page
    }
    
    print(json.dumps({
        'success': True,
        'browserId': browser_info['browserId'],
        'pageId': browser_info['pageId'],
        'contextId': browser_info['contextId']
    }))

if __name__ == '__main__':
    asyncio.run(main())
`;
          
          const result = await runHermesCommand(`python3 -c "${pythonScript.replace(/"/g, '\\"')}"`, 30000);
          sendJson(res, result);
        } catch (e) {
          sendJson(res, { success: false, error: e.message }, 500);
        }
      });
    }
    else if (pathname === '/api/hermes/browser/navigate' && req.method === 'POST') {
      // Navigate to a URL
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const { browserId, pageId, url, waitUntil = 'networkidle', timeout = 30000 } = JSON.parse(body);
          
          const pythonScript = `
import asyncio
import json
import sys

async def main():
    registry = getattr(sys.modules['__main__'], 'browser_registry', {})
    if not registry or ${browserId} not in registry:
        print(json.dumps({'success': False, 'error': 'Browser session not found'}))
        return
    
    browser_info = registry[${browserId}]
    page = browser_info['page']
    
    try:
        await page.goto('${url}', wait_until='${waitUntil}', timeout=${timeout})
        print(json.dumps({'success': True, 'url': page.url}))
    except Exception as e:
        print(json.dumps({'success': False, 'error': str(e)}))

if __name__ == '__main__':
    asyncio.run(main())
`;
          
          const result = await runHermesCommand(`python3 -c "${pythonScript.replace(/"/g, '\\"')}"`, timeout + 5000);
          sendJson(res, result);
        } catch (e) {
          sendJson(res, { success: false, error: e.message }, 500);
        }
      });
    }
    else if (pathname === '/api/hermes/browser/execute' && req.method === 'POST') {
      // Execute browser action (click, type, evaluate, etc.)
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const { browserId, pageId, action, params } = JSON.parse(body);
          
          const pythonScript = `
import asyncio
import json
import sys

async def main():
    registry = getattr(sys.modules['__main__'], 'browser_registry', {})
    if not registry or ${browserId} not in registry:
        print(json.dumps({'success': False, 'error': 'Browser session not found'}))
        return
    
    browser_info = registry[${browserId}]
    page = browser_info['page']
    
    try:
        action = '${action}'
        params = ${JSON.stringify(params)}
        
        if action === 'click':
            await page.click(params.selector, { timeout: params.timeout || 5000 })
            print(json.dumps({'success': True}))
        elif action === 'type':
            await page.fill(params.selector, params.text, { timeout: params.timeout || 5000 })
            print(json.dumps({'success': True}))
        elif action === 'press':
            await page.press(params.selector, params.key, { timeout: params.timeout || 5000 })
            print(json.dumps({'success': True}))
        elif action === 'waitForSelector':
            await page.wait_for_selector(params.selector, { timeout: params.timeout || 30000 })
            print(json.dumps({'success': True}))
        elif action === 'waitForTimeout':
            await page.wait_for_timeout(params.timeout)
            print(json.dumps({'success': True}))
        elif action === 'screenshot':
            const screenshot = await page.screenshot({ fullPage: params.fullPage || false, path: params.path })
            print(json.dumps({'success': True, 'screenshot': screenshot.toString('base64')}))
        elif action === 'evaluate':
            const result = await page.evaluate(params.script)
            print(json.dumps({'success': True, 'result': result}))
        elif action === 'navigate':
            await page.goto(params.url, { waitUntil: params.waitUntil || 'networkidle', timeout: params.timeout || 30000 })
            print(json.dumps({'success': True, 'url': page.url}))
        else:
            print(json.dumps({'success': False, 'error': 'Unknown action: ' + action}))
    except Exception as e:
        print(json.dumps({'success': False, 'error': str(e)}))

if __name__ == '__main__':
    asyncio.run(main())
`;
          
          const result = await runHermesCommand(`python3 -c "${pythonScript.replace(/"/g, '\\"')}"`, 30000);
          sendJson(res, result);
        } catch (e) {
          sendJson(res, { success: false, error: e.message }, 500);
        }
      });
    }
    else if (pathname === '/api/hermes/browser/close' && req.method === 'POST') {
      // Close browser session
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const { browserId } = JSON.parse(body);
          
          const pythonScript = `
import asyncio
import json
import sys

async def main():
    registry = getattr(sys.modules['__main__'], 'browser_registry', {})
    if not registry or '${browserId}' not in registry:
        print(json.dumps({'success': False, 'error': 'Browser session not found'}))
        return
    
    browser_info = registry['${browserId}']
    try:
        await browser_info['context'].close()
        await browser_info['playwright'].stop()
        del registry['${browserId}']
        print(json.dumps({'success': True}))
    except Exception as e:
        print(json.dumps({'success': False, 'error': str(e)}))

if __name__ == '__main__':
    asyncio.run(main())
`;
          
          const result = await runHermesCommand(`python3 -c "${pythonScript.replace(/"/g, '\\"')}"`, 10000);
          sendJson(res, result);
        } catch (e) {
          sendJson(res, { success: false, error: e.message }, 500);
        }
      });
    }
    else if (pathname === '/api/hermes/browser/sessions' && req.method === 'GET') {
      // List active browser sessions
      const pythonScript = `
import json
import sys

registry = getattr(sys.modules['__main__'], 'browser_registry', {})
sessions = []
for bid, info in registry.items():
    sessions.append({
        'browserId': bid,
        'contextId': id(info['context']),
        'pageId': id(info['page'])
    })
print(json.dumps({'success': True, 'sessions': sessions}))
`;
      
      const result = await runHermesCommand(`python3 -c "${pythonScript.replace(/"/g, '\\"')}"`, 5000);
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
  console.log('  GET  /api/artex/skills');
  console.log('  GET  /api/artex/status');
  console.log('  GET  /api/artex/intercept');
  console.log('  GET  /api/artex/traffic');
  console.log('  POST /api/artex/skills/load');
  console.log('  POST /api/artex/run-skill');
  console.log('  POST /api/hermes/browser/create');
  console.log('  POST /api/hermes/browser/navigate');
  console.log('  POST /api/hermes/browser/execute');
  console.log('  POST /api/hermes/browser/close');
  console.log('  GET  /api/hermes/browser/sessions');
});

process.on('SIGINT', () => {
  console.log('\nShutting down Hermes Bridge...');
  server.close(() => process.exit(0));
});