# Wire Desk — Frontend

Vanilla JavaScript frontend for Wire Desk AI & Cyber Workspace.

## Structure

```
web/
├── index.html           # Main HTML entry point
├── app.js               # Main application logic (~6000 lines)
├── styles.css           # Enhanced monochrome theme system (~2100 lines)
├── ai-api-manager.js    # Unified AI API Manager (10+ providers)
├── ai-agent-integrations.js  # Agent integrations (Hermes, ARTEX, Google, Custom)
├── hermes-integration.js     # Legacy Hermes integration
└── README.md            # This file
```

## Key Modules

### AI API Manager (`ai-api-manager.js`)
- **AIAPIManager**: Core manager with auto-discovery, key loading, health monitoring, failover
- **AIClient**: Agent-agnostic client with `complete()`, `stream()`, `withTools()`
- **10+ Providers**: OpenRouter, NVIDIA NIM, Google, Anthropic, OpenAI, DeepSeek, xAI, Z.AI, Local, Custom
- **Features**: Streaming, tool calling, load balancing, key rotation, health checks

### Agent Integrations (`ai-agent-integrations.js`)
- **HermesAIIntegration**: 58 tools via Hermes Bridge (port 8085)
- **ArtexAIIntegration**: 9 ARTEX skills via ARTEX API (port 8787)
- **GoogleClientAIIntegration**: Browser automation for 80+ Google services
- **CustomAgentFramework**: 5 templates (Bug Bounty Hunter, Rust Architect, OSINT Investigator, Technical Writer, Code Reviewer)
- **AgentOrchestrator**: Unified access to all agents

### Theme System (`styles.css` + `app.js::ThemeManager`)
- **Dual Mode**: Obsidian (dark) / Alabaster (light)
- **4 Accents**: Monochrome, Sepia, Green, Amber
- **4 Font Sizes**: Small, Medium, Large, XL
- **Accessibility**: Reduced motion, High contrast
- **Persistence**: localStorage + cross-tab sync + system preference detection

### Chat System (`app.js::renderChatSection`)
- Thread sidebar with search, pin, fork, export
- Streaming responses with typing indicator
- Markdown + GFM + syntax highlighting (Prism.js, 16 languages)
- Code blocks with copy/open-in-artifact
- Message actions: copy, pin, fork, regenerate, edit, share
- Model comparison mode
- Token budget with progress bar
- Attachments (images, files)
- Keyboard shortcuts

## Running

```bash
# Development
npx serve web -p 8080

# Or Python
python3 -m http.server 8080 --directory web
```

Access at `http://localhost:8080`

## Dependencies (CDN)

- **Fonts**: IBM Plex Sans, JetBrains Mono (Google Fonts)
- **Prism.js**: Syntax highlighting (16 languages + line numbers + copy-to-clipboard)
- **No build step**: Pure ES modules, runs in browser

## Integration Points

| Service | URL | Purpose |
|---------|-----|---------|
| Hermes Bridge | `http://localhost:8085` | 58 tools, agent status |
| ARTEX Backend | `http://localhost:8787` | 9 skills, traffic analysis |
| ARTEX Web | `http://localhost:3000` | Next.js dashboard |
| ARTEX Proxy | `http://localhost:8788` | Traffic interception |
| PostgreSQL | `localhost:5432` | ARTEX database |

## Deployment

See `../deployment/DEPLOYMENT.md` and `../deployment/manifest.yaml`