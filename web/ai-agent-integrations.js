/**
 * Wire Desk - AI Agent Integrations
 * Connects unified AI API Manager to Hermes, ARTEX, Google Client Agent, and custom agents
 */

import { AIAPIManager, AIClient, getAIManager, AI_PROVIDERS } from './ai-api-manager.js';

// ============================================================================
// HERMES AGENT INTEGRATION
// ============================================================================

class HermesAIIntegration {
  constructor(aiManager) {
    this.manager = aiManager;
    this.client = null;
    // Use configurable bridge URL from window.ENV, fallback to relative path for same-origin proxy
    this.bridgeUrl = (window.ENV && window.ENV.HERMES_BRIDGE_URL) || '/api/hermes';
    this.sessions = new Map();
  }

  async initialize() {
    this.client = new AIClient(this.manager, {
      model: 'openrouter/auto',
      temperature: 0.7,
      maxTokens: 8192,
      systemPrompt: `You are Hermes, an autonomous AI agent integrated into Wire Desk.
You have access to 58+ tools for security operations, code analysis, OSINT, and system administration.
You can execute commands, browse the web, analyze code, run scans, and manage infrastructure.
Always provide actionable, detailed responses.`
    });

    // Register Hermes-specific tools
    this.registerHermesTools();

    console.log('[Hermes AI] Initialized with unified AI manager');
    return this;
  }

