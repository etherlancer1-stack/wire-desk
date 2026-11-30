# Google Client Agent — Browser Automation with Authenticated Sessions

Complete reference for the Google Client Agent: browser automation with authenticated Google sessions for 80+ Google services.

## Overview

The Google Client Agent provides browser-based automation for Google Workspace, Google Cloud Platform, AI/Data platforms, and consumer Google services using authenticated sessions via Google OAuth 2.0. It leverages Playwright through the Hermes Bridge for reliable browser automation.

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                     Wire Desk Frontend (8080)                    │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │  Google Client Agent Panel (Deploy Section)               │  │
│  │  • Initialize/Close Agent                                 │  │
│  │  • Quick Service Navigation (80+ services)                │  │
│  │  • Status Monitoring                                      │  │
│  └──────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                   Hermes Bridge (8085)                           │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │  Browser Automation Endpoints                              │  │
│  │  POST /api/hermes/browser/create   - Create browser session │
│  │  POST /api/hermes/browser/navigate - Navigate to URL        │
│  │  POST /api/hermes/browser/execute  - Execute actions        │
│  │  POST /api/hermes/browser/close    - Close session          │
│  │  GET  /api/hermes/browser/sessions - List sessions          │
│  └──────────────────────────────────────────────────────────┘  │
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                    Playwright (Python)                          │
│  • Persistent browser context with user data directory          │
│  • Authenticated Google sessions via OAuth cookies              │
│  • Full DOM access for click, type, evaluate, screenshot        │
└─────────────────────────────────────────────────────────────────┘
```

## Supported Services (80+)

### Google Workspace (14 services)
| Service | URL | Tool ID |
|---------|-----|---------|
| Gmail | mail.google.com | `google-client-gmail` |
| Drive | drive.google.com | `google-client-drive` |
| Calendar | calendar.google.com | `google-client-calendar` |
| Contacts | contacts.google.com | `google-client-contacts` |
| Sheets | sheets.google.com | `google-client-sheets` |
| Docs | docs.google.com | `google-client-docs` |
| Slides | slides.google.com | `google-client-slides` |
| Forms | forms.google.com | `google-client-forms` |
| Photos | photos.google.com | `google-client-photos` |
| YouTube | youtube.com | `google-client-youtube` |
| Meet | meet.google.com | `google-client-meet` |
| Chat | chat.google.com | `google-client-chat` |
| Classroom | classroom.google.com | `google-client-classroom` |
| Keep | keep.google.com | `google-client-keep` |
| Tasks | tasks.google.com | `google-client-tasks` |

### Google Cloud Platform (25 services)
| Service | URL | Tool ID |
|---------|-----|---------|
| Cloud Console | console.cloud.google.com | `google-client-cloud-console` |
| Compute Engine | console.cloud.google.com/compute | `google-client-compute` |
| Cloud Storage | console.cloud.google.com/storage | `google-client-storage` |
| Cloud Functions | console.cloud.google.com/functions | `google-client-functions` |
| Cloud Run | console.cloud.google.com/run | `google-client-run` |
| GKE | console.cloud.google.com/kubernetes | `google-client-gke` |
| Pub/Sub | console.cloud.google.com/cloudpubsub | `google-client-pubsub` |
| Secret Manager | console.cloud.google.com/security/secret-manager | `google-client-secret-manager` |
| IAM | console.cloud.google.com/iam-admin | `google-client-iam` |
| VPC | console.cloud.google.com/networking/networks | `google-client-vpc` |
| Load Balancer | console.cloud.google.com/net-services/loadbalancing | `google-client-load-balancer` |
| Cloud CDN | console.cloud.google.com/net-services/cdn | `google-client-cdn` |
| Cloud DNS | console.cloud.google.com/net-services/dns | `google-client-dns` |
| Cloud Armor | console.cloud.google.com/security/cloud-armor | `google-client-armor` |
| Identity Platform | console.cloud.google.com/authentication | `google-client-identity-platform` |
| reCAPTCHA Enterprise | console.cloud.google.com/security/recaptcha | `google-client-recaptcha` |
| Apigee | console.cloud.google.com/apigee | `google-client-apigee` |
| Cloud Build | console.cloud.google.com/cloud-build | `google-client-cloud-build` |
| Artifact Registry | console.cloud.google.com/artifacts | `google-client-artifact-registry` |
| Cloud Deploy | console.cloud.google.com/deploy | `google-client-cloud-deploy` |
| Cloud Source Repositories | console.cloud.google.com/cloud-source-repositories | `google-client-cloud-source` |
| Cloud Monitoring | console.cloud.google.com/monitoring | `google-client-monitoring` |
| Cloud Logging | console.cloud.google.com/logs | `google-client-logging` |
| Cloud Trace | console.cloud.google.com/traces | `google-client-trace` |
| Cloud Profiler | console.cloud.google.com/profiler | `google-client-profiler` |
| Cloud Debugger | console.cloud.google.com/debug | `google-client-debugger` |
| Error Reporting | console.cloud.google.com/errors | `google-client-error-reporting` |
| Cloud Shell | console.cloud.google.com/cloudshell | `google-client-cloud-shell` |

### AI & Data Platforms (8 services)
| Service | URL | Tool ID |
|---------|-----|---------|
| Vertex AI | console.cloud.google.com/vertex-ai | `google-client-vertex-ai` |
| BigQuery Studio | console.cloud.google.com/bigquery | `google-client-bigquery-studio` |
| Colab | colab.research.google.com | `google-client-colab` |
| Firebase | console.firebase.google.com | `google-client-firebase` |
| Looker Studio | lookerstudio.google.com | `google-client-data-studio` |
| Analytics | analytics.google.com | `google-client-analytics` |
| Ads | ads.google.com | `google-client-ads` |
| Tag Manager | tagmanager.google.com | `google-client-tag-manager` |

### Search, Maps & Utilities (6 services)
| Service | URL | Tool ID |
|---------|-----|---------|
| Google Search | google.com/search | `google-client-search` |
| Maps | maps.google.com | `google-client-maps` |
| Trends | trends.google.com | `google-client-trends` |

## Tool Vault Integration

All 46+ Google Client tools are available in the **GOOGLE** category in Tool Vault:

```
GOOGLE (108 total tools)
├── API Tools (18) - Direct API calls via OAuth tokens
│   ├── google-gmail, google-drive, google-calendar, ...
│   ├── google-cloud-storage, google-cloud-functions, ...
│   └── google-bigquery, google-firestore, ...
│
└── Client Agent Tools (46+) - Browser automation
    ├── google-client-agent          # Main agent initialization
    ├── google-client-gmail          # Gmail browser automation
    ├── google-client-drive          # Drive browser automation
    ├── google-client-calendar       # Calendar browser automation
    ├── google-client-youtube        # YouTube browser automation
    ├── google-client-cloud-console  # Cloud Console browser automation
    ├── google-client-photos         # Photos browser automation
    ├── google-client-contacts       # Contacts browser automation
    ├── google-client-sheets         # Sheets browser automation
    ├── google-client-docs           # Docs browser automation
    ├── google-client-meet           # Meet browser automation
    ├── google-client-chat           # Chat browser automation
    ├── google-client-classroom      # Classroom browser automation
    ├── google-client-forms          # Forms browser automation
    ├── google-client-slides         # Slides browser automation
    ├── google-client-keep           # Keep browser automation
    ├── google-client-tasks          # Tasks browser automation
    ├── google-client-maps           # Maps browser automation
    ├── google-client-search         # Search browser automation
    ├── google-client-trends         # Trends browser automation
    ├── google-client-analytics      # Analytics browser automation
    ├── google-client-ads            # Ads browser automation
    ├── google-client-tag-manager    # Tag Manager browser automation
    ├── google-client-data-studio    # Looker Studio browser automation
    ├── google-client-firebase       # Firebase browser automation
    ├── google-client-colab          # Colab browser automation
    ├── google-client-vertex-ai      # Vertex AI browser automation
    ├── google-client-bigquery-studio # BigQuery Studio browser automation
    ├── google-client-run            # Cloud Run browser automation
    ├── google-client-functions      # Cloud Functions browser automation
    ├── google-client-storage        # Cloud Storage browser automation
    ├── google-client-compute        # Compute Engine browser automation
    ├── google-client-gke            # GKE browser automation
    ├── google-client-pubsub         # Pub/Sub browser automation
    ├── google-client-secret-manager # Secret Manager browser automation
    ├── google-client-iam            # IAM browser automation
    ├── google-client-vpc            # VPC browser automation
    ├── google-client-load-balancer  # Load Balancer browser automation
    ├── google-client-cdn            # Cloud CDN browser automation
    ├── google-client-dns            # Cloud DNS browser automation
    ├── google-client-armor          # Cloud Armor browser automation
    ├── google-client-identity-platform # Identity Platform browser automation
    ├── google-client-recaptcha      # reCAPTCHA browser automation
    ├── google-client-apigee         # Apigee browser automation
    ├── google-client-cloud-build    # Cloud Build browser automation
    ├── google-client-artifact-registry # Artifact Registry browser automation
    ├── google-client-cloud-deploy   # Cloud Deploy browser automation
    ├── google-client-cloud-source   # Cloud Source browser automation
    ├── google-client-monitoring     # Monitoring browser automation
    ├── google-client-logging        # Logging browser automation
    ├── google-client-trace          # Trace browser automation
    ├── google-client-profiler       # Profiler browser automation
    ├── google-client-debugger       # Debugger browser automation
    ├── google-client-error-reporting # Error Reporting browser automation
    └── google-client-cloud-shell    # Cloud Shell browser automation
