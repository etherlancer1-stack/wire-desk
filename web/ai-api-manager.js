/**
 * Wire Desk - Unified AI API Manager
 * Automatic AI API discovery, loading, and management for all agents
 * Supports: OpenRouter, NVIDIA NIM, Google (Vertex AI, Gemini), Anthropic, OpenAI, DeepSeek, xAI, Local models
 */

// ============================================================================
// AI PROVIDER REGISTRY & CONFIGURATION
// ============================================================================

const AI_PROVIDERS = {
  // OpenRouter - Unified access to 300+ models
  openrouter: {
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    authType: 'bearer',
    envKeys: ['OPENROUTER_API_KEY', 'OPEN_ROUTER_KEY'],
    configKeys: ['openrouter.apiKey', 'openrouter.key'],
    modelsEndpoint: '/models',
    chatEndpoint: '/chat/completions',
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    rateLimit: { requests: 100, window: 60000 },
    defaultModels: [
      'openrouter/auto',
      'openrouter/anthropic/claude-3.5-sonnet',
      'openrouter/anthropic/claude-3-opus',
      'openrouter/google/gemini-pro-1.5',
      'openrouter/meta-llama/llama-3.1-405b',
      'openrouter/deepseek/deepseek-chat',
      'openrouter/deepseek/deepseek-coder',
      'openrouter/z-ai/glm-4',
      'openrouter/nvidia/nemotron-3-ultra',
      'openrouter/nvidia/nemotron-4-340b'
    ],
    headers: {
      'HTTP-Referer': 'https://wire-desk.local',
      'X-Title': 'Wire Desk'
    }
  },

  // NVIDIA NIM - Enterprise inference
  nim: {
    name: 'NVIDIA NIM',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    authType: 'bearer',
    envKeys: ['NVIDIA_API_KEY', 'NIM_API_KEY'],
    configKeys: ['nim.apiKey', 'nvidia.apiKey'],
    modelsEndpoint: '/models',
    chatEndpoint: '/chat/completions',
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: false,
    rateLimit: { requests: 60, window: 60000 },
    defaultModels: [
      'nvidia/nemotron-3-ultra',
      'nvidia/nemotron-4-340b',
      'nvidia/llama-3.1-nemotron-70b-instruct',
      'nvidia/mistral-large',
      'nvidia/mixtral-8x22b-instruct'
    ]
  },

  // Google Vertex AI / Gemini
  google: {
    name: 'Google AI (Vertex/Gemini)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    authType: 'query',
    envKeys: ['GOOGLE_API_KEY', 'GEMINI_API_KEY', 'VERTEX_AI_KEY'],
    configKeys: ['google.apiKey', 'gemini.apiKey', 'vertex.apiKey'],
    modelsEndpoint: '/models',
    chatEndpoint: '/models/{model}:generateContent',
    streamEndpoint: '/models/{model}:streamGenerateContent',
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    rateLimit: { requests: 60, window: 60000 },
    defaultModels: [
      'gemini-1.5-pro',
      'gemini-1.5-flash',
      'gemini-1.0-pro',
      'gemini-pro-vision'
    ],
    // Also support Vertex AI endpoint
    vertexEndpoint: 'https://{region}-aiplatform.googleapis.com/v1/projects/{project}/locations/{region}/publishers/google/models/{model}:predict'
  },

  // Anthropic Direct
  anthropic: {
    name: 'Anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    authType: 'header',
    envKeys: ['ANTHROPIC_API_KEY', 'CLAUDE_API_KEY'],
    configKeys: ['anthropic.apiKey', 'claude.apiKey'],
    modelsEndpoint: '/models',
    chatEndpoint: '/messages',
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    rateLimit: { requests: 50, window: 60000 },
    defaultModels: [
      'claude-3-5-sonnet-20241022',
      'claude-3-opus-20240229',
      'claude-3-haiku-20240307'
    ],
    headers: {
      'anthropic-version': '2023-06-01'
    }
  },

  // OpenAI Direct
  openai: {
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    authType: 'bearer',
    envKeys: ['OPENAI_API_KEY'],
    configKeys: ['openai.apiKey'],
    modelsEndpoint: '/models',
    chatEndpoint: '/chat/completions',
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    rateLimit: { requests: 100, window: 60000 },
    defaultModels: [
      'gpt-4o',
      'gpt-4o-mini',
      'gpt-4-turbo',
      'gpt-3.5-turbo'
    ]
  },

  // DeepSeek
  deepseek: {
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    authType: 'bearer',
    envKeys: ['DEEPSEEK_API_KEY'],
    configKeys: ['deepseek.apiKey'],
    modelsEndpoint: '/models',
    chatEndpoint: '/chat/completions',
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: false,
    rateLimit: { requests: 60, window: 60000 },
    defaultModels: [
      'deepseek-chat',
      'deepseek-coder',
      'deepseek-reasoner'
    ]
  },

  // xAI / Grok
  xai: {
    name: 'xAI (Grok)',
    baseUrl: 'https://api.x.ai/v1',
    authType: 'bearer',
    envKeys: ['XAI_API_KEY', 'GROK_API_KEY'],
    configKeys: ['xai.apiKey', 'grok.apiKey'],
    modelsEndpoint: '/models',
    chatEndpoint: '/chat/completions',
    supportsStreaming: true,
    supportsTools: false,
    supportsVision: false,
    rateLimit: { requests: 30, window: 60000 },
    defaultModels: [
      'grok-beta',
      'grok-vision-beta'
    ]
  },

  // Z.AI / GLM
  zai: {
    name: 'Z.AI (GLM)',
    baseUrl: 'https://api.z.ai/api/paas/v4',
    authType: 'bearer',
    envKeys: ['ZAI_API_KEY', 'GLM_API_KEY'],
    configKeys: ['zai.apiKey', 'glm.apiKey'],
    modelsEndpoint: '/models',
    chatEndpoint: '/chat/completions',
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: false,
    rateLimit: { requests: 60, window: 60000 },
    defaultModels: [
      'glm-4',
      'glm-4-air',
      'glm-4-flash'
    ]
  },

  // Local Models (Ollama, LM Studio, etc.)
  local: {
    name: 'Local (Ollama/LM Studio)',
    baseUrl: 'http://localhost:11434/v1',
    authType: 'none',
    envKeys: ['LOCAL_API_URL', 'OLLAMA_URL'],
    configKeys: ['local.baseUrl', 'ollama.url'],
    modelsEndpoint: '/models',
    chatEndpoint: '/chat/completions',
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    rateLimit: { requests: 1000, window: 60000 },
    defaultModels: [
      'llama3.1:70b',
      'llama3.1:8b',
      'codellama:34b',
      'codellama:13b',
      'mistral:7b',
      'mixtral:8x7b',
      'nemotron3:ultra',
      'deepseek-coder:33b'
    ]
  },

  // Custom/OpenAI-compatible endpoints
  custom: {
    name: 'Custom Endpoint',
    baseUrl: '',
    authType: 'bearer',
    envKeys: ['CUSTOM_API_URL', 'CUSTOM_API_KEY'],
    configKeys: ['custom.baseUrl', 'custom.apiKey'],
    modelsEndpoint: '/models',
    chatEndpoint: '/chat/completions',
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    rateLimit: { requests: 100, window: 60000 },
    defaultModels: []
  }
};