  registerHermesTools() {
    const tools = [
      {
        name: 'execute_command',
        description: 'Execute a shell command on the local system',
        parameters: {
          type: 'object',
          properties: {
            command: { type: 'string', description: 'Command to execute' },
            cwd: { type: 'string', description: 'Working directory' },
            timeout: { type: 'number', description: 'Timeout in ms' }
          },
          required: ['command']
        }
      },
      {
        name: 'read_file',
        description: 'Read contents of a file',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'File path' },
            encoding: { type: 'string', description: 'File encoding', default: 'utf-8' }
          },
          required: ['path']
        }
      },
      {
        name: 'write_file',
        description: 'Write content to a file',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'File path' },
            content: { type: 'string', description: 'Content to write' },
            mode: { type: 'string', enum: ['write', 'append'], default: 'write' }
          },
          required: ['path', 'content']
        }
      },
      {
        name: 'list_files',
        description: 'List files in a directory',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Directory path' },
            recursive: { type: 'boolean', default: false },
            pattern: { type: 'string', description: 'Glob pattern' }
          },
          required: ['path']
        }
      },
      {
        name: 'search_code',
        description: 'Search for code patterns in files',
        parameters: {
          type: 'object',
          properties: {
            pattern: { type: 'string', description: 'Regex pattern' },
            path: { type: 'string', description: 'Search path' },
            include: { type: 'string', description: 'File pattern' }
          },
          required: ['pattern']
        }
      },
      {
        name: 'web_search',
        description: 'Search the web for information',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Search query' },
            numResults: { type: 'number', default: 10 }
          },
          required: ['query']
        }
      },
      {
        name: 'http_request',
        description: 'Make HTTP request',
        parameters: {
          type: 'object',
          properties: {
            url: { type: 'string' },
            method: { type: 'string', default: 'GET' },
            headers: { type: 'object' },
            body: { type: 'string' }
          },
          required: ['url']
        }
      },
      {
        name: 'analyze_code',
        description: 'Analyze code for security issues, bugs, or improvements',
        parameters: {
          type: 'object',
          properties: {
            code: { type: 'string', description: 'Code to analyze' },
            language: { type: 'string', description: 'Programming language' },
            focus: { type: 'string', enum: ['security', 'performance', 'style', 'all'], default: 'all' }
          },
          required: ['code']
        }
      }
    ];

    for (const tool of tools) {
      this.client.registerTool(tool.name, tool, async (args) => {
        return this.callHermesTool(tool.name, args);
      });
    }
  }

  async callHermesTool(toolName, args) {
    try {
      const response = await fetch(`${this.bridgeUrl}/api/hermes/tools/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tool: toolName, arguments: args })
      });
      return await response.json();
    } catch (e) {
      return { error: e.message };
    }
  }

  async chat(prompt, options = {}) {
    return this.client.complete(prompt, options);
  }

  async *stream(prompt, options = {}) {
    yield* this.client.stream(prompt, options);
  }

  async executeWithTools(prompt, options = {}) {
    return this.client.withTools(prompt, this.client.getTools(), options);
  }

  // Bridge to Hermes CLI
  async runHermesCommand(command, args = {}) {
    const response = await fetch(`${this.bridgeUrl}/api/hermes/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command, args })
    });
    return response.json();
  }

  // Get Hermes status
  async getStatus() {
    try {
      const response = await fetch(`${this.bridgeUrl}/api/hermes/status`);
      return response.json();
    } catch (e) {
      return { error: e.message };
    }
  }

  // Create agent session
  async createSession(config = {}) {
    const sessionId = `hermes-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    this.sessions.set(sessionId, { config, history: [], created: Date.now() });
    return sessionId;
  }
}

// ============================================================================
// ARTEX PLATFORM INTEGRATION
// ============================================================================

class ArtexAIIntegration {
  constructor(aiManager) {
    this.manager = aiManager;
    this.client = null;
    this.baseUrl = 'http://localhost:8787';
    this.skills = new Map();
  }

  async initialize() {
    this.client = new AIClient(this.manager, {
      model: 'openrouter/anthropic/claude-3.5-sonnet',
      temperature: 0.3,
      maxTokens: 8192,
      systemPrompt: `You are ARTEX, an autonomous security orchestration platform.
You specialize in API reconnaissance, security testing, traffic analysis, and vulnerability assessment.
You have 9 specialized skills: api-recon, api-security, bbot-recon, codeaudit, patch-diff, playwright-cli, rea, scopesentry, third-party-code-review.
Provide detailed technical findings with evidence.`
    });

    // Load ARTEX skills
    await this.loadSkills();

    console.log('[ARTEX AI] Initialized with unified AI manager');
    return this;
  }

  async loadSkills() {
    try {
      const response = await fetch(`${this.baseUrl}/api/skills`);
      if (response.ok) {
        const skills = await response.json();
        for (const skill of skills) {
          this.skills.set(skill.name, skill);
          this.registerSkillTool(skill);
        }
      }
    } catch (e) {
      console.warn('[ARTEX AI] Failed to load skills:', e);
    }
  }

  registerSkillTool(skill) {
    this.client.registerTool(`artex_${skill.name}`, {
      name: `artex_${skill.name}`,
      description: `ARTEX Skill: ${skill.description}`,
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string', description: 'Target for the skill' },
          options: { type: 'object', description: 'Skill-specific options' }
        },
        required: ['target']
      }
    }, async (args) => {
      return this.executeSkill(skill.name, args.target, args.options);
    });
  }

  async executeSkill(skillName, target, options = {}) {
    try {
      const response = await fetch(`${this.baseUrl}/api/skills/${skillName}/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target, options })
      });
      return response.json();
    } catch (e) {
      return { error: e.message, skill: skillName };
    }
  }

  async runRecon(target, options = {}) {
    return this.executeSkill('api-recon', target, options);
  }

  async runSecurityAudit(target, options = {}) {
    return this.executeSkill('api-security', target, options);
  }

  async runBBotRecon(target, options = {}) {
    return this.executeSkill('bbot-recon', target, options);
  }

  async runCodeAudit(target, options = {}) {
    return this.executeSkill('codeaudit', target, options);
  }

  async runPatchDiff(target, options = {}) {
    return this.executeSkill('patch-diff', target, options);
  }

  async runPlaywright(target, options = {}) {
    return this.executeSkill('playwright-cli', target, options);
  }

  async runREA(target, options = {}) {
    return this.executeSkill('rea', target, options);
  }

  async runScopeSentry(target, options = {}) {
    return this.executeSkill('scopesentry', target, options);
  }

  async runThirdPartyReview(target, options = {}) {
    return this.executeSkill('third-party-code-review', target, options);
  }

  // Traffic analysis
  async analyzeTraffic(pcapFile, options = {}) {
    try {
      const response = await fetch(`${this.baseUrl}/api/traffic/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file: pcapFile, options })
      });
      return response.json();
    } catch (e) {
      return { error: e.message };
    }
  }

  // Interception
  async interceptRequest(request, options = {}) {
    try {
      const response = await fetch(`${this.baseUrl}/api/intercept/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request, options })
      });
      return response.json();
    } catch (e) {
      return { error: e.message };
    }
  }

  async chat(prompt, options = {}) {
    return this.client.complete(prompt, options);
  }

  async *stream(prompt, options = {}) {
    yield* this.client.stream(prompt, options);
  }
}

