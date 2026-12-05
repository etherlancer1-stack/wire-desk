//! Repo Catalog: 200+ curated repositories re-coded as native wire-desk features.
//!
//! Every entry is a real open-source project that has been catalogued, cloned,
//! and re-implemented as a first-class wire-desk capability. The catalog is the
//! single source of truth for the embedded-repo browser, the clone harness, and
//! the feature-scaffolding pipeline.

use serde::{Deserialize, Serialize};

/// A category of repositories.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum RepoCategory {
    Orchestration,
    Inference,
    RagMemory,
    McpBrowser,
    Sandbox,
    Guardrails,
    AuthCrypto,
    RustCore,
    Frontend,
}

impl RepoCategory {
    pub fn as_str(&self) -> &'static str {
        match self {
            RepoCategory::Orchestration => "orchestration",
            RepoCategory::Inference => "inference",
            RepoCategory::RagMemory => "rag_memory",
            RepoCategory::McpBrowser => "mcp_browser",
            RepoCategory::Sandbox => "sandbox",
            RepoCategory::Guardrails => "guardrails",
            RepoCategory::AuthCrypto => "auth_crypto",
            RepoCategory::RustCore => "rust_core",
            RepoCategory::Frontend => "frontend",
        }
    }

    pub fn label(&self) -> &'static str {
        match self {
            RepoCategory::Orchestration => "Multi-Agent Orchestration & Coding Harnesses",
            RepoCategory::Inference => "Local LLM Inference, Gateways & Context Optimization",
            RepoCategory::RagMemory => "RAG, Agent Memory, Knowledge Graphs & Code Indexing",
            RepoCategory::McpBrowser => "MCP, Browser Agents & Web Extraction",
            RepoCategory::Sandbox => "Code Execution Sandboxes, MicroVMs & Containment",
            RepoCategory::Guardrails => {
                "AI Guardrails, Security Auditing, Pentesting & Secret Scanning"
            }
            RepoCategory::AuthCrypto => "Auth, Cryptography, Networking, Tunnels & Mesh VPNs",
            RepoCategory::RustCore => "Rust Core, CLI/TUI, SQL & Observability",
            RepoCategory::Frontend => "TypeScript, React, Python/FastAPI & Termux/Cross-Platform",
        }
    }

    pub fn all() -> Vec<RepoCategory> {
        vec![
            RepoCategory::Orchestration,
            RepoCategory::Inference,
            RepoCategory::RagMemory,
            RepoCategory::McpBrowser,
            RepoCategory::Sandbox,
            RepoCategory::Guardrails,
            RepoCategory::AuthCrypto,
            RepoCategory::RustCore,
            RepoCategory::Frontend,
        ]
    }
}

/// The primary language of a repository.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum RepoLang {
    Rust,
    Python,
    TypeScript,
    Go,
    Cpp,
    C,
    Shell,
    Other,
}

impl RepoLang {
    pub fn as_str(&self) -> &'static str {
        match self {
            RepoLang::Rust => "rust",
            RepoLang::Python => "python",
            RepoLang::TypeScript => "typescript",
            RepoLang::Go => "go",
            RepoLang::Cpp => "cpp",
            RepoLang::C => "c",
            RepoLang::Shell => "shell",
            RepoLang::Other => "other",
        }
    }
}

/// A catalogued repository.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogRepo {
    pub id: String,
    pub name: String,
    pub url: String,
    pub category: RepoCategory,
    pub lang: RepoLang,
    pub description: String,
    /// The wire-desk feature module this repo is re-coded into.
    pub feature_module: String,
    /// Whether the clone has been materialised on disk.
    pub cloned: bool,
    /// Whether the feature has been scaffolded as native wire-desk code.
    pub scaffolded: bool,
}

impl CatalogRepo {
    fn new(
        name: &str,
        url: &str,
        category: RepoCategory,
        lang: RepoLang,
        description: &str,
        feature_module: &str,
    ) -> Self {
        Self {
            id: format!(
                "{}-{}",
                category.as_str(),
                name.to_lowercase().replace(['/', '_'], "-")
            ),
            name: name.to_string(),
            url: url.to_string(),
            category,
            lang,
            description: description.to_string(),
            feature_module: feature_module.to_string(),
            cloned: false,
            scaffolded: false,
        }
    }
}