```

## Usage

### 1. Prerequisites
- Google OAuth 2.0 connected (via Deploy → Google OAuth panel)
- Hermes Bridge running on port 8085
- Playwright installed (`pip install playwright && playwright install chromium`)

### 2. Initialize the Client Agent
```javascript
// Via Wire Desk UI: Deploy → Google Client Agent → "Initialize Agent"
// Or via console:
await GoogleClientAgent.init();
```

### 3. Navigate to a Service
```javascript
// Open Gmail
await GoogleClientAgent.navigateTo('gmail');

// Open Cloud Console
await GoogleClientAgent.navigateTo('cloudConsole');

// Open Vertex AI
await GoogleClientAgent.navigateTo('vertexAi');
```

### 4. Execute Automated Actions
```javascript
// Click element
await GoogleClientAgent.click('button[aria-label="Compose"]');

// Type text
await GoogleClientAgent.type('input[name="to"]', 'user@example.com');

// Press key
await GoogleClientAgent.press('Enter');

// Wait for element
await GoogleClientAgent.waitForSelector('[role="dialog"]');

// Take screenshot
const screenshot = await GoogleClientAgent.screenshot({ fullPage: true });

// Execute custom JavaScript
const emails = await GoogleClientAgent.evaluate(`
  const list = [];
  document.querySelectorAll('[role="row"]').forEach(row => {
    list.push(row.textContent);
  });
  return list;
`);
```

### 5. Service-Specific Helpers
```javascript
// Gmail
await GoogleClientAgent.gmail.listEmails('is:unread', 20);
await GoogleClientAgent.gmail.sendEmail('to@example.com', 'Subject', 'Body');