// ============================================================================
// AI API MANAGER CLASS
// ============================================================================

class AIAPIManager {
  constructor() {
    this.providers = new Map();
    this.activeProvider = null;
    this.modelCache = new Map();
    this.keyCache = new Map();
    this.healthStatus = new Map();
    this.requestCounts = new Map();
    this.fallbackChain = [];
    this.listeners = new Set();
    this.initialized = false;
  }

  // Initialize and auto-discover all available providers
  async initialize(options = {}) {
    if (this.initialized) return this;

    console.log('[AI Manager] Initializing...');

    // Load keys from all sources
    await this.loadAllKeys(options);

    // Initialize each provider that has keys
    for (const [id, config] of Object.entries(AI_PROVIDERS)) {
      const keys = this.getKeysForProvider(id);
      if (keys.length > 0 || id === 'local') {
        await this.initializeProvider(id, config, keys, options);
      }
    }

    // Set default active provider (priority order)
    this.setDefaultProvider();

    // Build fallback chain
    this.buildFallbackChain();

    // Start health monitoring
    this.startHealthMonitoring();

    this.initialized = true;
    this.emit('initialized', { providers: Array.from(this.providers.keys()) });
    console.log('[AI Manager] Initialized with providers:', Array.from(this.providers.keys()));

    return this;
  }

  // Load API keys from all sources: env, config, localStorage, vault
  async loadAllKeys(options = {}) {
    const sources = [
      () => this.loadFromEnv(),
      () => this.loadFromConfig(options.config),
      () => this.loadFromLocalStorage(),
      () => this.loadFromVault(options.vault),
      () => this.loadFromGoogleOAuth(options.googleAuth),
      () => this.loadFromFile(options.keyFile)
    ];

    for (const source of sources) {
      try {
        await source();
      } catch (e) {
        console.warn('[AI Manager] Key source failed:', e.message);
      }
    }
  }

  // Load from environment variables (window.ENV only in browser, no process.env)
  loadFromEnv() {
    if (typeof window !== 'undefined') {
      // Browser: use window.ENV injected at build/serve time
      for (const [id, config] of Object.entries(AI_PROVIDERS)) {
        for (const envKey of config.envKeys) {
          const value = window.ENV?.[envKey];
          if (value) {
            this.addKey(id, value, 'env');
          }
        }
      }
    } else if (typeof process !== 'undefined' && process.env) {
      // Node.js: use process.env
      for (const [id, config] of Object.entries(AI_PROVIDERS)) {
        for (const envKey of config.envKeys) {
          const value = process.env[envKey];
          if (value) {
            this.addKey(id, value, 'env');
          }
        }
      }
    }
  }

  // Load from configuration object
  loadFromConfig(config) {
    if (!config) return;
    for (const [id, providerConfig] of Object.entries(AI_PROVIDERS)) {
      for (const configKey of providerConfig.configKeys) {
        const value = this.getNestedValue(config, configKey);
        if (value) {
          this.addKey(id, value, 'config');
        }
      }
      // Custom base URL
      const baseUrlKey = providerConfig.configKeys.find(k => k.endsWith('.baseUrl') || k.endsWith('.url'));
      if (baseUrlKey) {
        const url = this.getNestedValue(config, baseUrlKey);
        if (url) {
          this.setProviderBaseUrl(id, url);
        }
      }
    }
  }