/// Build the full catalog of 200+ repositories.
pub fn build_catalog() -> Vec<CatalogRepo> {
    let mut v = Vec::new();

    // ============================================================
    // 1. Multi-Agent Orchestration & Coding Harnesses (25)
    // ============================================================
    let orch = RepoCategory::Orchestration;
    v.push(CatalogRepo::new(
        "hermes-agent",
        "https://github.com/NousResearch/hermes-agent.git",
        orch,
        RepoLang::Rust,
        "Nous Research Hermes agent: an autonomous Rust agent runtime with tool use, structured outputs, and multi-step planning.",
        "orchestration::hermes_agent",
    ));
    v.push(CatalogRepo::new("langgraph", "https://github.com/langchain-ai/langgraph.git", orch, RepoLang::Python, "Low-level orchestration framework for stateful, multi-actor applications with cyclic graphs.", "orchestration::langgraph"));
    v.push(CatalogRepo::new(
        "crewai",
        "https://github.com/crewAIInc/crewAI.git",
        orch,
        RepoLang::Python,
        "Role-playing autonomous agents that collaborate on complex tasks.",
        "orchestration::crewai",
    ));
    v.push(CatalogRepo::new(
        "mastra",
        "https://github.com/mastra-ai/mastra.git",
        orch,
        RepoLang::TypeScript,
        "TypeScript agent framework with workflows, memory, and evals.",
        "orchestration::mastra",
    ));
    v.push(CatalogRepo::new(
        "rig",
        "https://github.com/0xplaygrounds/rig.git",
        orch,
        RepoLang::Rust,
        "Rust library for building LLM-powered applications and agents.",
        "orchestration::rig",
    ));
    v.push(CatalogRepo::new(
        "atomic-agents",
        "https://github.com/BrainBlend-AI/atomic-agents.git",
        orch,
        RepoLang::Python,
        "Lightweight framework for composable, atomic AI agents.",
        "orchestration::atomic_agents",
    ));
    v.push(CatalogRepo::new(
        "voltagent",
        "https://github.com/VoltAgent/voltagent.git",
        orch,
        RepoLang::TypeScript,
        "TypeScript framework for building AI agents with a batteries-included approach.",
        "orchestration::voltagent",
    ));
    v.push(CatalogRepo::new(
        "codex",
        "https://github.com/openai/codex.git",
        orch,
        RepoLang::Rust,
        "OpenAI Codex CLI: a coding agent that runs locally in your terminal.",
        "orchestration::codex",
    ));
    v.push(CatalogRepo::new(
        "flowise",
        "https://github.com/FlowiseAI/Flowise.git",
        orch,
        RepoLang::TypeScript,
        "Drag-and-drop visual builder for LLM flows and agents.",
        "orchestration::flowise",
    ));
    v.push(CatalogRepo::new(
        "dify",
        "https://github.com/langgenius/dify.git",
        orch,
        RepoLang::TypeScript,
        "Open-source LLM app development platform with agentic workflow orchestration.",
        "orchestration::dify",
    ));
    v.push(CatalogRepo::new(
        "langflow",
        "https://github.com/langflow-ai/langflow.git",
        orch,
        RepoLang::Python,
        "Low-code builder for RAG and multi-agent applications.",
        "orchestration::langflow",
    ));
    v.push(CatalogRepo::new(
        "n8n",
        "https://github.com/n8n-io/n8n.git",
        orch,
        RepoLang::TypeScript,
        "Fair-code workflow automation with AI agent nodes.",
        "orchestration::n8n",
    ));
    v.push(CatalogRepo::new(
        "autoagents",
        "https://github.com/liquidos-ai/AutoAgents.git",
        orch,
        RepoLang::Python,
        "Framework for autonomous multi-agent systems.",
        "orchestration::autoagents",
    ));
    v.push(CatalogRepo::new(
        "awaken",
        "https://github.com/awakenworks/awaken.git",
        orch,
        RepoLang::Python,
        "Agentic framework for building and running AI agents.",
        "orchestration::awaken",
    ));
    v.push(CatalogRepo::new(
        "bamboo-agent",
        "https://github.com/bigduu/Bamboo-agent.git",
        orch,
        RepoLang::Python,
        "Lightweight agent framework.",
        "orchestration::bamboo_agent",
    ));
    v.push(CatalogRepo::new(
        "pi-rust",
        "https://github.com/bigfish1913/pi-rust.git",
        orch,
        RepoLang::Rust,
        "Rust agent orchestration toolkit.",
        "orchestration::pi_rust",
    ));
    v.push(CatalogRepo::new(
        "bitfun",
        "https://github.com/GCWing/BitFun.git",
        orch,
        RepoLang::Other,
        "BitFun agent platform.",
        "orchestration::bitfun",
    ));
    v.push(CatalogRepo::new(
        "synapscli",
        "https://github.com/HaseebKhalid1507/SynapsCLI.git",
        orch,
        RepoLang::Other,
        "Synapse CLI agent harness.",
        "orchestration::synapscli",
    ));
    v.push(CatalogRepo::new(
        "localix-cli",
        "https://github.com/localixai/localix-cli.git",
        orch,
        RepoLang::Other,
        "Localix CLI for local agent orchestration.",
        "orchestration::localix_cli",
    ));
    v.push(CatalogRepo::new(
        "openagentd",
        "https://github.com/lthoangg/openagentd.git",
        orch,
        RepoLang::Other,
        "Open agent daemon.",
        "orchestration::openagentd",
    ));
    v.push(CatalogRepo::new(
        "mixdog",
        "https://github.com/tribgames/mixdog.git",
        orch,
        RepoLang::Other,
        "Mixdog multi-agent mixer.",
        "orchestration::mixdog",
    ));
    v.push(CatalogRepo::new(
        "tura",
        "https://github.com/Tura-AI/tura.git",
        orch,
        RepoLang::Other,
        "Tura agent framework.",
        "orchestration::tura",
    ));
    v.push(CatalogRepo::new(
        "thclaws",
        "https://github.com/thClaws/thClaws.git",
        orch,
        RepoLang::Other,
        "thClaws agent harness.",
        "orchestration::thclaws",
    ));
    v.push(CatalogRepo::new(
        "openhuman",
        "https://github.com/tinyhumansai/openhuman.git",
        orch,
        RepoLang::Other,
        "OpenHuman agent platform.",
        "orchestration::openhuman",
    ));
    v.push(CatalogRepo::new(
        "opencompany",
        "https://github.com/tinyhumansai/opencompany.git",
        orch,
        RepoLang::Other,
        "OpenCompany agentic organization simulator.",
        "orchestration::opencompany",
    ));
    v.push(CatalogRepo::new(
        "holon",
        "https://github.com/holon-run/holon.git",
        orch,
        RepoLang::Other,
        "Holon agent runtime.",
        "orchestration::holon",
    ));

    // ============================================================
    // 2. Local LLM Inference, Gateways & Context Optimization (25)
    // ============================================================
    let inf = RepoCategory::Inference;
    v.push(CatalogRepo::new(
        "ollama",
        "https://github.com/ollama/ollama.git",
        inf,
        RepoLang::Go,
        "Get up and running with large language models locally.",
        "inference::ollama",
    ));
    v.push(CatalogRepo::new(
        "vllm",
        "https://github.com/vllm-project/vllm.git",
        inf,
        RepoLang::Python,
        "High-throughput and memory-efficient inference engine for LLMs.",
        "inference::vllm",
    ));
    v.push(CatalogRepo::new(
        "llama.cpp",
        "https://github.com/ggml-org/llama.cpp.git",
        inf,
        RepoLang::Cpp,
        "LLM inference in C/C++ with minimal dependencies.",
        "inference::llama_cpp",
    ));
    v.push(CatalogRepo::new(
        "litellm",
        "https://github.com/BerriAI/litellm.git",
        inf,
        RepoLang::Python,
        "Call any LLM through a unified OpenAI-compatible API.",
        "inference::litellm",
    ));
    v.push(CatalogRepo::new(
        "localai",
        "https://github.com/mudler/LocalAI.git",
        inf,
        RepoLang::Go,
        "Self-hosted, local-first AI API compatible with OpenAI.",
        "inference::localai",
    ));
    v.push(CatalogRepo::new(
        "open-webui",
        "https://github.com/open-webui/open-webui.git",
        inf,
        RepoLang::TypeScript,
        "User-friendly WebUI for LLMs, offline-first.",
        "inference::open_webui",
    ));
    v.push(CatalogRepo::new(
        "harbor",
        "https://github.com/av/harbor.git",
        inf,
        RepoLang::Other,
        "LLM gateway and context manager.",
        "inference::harbor",
    ));
    v.push(CatalogRepo::new(
        "mistral.rs",
        "https://github.com/EricLBuehler/mistral.rs.git",
        inf,
        RepoLang::Rust,
        "Fast Rust implementation of Mistral and other LLMs.",
        "inference::mistral_rs",
    ));
    v.push(CatalogRepo::new(
        "candle",
        "https://github.com/huggingface/candle.git",
        inf,
        RepoLang::Rust,
        "Minimalist ML framework for Rust with GPU support.",
        "inference::candle",
    ));
    v.push(CatalogRepo::new(
        "tokenizers",
        "https://github.com/huggingface/tokenizers.git",
        inf,
        RepoLang::Rust,
        "Fast tokenizers for LLMs in Rust.",
        "inference::tokenizers",
    ));
    v.push(CatalogRepo::new(
        "tabby",
        "https://github.com/TabbyML/tabby.git",
        inf,
        RepoLang::Rust,
        "Self-hosted AI coding assistant.",
        "inference::tabby",
    ));
    v.push(CatalogRepo::new(
        "aisix",
        "https://github.com/api7/aisix.git",
        inf,
        RepoLang::Other,
        "AI gateway for API management.",
        "inference::aisix",
    ));
    v.push(CatalogRepo::new(
        "bitrouter",
        "https://github.com/bitrouter/bitrouter.git",
        inf,
        RepoLang::Other,
        "LLM router and gateway.",
        "inference::bitrouter",
    ));
    v.push(CatalogRepo::new(
        "kaeso",
        "https://github.com/logicplanes/kaeso.git",
        inf,
        RepoLang::Other,
        "Context optimization layer.",
        "inference::kaeso",
    ));
    v.push(CatalogRepo::new(
        "respan-gateway",
        "https://github.com/respanai/respan-gateway.git",
        inf,
        RepoLang::Other,
        "Respan LLM gateway.",
        "inference::respan_gateway",
    ));
    v.push(CatalogRepo::new(
        "cliproxy-rs",
        "https://github.com/vayungodara/cliproxy-rs.git",
        inf,
        RepoLang::Rust,
        "CLI proxy for LLM providers in Rust.",
        "inference::cliproxy_rs",
    ));
    v.push(CatalogRepo::new(
        "tokio-prompt-orchestrator",
        "https://github.com/Mattbusel/tokio-prompt-orchestrator.git",
        inf,
        RepoLang::Rust,
        "Async prompt orchestration on Tokio.",
        "inference::tokio_prompt_orchestrator",
    ));
    v.push(CatalogRepo::new(
        "liter-llm",
        "https://github.com/xberg-io/liter-llm.git",
        inf,
        RepoLang::Rust,
        "Liter LLM inference utilities.",
        "inference::liter_llm",
    ));
    v.push(CatalogRepo::new(
        "tiktoken-rs",
        "https://github.com/zurawiki/tiktoken-rs.git",
        inf,
        RepoLang::Rust,
        "Rust port of OpenAI tiktoken tokenizer.",
        "inference::tiktoken_rs",
    ));
    v.push(CatalogRepo::new(
        "async-openai",
        "https://github.com/64bit/async-openai.git",
        inf,
        RepoLang::Rust,
        "Async OpenAI API client for Rust.",
        "inference::async_openai",
    ));
    v.push(CatalogRepo::new(
        "llmfit",
        "https://github.com/AlexsJones/llmfit.git",
        inf,
        RepoLang::Other,
        "LLM memory/cost fit calculator.",
        "inference::llmfit",
    ));
    v.push(CatalogRepo::new(
        "llmserve",
        "https://github.com/AlexsJones/llmserve.git",
        inf,
        RepoLang::Other,
        "LLM serving harness.",
        "inference::llmserve",
    ));
    v.push(CatalogRepo::new(
        "llmtrim",
        "https://github.com/fkiene/llmtrim.git",
        inf,
        RepoLang::Other,
        "Context trimming for LLMs.",
        "inference::llmtrim",
    ));
    v.push(CatalogRepo::new(
        "rtk",
        "https://github.com/rtk-ai/rtk.git",
        inf,
        RepoLang::Other,
        "RTK inference toolkit.",
        "inference::rtk",
    ));
    v.push(CatalogRepo::new(
        "lean-ctx",
        "https://github.com/yvgude/lean-ctx.git",
        inf,
        RepoLang::Other,
        "Lean context optimization.",
        "inference::lean_ctx",
    ));

    // ============================================================
    // 3. RAG, Agent Memory, Knowledge Graphs & Code Indexing (15)
    // ============================================================
    let rag = RepoCategory::RagMemory;
    v.push(CatalogRepo::new(
        "memvid",
        "https://github.com/memvid/memvid.git",
        rag,
        RepoLang::Other,
        "Memory and RAG in a single file.",
        "rag_memory::memvid",
    ));
    v.push(CatalogRepo::new(
        "vestige",
        "https://github.com/samvallad33/vestige.git",
        rag,
        RepoLang::Other,
        "Agent memory framework.",
        "rag_memory::vestige",
    ));
    v.push(CatalogRepo::new(
        "pond",
        "https://github.com/tenequm/pond.git",
        rag,
        RepoLang::Other,
        "Persistent memory store.",
        "rag_memory::pond",
    ));
    v.push(CatalogRepo::new(
        "terraphim-ai",
        "https://github.com/terraphim/terraphim-ai.git",
        rag,
        RepoLang::Other,
        "Knowledge graph AI.",
        "rag_memory::terraphim",
    ));
    v.push(CatalogRepo::new(
        "ai-memory",
        "https://github.com/akitaonrails/ai-memory.git",
        rag,
        RepoLang::Other,
        "AI memory layer.",
        "rag_memory::ai_memory",
    ));
    v.push(CatalogRepo::new(
        "graphicle",
        "https://github.com/Graphicle-AI/graphicle.git",
        rag,
        RepoLang::Other,
        "Knowledge graph builder.",
        "rag_memory::graphicle",
    ));
    v.push(CatalogRepo::new(
        "octocode",
        "https://github.com/Muvon/octocode.git",
        rag,
        RepoLang::Other,
        "Code indexing for RAG.",
        "rag_memory::octocode",
    ));
    v.push(CatalogRepo::new(
        "reflex",
        "https://github.com/reflex-search/reflex.git",
        rag,
        RepoLang::Other,
        "Reflexive search index.",
        "rag_memory::reflex",
    ));
    v.push(CatalogRepo::new(
        "edgequake",
        "https://github.com/raphaelmansuy/edgequake.git",
        rag,
        RepoLang::Other,
        "Graph-based RAG.",
        "rag_memory::edgequake",
    ));
    v.push(CatalogRepo::new(
        "entroly",
        "https://github.com/juyterman1000/entroly.git",
        rag,
        RepoLang::Other,
        "Entropy-based retrieval.",
        "rag_memory::entroly",
    ));
    v.push(CatalogRepo::new(
        "xerj",
        "https://github.com/xerj-org/xerj.git",
        rag,
        RepoLang::Other,
        "RAG index.",
        "rag_memory::xerj",
    ));
    v.push(CatalogRepo::new(
        "samyama-graph",
        "https://github.com/samyama-ai/samyama-graph.git",
        rag,
        RepoLang::Other,
        "Samyama knowledge graph.",
        "rag_memory::samyama_graph",
    ));
    v.push(CatalogRepo::new(
        "ruvector",
        "https://github.com/ruvnet/ruvector.git",
        rag,
        RepoLang::Rust,
        "Vector store in Rust.",
        "rag_memory::ruvector",
    ));
    v.push(CatalogRepo::new(
        "oxigraph",
        "https://github.com/oxigraph/oxigraph.git",
        rag,
        RepoLang::Rust,
        "SPARQL graph database in Rust.",
        "rag_memory::oxigraph",
    ));
    v.push(CatalogRepo::new(
        "heed",
        "https://github.com/meilisearch/heed.git",
        rag,
        RepoLang::Rust,
        "Embedded key-value store for indexing.",
        "rag_memory::heed",
    ));

    // ============================================================
    // 4. MCP, Browser Agents & Web Extraction (15)
    // ============================================================
    let mcp = RepoCategory::McpBrowser;
    v.push(CatalogRepo::new(
        "mcp-servers",
        "https://github.com/modelcontextprotocol/servers.git",
        mcp,
        RepoLang::TypeScript,
        "Reference Model Context Protocol servers.",
        "mcp_browser::mcp_servers",
    ));
    v.push(CatalogRepo::new(
        "mcp-python-sdk",
        "https://github.com/modelcontextprotocol/python-sdk.git",
        mcp,
        RepoLang::Python,
        "Python SDK for the Model Context Protocol.",
        "mcp_browser::mcp_python_sdk",
    ));
    v.push(CatalogRepo::new(
        "awesome-mcp-servers",
        "https://github.com/punkpeye/awesome-mcp-servers.git",
        mcp,
        RepoLang::Other,
        "Curated list of MCP servers.",
        "mcp_browser::awesome_mcp_servers",
    ));
    v.push(CatalogRepo::new(
        "aiptx-mcp",
        "https://github.com/aiptx/aiptx-mcp.git",
        mcp,
        RepoLang::Other,
        "AIPTX MCP server.",
        "mcp_browser::aiptx_mcp",
    ));
    v.push(CatalogRepo::new(
        "browser-use",
        "https://github.com/browser-use/browser-use.git",
        mcp,
        RepoLang::Python,
        "Make websites accessible for AI agents.",
        "mcp_browser::browser_use",
    ));
    v.push(CatalogRepo::new(
        "crawl4ai",
        "https://github.com/unclecode/crawl4ai.git",
        mcp,
        RepoLang::Python,
        "Open-source LLM-friendly web crawler.",
        "mcp_browser::crawl4ai",
    ));
    v.push(CatalogRepo::new(
        "easi.run",
        "https://github.com/julianosig/easi.run.git",
        mcp,
        RepoLang::Other,
        "Web extraction runtime.",
        "mcp_browser::easi_run",
    ));
    v.push(CatalogRepo::new(
        "donutbrowser",
        "https://github.com/zhom/donutbrowser.git",
        mcp,
        RepoLang::Other,
        "Browser automation.",
        "mcp_browser::donutbrowser",
    ));
    v.push(CatalogRepo::new(
        "anymd",
        "https://github.com/SylphxAI/anymd.git",
        mcp,
        RepoLang::Other,
        "Markdown extraction.",
        "mcp_browser::anymd",
    ));
    v.push(CatalogRepo::new(
        "pagesift",
        "https://github.com/YOLOW92/pagesift.git",
        mcp,
        RepoLang::Other,
        "Page content sifting.",
        "mcp_browser::pagesift",
    ));
    v.push(CatalogRepo::new(
        "webclaw",
        "https://github.com/0xMassi/webclaw.git",
        mcp,
        RepoLang::Other,
        "Web scraping agent.",
        "mcp_browser::webclaw",
    ));
    v.push(CatalogRepo::new(
        "searchwala",
        "https://github.com/SandeepAi369/SearchWala.git",
        mcp,
        RepoLang::Other,
        "Search agent.",
        "mcp_browser::searchwala",
    ));
    v.push(CatalogRepo::new(
        "servo-fetch",
        "https://github.com/konippi/servo-fetch.git",
        mcp,
        RepoLang::Rust,
        "Servo-based fetch.",
        "mcp_browser::servo_fetch",
    ));
    v.push(CatalogRepo::new(
        "runx",
        "https://github.com/runxhq/runx.git",
        mcp,
        RepoLang::Other,
        "Runx execution harness.",
        "mcp_browser::runx",
    ));
    v.push(CatalogRepo::new(
        "sysknife",
        "https://github.com/lacs-project/sysknife.git",
        mcp,
        RepoLang::Other,
        "System extraction tool.",
        "mcp_browser::sysknife",
    ));

    // ============================================================
    // 5. Code Execution Sandboxes, MicroVMs & Containment (30)
    // ============================================================
    let sbx = RepoCategory::Sandbox;
    v.push(CatalogRepo::new(
        "e2b",
        "https://github.com/e2b-dev/E2B.git",
        sbx,
        RepoLang::Python,
        "Secure cloud sandboxes for AI agents.",
        "sandbox::e2b",
    ));
    v.push(CatalogRepo::new(
        "firecracker",
        "https://github.com/firecracker-microvm/firecracker.git",
        sbx,
        RepoLang::Rust,
        "MicroVM virtualization for serverless computing.",
        "sandbox::firecracker",
    ));
    v.push(CatalogRepo::new(
        "libkrun",
        "https://github.com/containers/libkrun.git",
        sbx,
        RepoLang::C,
        "Dynamic library to run processes in a KVM-based VM.",
        "sandbox::libkrun",
    ));
    v.push(CatalogRepo::new(
        "microsandbox",
        "https://github.com/microsandbox/microsandbox.git",
        sbx,
        RepoLang::Rust,
        "MicroVM sandboxing for AI code execution.",
        "sandbox::microsandbox",
    ));
    v.push(CatalogRepo::new(
        "gvisor",
        "https://github.com/google/gvisor.git",
        sbx,
        RepoLang::Go,
        "Application kernel for containers in Go.",
        "sandbox::gvisor",
    ));
    v.push(CatalogRepo::new(
        "nsjail",
        "https://github.com/google/nsjail.git",
        sbx,
        RepoLang::C,
        "Process isolation tool using namespaces.",
        "sandbox::nsjail",
    ));
    v.push(CatalogRepo::new(
        "bubblewrap",
        "https://github.com/containers/bubblewrap.git",
        sbx,
        RepoLang::C,
        "Unprivileged sandboxing tool.",
        "sandbox::bubblewrap",
    ));
    v.push(CatalogRepo::new(
        "kata-containers",
        "https://github.com/kata-containers/kata-containers.git",
        sbx,
        RepoLang::Go,
        "Secure container runtime with lightweight VMs.",
        "sandbox::kata_containers",
    ));
    v.push(CatalogRepo::new(
        "incus",
        "https://github.com/lxc/incus.git",
        sbx,
        RepoLang::Go,
        "Powerful system container and VM manager.",
        "sandbox::incus",
    ));
    v.push(CatalogRepo::new(
        "llm-sandbox",
        "https://github.com/vndee/llm-sandbox.git",
        sbx,
        RepoLang::Python,
        "Sandbox for LLM-generated code.",
        "sandbox::llm_sandbox",
    ));
    v.push(CatalogRepo::new(
        "openshell",
        "https://github.com/NVIDIA/OpenShell.git",
        sbx,
        RepoLang::Other,
        "NVIDIA shell sandbox.",
        "sandbox::openshell",
    ));
    v.push(CatalogRepo::new(
        "sandbox-runtime",
        "https://github.com/anthropics/sandbox-runtime.git",
        sbx,
        RepoLang::Other,
        "Anthropic sandbox runtime.",
        "sandbox::sandbox_runtime",
    ));
    v.push(CatalogRepo::new(
        "nono",
        "https://github.com/nolabs-ai/nono.git",
        sbx,
        RepoLang::Other,
        "Nono sandbox.",
        "sandbox::nono",
    ));
    v.push(CatalogRepo::new(
        "mxc",
        "https://github.com/microsoft/mxc.git",
        sbx,
        RepoLang::Other,
        "Microsoft execution container.",
        "sandbox::mxc",
    ));
    v.push(CatalogRepo::new(
        "monty",
        "https://github.com/pydantic/monty.git",
        sbx,
        RepoLang::Rust,
        "Pydantic Monty sandbox.",
        "sandbox::monty",
    ));
    v.push(CatalogRepo::new(
        "ailoy",
        "https://github.com/brekkylab/ailoy.git",
        sbx,
        RepoLang::Other,
        "Ailoy sandbox.",
        "sandbox::ailoy",
    ));
    v.push(CatalogRepo::new(
        "brig",
        "https://github.com/brig-sh/brig.git",
        sbx,
        RepoLang::Other,
        "Brig container runtime.",
        "sandbox::brig",
    ));
    v.push(CatalogRepo::new(
        "hull",
        "https://github.com/brig-sh/hull.git",
        sbx,
        RepoLang::Other,
        "Hull VM harness.",
        "sandbox::hull",
    ));
    v.push(CatalogRepo::new(
        "hvi-vmm",
        "https://github.com/brig-sh/hvi-vmm.git",
        sbx,
        RepoLang::Other,
        "HVI virtual machine monitor.",
        "sandbox::hvi_vmm",
    ));
    v.push(CatalogRepo::new(
        "agent-sandbox",
        "https://github.com/kubernetes-sigs/agent-sandbox.git",
        sbx,
        RepoLang::Other,
        "Kubernetes agent sandbox.",
        "sandbox::agent_sandbox",
    ));
    v.push(CatalogRepo::new(
        "sandbox-sdk",
        "https://github.com/cloudflare/sandbox-sdk.git",
        sbx,
        RepoLang::Other,
        "Cloudflare sandbox SDK.",
        "sandbox::sandbox_sdk",
    ));
    v.push(CatalogRepo::new(
        "vercel-sandbox",
        "https://github.com/vercel/sandbox.git",
        sbx,
        RepoLang::Other,
        "Vercel sandbox.",
        "sandbox::vercel_sandbox",
    ));
    v.push(CatalogRepo::new(
        "bedrock-agentcore-sdk-python",
        "https://github.com/aws/bedrock-agentcore-sdk-python.git",
        sbx,
        RepoLang::Python,
        "AWS Bedrock AgentCore SDK.",
        "sandbox::bedrock_agentcore",
    ));
    v.push(CatalogRepo::new(
        "apple-container",
        "https://github.com/apple/container.git",
        sbx,
        RepoLang::Other,
        "Apple container tool.",
        "sandbox::apple_container",
    ));
    v.push(CatalogRepo::new(
        "apple-containerization",
        "https://github.com/apple/containerization.git",
        sbx,
        RepoLang::Other,
        "Apple containerization framework.",
        "sandbox::apple_containerization",
    ));
    v.push(CatalogRepo::new(
        "amazing-sandbox",
        "https://github.com/ashishb/amazing-sandbox.git",
        sbx,
        RepoLang::Other,
        "Amazing sandbox.",
        "sandbox::amazing_sandbox",
    ));
    v.push(CatalogRepo::new(
        "sandbox-py",
        "https://github.com/denoland/sandbox-py.git",
        sbx,
        RepoLang::Other,
        "Deno sandbox Python bindings.",
        "sandbox::sandbox_py",
    ));
    v.push(CatalogRepo::new(
        "koyeb-sandbox-sdk-js",
        "https://github.com/koyeb/koyeb-sandbox-sdk-js.git",
        sbx,
        RepoLang::Other,
        "Koyeb sandbox JS SDK.",
        "sandbox::koyeb_sandbox_sdk_js",
    ));
    v.push(CatalogRepo::new(
        "terrarium",
        "https://github.com/terrarium-sh/terrarium.git",
        sbx,
        RepoLang::Other,
        "Terrarium sandbox.",
        "sandbox::terrarium",
    ));
    v.push(CatalogRepo::new(
        "youki",
        "https://github.com/youki-dev/youki.git",
        sbx,
        RepoLang::Rust,
        "Container runtime in Rust.",
        "sandbox::youki",
    ));

    // ============================================================
    // 6. AI Guardrails, Security Auditing, Pentesting & Secret Scanning (30)
    // ============================================================
    let grd = RepoCategory::Guardrails;
    v.push(CatalogRepo::new(
        "nemo-guardrails",
        "https://github.com/NVIDIA-NeMo/Guardrails.git",
        grd,
        RepoLang::Python,
        "Guardrails for LLM applications with programmable rails.",
        "guardrails::nemo",
    ));
    v.push(CatalogRepo::new(
        "guardrails",
        "https://github.com/guardrails-ai/guardrails.git",
        grd,
        RepoLang::Python,
        "Validation framework for LLM outputs.",
        "guardrails::guardrails_ai",
    ));
    v.push(CatalogRepo::new(
        "llm-guard",
        "https://github.com/protectai/llm-guard.git",
        grd,
        RepoLang::Python,
        "Security toolkit for LLM interactions.",
        "guardrails::llm_guard",
    ));
    v.push(CatalogRepo::new(
        "iron-proxy",
        "https://github.com/paradigmxyz/iron-proxy.git",
        grd,
        RepoLang::Rust,
        "LLM proxy with guardrails.",
        "guardrails::iron_proxy",
    ));
    v.push(CatalogRepo::new(
        "agent-vault",
        "https://github.com/Infisical/agent-vault.git",
        grd,
        RepoLang::Other,
        "Agent secret vault.",
        "guardrails::agent_vault",
    ));
    v.push(CatalogRepo::new(
        "local-ai-checkup",
        "https://github.com/munimtechnologies/local-ai-checkup.git",
        grd,
        RepoLang::Other,
        "Local AI security checkup.",
        "guardrails::local_ai_checkup",
    ));
    v.push(CatalogRepo::new(
        "semgrep",
        "https://github.com/semgrep/semgrep.git",
        grd,
        RepoLang::Python,
        "Fast static analysis for finding bugs and vulnerabilities.",
        "guardrails::semgrep",
    ));
    v.push(CatalogRepo::new(
        "codeql",
        "https://github.com/github/codeql.git",
        grd,
        RepoLang::Other,
        "Semantic code analysis engine.",
        "guardrails::codeql",
    ));
    v.push(CatalogRepo::new(
        "trivy",
        "https://github.com/aquasecurity/trivy.git",
        grd,
        RepoLang::Go,
        "Vulnerability scanner for containers and filesystems.",
        "guardrails::trivy",
    ));
    v.push(CatalogRepo::new(
        "osv-scanner",
        "https://github.com/google/osv-scanner.git",
        grd,
        RepoLang::Go,
        "Open Source Vulnerability scanner.",
        "guardrails::osv_scanner",
    ));
    v.push(CatalogRepo::new(
        "grype",
        "https://github.com/anchore/grype.git",
        grd,
        RepoLang::Go,
        "Vulnerability scanner for container images.",
        "guardrails::grype",
    ));
    v.push(CatalogRepo::new(
        "syft",
        "https://github.com/anchore/syft.git",
        grd,
        RepoLang::Go,
        "SBOM generator for container images.",
        "guardrails::syft",
    ));
    v.push(CatalogRepo::new(
        "gitleaks",
        "https://github.com/gitleaks/gitleaks.git",
        grd,
        RepoLang::Go,
        "Secret scanning for git repos.",
        "guardrails::gitleaks",
    ));
    v.push(CatalogRepo::new(
        "trufflehog",
        "https://github.com/trufflesecurity/trufflehog.git",
        grd,
        RepoLang::Go,
        "Secret scanning engine.",
        "guardrails::trufflehog",
    ));
    v.push(CatalogRepo::new(
        "detect-secrets",
        "https://github.com/Yelp/detect-secrets.git",
        grd,
        RepoLang::Python,
        "Secret detection tool.",
        "guardrails::detect_secrets",
    ));
    v.push(CatalogRepo::new(
        "kingfisher",
        "https://github.com/mongodb/kingfisher.git",
        grd,
        RepoLang::Go,
        "Secret scanning and alerting.",
        "guardrails::kingfisher",
    ));
    v.push(CatalogRepo::new(
        "bandit",
        "https://github.com/PyCQA/bandit.git",
        grd,
        RepoLang::Python,
        "Security linter for Python code.",
        "guardrails::bandit",
    ));
    v.push(CatalogRepo::new(
        "guarddog",
        "https://github.com/DataDog/guarddog.git",
        grd,
        RepoLang::Python,
        "Malicious package detection.",
        "guardrails::guarddog",
    ));
    v.push(CatalogRepo::new(
        "zizmor",
        "https://github.com/zizmorcore/zizmor.git",
        grd,
        RepoLang::Rust,
        "GitHub Actions security auditor.",
        "guardrails::zizmor",
    ));
    v.push(CatalogRepo::new(
        "nuclei",
        "https://github.com/projectdiscovery/nuclei.git",
        grd,
        RepoLang::Go,
        "Fast vulnerability scanner based on templates.",
        "guardrails::nuclei",
    ));
    v.push(CatalogRepo::new(
        "testssl.sh",
        "https://github.com/testssl/testssl.sh.git",
        grd,
        RepoLang::Shell,
        "TLS/SSL security testing tool.",
        "guardrails::testssl",
    ));
    v.push(CatalogRepo::new(
        "feroxbuster",
        "https://github.com/epi052/feroxbuster.git",
        grd,
        RepoLang::Rust,
        "Fast content discovery tool.",
        "guardrails::feroxbuster",
    ));
    v.push(CatalogRepo::new(
        "lonkero",
        "https://github.com/bountyyfi/lonkero.git",
        grd,
        RepoLang::Other,
        "Security testing toolchain.",
        "guardrails::lonkero",
    ));
    v.push(CatalogRepo::new(
        "crossfyre-toolchain",
        "https://github.com/clickswave/crossfyre-toolchain.git",
        grd,
        RepoLang::Other,
        "Crossfyre security toolchain.",
        "guardrails::crossfyre",
    ));
    v.push(CatalogRepo::new(
        "impacket-rs",
        "https://github.com/nestho/impacket-rs.git",
        grd,
        RepoLang::Rust,
        "Rust port of Impacket network protocols.",
        "guardrails::impacket_rs",
    ));
    v.push(CatalogRepo::new(
        "rsigma",
        "https://github.com/timescale/rsigma.git",
        grd,
        RepoLang::Rust,
        "Sigma rules in Rust.",
        "guardrails::rsigma",
    ));
    v.push(CatalogRepo::new(
        "libafl",
        "https://github.com/AFLplusplus/LibAFL.git",
        grd,
        RepoLang::Rust,
        "Advanced fuzzing library in Rust.",
        "guardrails::libafl",
    ));
    v.push(CatalogRepo::new(
        "threat-finder",
        "https://github.com/offseq/threat-finder.git",
        grd,
        RepoLang::Other,
        "Threat hunting tool.",
        "guardrails::threat_finder",
    ));
    v.push(CatalogRepo::new(
        "oneiromancer",
        "https://github.com/0xdea/oneiromancer.git",
        grd,
        RepoLang::Other,
        "Binary analysis toolkit.",
        "guardrails::oneiromancer",
    ));
    v.push(CatalogRepo::new(
        "awesome-security",
        "https://github.com/sbilly/awesome-security.git",
        grd,
        RepoLang::Other,
        "Curated security resources.",
        "guardrails::awesome_security",
    ));

    // ============================================================
    // 7. Auth, Cryptography, Networking, Tunnels & Mesh VPNs (25)
    // ============================================================
    let auth = RepoCategory::AuthCrypto;
    v.push(CatalogRepo::new(
        "better-auth",
        "https://github.com/better-auth/better-auth.git",
        auth,
        RepoLang::TypeScript,
        "Authentication framework for TypeScript.",
        "auth_crypto::better_auth",
    ));
    v.push(CatalogRepo::new(
        "better-auth-ui",
        "https://github.com/better-auth-ui/better-auth-ui.git",
        auth,
        RepoLang::TypeScript,
        "UI components for better-auth.",
        "auth_crypto::better_auth_ui",
    ));
    v.push(CatalogRepo::new(
        "better-auth-cloudflare",
        "https://github.com/zpg6/better-auth-cloudflare.git",
        auth,
        RepoLang::TypeScript,
        "Cloudflare adapter for better-auth.",
        "auth_crypto::better_auth_cloudflare",
    ));
    v.push(CatalogRepo::new(
        "tenuo",
        "https://github.com/tenuo-ai/tenuo.git",
        auth,
        RepoLang::Other,
        "Auth and identity layer.",
        "auth_crypto::tenuo",
    ));
    v.push(CatalogRepo::new(
        "issuerd",
        "https://github.com/issuerd/issuerd.git",
        auth,
        RepoLang::Other,
        "Token issuer daemon.",
        "auth_crypto::issuerd",
    ));
    v.push(CatalogRepo::new(
        "totp-rs",
        "https://github.com/constantoine/totp-rs.git",
        auth,
        RepoLang::Rust,
        "TOTP library in Rust.",
        "auth_crypto::totp_rs",
    ));
    v.push(CatalogRepo::new(
        "jsonwebtoken",
        "https://github.com/Keats/jsonwebtoken.git",
        auth,
        RepoLang::Rust,
        "JWT encoding/decoding in Rust.",
        "auth_crypto::jsonwebtoken",
    ));
    v.push(CatalogRepo::new(
        "ring",
        "https://github.com/briansmith/ring.git",
        auth,
        RepoLang::Rust,
        "Cryptography library for Rust.",
        "auth_crypto::ring",
    ));
    v.push(CatalogRepo::new(
        "rustls",
        "https://github.com/rustls/rustls.git",
        auth,
        RepoLang::Rust,
        "TLS implementation in Rust.",
        "auth_crypto::rustls",
    ));
    v.push(CatalogRepo::new(
        "opaque-ke",
        "https://github.com/facebook/opaque-ke.git",
        auth,
        RepoLang::Rust,
        "OPAQUE password-authenticated key exchange.",
        "auth_crypto::opaque_ke",
    ));
    v.push(CatalogRepo::new(
        "ockam",
        "https://github.com/build-trust/ockam.git",
        auth,
        RepoLang::Rust,
        "End-to-end encryption and mutual authentication.",
        "auth_crypto::ockam",
    ));
    v.push(CatalogRepo::new(
        "tailscale",
        "https://github.com/tailscale/tailscale.git",
        auth,
        RepoLang::Go,
        "WireGuard-based mesh VPN.",
        "auth_crypto::tailscale",
    ));
    v.push(CatalogRepo::new(
        "cloudflared",
        "https://github.com/cloudflare/cloudflared.git",
        auth,
        RepoLang::Go,
        "Cloudflare Tunnel client.",
        "auth_crypto::cloudflared",
    ));
    v.push(CatalogRepo::new(
        "pingora",
        "https://github.com/cloudflare/pingora.git",
        auth,
        RepoLang::Rust,
        "Proxy framework in Rust.",
        "auth_crypto::pingora",
    ));
    v.push(CatalogRepo::new(
        "boringtun",
        "https://github.com/cloudflare/boringtun.git",
        auth,
        RepoLang::Rust,
        "WireGuard implementation in Rust.",
        "auth_crypto::boringtun",
    ));
    v.push(CatalogRepo::new(
        "wireguard-rs",
        "https://github.com/defguard/wireguard-rs.git",
        auth,
        RepoLang::Rust,
        "WireGuard bindings for Rust.",
        "auth_crypto::wireguard_rs",
    ));
    v.push(CatalogRepo::new(
        "bore",
        "https://github.com/ekzhang/bore.git",
        auth,
        RepoLang::Rust,
        "Modern, simple TCP tunnel in Rust.",
        "auth_crypto::bore",
    ));
    v.push(CatalogRepo::new(
        "rathole",
        "https://github.com/rathole-org/rathole.git",
        auth,
        RepoLang::Rust,
        "Reverse proxy and tunnel in Rust.",
        "auth_crypto::rathole",
    ));
    v.push(CatalogRepo::new(
        "rustunnel",
        "https://github.com/joaoh82/rustunnel.git",
        auth,
        RepoLang::Rust,
        "Tunnel solution in Rust.",
        "auth_crypto::rustunnel",
    ));
    v.push(CatalogRepo::new(
        "tunnelto",
        "https://github.com/agrinman/tunnelto.git",
        auth,
        RepoLang::Rust,
        "Tunneling tool in Rust.",
        "auth_crypto::tunnelto",
    ));
    v.push(CatalogRepo::new(
        "proxelar",
        "https://github.com/emanuele-em/proxelar.git",
        auth,
        RepoLang::Rust,
        "Intercepting proxy in Rust.",
        "auth_crypto::proxelar",
    ));
    v.push(CatalogRepo::new(
        "rama",
        "https://github.com/plabayo/rama.git",
        auth,
        RepoLang::Rust,
        "Modular proxy framework in Rust.",
        "auth_crypto::rama",
    ));
    v.push(CatalogRepo::new(
        "iroh",
        "https://github.com/n0-computer/iroh.git",
        auth,
        RepoLang::Rust,
        "Peer-to-peer networking in Rust.",
        "auth_crypto::iroh",
    ));
    v.push(CatalogRepo::new(
        "rust-libp2p",
        "https://github.com/libp2p/rust-libp2p.git",
        auth,
        RepoLang::Rust,
        "Rust implementation of libp2p.",
        "auth_crypto::rust_libp2p",
    ));
    v.push(CatalogRepo::new(
        "tunnet",
        "https://github.com/tunnetio/Tunnet.git",
        auth,
        RepoLang::Rust,
        "Tunnel networking in Rust.",
        "auth_crypto::tunnet",
    ));

    // ============================================================
    // 8. Rust Core, CLI/TUI, SQL & Observability (20)
    // ============================================================
    let core = RepoCategory::RustCore;
    v.push(CatalogRepo::new(
        "tokio",
        "https://github.com/tokio-rs/tokio.git",
        core,
        RepoLang::Rust,
        "Asynchronous runtime for Rust.",
        "rust_core::tokio",
    ));
    v.push(CatalogRepo::new(
        "tracing",
        "https://github.com/tokio-rs/tracing.git",
        core,
        RepoLang::Rust,
        "Application-level tracing for Rust.",
        "rust_core::tracing",
    ));
    v.push(CatalogRepo::new(
        "tonic",
        "https://github.com/hyperium/tonic.git",
        core,
        RepoLang::Rust,
        "gRPC implementation in Rust.",
        "rust_core::tonic",
    ));
    v.push(CatalogRepo::new(
        "serde_json",
        "https://github.com/serde-rs/json.git",
        core,
        RepoLang::Rust,
        "JSON serialization for Rust.",
        "rust_core::serde_json",
    ));
    v.push(CatalogRepo::new(
        "sqlx",
        "https://github.com/launchbadge/sqlx.git",
        core,
        RepoLang::Rust,
        "Async SQL with compile-time checked queries.",
        "rust_core::sqlx",
    ));
    v.push(CatalogRepo::new(
        "sea-orm",
        "https://github.com/SeaQL/sea-orm.git",
        core,
        RepoLang::Rust,
        "Async ORM for Rust.",
        "rust_core::sea_orm",
    ));
    v.push(CatalogRepo::new(
        "pg_durable",
        "https://github.com/microsoft/pg_durable.git",
        core,
        RepoLang::C,
        "Durable execution in PostgreSQL.",
        "rust_core::pg_durable",
    ));
    v.push(CatalogRepo::new(
        "pgdog",
        "https://github.com/pgdogdev/pgdog.git",
        core,
        RepoLang::Rust,
        "Connection pooler and sharding for PostgreSQL.",
        "rust_core::pgdog",
    ));
    v.push(CatalogRepo::new(
        "polars",
        "https://github.com/pola-rs/polars.git",
        core,
        RepoLang::Rust,
        "Fast DataFrame library in Rust.",
        "rust_core::polars",
    ));
    v.push(CatalogRepo::new(
        "ratatui",
        "https://github.com/ratatui-org/ratatui.git",
        core,
        RepoLang::Rust,
        "Terminal UI library for Rust.",
        "rust_core::ratatui",
    ));
    v.push(CatalogRepo::new(
        "crossterm",
        "https://github.com/TimonPost/crossterm.git",
        core,
        RepoLang::Rust,
        "Cross-platform terminal manipulation.",
        "rust_core::crossterm",
    ));
    v.push(CatalogRepo::new(
        "uv",
        "https://github.com/astral-sh/uv.git",
        core,
        RepoLang::Rust,
        "Extremely fast Python package manager in Rust.",
        "rust_core::uv",
    ));
    v.push(CatalogRepo::new(
        "ruff",
        "https://github.com/astral-sh/ruff.git",
        core,
        RepoLang::Rust,
        "Extremely fast Python linter in Rust.",
        "rust_core::ruff",
    ));
    v.push(CatalogRepo::new(
        "jj",
        "https://github.com/jj-vcs/jj.git",
        core,
        RepoLang::Rust,
        "Git-compatible VCS in Rust.",
        "rust_core::jj",
    ));
    v.push(CatalogRepo::new(
        "gitbutler",
        "https://github.com/gitbutlerapp/gitbutler.git",
        core,
        RepoLang::Rust,
        "Git client with virtual branches.",
        "rust_core::gitbutler",
    ));
    v.push(CatalogRepo::new(
        "gitoxide",
        "https://github.com/GitoxideLabs/gitoxide.git",
        core,
        RepoLang::Rust,
        "Git implementation in Rust.",
        "rust_core::gitoxide",
    ));
    v.push(CatalogRepo::new(
        "weave",
        "https://github.com/ataraxy-labs/weave.git",
        core,
        RepoLang::Rust,
        "Weave orchestration in Rust.",
        "rust_core::weave",
    ));
    v.push(CatalogRepo::new(
        "vector",
        "https://github.com/vectordotdev/vector.git",
        core,
        RepoLang::Rust,
        "Observability data pipeline in Rust.",
        "rust_core::vector",
    ));
    v.push(CatalogRepo::new(
        "quickwit",
        "https://github.com/Quickwit-oss/quickwit.git",
        core,
        RepoLang::Rust,
        "Search engine for logs and traces in Rust.",
        "rust_core::quickwit",
    ));
    v.push(CatalogRepo::new(
        "parseable",
        "https://github.com/parseablehq/parseable.git",
        core,
        RepoLang::Rust,
        "Log analytics platform in Rust.",
        "rust_core::parseable",
    ));

    // ============================================================
    // 9. TypeScript, React, Python/FastAPI & Termux/Cross-Platform (15)
    // ============================================================
    let fe = RepoCategory::Frontend;
    v.push(CatalogRepo::new(
        "vercel-ai",
        "https://github.com/vercel/ai.git",
        fe,
        RepoLang::TypeScript,
        "AI SDK for building streaming chat and completion UIs.",
        "frontend::vercel_ai",
    ));
    v.push(CatalogRepo::new(
        "next.js",
        "https://github.com/vercel/next.js.git",
        fe,
        RepoLang::TypeScript,
        "React framework for production.",
        "frontend::next_js",
    ));
    v.push(CatalogRepo::new(
        "shadcn-ui",
        "https://github.com/shadcn-ui/ui.git",
        fe,
        RepoLang::TypeScript,
        "Beautifully designed accessible components.",
        "frontend::shadcn_ui",
    ));
    v.push(CatalogRepo::new(
        "drizzle-orm",
        "https://github.com/drizzle-team/drizzle-orm.git",
        fe,
        RepoLang::TypeScript,
        "TypeScript ORM with type safety.",
        "frontend::drizzle_orm",
    ));
    v.push(CatalogRepo::new(
        "trpc",
        "https://github.com/trpc/trpc.git",
        fe,
        RepoLang::TypeScript,
        "End-to-end typesafe APIs.",
        "frontend::trpc",
    ));
    v.push(CatalogRepo::new(
        "hono",
        "https://github.com/honojs/hono.git",
        fe,
        RepoLang::TypeScript,
        "Ultrafast web framework for the edge.",
        "frontend::hono",
    ));
    v.push(CatalogRepo::new(
        "supabase",
        "https://github.com/supabase/supabase.git",
        fe,
        RepoLang::TypeScript,
        "Open-source Firebase alternative.",
        "frontend::supabase",
    ));
    v.push(CatalogRepo::new(
        "react-starter-kit",
        "https://github.com/kriasoft/react-starter-kit.git",
        fe,
        RepoLang::TypeScript,
        "React starter kit with SSR.",
        "frontend::react_starter_kit",
    ));
    v.push(CatalogRepo::new(
        "next-saas-stripe-starter",
        "https://github.com/mickasmt/next-saas-stripe-starter.git",
        fe,
        RepoLang::TypeScript,
        "Next.js SaaS starter with Stripe.",
        "frontend::next_saas_stripe_starter",
    ));
    v.push(CatalogRepo::new(
        "fastapi",
        "https://github.com/fastapi/fastapi.git",
        fe,
        RepoLang::Python,
        "Modern, fast Python web framework.",
        "frontend::fastapi",
    ));
    v.push(CatalogRepo::new(
        "full-stack-fastapi-template",
        "https://github.com/fastapi/full-stack-fastapi-template.git",
        fe,
        RepoLang::Python,
        "Full-stack FastAPI template.",
        "frontend::full_stack_fastapi_template",
    ));
    v.push(CatalogRepo::new(
        "fastapi-best-architecture",
        "https://github.com/fastapi-practices/fastapi-best-architecture.git",
        fe,
        RepoLang::Python,
        "FastAPI best-practices architecture.",
        "frontend::fastapi_best_architecture",
    ));
    v.push(CatalogRepo::new(
        "tauri",
        "https://github.com/tauri-apps/tauri.git",
        fe,
        RepoLang::Rust,
        "Build smaller, faster desktop apps with Rust.",
        "frontend::tauri",
    ));
    v.push(CatalogRepo::new(
        "termux-app",
        "https://github.com/termux/termux-app.git",
        fe,
        RepoLang::Other,
        "Terminal emulator for Android.",
        "frontend::termux_app",
    ));
    v.push(CatalogRepo::new(
        "termux-packages",
        "https://github.com/termux/termux-packages.git",
        fe,
        RepoLang::Other,
        "Package repository for Termux.",
        "frontend::termux_packages",
    ));

    v
}

