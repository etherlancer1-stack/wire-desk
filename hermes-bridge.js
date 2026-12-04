/**
 * Hermes Bridge Server (Rewritten for Production Safety)
 * Provides HTTP API to run Hermes commands from Wire Desk frontend
 * 
 * Security features:
 * - Configurable paths via environment variables
 * - Direct spawn with args array (no shell interpolation)
 * - Python scripts via JSON stdin (no command injection)
 * - Endpoint allowlist (prevent SSRF/unauthorized access)
 * - Request timeouts
 * - Health check endpoint
 * - CORS with configurable origins
 * 
 * Run with: node hermes-bridge.js
 * 
 * Environment variables:
 * - PORT: Server port (default: 8085)
 * - HERMES_PATH: Path to hermes binary (default: ~/.hermes/hermes-agent)
 * - HERMES_HOME: Hermes home directory (default: ~/.hermes)
 * - WORKSPACE_PATH: Workspace directory (default: current dir)
 * - ARTEX_PATH: ARTEX directory (default: ./artex)
 * - HERMES_BRIDGE_CORS_ORIGIN: Allowed CORS origin (default: same-origin only)
 * - HERMES_BRIDGE_TIMEOUT_MS: Default request timeout (default: 60000)
 */

const { spawn } = require('child_process');
const http = require('http');
const url = require('url');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ============================================================================
// CONFIGURATION (via environment variables)
// ============================================================================
const CONFIG = {
  host: process.env.HOST || '127.0.0.1',
  port: parseInt(process.env.PORT || '8085', 10),
  // Shared bearer token required on all /bridge/* routes. Fail closed if unset.
  bridgeToken: process.env.HERMES_BRIDGE_TOKEN || '',
  hermesPath: process.env.HERMES_PATH || path.join(process.env.HOME || '/root', '.hermes', 'hermes-agent'),
  hermesHome: process.env.HERMES_HOME || path.join(process.env.HOME || '/root', '.hermes'),
  workspacePath: process.env.WORKSPACE_PATH || process.cwd(),
  artexPath: process.env.ARTEX_PATH || path.join(process.cwd(), 'artex'),
  corsOrigin: process.env.HERMES_BRIDGE_CORS_ORIGIN || 'same-origin', // 'same-origin' or specific origin
  defaultTimeoutMs: parseInt(process.env.HERMES_BRIDGE_TIMEOUT_MS || '60000', 10),
  // Endpoint allowlist (prevent SSRF/unauthorized access)
  // Using /bridge prefix to avoid conflicts with Rust backend /api/hermes and /api/v1/artex
  allowedEndpoints: new Set([
    '/bridge/hermes/version',
    '/bridge/hermes/status',
    '/bridge/hermes/doctor',
    '/bridge/hermes/tools',
    '/bridge/hermes/skills',
    '/bridge/hermes/models',
    '/bridge/hermes/chat',
    '/bridge/hermes/command',
    '/bridge/hermes/install-skill',
    '/bridge/hermes/read-file',
    '/bridge/hermes/write-file',
    '/bridge/hermes/patch-file',
    '/bridge/hermes/search-files',
    '/bridge/hermes/list-files',
    '/bridge/hermes/terminal',
    '/bridge/hermes/process-manage',
    '/bridge/artex/skills',
    '/bridge/artex/status',
    '/bridge/artex/intercept',
    '/bridge/artex/traffic',
    '/bridge/artex/skills/load',
    '/bridge/artex/run-skill',
    '/bridge/hermes/browser/create',
    '/bridge/hermes/browser/navigate',
    '/bridge/hermes/browser/execute',
    '/bridge/hermes/browser/close',
    '/bridge/hermes/browser/sessions',
    '/healthz',  // Health check endpoint
  ]),
  // Python script timeout (separate from default)
  pythonTimeoutMs: parseInt(process.env.HERMES_PYTHON_TIMEOUT_MS || '120000', 10),
};