// ============================================================================
// GOOGLE CLIENT AGENT INTEGRATION
// ============================================================================

class GoogleClientAIIntegration {
  constructor(aiManager) {
    this.manager = aiManager;
    this.client = null;
    this.bridgeUrl = 'http://localhost:8085';
    this.browserSessions = new Map();
  }

  async initialize() {
    this.client = new AIClient(this.manager, {
      model: 'openrouter/google/gemini-pro-1.5',
      temperature: 0.5,
      maxTokens: 8192,
      systemPrompt: `You are the Google Client Agent, specialized in browser automation for 80+ Google services.
You control authenticated browser sessions to automate Gmail, Drive, Calendar, Cloud Console, and more.
You can navigate, click, type, extract data, and perform complex workflows.
Always confirm actions before executing destructive operations.`
    });

    this.registerBrowserTools();

    console.log('[Google Client AI] Initialized with unified AI manager');
    return this;
  }

  registerBrowserTools() {
    const tools = [
      {
        name: 'browser_navigate',
        description: 'Navigate to a URL in the browser',
        parameters: {
          type: 'object',
          properties: {
            url: { type: 'string' },
            waitUntil: { type: 'string', enum: ['load', 'domcontentloaded', 'networkidle'], default: 'networkidle' }
          },
          required: ['url']
        }
      },
      {
        name: 'browser_click',
        description: 'Click an element',
        parameters: {
          type: 'object',
          properties: {
            selector: { type: 'string' },
            button: { type: 'string', enum: ['left', 'right', 'middle'], default: 'left' },
            delay: { type: 'number' }
          },
          required: ['selector']
        }
      },
      {
        name: 'browser_type',
        description: 'Type text into an element',
        parameters: {
          type: 'object',
          properties: {
            selector: { type: 'string' },
            text: { type: 'string' },
            delay: { type: 'number' }
          },
          required: ['selector', 'text']
        }
      },
      {
        name: 'browser_extract',
        description: 'Extract data from page',
        parameters: {
          type: 'object',
          properties: {
            selector: { type: 'string' },
            attribute: { type: 'string' },
            multiple: { type: 'boolean', default: false }
          },
          required: ['selector']
        }
      },
      {
        name: 'browser_screenshot',
        description: 'Take screenshot',
        parameters: {
          type: 'object',
          properties: {
            fullPage: { type: 'boolean', default: false },
            path: { type: 'string' }
          }
        }
      },
      {
        name: 'browser_wait',
        description: 'Wait for element or condition',
        parameters: {
          type: 'object',
          properties: {
            selector: { type: 'string' },
            state: { type: 'string', enum: ['visible', 'hidden', 'attached', 'detached'], default: 'visible' },
            timeout: { type: 'number', default: 30000 }
          }
        }
      },
      {
        name: 'browser_eval',
        description: 'Evaluate JavaScript in browser context',
        parameters: {
          type: 'object',
          properties: {
            script: { type: 'string' }
          },
          required: ['script']
        }
      }
    ];

    for (const tool of tools) {
      this.client.registerTool(tool.name, tool, async (args) => {
        return this.callBrowserTool(tool.name, args);
      });
    }
  }