  // Load from localStorage (browser)
  loadFromLocalStorage() {
    if (typeof window === 'undefined') return;
    try {
      const stored = localStorage.getItem('wireAiKeys');
      if (stored) {
        const keys = JSON.parse(stored);
        for (const [id, keyData] of Object.entries(keys)) {
          if (keyData.key) {
            this.addKey(id, keyData.key, 'localStorage', keyData);
          }
        }
      }
    } catch (e) {
      console.warn('[AI Manager] Failed to load keys from localStorage:', e);
    }
  }

  // Load from secure vault (if available)
  async loadFromVault(vault) {
    if (!vault) return;
    try {
      const keys = await vault.getAllKeys?.();
      if (keys) {
        for (const [id, key] of Object.entries(keys)) {
          this.addKey(id, key, 'vault');
        }
      }
    } catch (e) {
      console.warn('[AI Manager] Vault load failed:', e);
    }
  }

  // Load from Google OAuth (for Vertex AI)
  loadFromGoogleOAuth(googleAuth) {
    if (!googleAuth?.accessToken) return;
    // Google OAuth token can be used for Vertex AI
    this.addKey('google', googleAuth.accessToken, 'oauth', {
      type: 'oauth',
      projectId: googleAuth.projectId,
      scopes: googleAuth.scopes,
      expiry: googleAuth.expiry
    });
  }

  // Load from key file
  async loadFromFile(keyFile) {
    if (!keyFile) return;
    try {
      const fs = await import('fs');
      const content = fs.readFileSync(keyFile, 'utf-8');
      const keys = JSON.parse(content);
      for (const [id, key] of Object.entries(keys)) {
        this.addKey(id, key, 'file');
      }
    } catch (e) {
      console.warn('[AI Manager] Key file load failed:', e);
    }
  }

  // Add a key for a provider
  addKey(providerId, key, source, metadata = {}) {
    if (!this.keyCache.has(providerId)) {
      this.keyCache.set(providerId, []);
    }
    const existing = this.keyCache.get(providerId).find(k => k.key === key);
    if (!existing) {
      this.keyCache.get(providerId).push({
        key,
        source,
        metadata,
        addedAt: Date.now(),
        lastUsed: 0,
        useCount: 0,
        healthy: true
      });
      console.log(`[AI Manager] Added key for ${providerId} from ${source}`);
    }
  }

  // Get all keys for a provider
  getKeysForProvider(providerId) {
    return this.keyCache.get(providerId) || [];
  }

  // Get the best available key for a provider
  getBestKey(providerId) {
    const keys = this.getKeysForProvider(providerId);
    if (keys.length === 0) return null;

    // Prefer healthy keys, then by use count (round-robin), then by recency
    return keys
      .filter(k => k.healthy)
      .sort((a, b) => a.useCount - b.useCount || b.lastUsed - a.lastUsed)[0] || keys[0];
  }

  // Mark key as used
  markKeyUsed(providerId, key) {
    const keys = this.getKeysForProvider(providerId);
    const keyObj = keys.find(k => k.key === key);
    if (keyObj) {
      keyObj.lastUsed = Date.now();
      keyObj.useCount++;
    }
  }

  // Mark key as unhealthy
  markKeyUnhealthy(providerId, key) {
    const keys = this.getKeysForProvider(providerId);
    const keyObj = keys.find(k => k.key === key);
    if (keyObj) {
      keyObj.healthy = false;
      this.emit('keyUnhealthy', { providerId, key: key.substring(0, 8) + '...' });
    }
  }

  // Initialize a provider
  async initializeProvider(id, config, keys, options) {
    const provider = {
      id,
      config,
      keys,
      baseUrl: config.baseUrl,
      models: [],
      currentKeyIndex: 0,
      healthy: true,
      lastHealthCheck: 0,
      requestCount: 0,
      errorCount: 0
    };

    // Override base URL if custom
    if (this.providerBaseUrls?.has(id)) {
      provider.baseUrl = this.providerBaseUrls.get(id);
    }

    this.providers.set(id, provider);

    // Fetch available models
    try {
      await this.refreshModels(id);
    } catch (e) {
      console.warn(`[AI Manager] Failed to fetch models for ${id}:`, e.message);
    }

    // Run initial health check
    await this.checkProviderHealth(id);

    this.emit('providerAdded', { providerId: id, models: provider.models.length });
  }

  // Set custom base URL for provider
  setProviderBaseUrl(id, url) {
    if (!this.providerBaseUrls) this.providerBaseUrls = new Map();
    this.providerBaseUrls.set(id, url);
  }

  // Refresh models from provider
  async refreshModels(providerId) {
    const provider = this.providers.get(providerId);
    if (!provider) return;

    const key = this.getBestKey(providerId);
    if (!key && providerId !== 'local') return;

    try {
      const url = `${provider.baseUrl}${provider.config.modelsEndpoint}`;
      const headers = this.buildHeaders(providerId, key?.key);

      const response = await fetch(url, { headers });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const data = await response.json();
      provider.models = this.normalizeModels(data, providerId);

      // Cache models
      this.modelCache.set(providerId, {
        models: provider.models,
        fetchedAt: Date.now()
      });

      this.emit('modelsRefreshed', { providerId, count: provider.models.length });
    } catch (e) {
      // Use default models if fetch fails
      provider.models = provider.config.defaultModels.map(m => ({
        id: m,
        name: m,
        provider: providerId
      }));
    }
  }