// Build environment for subprocesses
const SPAWN_ENV = {
  ...process.env,
  HERMES_HOME: CONFIG.hermesHome,
  PATH: [
    path.join(process.env.HOME || '/root', '.local', 'bin'),
    path.join(CONFIG.hermesHome, 'installs', '**', 'environments', '**', 'venv', 'bin'),
    process.env.PATH
  ].join(path.delimiter),
};

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

/**
 * Send JSON response with proper headers
 */
function corsHeaders() {
  // Never emit a wildcard for same-origin; only reflect an explicit allowlisted origin.
  const h = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
  if (CONFIG.corsOrigin && CONFIG.corsOrigin !== 'same-origin') {
    h['Access-Control-Allow-Origin'] = CONFIG.corsOrigin;
  }
  return h;
}

function sendJson(res, data, statusCode = 200) {
  const headers = Object.assign({ 'Content-Type': 'application/json' }, corsHeaders());
  res.writeHead(statusCode, headers);
  res.end(JSON.stringify(data));
}

/**
 * Constant-time bearer token check for /bridge/* routes.
 * Fails closed when HERMES_BRIDGE_TOKEN is unset.
 */
function isAuthorized(req) {
  if (!CONFIG.bridgeToken) return false;
  const header = req.headers['authorization'] || '';
  const expected = `Bearer ${CONFIG.bridgeToken}`;
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Check if endpoint is allowed
 */
function isAllowedEndpoint(pathname) {
  return CONFIG.allowedEndpoints.has(pathname);
}

/**
 * Run a command via direct spawn (NO shell interpolation)
 * @param {string[]} args - Command and arguments as array
 * @param {number} timeoutMs - Timeout in milliseconds
 * @param {string} cwd - Working directory
 * @returns {Promise<{success: boolean, output: string, error: string, code: number}>}
 */
function runCommand(args, timeoutMs = CONFIG.defaultTimeoutMs, cwd = CONFIG.workspacePath) {
  return new Promise((resolve) => {
    if (args.length === 0) {
      resolve({ success: false, output: '', error: 'Empty command', code: -1 });
      return;
    }

    const [command, ...commandArgs] = args;
    const child = spawn(command, commandArgs, {
      env: SPAWN_ENV,
      cwd,
      timeout: timeoutMs,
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
        output: stdout.trim(),
        error: stderr.trim(),
        code: code ?? -1,
      });
    });

    child.on('error', (err) => {
      // Check if it's a timeout
      if (err.message.includes('timeout') || err.code === 'ETIMEDOUT') {
        resolve({
          success: false,
          output: stdout.trim(),
          error: `Command timed out after ${timeoutMs}ms: ${stderr.trim()}`,
          code: -1,
        });
      } else {
        resolve({
          success: false,
          output: '',
          error: `Spawn error: ${err.message}`,
          code: -1,
        });
      }
    });
  });
}

/**
 * Run a Python script via JSON stdin (NO command injection)
 * @param {string} script - Python script content
 * @param {object} inputData - JSON data to pass via stdin
 * @param {number} timeoutMs - Timeout in milliseconds
 * @returns {Promise<{success: boolean, output: string, error: string, code: number}>}
 */
function runPythonScript(script, inputData = {}, timeoutMs = CONFIG.pythonTimeoutMs) {
  return new Promise((resolve) => {
    const child = spawn('python3', ['-c', script], {
      env: SPAWN_ENV,
      cwd: CONFIG.workspacePath,
      timeout: timeoutMs,
      stdio: ['pipe', 'pipe', 'pipe'], // stdin, stdout, stderr
    });

    let stdout = '';
    let stderr = '';

    // Send input data via stdin as JSON
    if (Object.keys(inputData).length > 0) {
      child.stdin.write(JSON.stringify(inputData));
    }
    child.stdin.end();

    child.stdout.on('data', (data) => {
      stdout += data.toString();
    });

    child.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    child.on('close', (code) => {
      resolve({
        success: code === 0,
        output: stdout.trim(),
        error: stderr.trim(),
        code: code ?? -1,
      });
    });

    child.on('error', (err) => {
      if (err.message.includes('timeout') || err.code === 'ETIMEDOUT') {
        resolve({
          success: false,
          output: stdout.trim(),
          error: `Python script timed out after ${timeoutMs}ms: ${stderr.trim()}`,
          code: -1,
        });
      } else {
        resolve({
          success: false,
          output: '',
          error: `Python spawn error: ${err.message}`,
          code: -1,
        });
      }
    });
  });
}