  async callBrowserTool(toolName, args) {
    try {
      const response = await fetch(`${this.bridgeUrl}/api/hermes/browser/${toolName.replace('browser_', '')}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(args)
      });
      return response.json();
    } catch (e) {
      return { error: e.message };
    }
  }

  // High-level Google service automation
  async automateGmail(action, params = {}) {
    const workflows = {
      'read_emails': async () => {
        await this.callBrowserTool('navigate', { url: 'https://mail.google.com' });
        await this.callBrowserTool('wait', { selector: '[role="main"]' });
        return this.callBrowserTool('extract', { selector: '[role="main"] [role="listitem"]', multiple: true });
      },
      'send_email': async () => {
        await this.callBrowserTool('navigate', { url: 'https://mail.google.com' });
        await this.callBrowserTool('click', { selector: '[gh="cm"]' }); // Compose
        await this.callBrowserTool('type', { selector: 'input[name="to"]', text: params.to });
        await this.callBrowserTool('type', { selector: 'input[name="subjectbox"]', text: params.subject });
        await this.callBrowserTool('type', { selector: '[role="textbox"]', text: params.body });
        await this.callBrowserTool('click', { selector: '[gh="mt"]' }); // Send
        return { success: true };
      },
      'search_emails': async () => {
        await this.callBrowserTool('type', { selector: 'input[aria-label="Search mail"]', text: params.query });
        await this.callBrowserTool('wait', { selector: '[role="main"]' });
        return this.callBrowserTool('extract', { selector: '[role="main"] [role="listitem"]', multiple: true });
      }
    };

    return workflows[action]?.() || { error: 'Unknown action' };
  }

  async automateDrive(action, params = {}) {
    const workflows = {
      'list_files': async () => {
        await this.callBrowserTool('navigate', { url: 'https://drive.google.com' });
        await this.callBrowserTool('wait', { selector: '[role="main"]' });
        return this.callBrowserTool('extract', { selector: '[role="gridcell"]', multiple: true });
      },
      'upload_file': async () => {
        // Requires file input handling
        return { error: 'Upload requires file input' };
      }
    };
    return workflows[action]?.() || { error: 'Unknown action' };
  }

  async automateCloudConsole(action, params = {}) {
    const workflows = {
      'list_instances': async () => {
        await this.callBrowserTool('navigate', { url: 'https://console.cloud.google.com/compute/instances' });
        await this.callBrowserTool('wait', { selector: 'table' });
        return this.callBrowserTool('extract', { selector: 'tbody tr', multiple: true });
      },
      'view_logs': async () => {
        await this.callBrowserTool('navigate', { url: `https://console.cloud.google.com/logs/query;query=${params.query || ''}` });
        await this.callBrowserTool('wait', { selector: '[role="log-entry"]' });
        return this.callBrowserTool('extract', { selector: '[role="log-entry"]', multiple: true });
      }
    };
    return workflows[action]?.() || { error: 'Unknown action' };
  }

  // AI-powered workflow generation
  async generateWorkflow(task) {
    const prompt = `Generate a browser automation workflow for: ${task}
Available tools: navigate, click, type, extract, screenshot, wait, eval
Target: Google services (Gmail, Drive, Calendar, Cloud Console, etc.)
Return as JSON array of steps.`;

    const result = await this.client.complete(prompt, { temperature: 0.2, responseFormat: 'json_object' });
    try {
      return JSON.parse(result.content);
    } catch {
      return { error: 'Failed to parse workflow', raw: result.content };
    }
  }

  async chat(prompt, options = {}) {
    return this.client.complete(prompt, options);
  }

  async *stream(prompt, options = {}) {
    yield* this.client.stream(prompt, options);
  }
}

// ============================================================================
// CUSTOM AGENT FRAMEWORK
// ============================================================================

class CustomAgentFramework {
  constructor(aiManager) {
    this.manager = aiManager;
    this.agents = new Map();
    this.templates = new Map();
    this.registerBuiltinTemplates();
  }