  // Normalize model list from different API formats
  normalizeModels(data, providerId) {
    const models = [];

    // OpenAI format
    if (data.data && Array.isArray(data.data)) {
      for (const m of data.data) {
        models.push({
          id: m.id,
          name: m.id,
          provider: providerId,
          ownedBy: m.owned_by,
          contextLength: m.context_length || m.max_tokens
        });
      }
    }
    // Google format
    else if (data.models && Array.isArray(data.models)) {
      for (const m of data.models) {
        models.push({
          id: m.name?.split('/').pop() || m.name,
          name: m.displayName || m.name,
          provider: providerId,
          description: m.description,
          supportedMethods: m.supportedGenerationMethods
        });
      }
    }
    // Anthropic format
    else if (Array.isArray(data)) {
      for (const m of data) {
        models.push({
          id: m.id,
          name: m.name || m.id,
          provider: providerId
        });
      }
    }
    // Fallback
    else if (data.models && Array.isArray(data.models)) {
      for (const m of data.models) {
        models.push({ id: m, name: m, provider: providerId });
      }
    }

    return models;
  }

  // Build headers for request
  buildHeaders(providerId, apiKey) {
    const provider = this.providers.get(providerId);
    const config = provider?.config || AI_PROVIDERS[providerId];
    const headers = {
      'Content-Type': 'application/json',
      ...(config.headers || {})
    };

    if (apiKey && config.authType !== 'none') {
      switch (config.authType) {
        case 'bearer':
          headers['Authorization'] = `Bearer ${apiKey}`;
          break;
        case 'header':
          headers['x-api-key'] = apiKey;
          break;
        case 'query':
          // Handled in URL building
          break;
      }
    }

    return headers;
  }

  // Build request URL with auth
  buildUrl(providerId, endpoint, apiKey, params = {}) {
    const provider = this.providers.get(providerId);
    const config = provider?.config || AI_PROVIDERS[providerId];
    let url = `${provider.baseUrl}${endpoint}`;

    // Replace path parameters
    url = url.replace(/{(\w+)}/g, (match, key) => params[key] || match);

    // Add query auth if needed
    if (apiKey && config.authType === 'query') {
      const separator = url.includes('?') ? '&' : '?';
      url += `${separator}key=${encodeURIComponent(apiKey)}`;
    }

    return url;
  }

  // Set default active provider based on priority
  setDefaultProvider() {
    const priority = ['openrouter', 'anthropic', 'openai', 'google', 'nim', 'deepseek', 'xai', 'zai', 'local', 'custom'];

    for (const id of priority) {
      if (this.providers.has(id) && this.getKeysForProvider(id).length > 0) {
        this.activeProvider = id;
        break;
      }
    }

    // Fallback to local if nothing else
    if (!this.activeProvider && this.providers.has('local')) {
      this.activeProvider = 'local';
    }

    if (this.activeProvider) {
      console.log(`[AI Manager] Default provider: ${this.activeProvider}`);
    }
  }

  // Build fallback chain
  buildFallbackChain() {
    this.fallbackChain = Array.from(this.providers.keys())
      .filter(id => id !== this.activeProvider)
      .sort((a, b) => {
        // Sort by health, then by model count
        const pa = this.providers.get(a);
        const pb = this.providers.get(b);
        if (pa.healthy !== pb.healthy) return pa.healthy ? -1 : 1;
        return pb.models.length - pa.models.length;
      });

    this.fallbackChain.unshift(this.activeProvider);
    console.log('[AI Manager] Fallback chain:', this.fallbackChain);
  }

  // Get all available models across providers
  getAllModels() {
    const models = [];
    for (const [id, provider] of this.providers) {
      for (const model of provider.models) {
        models.push({ ...model, provider: id });
      }
    }
    return models;
  }

  // Get models for a specific provider
  getModels(providerId) {
    return this.providers.get(providerId)?.models || [];
  }

  // Find model across all providers
  findModel(modelId) {
    for (const [id, provider] of this.providers) {
      const model = provider.models.find(m => m.id === modelId);
      if (model) return { ...model, provider: id };
    }
    return null;
  }

  // Set active provider
  setActiveProvider(id) {
    if (!this.providers.has(id)) {
      throw new Error(`Provider ${id} not available`);
    }
    this.activeProvider = id;
    this.buildFallbackChain();
    this.emit('activeProviderChanged', { providerId: id });
  }

  // Get active provider
  getActiveProvider() {
    return this.activeProvider;
  }

  // ============================================================================
  // CHAT COMPLETIONS - Unified Interface
  // ============================================================================