/**
 * Parse request body as JSON
 */
function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

// ============================================================================
// REQUEST HANDLER
// ============================================================================

async function handleRequest(req, res) {
  const parsedUrl = url.parse(req.url, true);
  const pathname = parsedUrl.pathname;

  // Health check endpoint (always allowed, no auth)
  if (pathname === '/healthz' || pathname === '/bridge/healthz') {
    sendJson(res, { 
      status: 'ok', 
      service: 'hermes-bridge',
      version: '1.0.0',
      uptime: process.uptime(),
      timestamp: new Date().toISOString()
    });
    return;
  }

  // CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders());
    res.end();
    return;
  }

  // Authenticate /bridge/* routes (health check above is exempt).
  if (pathname.startsWith('/bridge/') && !isAuthorized(req)) {
    sendJson(res, { success: false, error: 'Unauthorized' }, 401);
    return;
  }

  // Check endpoint allowlist
  if (!isAllowedEndpoint(pathname)) {
    sendJson(res, { success: false, error: 'Endpoint not allowed' }, 404);
    return;
  }

  try {
    // ========================================================================
    // HERMES ENDPOINTS
    // ========================================================================
    
    if (pathname === '/bridge/hermes/version') {
      const result = await runCommand(['hermes', '--version']);
      sendJson(res, result);
    }
    else if (pathname === '/bridge/hermes/status') {
      const result = await runCommand(['hermes', 'status', '--full']);
      sendJson(res, result);
    }
    else if (pathname === '/bridge/hermes/doctor') {
      const result = await runCommand(['hermes', 'doctor']);
      sendJson(res, result);
    }
    else if (pathname === '/bridge/hermes/tools') {
      // Static tool list (hermes tools requires interactive terminal)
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
    else if (pathname === '/bridge/hermes/skills') {
      const result = await runCommand(['hermes', 'skills', 'list']);
      sendJson(res, result);
    }
    else if (pathname === '/bridge/hermes/models') {
      // Static model list (hermes models requires interactive terminal)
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
    else if (pathname === '/bridge/hermes/chat' && req.method === 'POST') {
      const body = await parseBody(req);
      const { message, model, provider, reasoning } = body;
      
      if (!message) {
        sendJson(res, { success: false, error: 'message is required' }, 400);
        return;
      }

      const args = ['hermes', '-z', message];
      if (model) args.push('--model', model);
      if (provider) args.push('--provider', provider);
      if (reasoning === 'deep') args.push('--think');
      
      const result = await runCommand(args, 120000);
      sendJson(res, result);
    }
    else if (pathname === '/bridge/hermes/command' && req.method === 'POST') {
      const body = await parseBody(req);
      const { command } = body;
      
      if (!command) {
        sendJson(res, { success: false, error: 'command is required' }, 400);
        return;
      }

      // Parse command into args array (whitespace-delimited, no shell)
      const args = ['hermes', ...command.trim().split(/\s+/)];
      const result = await runCommand(args);
      sendJson(res, result);
    }
    else if (pathname === '/bridge/hermes/install-skill' && req.method === 'POST') {
      const body = await parseBody(req);
      const { skill } = body;
      
      if (!skill) {
        sendJson(res, { success: false, error: 'skill is required' }, 400);
        return;
      }

      // Validate skill name (alphanumeric, hyphen, underscore only)
      if (!/^[a-zA-Z0-9_-]+$/.test(skill)) {
        sendJson(res, { success: false, error: 'Invalid skill name format' }, 400);
        return;
      }

      const result = await runCommand(['hermes', 'skills', 'install', skill]);
      sendJson(res, result);
    }

    // ========================================================================
    // ARTEX ENDPOINTS
    // ========================================================================
    
    else if (pathname === '/bridge/artex/skills') {
      try {
        const skillsDir = path.join(CONFIG.artexPath, 'skills');
        if (!fs.existsSync(skillsDir)) {
          sendJson(res, { success: true, skills: [] });
          return;
        }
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
    else if (pathname === '/bridge/artex/status') {
      // Check ARTEX server status
      try {
        const data = await fetchFromArtex('/api/health', 5000);
        sendJson(res, { success: true, status: 'online', ...data });
      } catch (e) {
        sendJson(res, { success: false, status: 'offline', error: e.message });
      }
    }
    else if (pathname === '/bridge/artex/intercept') {
      try {
        const data = await fetchFromArtex('/api/intercept/status', 5000);
        sendJson(res, { success: true, ...data });
      } catch (e) {
        sendJson(res, { success: false, error: e.message });
      }
    }
    else if (pathname === '/bridge/artex/traffic') {
      try {
        const data = await fetchFromArtex('/api/traffic/status', 5000);
        sendJson(res, { success: true, ...data });
      } catch (e) {
        sendJson(res, { success: false, error: e.message });
      }
    }
    else if (pathname === '/bridge/artex/skills/load' && req.method === 'POST') {
      const body = await parseBody(req);
      const { skill } = body;
      
      if (!skill || !/^[a-zA-Z0-9_-]+$/.test(skill)) {
        sendJson(res, { success: false, error: 'Invalid skill name' }, 400);
        return;
      }
      
      const srcPath = path.join(CONFIG.artexPath, 'skills', skill);
      const dstPath = path.join(CONFIG.hermesHome, 'skills', skill);
      
      if (!fs.existsSync(srcPath)) {
        sendJson(res, { success: false, error: `Skill not found: ${skill}` }, 404);
        return;
      }
      
      if (fs.existsSync(dstPath)) {
        fs.rmSync(dstPath, { recursive: true });
      }
      fs.cpSync(srcPath, dstPath, { recursive: true });
      
      const result = await runCommand(['hermes', 'skills', 'list']);
      sendJson(res, { success: true, message: `Loaded ARTEX skill: ${skill}`, output: result.output });
    }
    else if (pathname === '/bridge/artex/run-skill' && req.method === 'POST') {
      const body = await parseBody(req);
      const { skill, args: skillArgs = '' } = body;
      
      if (!skill || !/^[a-zA-Z0-9_-]+$/.test(skill)) {
        sendJson(res, { success: false, error: 'Invalid skill name' }, 400);
        return;
      }

      const args = ['hermes', 'skill', 'run', skill];
      if (skillArgs) args.push(...skillArgs.trim().split(/\s+/));
      
      const result = await runCommand(args, 300000);
      sendJson(res, result);
    }

    // ========================================================================
    // BROWSER AUTOMATION ENDPOINTS (Playwright via Python)
    // ========================================================================
    
    else if (pathname === '/bridge/hermes/browser/create' && req.method === 'POST') {
      const body = await parseBody(req);
      const { headless = false, userDataDir = './browser-profile', args = [] } = body;
      
      // Validate userDataDir (prevent path traversal / absolute escapes).
      const resolvedDir = path.resolve(CONFIG.workspacePath, userDataDir);
      const rel = path.relative(CONFIG.workspacePath, resolvedDir);
      if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
        // resolvedDir is inside the workspace root.
      } else {
        sendJson(res, { success: false, error: 'Invalid userDataDir path' }, 400);
        return;
      }
      
      const pythonScript = `
import asyncio
import json
import sys
import os
from playwright.async_api import async_playwright

async def main():
    # Read input from stdin
    input_data = json.load(sys.stdin)
    headless = input_data.get('headless', False)
    user_data_dir = input_data.get('userDataDir', './browser-profile')
    launch_args = input_data.get('args', [])
    
    if headless:
        launch_args.append('--headless=new')
    
    playwright = await async_playwright().start()
    
    # Use persistent context for session persistence
    context = await playwright.chromium.launch_persistent_context(
        user_data_dir=user_data_dir,
        headless=headless,
        args=launch_args
    )
    
    page = context.pages[0] if context.pages else await context.new_page()
    
    # Store browser info in global registry
    browser_id = id(context)
    global.browser_registry = global.browser_registry or {}
    global.browser_registry[browser_id] = {
        'playwright': playwright,
        'context': context,
        'page': page
    }
    
    print(json.dumps({
        'success': True,
        'browserId': browser_id,
        'pageId': id(page),
        'contextId': id(context)
    }))

if __name__ == '__main__':
    asyncio.run(main())
`;
      
      const result = await runPythonScript(pythonScript, { headless, userDataDir: resolvedDir, args });
      sendJson(res, result);
    }
    else if (pathname === '/bridge/hermes/browser/navigate' && req.method === 'POST') {
      const body = await parseBody(req);
      const { browserId, url: targetUrl, waitUntil = 'networkidle', timeout = 30000 } = body;
      
      if (!browserId || !targetUrl) {
        sendJson(res, { success: false, error: 'browserId and url are required' }, 400);
        return;
      }
      
      // Validate URL
      try {
        new URL(targetUrl);
      } catch {
        sendJson(res, { success: false, error: 'Invalid URL' }, 400);
        return;
      }
      
      const pythonScript = `
import asyncio
import json
import sys

async def main():
    input_data = json.load(sys.stdin)
    browser_id = input_data.get('browserId')
    target_url = input_data.get('url')
    wait_until = input_data.get('waitUntil', 'networkidle')
    timeout = input_data.get('timeout', 30000)
    
    registry = getattr(sys.modules['__main__'], 'browser_registry', {})
    if not registry or browser_id not in registry:
        print(json.dumps({'success': False, 'error': 'Browser session not found'}))
        return
    
    browser_info = registry[browser_id]
    page = browser_info['page']
    
    try:
        await page.goto(target_url, wait_until=wait_until, timeout=timeout)
        print(json.dumps({'success': True, 'url': page.url}))
    except Exception as e:
        print(json.dumps({'success': False, 'error': str(e)}))

if __name__ == '__main__':
    asyncio.run(main())
`;
      
      const result = await runPythonScript(pythonScript, { browserId, url: targetUrl, waitUntil, timeout }, timeout + 5000);
      sendJson(res, result);
    }
    else if (pathname === '/bridge/hermes/browser/execute' && req.method === 'POST') {
      const body = await parseBody(req);
      const { browserId, action, params } = body;
      
      if (!browserId || !action) {
        sendJson(res, { success: false, error: 'browserId and action are required' }, 400);
        return;
      }
      
      // Validate action
      const allowedActions = ['click', 'type', 'press', 'waitForSelector', 'waitForTimeout', 'screenshot', 'evaluate', 'navigate'];
      if (!allowedActions.includes(action)) {
        sendJson(res, { success: false, error: `Unknown action: ${action}` }, 400);
        return;
      }
      
      const pythonScript = `
import asyncio
import json
import sys

async def main():
    input_data = json.load(sys.stdin)
    browser_id = input_data.get('browserId')
    action = input_data.get('action')
    params = input_data.get('params', {})
    
    registry = getattr(sys.modules['__main__'], 'browser_registry', {})
    if not registry or browser_id not in registry:
        print(json.dumps({'success': False, 'error': 'Browser session not found'}))
        return
    
    browser_info = registry[browser_id]
    page = browser_info['page']
    
    try:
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
            screenshot = await page.screenshot({ fullPage: params.fullPage || False, path: params.path })
            import base64
            print(json.dumps({'success': True, 'screenshot': base64.b64encode(screenshot).decode('utf-8')}))
        elif action === 'evaluate':
            result = await page.evaluate(params.script)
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
      
      const result = await runPythonScript(pythonScript, { browserId, action, params });
      sendJson(res, result);
    }
    else if (pathname === '/bridge/hermes/browser/close' && req.method === 'POST') {
      const body = await parseBody(req);
      const { browserId } = body;
      
      if (!browserId) {
        sendJson(res, { success: false, error: 'browserId is required' }, 400);
        return;
      }
      
      const pythonScript = `
import asyncio
import json
import sys

async def main():
    input_data = json.load(sys.stdin)
    browser_id = input_data.get('browserId')
    
    registry = getattr(sys.modules['__main__'], 'browser_registry', {})
    if not registry or browser_id not in registry:
        print(json.dumps({'success': False, 'error': 'Browser session not found'}))
        return
    
    browser_info = registry[browser_id]
    try:
        await browser_info['context'].close()
        await browser_info['playwright'].stop()
        del registry[browser_id]
        print(json.dumps({'success': True}))
    except Exception as e:
        print(json.dumps({'success': False, 'error': str(e)}))

if __name__ == '__main__':
    asyncio.run(main())
`;
      
      const result = await runPythonScript(pythonScript, { browserId });
      sendJson(res, result);
    }
    else if (pathname === '/bridge/hermes/browser/sessions' && req.method === 'GET') {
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
      
      const result = await runPythonScript(pythonScript, {});
      sendJson(res, result);
    }
    else {
      sendJson(res, { success: false, error: 'Not found' }, 404);
    }
  } catch (error) {
    sendJson(res, { success: false, error: error.message }, 500);
  }
}

// ============================================================================
// HELPER: Fetch from ARTEX server
// ============================================================================

function fetchFromArtex(endpoint, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:8787${endpoint}`, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          resolve(data ? JSON.parse(data) : {});
        } catch {
          resolve({ raw: data });
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      reject(new Error('ARTEX server timeout'));
    });
  });
}