// Drive
await GoogleClientAgent.drive.listFiles('type:spreadsheet', 50);
await GoogleClientAgent.drive.createFolder('New Folder');

// Calendar
await GoogleClientAgent.calendar.listEvents(7);
await GoogleClientAgent.calendar.createEvent('Meeting', '2026-12-01', '10:00', 60);

// YouTube
await GoogleClientAgent.youtube.search('security tutorial', 20);

// Cloud Console
await GoogleClientAgent.cloudConsole.listVMs('my-project');
await GoogleClientAgent.cloudConsole.listBuckets('my-project');
await GoogleClientAgent.cloudConsole.listFunctions('my-project', 'us-central1');
await GoogleClientAgent.cloudConsole.listClusters('my-project');
```

### 6. Close Agent
```javascript
await GoogleClientAgent.close();
```

## Hermes Bridge Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/hermes/browser/create` | Create browser session |
| POST | `/api/hermes/browser/navigate` | Navigate to URL |
| POST | `/api/hermes/browser/execute` | Execute action (click, type, evaluate, etc.) |
| POST | `/api/hermes/browser/close` | Close browser session |
| GET | `/api/hermes/browser/sessions` | List active sessions |

### Browser Create
```bash
curl -X POST http://localhost:8085/api/hermes/browser/create \
  -H "Content-Type: application/json" \
  -d '{"headless": false, "userDataDir": "./browser-profile", "args": []}'
```

### Browser Navigate
```bash
curl -X POST http://localhost:8085/api/hermes/browser/navigate \
  -H "Content-Type: application/json" \
  -d '{"browserId": "12345", "pageId": "67890", "url": "https://mail.google.com", "waitUntil": "networkidle"}'
```

### Browser Execute
```bash
# Click
curl -X POST http://localhost:8085/api/hermes/browser/execute \
  -H "Content-Type: application/json" \
  -d '{"browserId": "12345", "pageId": "67890", "action": "click", "params": {"selector": "button[aria-label=\"Compose\"]"}}'

# Type
curl -X POST http://localhost:8085/api/hermes/browser/execute \
  -H "Content-Type: application/json" \
  -d '{"browserId": "12345", "pageId": "67890", "action": "type", "params": {"selector": "input[name=\"to\"]", "text": "user@example.com"}}'

# Evaluate
curl -X POST http://localhost:8085/api/hermes/browser/execute \
  -H "Content-Type: application/json" \
  -d '{"browserId": "12345", "pageId": "67890", "action": "evaluate", "params": {"script": "document.title"}}'
```

### Browser Close
```bash
curl -X POST http://localhost:8085/api/hermes/browser/close \
  -H "Content-Type: application/json" \
  -d '{"browserId": "12345"}'
```