  async chatCompletion(request, options = {}) {
    const {
      model = options.model || this.getDefaultModel(),
      messages,
      temperature = 0.7,
      maxTokens = 4096,
      stream = false,
      tools,
      toolChoice,
      responseFormat,
      provider: preferredProvider
    } = request;

    // Find which provider has this model
    let providerId = preferredProvider;
    if (!providerId) {
      const found = this.findModel(model);
      if (found) providerId = found.provider;
    }

    // Try primary provider, then fallback chain
    const providersToTry = providerId
      ? [providerId, ...this.fallbackChain.filter(p => p !== providerId)]
      : this.fallbackChain;

    let lastError;

    for (const pid of providersToTry) {
      const provider = this.providers.get(pid);
      if (!provider || !provider.healthy) continue;
      if (providerId && !provider.models.some(m => m.id === model)) continue;

      const key = this.getBestKey(pid);
      if (!key && pid !== 'local') continue;

      try {
        this.markKeyUsed(pid, key?.key);
        provider.requestCount++;

        const result = await this.executeChatCompletion(pid, key?.key, {
          model,
          messages,
          temperature,
          maxTokens,
          stream,
          tools,
          toolChoice,
          responseFormat
        });

        this.emit('completionSuccess', { providerId: pid, model });
        return { ...result, provider: pid };
      } catch (error) {
        lastError = error;
        provider.errorCount++;
        console.warn(`[AI Manager] Provider ${pid} failed:`, error.message);

        // Mark key unhealthy on auth errors
        if (error.message.includes('401') || error.message.includes('403') || error.message.includes('auth')) {
          this.markKeyUnhealthy(pid, key?.key);
        }

        // Continue to next provider
        continue;
      }
    }

    throw lastError || new Error('All providers failed');
  }