// ============================================================================
// START SERVER
// ============================================================================

const server = http.createServer(handleRequest);

server.listen(CONFIG.port, CONFIG.host, () => {
  console.log(`Hermes Bridge Server running on http://${CONFIG.host}:${CONFIG.port}`);
  console.log('Configuration:');
  console.log(`  Hermes Path: ${CONFIG.hermesPath}`);
  console.log(`  Hermes Home: ${CONFIG.hermesHome}`);
  console.log(`  Workspace:   ${CONFIG.workspacePath}`);
  console.log(`  ARTEX Path:  ${CONFIG.artexPath}`);
  console.log(`  CORS Origin: ${CONFIG.corsOrigin}`);
  console.log(`  Timeout:     ${CONFIG.defaultTimeoutMs}ms`);
  console.log('');
  console.log('Endpoints (all prefixed with /bridge):');
  console.log('  GET  /healthz (also /bridge/healthz)');
  console.log('  GET  /bridge/hermes/version');
  console.log('  GET  /bridge/hermes/status');
  console.log('  GET  /bridge/hermes/doctor');
  console.log('  GET  /bridge/hermes/tools');
  console.log('  GET  /bridge/hermes/skills');
  console.log('  GET  /bridge/hermes/models');
  console.log('  POST /bridge/hermes/chat');
  console.log('  POST /bridge/hermes/command');
  console.log('  POST /bridge/hermes/install-skill');
  console.log('  GET  /bridge/artex/skills');
  console.log('  GET  /bridge/artex/status');
  console.log('  GET  /bridge/artex/intercept');
  console.log('  GET  /bridge/artex/traffic');
  console.log('  POST /bridge/artex/skills/load');
  console.log('  POST /bridge/artex/run-skill');
  console.log('  POST /bridge/hermes/browser/create');
  console.log('  POST /bridge/hermes/browser/navigate');
  console.log('  POST /bridge/hermes/browser/execute');
  console.log('  POST /bridge/hermes/browser/close');
  console.log('  GET  /bridge/hermes/browser/sessions');
});

process.on('SIGINT', () => {
  console.log('\nShutting down Hermes Bridge...');
  server.close(() => process.exit(0));
});

process.on('SIGTERM', () => {
  console.log('\nShutting down Hermes Bridge...');
  server.close(() => process.exit(0));
});