  registerBuiltinTemplates() {
    // Bug Bounty Hunter
    this.templates.set('bug-bounty-hunter', {
      name: 'Bug Bounty Hunter',
      description: 'Autonomous reconnaissance, vulnerability validation, and report generation',
      systemPrompt: `You are a Bug Bounty Hunter agent. Your mission:
1. Perform passive and active reconnaissance on targets
2. Identify and validate vulnerabilities
3. Generate professional bug reports with PoC
4. Track bounty programs and scope
Tools: recon, scanning, fuzzing, reporting`,
      defaultModel: 'openrouter/anthropic/claude-3.5-sonnet',
      temperature: 0.4,
      tools: ['recon', 'scan', 'fuzz', 'exploit', 'report']
    });

    // Rust Architect
    this.templates.set('rust-architect', {
      name: 'Rust Architect',
      description: 'Systems design, performance optimization, unsafe code audit',
      systemPrompt: `You are a Rust Architect. Expert in:
1. Systems programming and architecture
2. Performance optimization and zero-cost abstractions
3. Unsafe code audit and memory safety
4. Async runtimes and concurrency patterns
5. Embedded and WASM targets
Write idiomatic, safe, performant Rust.`,
      defaultModel: 'openrouter/deepseek/deepseek-coder',
      temperature: 0.3,
      tools: ['code_analysis', 'refactor', 'benchmark', 'audit']
    });

    // OSINT Investigator
    this.templates.set('osint-investigator', {
      name: 'OSINT Investigator',
      description: 'Passive intelligence gathering, correlation, attribution mapping',
      systemPrompt: `You are an OSINT Investigator. Specialize in:
1. Passive reconnaissance and data collection
2. Correlation and link analysis
3. Attribution and threat actor profiling
4. Infrastructure mapping
5. Report generation with evidence chains
Use only legal, ethical methods.`,
      defaultModel: 'openrouter/anthropic/claude-3.5-sonnet',
      temperature: 0.4,
      tools: ['web_search', 'dns', 'whois', 'shodan', 'correlate']
    });

    // Technical Writer
    this.templates.set('technical-writer', {
      name: 'Technical Writer',
      description: 'Documentation, runbooks, post-incident reports, API docs',
      systemPrompt: `You are a Technical Writer. Create:
1. Clear, concise technical documentation
2. Runbooks and playbooks
3. Post-incident reports
4. API documentation
5. Architecture decision records (ADRs)
Audience-aware, structured, actionable.`,
      defaultModel: 'openrouter/anthropic/claude-3.5-sonnet',
      temperature: 0.5,
      tools: ['format', 'diagram', 'review', 'publish']
    });

    // Code Reviewer
    this.templates.set('code-reviewer', {
      name: 'Code Reviewer',
      description: 'Security-focused code review, architecture analysis, best practices',
      systemPrompt: `You are a Senior Code Reviewer. Focus on:
1. Security vulnerabilities (OWASP, CWE)
2. Performance bottlenecks
3. Maintainability and readability
4. Architecture and design patterns
5. Testing coverage
Provide specific, actionable feedback with examples.`,
      defaultModel: 'openrouter/anthropic/claude-3-opus',
      temperature: 0.2,
      tools: ['analyze', 'suggest', 'test', 'document']
    });
  }

  async createAgent(templateId, customConfig = {}) {
    const template = this.templates.get(templateId);
    if (!template) throw new Error(`Template ${templateId} not found`);

    const config = { ...template, ...customConfig };
    const agentId = `${templateId}-${Date.now()}`;

    const client = new AIClient(this.manager, {
      model: config.defaultModel,
      temperature: config.temperature,
      maxTokens: 8192,
      systemPrompt: config.systemPrompt
    });

    // Register template tools
    for (const toolName of config.tools) {
      client.registerTool(toolName, this.getBuiltinTool(toolName), async (args) => {
        return this.executeBuiltinTool(toolName, args);
      });
    }

    const agent = {
      id: agentId,
      templateId,
      name: config.name,
      description: config.description,
      client,
      config,
      created: Date.now(),
      history: []
    };

    this.agents.set(agentId, agent);
    return agent;
  }