  // Execute chat completion on specific provider
  async executeChatCompletion(providerId, apiKey, request) {
    const provider = this.providers.get(providerId);
    const config = provider?.config || AI_PROVIDERS[providerId];

    const url = this.buildUrl(providerId, config.chatEndpoint, apiKey, { model: request.model });
    const headers = this.buildHeaders(providerId, apiKey);

    // Normalize request for provider
    const body = this.normalizeRequest(providerId, request);

    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`HTTP ${response.status}: ${error}`);
    }

    if (request.stream) {
      return this.handleStreamResponse(response, providerId);
    }

    const data = await response.json();
    return this.normalizeResponse(providerId, data);
  }

  // Normalize request for different provider APIs
  normalizeRequest(providerId, request) {
    const config = AI_PROVIDERS[providerId];

    // Google/Gemini format
    if (providerId === 'google') {
      return {
        contents: request.messages.map(m => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }]
        })),
        generationConfig: {
          temperature: request.temperature,
          maxOutputTokens: request.maxTokens,
          topP: 0.95,
          topK: 40
        },
        safetySettings: [
          { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
          { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
          { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
          { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' }
        ],
        tools: request.tools ? [{ functionDeclarations: request.tools }] : undefined,
        toolConfig: request.toolChoice ? { functionCallingConfig: { mode: request.toolChoice === 'auto' ? 'AUTO' : 'ANY' } } : undefined
      };
    }

    // Anthropic format
    if (providerId === 'anthropic') {
      const systemMessage = request.messages.find(m => m.role === 'system');
      const messages = request.messages.filter(m => m.role !== 'system');
      return {
        model: request.model,
        system: systemMessage?.content,
        messages: messages.map(m => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: m.content
        })),
        max_tokens: request.maxTokens,
        temperature: request.temperature,
        stream: request.stream,
        tools: request.tools,
        tool_choice: request.toolChoice
      };
    }

    // OpenAI/OpenRouter/Compatible format (default)
    return {
      model: request.model,
      messages: request.messages,
      temperature: request.temperature,
      max_tokens: request.maxTokens,
      stream: request.stream,
      tools: request.tools,
      tool_choice: request.toolChoice,
      response_format: request.responseFormat
    };
  }

  // Normalize response from different providers
  normalizeResponse(providerId, data) {
    // Google/Gemini
    if (providerId === 'google') {
      const candidate = data.candidates?.[0];
      return {
        id: data.name || `msg-${Date.now()}`,
        content: candidate?.content?.parts?.[0]?.text || '',
        toolCalls: candidate?.content?.parts?.slice(1).map(p => p.functionCall)?.filter(Boolean) || [],
        usage: {
          promptTokens: data.usageMetadata?.promptTokenCount || 0,
          completionTokens: data.usageMetadata?.candidatesTokenCount || 0,
          totalTokens: (data.usageMetadata?.promptTokenCount || 0) + (data.usageMetadata?.candidatesTokenCount || 0)
        },
        finishReason: candidate?.finishReason?.toLowerCase() || 'stop'
      };
    }

    // Anthropic
    if (providerId === 'anthropic') {
      const content = data.content?.[0]?.text || '';
      const toolUse = data.content?.find(c => c.type === 'tool_use');
      return {
        id: data.id,
        content,
        toolCalls: toolUse ? [{ id: toolUse.id, name: toolUse.name, arguments: toolUse.input }] : [],
        usage: {
          promptTokens: data.usage?.input_tokens || 0,
          completionTokens: data.usage?.output_tokens || 0,
          totalTokens: (data.usage?.input_tokens || 0) + (data.usage?.output_tokens || 0)
        },
        finishReason: data.stop_reason || 'stop'
      };
    }

    // OpenAI/OpenRouter/Compatible (default)
    const choice = data.choices?.[0];
    return {
      id: data.id,
      content: choice?.message?.content || '',
      toolCalls: choice?.message?.tool_calls || [],
      usage: {
        promptTokens: data.usage?.prompt_tokens || 0,
        completionTokens: data.usage?.completion_tokens || 0,
        totalTokens: data.usage?.total_tokens || 0
      },
      finishReason: choice?.finish_reason || 'stop'
    };
  }

  // Handle streaming response
  async *handleStreamResponse(response, providerId) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (!line.trim() || line === 'data: [DONE]') continue;
        if (line.startsWith('data: ')) {
          try {
            const data = JSON.parse(line.slice(6));
            yield this.normalizeStreamChunk(providerId, data);
          } catch (e) {
            // Ignore parse errors
          }
        }
      }
    }
  }

  // Normalize streaming chunk
  normalizeStreamChunk(providerId, data) {
    // Google streaming
    if (providerId === 'google') {
      const candidate = data.candidates?.[0];
      return {
        content: candidate?.content?.parts?.[0]?.text || '',
        done: data.done || false,
        usage: data.usageMetadata ? {
          promptTokens: data.usageMetadata.promptTokenCount || 0,
          completionTokens: data.usageMetadata.candidatesTokenCount || 0
        } : null
      };
    }

    // Anthropic streaming
    if (providerId === 'anthropic') {
      if (data.type === 'content_block_delta') {
        return { content: data.delta?.text || '', done: false };
      }
      if (data.type === 'message_delta') {
        return { content: '', done: true, usage: data.usage };
      }
      return { content: '', done: false };
    }

    // OpenAI/OpenRouter streaming
    const choice = data.choices?.[0];
    return {
      content: choice?.delta?.content || '',
      toolCalls: choice?.delta?.tool_calls || [],
      done: choice?.finish_reason !== null,
      usage: data.usage ? {
        promptTokens: data.usage.prompt_tokens || 0,
        completionTokens: data.usage.completion_tokens || 0
      } : null
    };
  }

  // ============================================================================
  // HEALTH MONITORING
  // ============================================================================

  async checkProviderHealth(providerId) {
    const provider = this.providers.get(providerId);
    if (!provider) return false;

    const key = this.getBestKey(providerId);
    if (!key && providerId !== 'local') {
      provider.healthy = false;
      return false;
    }

    try {
      const url = this.buildUrl(providerId, provider.config.modelsEndpoint, key?.key);
      const headers = this.buildHeaders(providerId, key?.key);

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);

      const response = await fetch(url, { headers, signal: controller.signal });
      clearTimeout(timeout);

      provider.healthy = response.ok;
      provider.lastHealthCheck = Date.now();
      this.healthStatus.set(providerId, { healthy: response.ok, checkedAt: Date.now() });

      this.emit('healthCheck', { providerId, healthy: response.ok });
      return response.ok;
    } catch (e) {
      provider.healthy = false;
      provider.lastHealthCheck = Date.now();
      this.healthStatus.set(providerId, { healthy: false, checkedAt: Date.now(), error: e.message });
      return false;
    }
  }

  startHealthMonitoring(interval = 60000) {
    if (this.healthMonitorInterval) clearInterval(this.healthMonitorInterval);

    this.healthMonitorInterval = setInterval(async () => {
      for (const providerId of this.providers.keys()) {
        await this.checkProviderHealth(providerId);
      }
      this.buildFallbackChain();
    }, interval);

    // Initial check
    this.checkAllHealth();
  }

  async checkAllHealth() {
    await Promise.all(
      Array.from(this.providers.keys()).map(id => this.checkProviderHealth(id))
    );
  }

  // ============================================================================
  // UTILITY METHODS
  // ============================================================================

  getDefaultModel() {
    const provider = this.providers.get(this.activeProvider);
    return provider?.models[0]?.id || 'openrouter/auto';
  }

  getProviderStatus() {
    const status = {};
    for (const [id, provider] of this.providers) {
      status[id] = {
        name: provider.config.name,
        healthy: provider.healthy,
        models: provider.models.length,
        keys: this.getKeysForProvider(id).length,
        requestCount: provider.requestCount,
        errorCount: provider.errorCount,
        lastHealthCheck: provider.lastHealthCheck,
        baseUrl: provider.baseUrl
      };
    }
    return status;
  }

  // Event system
  on(event, callback) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(callback);
  }

  off(event, callback) {
    this.listeners.get(event)?.delete(callback);
  }

  emit(event, data) {
    this.listeners.get(event)?.forEach(cb => {
      try { cb(data); } catch (e) { console.error(`Listener error for ${event}:`, e); }
    });
  }

  // Save keys to localStorage (legacy, unencrypted - prefer IndexedDB encryption)
  saveKeysToStorage() {
    if (typeof window === 'undefined') return;
    const data = {};
    for (const [id, keys] of this.keyCache) {
      data[id] = keys.map(k => ({
        key: k.key,
        source: k.source,
        metadata: k.metadata
      }));
    }
    localStorage.setItem('wireAiKeys', JSON.stringify(data));
  }

  // ============================================================================
  // ENCRYPTED INDEXEDDB KEY STORAGE (AES-GCM + PBKDF2)
  // ============================================================================
  
  // Initialize encrypted IndexedDB store
  async initEncryptedKeyStore() {
    if (typeof window === 'undefined' || !window.indexedDB) {
      console.warn('[AI Manager] IndexedDB not available');
      return false;
    }

    this.dbName = 'WireDeskKeyVault';
    this.storeName = 'apiKeys';
    this.keyName = 'masterKey';

    return new Promise((resolve) => {
      const request = indexedDB.open(this.dbName, 1);
      
      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(this.storeName)) {
          db.createObjectStore(this.storeName, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'id' });
        }
      };
      
      request.onsuccess = async (event) => {
        this.db = event.target.result;
        // Ensure master key exists
        await this.ensureMasterKey();
        resolve(true);
      };
      
      request.onerror = () => {
        console.error('[AI Manager] IndexedDB open failed:', request.error);
        resolve(false);
      };
    });
  }

  // Derive encryption key from password using PBKDF2
  async deriveKey(password, salt) {
    const encoder = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      encoder.encode(password),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    
    return crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: salt,
        iterations: 100000,
        hash: 'SHA-256'
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false, // non-extractable
      ['encrypt', 'decrypt']
    );
  }

  // Get or create master key (stored in IndexedDB, encrypted with user password)
  async ensureMasterKey() {
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(['meta'], 'readwrite');
      const store = transaction.objectStore('meta');
      const request = store.get(this.keyName);
      
      request.onsuccess = () => {
        if (request.result) {
          this.masterKeyData = request.result;
          resolve();
        } else {
          // Generate new master key (will be encrypted with user password on first save)
          crypto.getRandomValues(new Uint8Array(32)).forEach((v, i) => {
            // We'll generate the actual key when user sets password
          });
          this.masterKeyData = { id: this.keyName, salt: crypto.getRandomValues(new Uint8Array(16)), iv: null, encryptedKey: null, created: Date.now() };
          resolve();
        }
      };
      
      request.onerror = () => reject(request.error);
    });
  }

  // Set user password and encrypt master key
  async setMasterPassword(password) {
    if (!this.db) await this.initEncryptedKeyStore();
    
    const salt = this.masterKeyData.salt || crypto.getRandomValues(new Uint8Array(16));
    const masterKey = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      true, // extractable for wrapping
      ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey']
    );
    
    // Export master key to wrap it
    const exportedMasterKey = await crypto.subtle.exportKey('raw', masterKey);
    
    // Derive KEK from password
    const kek = await this.deriveKey(password, salt);
    
    // Encrypt master key with KEK
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encryptedMasterKey = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      kek,
      exportedMasterKey
    );
    
    this.masterKeyData.salt = salt;
    this.masterKeyData.iv = iv;
    this.masterKeyData.encryptedKey = new Uint8Array(encryptedMasterKey);
    this.masterKey = masterKey; // Keep in memory for session
    
    // Store encrypted master key
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(['meta'], 'readwrite');
      const store = transaction.objectStore('meta');
      const request = store.put(this.masterKeyData);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  // Unlock vault with password
  async unlock(password) {
    if (!this.db) await this.initEncryptedKeyStore();
    if (!this.masterKeyData.encryptedKey) {
      throw new Error('Vault not initialized. Set a master password first.');
    }
    
    const kek = await this.deriveKey(password, this.masterKeyData.salt);
    
    // Decrypt master key
    const exportedMasterKey = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: this.masterKeyData.iv },
      kek,
      this.masterKeyData.encryptedKey
    );
    
    // Import master key as non-extractable
    this.masterKey = await crypto.subtle.importKey(
      'raw',
      exportedMasterKey,
      'AES-GCM',
      false, // non-extractable
      ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey']
    );
    
    // Load all keys from encrypted store
    await this.loadKeysFromEncryptedStore();
    return true;
  }

  // Encrypt data with master key
  async encryptData(data) {
    if (!this.masterKey) throw new Error('Vault locked');
    
    const encoder = new TextEncoder();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      this.masterKey,
      encoder.encode(JSON.stringify(data))
    );
    
    return { iv: Array.from(iv), data: Array.from(new Uint8Array(encrypted)) };
  }

  // Decrypt data with master key
  async decryptData(encrypted) {
    if (!this.masterKey) throw new Error('Vault locked');
    
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(encrypted.iv) },
      this.masterKey,
      new Uint8Array(encrypted.data)
    );
    
    const decoder = new TextDecoder();
    return JSON.parse(decoder.decode(decrypted));
  }

  // Save all keys to encrypted IndexedDB
  async saveKeysToEncryptedStore() {
    if (!this.db || !this.masterKey) return;
    
    const data = {};
    for (const [id, keys] of this.keyCache) {
      data[id] = keys.map(k => ({
        key: k.key,
        source: k.source,
        metadata: k.metadata,
        addedAt: k.addedAt,
        lastUsed: k.lastUsed,
        useCount: k.useCount,
        healthy: k.healthy
      }));
    }
    
    const encrypted = await this.encryptData(data);
    
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction([this.storeName], 'readwrite');
      const store = transaction.objectStore(this.storeName);
      const request = store.put({ id: 'allKeys', ...encrypted, updatedAt: Date.now() });
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  // Load all keys from encrypted IndexedDB
  async loadKeysFromEncryptedStore() {
    if (!this.db || !this.masterKey) return;
    
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction([this.storeName], 'readonly');
      const store = transaction.objectStore(this.storeName);
      const request = store.get('allKeys');
      
      request.onsuccess = async () => {
        if (request.result) {
          try {
            const data = await this.decryptData(request.result);
            for (const [id, keys] of Object.entries(data)) {
              this.keyCache.set(id, keys);
            }
            console.log('[AI Manager] Loaded keys from encrypted IndexedDB');
          } catch (e) {
            console.error('[AI Manager] Failed to decrypt keys:', e);
          }
        }
        resolve();
      };
      
      request.onerror = () => reject(request.error);
    });
  }

  // Add key and persist to encrypted store
  async addKeyEncrypted(providerId, key, source, metadata = {}) {
    this.addKey(providerId, key, source, metadata);
    await this.saveKeysToEncryptedStore();
  }

  // Remove key and persist to encrypted store
  async removeKeyEncrypted(providerId, key) {
    const keys = this.keyCache.get(providerId) || [];
    const index = keys.findIndex(k => k.key === key);
    if (index >= 0) {
      keys.splice(index, 1);
      await this.saveKeysToEncryptedStore();
    }
  }

  // Export configuration
  exportConfig() {
    return {
      providers: Array.from(this.providers.entries()).map(([id, p]) => ({
        id,
        baseUrl: p.baseUrl,
        models: p.models.map(m => m.id),
        keyCount: this.getKeysForProvider(id).length
      })),
      activeProvider: this.activeProvider,
      fallbackChain: this.fallbackChain
    };
  }

  // Get nested value from object
  getNestedValue(obj, path) {
    return path.split('.').reduce((o, k) => o?.[k], obj);
  }

  // Helper to add provider at runtime
  addCustomProvider(id, config) {
    AI_PROVIDERS[id] = config;
    return this.initializeProvider(id, config, [], {});
  }
}