## Deployment

### Install Playwright
```bash
# On deployment server
pip3 install playwright
playwright install chromium
playwright install-deps chromium
```

### Environment Variables
```bash
# In deployment/config/.env
HERMES_BRIDGE_PORT=8085
PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright
```

### Start Services
```bash
# Start Hermes Bridge with browser support
cd /workspace/app
node hermes-bridge.js

# Verify browser endpoints
curl http://localhost:8085/api/hermes/browser/sessions
```

## Security Considerations

1. **OAuth Tokens**: Browser sessions use authenticated cookies from OAuth flow
2. **User Data Directory**: Persistent profile stores session data (`./browser-profile`)
3. **Headless Mode**: Can run headless for server automation
4. **Sandbox**: Playwright runs in isolated browser context
5. **Token Refresh**: Automatic token refresh via GoogleAuth.refreshAccessToken()

## Troubleshooting

### Browser Session Not Found
```bash
# Check active sessions
curl http://localhost:8085/api/hermes/browser/sessions

# Reinitialize agent
await GoogleClientAgent.init();
```

### Navigation Timeout
```javascript
// Increase timeout
await GoogleClientAgent.navigateTo('gmail', { timeout: 60000 });
```

### Playwright Not Installed
```bash
pip3 install playwright && playwright install chromium
```

### Permission Denied (Linux)
```bash
# Install browser dependencies
playwright install-deps chromium
```

## Best Practices

1. **Reuse Sessions**: Keep browser session alive for multiple operations
2. **Wait for Elements**: Use `waitForSelector` before interacting
3. **Error Handling**: Wrap actions in try/catch
4. **Screenshots**: Capture screenshots for debugging
5. **Cleanup**: Always close agent when done
6. **Rate Limiting**: Respect Google's rate limits

## API Reference

### GoogleClientAgent Methods

| Method | Parameters | Returns |
|--------|------------|---------|
| `init()` | none | `Promise<boolean>` |
| `navigateTo(serviceKey)` | `string` | `Promise<object>` |
| `executeAction(action, params)` | `string, object` | `Promise<object>` |
| `click(selector)` | `string` | `Promise<object>` |
| `type(selector, text)` | `string, string` | `Promise<object>` |
| `press(key)` | `string` | `Promise<object>` |
| `waitForSelector(selector, timeout)` | `string, number` | `Promise<object>` |
| `waitForTimeout(ms)` | `number` | `Promise<object>` |
| `screenshot(options)` | `object` | `Promise<object>` |
| `evaluate(script)` | `string` | `Promise<object>` |
| `close()` | none | `Promise<void>` |
| `getStatus()` | none | `object` |

### Gmail Helpers
| Method | Parameters | Returns |
|--------|------------|---------|
| `listEmails(query, maxResults)` | `string, number` | `Promise<array>` |
| `sendEmail(to, subject, body, cc, bcc)` | `string, string, string, string, string` | `Promise<object>` |
| `searchEmails(query)` | `string` | `Promise<array>` |
| `getEmail(messageId)` | `string` | `Promise<object>` |

### Drive Helpers
| Method | Parameters | Returns |
|--------|------------|---------|
| `listFiles(query, pageSize)` | `string, number` | `Promise<array>` |
| `uploadFile(filePath, folderPath)` | `string, string` | `Promise<object>` |
| `createFolder(name, parentPath)` | `string, string` | `Promise<object>` |

### Calendar Helpers
| Method | Parameters | Returns |
|--------|------------|---------|
| `listEvents(days)` | `number` | `Promise<array>` |
| `createEvent(title, date, time, duration, description, guests)` | `string, string, string, number, string, array` | `Promise<object>` |

### YouTube Helpers
| Method | Parameters | Returns |
|--------|------------|---------|
| `search(query, maxResults)` | `string, number` | `Promise<array>` |
| `uploadVideo(filePath, title, description, privacy)` | `string, string, string, string` | `Promise<object>` |

### Cloud Console Helpers
| Method | Parameters | Returns |
|--------|------------|---------|
| `goToService(servicePath)` | `string` | `Promise<object>` |
| `listVMs(projectId)` | `string` | `Promise<array>` |
| `controlVM(projectId, zone, instanceName, action)` | `string, string, string, string` | `Promise<object>` |
| `listBuckets(projectId)` | `string` | `Promise<array>` |
| `listFunctions(projectId, region)` | `string, string` | `Promise<array>` |
| `listClusters(projectId, location)` | `string, string` | `Promise<array>` |

---

*Google Client Agent v2.0.1 — Part of Wire Desk AI & Cyber Workspace*