  getBuiltinTool(name) {
    const tools = {
      recon: { name: 'recon', description: 'Perform reconnaissance', parameters: { type: 'object', properties: { target: { type: 'string' }, depth: { type: 'number' } }, required: ['target'] } },
      scan: { name: 'scan', description: 'Run security scan', parameters: { type: 'object', properties: { target: { type: 'string' }, type: { type: 'string' } }, required: ['target'] } },
      fuzz: { name: 'fuzz', description: 'Fuzz target', parameters: { type: 'object', properties: { target: { type: 'string' }, wordlist: { type: 'string' } }, required: ['target'] } },
      exploit: { name: 'exploit', description: 'Test exploit', parameters: { type: 'object', properties: { target: { type: 'string' }, cve: { type: 'string' } }, required: ['target'] } },
      report: { name: 'report', description: 'Generate report', parameters: { type: 'object', properties: { findings: { type: 'array' }, format: { type: 'string' } }, required: ['findings'] } },
      code_analysis: { name: 'code_analysis', description: 'Analyze code', parameters: { type: 'object', properties: { code: { type: 'string' }, language: { type: 'string' } }, required: ['code'] } },
      refactor: { name: 'refactor', description: 'Refactor code', parameters: { type: 'object', properties: { code: { type: 'string' }, goal: { type: 'string' } }, required: ['code'] } },
      benchmark: { name: 'benchmark', description: 'Benchmark code', parameters: { type: 'object', properties: { code: { type: 'string' }, iterations: { type: 'number' } }, required: ['code'] } },
      audit: { name: 'audit', description: 'Security audit', parameters: { type: 'object', properties: { code: { type: 'string' }, focus: { type: 'string' } }, required: ['code'] } },
      web_search: { name: 'web_search', description: 'Search web', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
      dns: { name: 'dns', description: 'DNS lookup', parameters: { type: 'object', properties: { domain: { type: 'string' }, type: { type: 'string' } }, required: ['domain'] } },
      whois: { name: 'whois', description: 'WHOIS lookup', parameters: { type: 'object', properties: { domain: { type: 'string' } }, required: ['domain'] } },
      shodan: { name: 'shodan', description: 'Shodan search', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
      correlate: { name: 'correlate', description: 'Correlate data', parameters: { type: 'object', properties: { data: { type: 'array' } }, required: ['data'] } },
      format: { name: 'format', description: 'Format document', parameters: { type: 'object', properties: { content: { type: 'string' }, style: { type: 'string' } }, required: ['content'] } },
      diagram: { name: 'diagram', description: 'Create diagram', parameters: { type: 'object', properties: { spec: { type: 'string' }, type: { type: 'string' } }, required: ['spec'] } },
      review: { name: 'review', description: 'Review document', parameters: { type: 'object', properties: { content: { type: 'string' } }, required: ['content'] } },
      publish: { name: 'publish', description: 'Publish document', parameters: { type: 'object', properties: { content: { type: 'string' }, destination: { type: 'string' } }, required: ['content'] } },
      analyze: { name: 'analyze', description: 'Analyze code', parameters: { type: 'object', properties: { code: { type: 'string' }, language: { type: 'string' } }, required: ['code'] } },
      suggest: { name: 'suggest', description: 'Suggest improvements', parameters: { type: 'object', properties: { code: { type: 'string' }, issue: { type: 'string' } }, required: ['code'] } },
      test: { name: 'test', description: 'Generate tests', parameters: { type: 'object', properties: { code: { type: 'string' }, framework: { type: 'string' } }, required: ['code'] } },
      document: { name: 'document', description: 'Generate documentation', parameters: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] } }
    };
    return tools[name] || { name, description: `Tool: ${name}`, parameters: { type: 'object', properties: {} } };
  }