// ============================================================================
// AGENT-AGNOSTIC AI CLIENT
// ============================================================================

class AIClient {
  constructor(manager, options = {}) {
    this.manager = manager;
    this.defaultOptions = {
      model: options.model,
      temperature: options.temperature ?? 0.7,
      maxTokens: options.maxTokens ?? 4096,
      provider: options.provider,
      systemPrompt: options.systemPrompt
    };
    this.conversationHistory = [];
    this.toolRegistry = new Map();
  }

  // Simple completion
  async complete(prompt, options = {}) {
    const messages = [
      ...(this.defaultOptions.systemPrompt ? [{ role: 'system', content: this.defaultOptions.systemPrompt }] : []),
      ...this.conversationHistory,
      { role: 'user', content: prompt }
    ];

    const result = await this.manager.chatCompletion({
      ...this.defaultOptions,
      ...options,
      messages
    });

    this.conversationHistory.push({ role: 'user', content: prompt });
    this.conversationHistory.push({ role: 'assistant', content: result.content });

    return result;
  }

  // Streaming completion
  async *stream(prompt, options = {}) {
    const messages = [
      ...(this.defaultOptions.systemPrompt ? [{ role: 'system', content: this.defaultOptions.systemPrompt }] : []),
      ...this.conversationHistory,
      { role: 'user', content: prompt }
    ];

    let fullContent = '';
    for await (const chunk of this.manager.chatCompletion({
      ...this.defaultOptions,
      ...options,
      messages,
      stream: true
    })) {
      fullContent += chunk.content;
      yield chunk;
    }

    this.conversationHistory.push({ role: 'user', content: prompt });
    this.conversationHistory.push({ role: 'assistant', content: fullContent });
  }