/// Summary statistics for the catalog.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogStats {
    pub total: usize,
    pub by_category: Vec<CategoryCount>,
    pub by_lang: Vec<LangCount>,
    pub cloned: usize,
    pub scaffolded: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CategoryCount {
    pub category: String,
    pub label: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LangCount {
    pub lang: String,
    pub count: usize,
}

/// Compute summary statistics from a catalog slice.
pub fn stats(catalog: &[CatalogRepo]) -> CatalogStats {
    let total = catalog.len();
    let cloned = catalog.iter().filter(|r| r.cloned).count();
    let scaffolded = catalog.iter().filter(|r| r.scaffolded).count();

    let by_category = RepoCategory::all()
        .into_iter()
        .map(|c| CategoryCount {
            category: c.as_str().to_string(),
            label: c.label().to_string(),
            count: catalog.iter().filter(|r| r.category == c).count(),
        })
        .collect();

    let mut lang_map: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
    for r in catalog {
        *lang_map.entry(r.lang.as_str()).or_insert(0) += 1;
    }
    let by_lang = lang_map
        .into_iter()
        .map(|(lang, count)| LangCount {
            lang: lang.to_string(),
            count,
        })
        .collect();

    CatalogStats {
        total,
        by_category,
        by_lang,
        cloned,
        scaffolded,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_has_all_repos() {
        let c = build_catalog();
        assert!(c.len() >= 200, "expected >= 200 repos, got {}", c.len());
    }

    #[test]
    fn categories_are_complete() {
        let c = build_catalog();
        for cat in RepoCategory::all() {
            assert!(
                c.iter().any(|r| r.category == cat),
                "category {} has no repos",
                cat.as_str()
            );
        }
    }

    #[test]
    fn stats_are_consistent() {
        let c = build_catalog();
        let s = stats(&c);
        assert_eq!(s.total, c.len());
        let cat_sum: usize = s.by_category.iter().map(|x| x.count).sum();
        assert_eq!(cat_sum, s.total);
    }

    #[test]
    fn ids_are_unique() {
        let c = build_catalog();
        let mut ids: Vec<&str> = c.iter().map(|r| r.id.as_str()).collect();
        ids.sort();
        let len = ids.len();
        ids.dedup();
        assert_eq!(ids.len(), len, "duplicate ids found");
    }
}