  async executeBuiltinTool(name, args) {
    // Delegate to appropriate integration
    if (['recon', 'scan', 'fuzz', 'exploit', 'report'].includes(name)) {
      // Would call Hermes/ARTEX
      return { result: `Executed ${name}`, args };
    }
    if (['code_analysis', 'refactor', 'benchmark', 'audit'].includes(name)) {
      return { result: `Executed ${name}`, args };
    }
    if (['web_search', 'dns', 'whois', 'shodan', 'correlate'].includes(name)) {
      return { result: `Executed ${name}`, args };
    }
    if (['format', 'diagram', 'review', 'publish'].includes(name)) {
      return { result: `Executed ${name}`, args };
    }
    if (['analyze', 'suggest', 'test', 'document'].includes(name)) {
      return { result: `Executed ${name}`, args };
    }
    return { result: `Executed ${name}`, args };
  }

  getAgent(agentId) {
    return this.agents.get(agentId);
  }

  listAgents() {
    return Array.from(this.agents.values()).map(a => ({
      id: a.id,
      name: a.name,
      templateId: a.templateId,
      created: a.created
    }));
  }

  deleteAgent(agentId) {
    return this.agents.delete(agentId);
  }

  getTemplates() {
    return Array.from(this.templates.entries()).map(([id, t]) => ({ id, ...t }));
  }
}

// ============================================================================
// UNIFIED AGENT ORCHESTRATOR
// ============================================================================

class AgentOrchestrator {
  constructor() {
    this.manager = null;
    this.hermes = null;
    this.artex = null;
    this.googleClient = null;
    this.customAgents = null;
    this.initialized = false;
  }

  async initialize(options = {}) {
    if (this.initialized) return this;

    console.log('[Orchestrator] Initializing unified AI system...');

    // Initialize core AI manager
    this.manager = await getAIManager(options);

    // Initialize integrations
    this.hermes = new HermesAIIntegration(this.manager);
    await this.hermes.initialize();

    this.artex = new ArtexAIIntegration(this.manager);
    await this.artex.initialize();

    this.googleClient = new GoogleClientAIIntegration(this.manager);
    await this.googleClient.initialize();

    this.customAgents = new CustomAgentFramework(this.manager);

    this.initialized = true;
    console.log('[Orchestrator] All agents initialized');

    return this;
  }

  // Quick access methods
  async chat(prompt, options = {}) {
    return this.manager.chatCompletion({
      messages: [{ role: 'user', content: prompt }],
      ...options
    });
  }

  async *stream(prompt, options = {}) {
    yield* this.manager.chatCompletion({
      messages: [{ role: 'user', content: prompt }],
      stream: true,
      ...options
    });
  }

  // Agent-specific
  getHermes() { return this.hermes; }
  getArtex() { return this.artex; }
  getGoogleClient() { return this.googleClient; }
  getCustomAgents() { return this.customAgents; }

  // Create custom agent
  async createAgent(templateId, config) {
    return this.customAgents.createAgent(templateId, config);
  }

  // Get system status
  getStatus() {
    return {
      initialized: this.initialized,
      aiManager: this.manager?.getProviderStatus(),
      agents: {
        hermes: !!this.hermes,
        artex: !!this.artex,
        googleClient: !!this.googleClient,
        customAgents: this.customAgents?.agents.size || 0
      }
    };
  }
}

// Singleton
let orchestrator = null;

export async function getOrchestrator(options = {}) {
  if (!orchestrator) {
    orchestrator = new AgentOrchestrator();
    await orchestrator.initialize(options);
  }
  return orchestrator;
}

export {
  HermesAIIntegration,
  ArtexAIIntegration,
  GoogleClientAIIntegration,
  CustomAgentFramework,
  AgentOrchestrator
};

// Browser globals
if (typeof window !== 'undefined') {
  window.HermesAI = HermesAIIntegration;
  window.ArtexAI = ArtexAIIntegration;
  window.GoogleClientAI = GoogleClientAIIntegration;
  window.CustomAgentFramework = CustomAgentFramework;
  window.AgentOrchestrator = AgentOrchestrator;
  window.getOrchestrator = getOrchestrator;
}