  // With tools
  async withTools(prompt, tools, options = {}) {
    return this.manager.chatCompletion({
      ...this.defaultOptions,
      ...options,
      messages: [
        ...(this.defaultOptions.systemPrompt ? [{ role: 'system', content: this.defaultOptions.systemPrompt }] : []),
        ...this.conversationHistory,
        { role: 'user', content: prompt }
      ],
      tools,
      toolChoice: 'auto'
    });
  }

  // Register tool
  registerTool(name, schema, handler) {
    this.toolRegistry.set(name, { schema, handler });
  }

  // Get available tools
  getTools() {
    return Array.from(this.toolRegistry.values()).map(t => t.schema);
  }

  // Clear history
  clearHistory() {
    this.conversationHistory = [];
  }

  // Set system prompt
  setSystemPrompt(prompt) {
    this.defaultOptions.systemPrompt = prompt;
  }
}

// ============================================================================
// SINGLETON INSTANCE & EXPORTS
// ============================================================================

let globalManager = null;

export async function getAIManager(options = {}) {
  if (!globalManager) {
    globalManager = new AIAPIManager();
    await globalManager.initialize(options);
  }
  return globalManager;
}

export function createAIClient(options = {}) {
  return getAIManager().then(manager => new AIClient(manager, options));
}

export { AIAPIManager, AIClient, AI_PROVIDERS };

// Browser global
if (typeof window !== 'undefined') {
  window.AIManager = AIAPIManager;
  window.AIClient = AIClient;
  window.getAIManager = getAIManager;
  window.createAIClient = createAIClient;
  window.AI_PROVIDERS = AI_PROVIDERS;
}

// Node.js export
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { AIAPIManager, AIClient, AI_PROVIDERS, getAIManager, createAIClient };
}