// WIRE Desk 3.0 — universal AI provider registry.
// Every AI company/host the engine can talk to. One place to add a new company.

export const AI_PROVIDERS = {
  openai: { name: 'OpenAI', base: 'https://api.openai.com/v1', auth: 'bearer', modelsPath: '/models', defaultModels: ['gpt-4o','gpt-4o-mini','gpt-4-turbo','gpt-3.5-turbo','o1','o1-mini','o3-mini','text-embedding-3-small','text-embedding-3-large','dall-e-3','whisper-1','tts-1'] },
  anthropic: { name: 'Anthropic', base: 'https://api.anthropic.com/v1', auth: 'header', authHeader: 'x-api-key', modelsPath: '/models', defaultModels: ['claude-3-5-sonnet-20241022','claude-3-5-haiku-20241022','claude-3-opus-20240229','claude-3-haiku-20240307'] },
  gemini: { name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta', auth: 'query', modelsPath: '/models', defaultModels: ['gemini-2.0-flash','gemini-1.5-pro','gemini-1.5-flash','gemini-1.0-pro','text-embedding-004'] },
  xai: { name: 'xAI (Grok)', base: 'https://api.x.ai/v1', auth: 'bearer', modelsPath: '/models', defaultModels: ['grok-2','grok-2-vision','grok-beta'] },
  mistral: { name: 'Mistral', base: 'https://api.mistral.ai/v1', auth: 'bearer', modelsPath: '/models', defaultModels: ['mistral-large-latest','mistral-medium-latest','mistral-small-latest','codestral-latest','pixtral-12b-2409','mistral-embed'] },
  deepseek: { name: 'DeepSeek', base: 'https://api.deepseek.com/v1', auth: 'bearer', modelsPath: '/models', defaultModels: ['deepseek-chat','deepseek-reasoner','deepseek-coder'] },
  cohere: { name: 'Cohere', base: 'https://api.cohere.com/v1', auth: 'bearer', modelsPath: '/models', defaultModels: ['command-r-plus','command-r','command','embed-english-v3.0','embed-multilingual-v3.0'] },
  groq: { name: 'Groq', base: 'https://api.groq.com/openai/v1', auth: 'bearer', modelsPath: '/models', defaultModels: ['llama-3.3-70b-versatile','llama-3.1-8b-instant','mixtral-8x7b-32768','gemma2-9b-it','whisper-large-v3'] },
  together: { name: 'Together AI', base: 'https://api.together.xyz/v1', auth: 'bearer', modelsPath: '/models', defaultModels: ['meta-llama/Llama-3.3-70B-Instruct-Turbo','meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo','mistralai/Mixtral-8x7B-Instruct-v0.1','Qwen/Qwen2.5-72B-Instruct-Turbo'] },
  fireworks: { name: 'Fireworks AI', base: 'https://api.fireworks.ai/inference/v1', auth: 'bearer', modelsPath: '/models', defaultModels: ['accounts/fireworks/models/llama-v3p3-70b-instruct','accounts/fireworks/models/mixtral-8x7b-instruct'] },
  perplexity: { name: 'Perplexity', base: 'https://api.perplexity.ai', auth: 'bearer', modelsPath: '/chat/completions', defaultModels: ['sonar','sonar-pro','sonar-reasoning','sonar-reasoning-pro'] },
  openrouter: { name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', auth: 'bearer', modelsPath: '/models', defaultModels: ['openai/gpt-4o-mini','anthropic/claude-3.5-sonnet','google/gemini-2.0-flash-001','meta-llama/llama-3.3-70b-instruct','deepseek/deepseek-chat'] },
  cerebras: { name: 'Cerebras', base: 'https://api.cerebras.ai/v1', auth: 'bearer', modelsPath: '/models', defaultModels: ['llama3.1-8b','llama3.1-70b'] },
  sambanova: { name: 'SambaNova', base: 'https://api.sambanova.ai/v1', auth: 'bearer', modelsPath: '/models', defaultModels: ['Meta-Llama-3.3-70B-Instruct','Meta-Llama-3.1-8B-Instruct','Qwen2.5-72B-Instruct'] },
  nvidia: { name: 'NVIDIA NIM', base: 'https://integrate.api.nvidia.com/v1', auth: 'bearer', modelsPath: '/models', defaultModels: ['meta/llama-3.3-70b-instruct','nvidia/llama-3.1-nemotron-70b-instruct','mistralai/mixtral-8x7b-instruct-v0.1'] },
  huggingface: { name: 'Hugging Face', base: 'https://api-inference.huggingface.co/v1', auth: 'bearer', modelsPath: '/models', defaultModels: [] },
  replicate: { name: 'Replicate', base: 'https://api.replicate.com/v1', auth: 'bearer', modelsPath: '/models', defaultModels: [] },
  azure: { name: 'Azure OpenAI', base: '', auth: 'api-key', authHeader: 'api-key', modelsPath: '/openai/models', defaultModels: ['gpt-4o','gpt-4o-mini'] },
  bedrock: { name: 'AWS Bedrock', base: '', auth: 'aws', modelsPath: '', defaultModels: ['anthropic.claude-3-5-sonnet-20241022-v2:0','meta.llama3-3-70b-instruct-v1:0','amazon.titan-text-express-v1'] },
  vertex: { name: 'Google Vertex AI', base: '', auth: 'bearer', modelsPath: '', defaultModels: ['gemini-2.0-flash','gemini-1.5-pro'] },
  ollama: { name: 'Ollama (local)', base: 'http://localhost:11434/v1', auth: 'none', modelsPath: '/models', defaultModels: ['llama3.3','llama3.2','mistral','codellama','phi4'] },
  lmstudio: { name: 'LM Studio (local)', base: 'http://localhost:1234/v1', auth: 'none', modelsPath: '/models', defaultModels: [] },
  vllm: { name: 'vLLM (self-hosted)', base: '', auth: 'bearer', modelsPath: '/models', defaultModels: [] },
  lepton: { name: 'Lepton AI', base: 'https://api.lepton.ai/v1', auth: 'bearer', modelsPath: '/models', defaultModels: [] },
  octoai: { name: 'OctoAI', base: 'https://text.octoai.cloud/v1', auth: 'bearer', modelsPath: '/models', defaultModels: [] },
  anyscale: { name: 'Anyscale', base: 'https://api.endpoints.anyscale.com/v1', auth: 'bearer', modelsPath: '/models', defaultModels: [] },
  deepinfra: { name: 'DeepInfra', base: 'https://api.deepinfra.com/v1/openai', auth: 'bearer', modelsPath: '/models', defaultModels: [] },
  hyperbolic: { name: 'Hyperbolic', base: 'https://api.hyperbolic.xyz/v1', auth: 'bearer', modelsPath: '/models', defaultModels: [] },
  novita: { name: 'Novita AI', base: 'https://api.novita.ai/v3/openai', auth: 'bearer', modelsPath: '/models', defaultModels: [] },
  siliconflow: { name: 'SiliconFlow', base: 'https://api.siliconflow.cn/v1', auth: 'bearer', modelsPath: '/models', defaultModels: [] },
  moonshot: { name: 'Moonshot (Kimi)', base: 'https://api.moonshot.cn/v1', auth: 'bearer', modelsPath: '/models', defaultModels: ['moonshot-v1-8k','moonshot-v1-32k','moonshot-v1-128k'] },
  zhipu: { name: 'Zhipu (GLM)', base: 'https://open.bigmodel.cn/api/paas/v4', auth: 'bearer', modelsPath: '/models', defaultModels: ['glm-4','glm-4-flash','glm-4-plus'] },
  yi: { name: '01.AI (Yi)', base: 'https://api.lingyiwanwu.com/v1', auth: 'bearer', modelsPath: '/models', defaultModels: ['yi-large','yi-medium','yi-spark'] },
  baichuan: { name: 'Baichuan', base: 'https://api.baichuan-ai.com/v1', auth: 'bearer', modelsPath: '/models', defaultModels: ['Baichuan4','Baichuan3-Turbo'] },
  qwen: { name: 'Alibaba Qwen (DashScope)', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', auth: 'bearer', modelsPath: '/models', defaultModels: ['qwen-max','qwen-plus','qwen-turbo','qwen-vl-max'] },
  baidu: { name: 'Baidu ERNIE', base: 'https://qianfan.baidubce.com/v2', auth: 'bearer', modelsPath: '/models', defaultModels: ['ernie-4.0-8k','ernie-3.5-8k'] },
  tencent: { name: 'Tencent Hunyuan', base: 'https://api.hunyuan.cloud.tencent.com/v1', auth: 'bearer', modelsPath: '/models', defaultModels: ['hunyuan-pro','hunyuan-standard'] },
  bytedance: { name: 'ByteDance (Doubao)', base: 'https://ark.cn-beijing.volces.com/api/v3', auth: 'bearer', modelsPath: '/models', defaultModels: [] },
  stability: { name: 'Stability AI', base: 'https://api.stability.ai/v1', auth: 'bearer', modelsPath: '/engines/list', defaultModels: ['stable-diffusion-xl-1024-v1-0','stable-diffusion-v1-6'] },
  elevenlabs: { name: 'ElevenLabs', base: 'https://api.elevenlabs.io/v1', auth: 'header', authHeader: 'xi-api-key', modelsPath: '/models', defaultModels: [] },
  assemblyai: { name: 'AssemblyAI', base: 'https://api.assemblyai.com/v2', auth: 'header', authHeader: 'Authorization', modelsPath: '', defaultModels: ['best','nano'] },
  deepgram: { name: 'Deepgram', base: 'https://api.deepgram.com/v1', auth: 'bearer', modelsPath: '', defaultModels: ['nova-2','nova-3'] },
};

export const AI_PROVIDER_SLUGS = Object.keys(AI_PROVIDERS);

export function providerMeta(slug) {
  return AI_PROVIDERS[slug] || null;
}

// Built-in seed model list: never empty. Generated from defaultModels.
export const AI_MODEL_SEED = [];
for (const [slug, p] of Object.entries(AI_PROVIDERS)) {
  for (const m of (p.defaultModels || [])) {
    AI_MODEL_SEED.push({ provider: slug, id: m, name: m, type: guessType(m), context: null, price: null, source: 'seed' });
  }
}

function guessType(m) {
  const s = String(m).toLowerCase();
  if (s.includes('embed')) return 'embedding';
  if (s.includes('whisper') || s.includes('tts') || s.includes('audio') || s.includes('voice')) return 'audio';
  if (s.includes('dall') || s.includes('image') || s.includes('diffusion') || s.includes('flux') || s.includes('midjourney') || s.includes('sdxl')) return 'image';
  if (s.includes('video')) return 'video';
  return 'text';
}

export async function discoverModels(env, provider, key, base) {
  const meta = AI_PROVIDERS[provider];
  const b = (base || (meta && meta.base) || '').replace(/\/$/, '');
  if (!b || !meta || !meta.modelsPath) return [];
  const url = b + meta.modelsPath;
  const headers = {};
  if (meta.auth === 'bearer') headers['Authorization'] = 'Bearer ' + key;
  else if (meta.auth === 'header') headers[meta.authHeader || 'X-API-Key'] = key;
  else if (meta.auth === 'query') { /* key appended below */ }
  let fullUrl = url;
  if (meta.auth === 'query') {
    const sep = fullUrl.includes('?') ? '&' : '?';
    fullUrl = fullUrl + sep + 'key=' + encodeURIComponent(key);
  }
  try {
    const res = await fetch(fullUrl, { headers, signal: AbortSignal.timeout(15000) });
    const data = await res.json().catch(() => ({}));
    const raw = data.data || data.models || data.engines || [];
    return raw.map((m) => ({ provider, id: m.id || m.name || m.engine || String(m), name: m.name || m.id || m.engine || String(m), type: guessType(m.id || m.name || ''), context: m.context_length || m.max_context_length || null, price: (m.pricing && m.pricing.prompt) || null, source: 'live' }));
  } catch {
    return [];
  }
}
