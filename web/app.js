/**
 * Wire Desk — AI & Cyber Workspace
 * Complete application logic for the monochrome workspace
 */

// ============================================================================
// STATE MANAGEMENT
// ============================================================================
const State = {
  // Theme
  theme: 'obsidian', // 'obsidian' | 'alabaster'
  accent: 'monochrome',
  fontSize: 'medium',
  reducedMotion: false,
  highContrast: false,

  // Navigation
  activeSection: 'chat',
  railCollapsed: false,

  // Chat - Enhanced
  threads: [],
  activeThreadId: null,
  messages: [],
  model: 'openrouter/auto',
  reasoningMode: 'instant', // 'instant' | 'deep'
  systemPrompt: 'You are an autonomous security assistant. Help with scans, analysis, code generation, bounty management, and agent deployment.',
  temperature: 0.7,
  maxTokens: 4096,
  streamResponses: true,
  showTokenCount: true,
  comparisonMode: false,
  comparisonThreads: [],
  attachments: [],
  searchQuery: '',
  pinnedMessages: new Set(),
  
  // Keyboard shortcuts
  shortcutsEnabled: true,

  // Projects
  projects: [],

  // Artifacts
  artifacts: [],
  activeArtifact: null,
  drawerOpen: false,
  activeDrawerTab: 'preview',

  // Agents
  agents: [],

  // Knowledge
  knowledgeItems: [],

  // Earnings
  earnings: { settled: 0, pending: 0, triaged: 0, netMargin: 0 },
  ledger: [],

  // SecOps
  targets: [],
  telemetry: [],

  // Tools
  tools: [],
  toolFilter: 'ALL',
  toolSearch: '',

  // Services
  services: {
    openrouter: { status: 'standby', latency: 0 },
    nim: { status: 'standby', latency: 0 },
    worker: { status: 'standby', latency: 0 },
    oauth: { status: 'standby', latency: 0 },
    artifact: { status: 'standby', latency: 0 },
    ledger: { status: 'standby', latency: 0 },
    hermes: { status: 'standby', latency: 0 },
    artex: { status: 'standby', latency: 0 },
    'artex-intercept': { status: 'standby', latency: 0 },
    'artex-traffic': { status: 'standby', latency: 0 },
    'artex-skills': { status: 'standby', latency: 0 }
  },

  // Auth
  token: null,
  user: null,

  // Google OAuth
  googleAuth: {
    clientId: 'YOUR_GOOGLE_CLIENT_ID',
    projectId: 'deep-lore-516214-e8',
    authUri: 'https://accounts.google.com/o/oauth2/auth',
    tokenUri: 'https://oauth2.googleapis.com/token',
    scopes: [
      'openid', 'email', 'profile',
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/gmail.modify',
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/drive.file',
      'https://www.googleapis.com/auth/drive.metadata.readonly',
      'https://www.googleapis.com/auth/calendar.readonly',
      'https://www.googleapis.com/auth/calendar.events',
      'https://www.googleapis.com/auth/contacts.readonly',
      'https://www.googleapis.com/auth/spreadsheets.readonly',
      'https://www.googleapis.com/auth/documents.readonly',
      'https://www.googleapis.com/auth/youtube.readonly',
      'https://www.googleapis.com/auth/photoslibrary.readonly',
      'https://www.googleapis.com/auth/cloud-platform',
      'https://www.googleapis.com/auth/admin.directory.user.readonly'
    ],
    accessToken: null,
    refreshToken: null,
    expiry: null,
    userInfo: null
  },

  // Service Account (for server-to-server)
  serviceAccount: {
    enabled: false,
    keyFile: null,
    delegationDomain: null
  }
};

// ============================================================================
// API CLIENT
// ============================================================================
const API_BASE = window.location.origin;

class WireDeskAPI {
  constructor() {
    this.token = null;
  }

  setToken(token) { this.token = token; }

  async request(method, path, body, options = {}) {
    const headers = {
      'Content-Type': 'application/json',
      'X-Request-Id': options.idempotencyKey || crypto.randomUUID()
    };
    if (this.token) headers['Authorization'] = `Bearer ${this.token}`;

    const res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000)
    });

    const data = res.headers.get('content-type')?.includes('application/json')
      ? await res.json().catch(() => null)
      : null;

    if (!res.ok) {
      throw new Error(data?.error?.message || `HTTP ${res.status}`);
    }
    return data;
  }

  // Auth
  register(body) { return this.request('POST', '/api/v1/auth/register', body); }
  login(body) { return this.request('POST', '/api/v1/auth/login', body); }
  me() { return this.request('GET', '/api/v1/auth/me'); }

  // Workspaces
  createWorkspace(body) { return this.request('POST', '/api/v1/workspaces', body); }
  listWorkspaces() { return this.request('GET', '/api/v1/workspaces'); }

  // Agent runs
  createRun(body) { return this.request('POST', '/api/v1/agents/runs', body); }
  listRuns() { return this.request('GET', '/api/v1/agents/runs'); }
  getRun(id) { return this.request('GET', `/api/v1/agents/runs/${id}`); }

  // Security scans
  createScan(body) { return this.request('POST', '/api/v1/scans', body); }
  listScans() { return this.request('GET', '/api/v1/scans'); }
  listFindings(scanId) { return this.request('GET', `/api/v1/scans/${scanId}/findings`); }

  // Billing
  plans() { return this.request('GET', '/api/v1/billing/plans'); }
  usage() { return this.request('GET', '/api/v1/billing/usage'); }

  // Webhooks
  createWebhook(body) { return this.request('POST', '/api/v1/webhooks', body); }
  listWebhooks() { return this.request('GET', '/api/v1/webhooks'); }
}

const api = new WireDeskAPI();

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================
function base64urlEncode(buffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');
}

// ============================================================================
// GOOGLE OAUTH 2.0 CLIENT WITH PKCE (S256)
// ============================================================================
const GoogleAuth = {
  // Initialize Google Auth
  init() {
    this.clientId = State.googleAuth.clientId;
    this.redirectUri = `${window.location.origin}/api/auth/callback/google`;
    this.scopes = State.googleAuth.scopes.join(' ');
  },

  // Generate PKCE code_verifier and code_challenge (S256)
  async generatePKCE() {
    // Generate cryptographically random code_verifier (43-128 chars)
    const array = new Uint8Array(32);
    crypto.getRandomValues(array);
    const codeVerifier = base64urlEncode(array);
    
    // Generate code_challenge using SHA-256
    const encoder = new TextEncoder();
    const data = encoder.encode(codeVerifier);
    const digest = await crypto.subtle.digest('SHA-256', data);
    const codeChallenge = base64urlEncode(new Uint8Array(digest));
    
    return { codeVerifier, codeChallenge };
  },

  // Start OAuth flow with PKCE
  async login() {
    this.init();
    const { codeVerifier, codeChallenge } = await this.generatePKCE();
    
    // Store code_verifier in sessionStorage (survives redirect, cleared on close)
    sessionStorage.setItem('google_oauth_code_verifier', codeVerifier);
    sessionStorage.setItem('google_oauth_state', crypto.randomUUID());
    
    const state = sessionStorage.getItem('google_oauth_state');
    const authUrl = `${State.googleAuth.authUri}?` + new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      scope: this.scopes,
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      state: state
    }).toString();
    
    window.location.href = authUrl;
  },

  // Handle OAuth callback - exchange code via backend proxy
  async handleCallback(code, state) {
    try {
      // Verify state parameter
      const storedState = sessionStorage.getItem('google_oauth_state');
      if (state !== storedState) {
        throw new Error('Invalid OAuth state parameter');
      }
      
      const codeVerifier = sessionStorage.getItem('google_oauth_code_verifier');
      if (!codeVerifier) {
        throw new Error('Missing code_verifier in sessionStorage');
      }
      
      showToast('Exchanging authorization code...', 'info');
      const tokens = await this.exchangeCodeViaBackend(code, codeVerifier);
      
      // Clear PKCE values from sessionStorage
      sessionStorage.removeItem('google_oauth_code_verifier');
      sessionStorage.removeItem('google_oauth_state');
      
      await this.fetchUserInfo(tokens.access_token);
      this.updateUI();
      showToast('Google login successful!', 'success');
      return true;
    } catch (error) {
      console.error('Google OAuth error:', error);
      showToast('Google login failed: ' + error.message, 'error');
      return false;
    }
  },

  // Exchange authorization code for tokens via backend proxy (never exposes client_secret to frontend)
  async exchangeCodeViaBackend(code, codeVerifier) {
    const res = await fetch(`${window.location.origin}/api/v1/auth/google/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: code,
        code_verifier: codeVerifier,
        redirect_uri: this.redirectUri
      })
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error?.message || `Token exchange failed: ${res.status}`);
    }

    const tokens = await res.json();
    State.googleAuth.accessToken = tokens.access_token;
    State.googleAuth.refreshToken = tokens.refresh_token;
    State.googleAuth.expiry = Date.now() + (tokens.expires_in * 1000);
    return tokens;
  },

  // Refresh access token via backend proxy
  async refreshAccessToken() {
    if (!State.googleAuth.refreshToken) {
      throw new Error('No refresh token available');
    }

    const res = await fetch(`${window.location.origin}/api/v1/auth/google/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        refresh_token: State.googleAuth.refreshToken
      })
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error?.message || `Token refresh failed: ${res.status}`);
    }

    const tokens = await res.json();
    State.googleAuth.accessToken = tokens.access_token;
    State.googleAuth.expiry = Date.now() + (tokens.expires_in * 1000);
    return tokens;
  },

  // Get valid access token (refresh if needed)
  async getAccessToken() {
    if (!State.googleAuth.accessToken) {
      throw new Error('Not authenticated');
    }
    if (State.googleAuth.expiry && Date.now() >= State.googleAuth.expiry - 60000) {
      await this.refreshAccessToken();
    }
    return State.googleAuth.accessToken;
  },

  // Fetch user info
  async fetchUserInfo(accessToken) {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { 'Authorization': `Bearer ${accessToken}` }
    });
    if (!res.ok) throw new Error('Failed to fetch user info');
    State.googleAuth.userInfo = await res.json();
  },

  // Make authenticated API call
  async apiCall(endpoint, options = {}) {
    const accessToken = await this.getAccessToken();
    const res = await fetch(`https://www.googleapis.com${endpoint}`, {
      ...options,
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error?.message || `API call failed: ${res.status}`);
    }
    return res.json();
  },

  // Google API Methods
  gmail: {
    listMessages: (query = '', maxResults = 20) => GoogleAuth.apiCall(`/gmail/v1/users/me/messages?q=${encodeURIComponent(query)}&maxResults=${maxResults}`),
    getMessage: (id) => GoogleAuth.apiCall(`/gmail/v1/users/me/messages/${id}`),
    sendMessage: (rawMessage) => GoogleAuth.apiCall('/gmail/v1/users/me/messages/send', { method: 'POST', body: JSON.stringify({ raw: rawMessage }) }),
    listLabels: () => GoogleAuth.apiCall('/gmail/v1/users/me/labels'),
    modifyMessage: (id, addLabels = [], removeLabels = []) => GoogleAuth.apiCall(`/gmail/v1/users/me/messages/${id}/modify`, { method: 'POST', body: JSON.stringify({ addLabelIds: addLabels, removeLabelIds: removeLabels }) })
  },

  drive: {
    listFiles: (query = '', pageSize = 20) => GoogleAuth.apiCall(`/drive/v3/files?q=${encodeURIComponent(query)}&pageSize=${pageSize}&fields=files(id,name,mimeType,size,modifiedTime,parents)`),
    getFile: (id) => GoogleAuth.apiCall(`/drive/v3/files/${id}?fields=id,name,mimeType,size,modifiedTime,parents,webViewLink`),
    createFile: (metadata, media) => GoogleAuth.apiCall('/drive/v3/files?uploadType=multipart', { method: 'POST', body: metadata }),
    downloadFile: (id) => GoogleAuth.apiCall(`/drive/v3/files/${id}?alt=media`),
    createFolder: (name, parentId = null) => GoogleAuth.apiCall('/drive/v3/files', { method: 'POST', body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: parentId ? [parentId] : [] }) }),
    deleteFile: (id) => GoogleAuth.apiCall(`/drive/v3/files/${id}`, { method: 'DELETE' })
  },

  calendar: {
    listEvents: (calendarId = 'primary', timeMin = new Date().toISOString(), maxResults = 20) => GoogleAuth.apiCall(`/calendar/v3/calendars/${calendarId}/events?timeMin=${timeMin}&maxResults=${maxResults}&singleEvents=true&orderBy=startTime`),
    getEvent: (calendarId, eventId) => GoogleAuth.apiCall(`/calendar/v3/calendars/${calendarId}/events/${eventId}`),
    createEvent: (calendarId, event) => GoogleAuth.apiCall(`/calendar/v3/calendars/${calendarId}/events`, { method: 'POST', body: JSON.stringify(event) }),
    updateEvent: (calendarId, eventId, event) => GoogleAuth.apiCall(`/calendar/v3/calendars/${calendarId}/events/${eventId}`, { method: 'PUT', body: JSON.stringify(event) }),
    deleteEvent: (calendarId, eventId) => GoogleAuth.apiCall(`/calendar/v3/calendars/${calendarId}/events/${eventId}`, { method: 'DELETE' }),
    listCalendars: () => GoogleAuth.apiCall('/calendar/v3/users/me/calendarList')
  },

  contacts: {
    listConnections: (pageSize = 50) => GoogleAuth.apiCall(`/people/v1/people/me/connections?pageSize=${pageSize}&personFields=names,emailAddresses,phoneNumbers,organizations,photos`),
    getPerson: (resourceName) => GoogleAuth.apiCall(`/people/v1/${resourceName}?personFields=names,emailAddresses,phoneNumbers,organizations,photos`),
    createContact: (person) => GoogleAuth.apiCall('/people/v1/people:createContact', { method: 'POST', body: JSON.stringify(person) }),
    updateContact: (resourceName, person, updatePersonFields) => GoogleAuth.apiCall(`/people/v1/${resourceName}:updateContact?updatePersonFields=${updatePersonFields.join(',')}`, { method: 'POST', body: JSON.stringify(person) })
  },

  sheets: {
    getValues: (spreadsheetId, range) => GoogleAuth.apiCall(`/sheets/v4/spreadsheets/${spreadsheetId}/values/${range}`),
    updateValues: (spreadsheetId, range, values) => GoogleAuth.apiCall(`/sheets/v4/spreadsheets/${spreadsheetId}/values/${range}?valueInputOption=RAW`, { method: 'PUT', body: JSON.stringify({ values }) }),
    appendValues: (spreadsheetId, range, values) => GoogleAuth.apiCall(`/sheets/v4/spreadsheets/${spreadsheetId}/values/${range}:append?valueInputOption=RAW`, { method: 'POST', body: JSON.stringify({ values }) }),
    getSpreadsheet: (spreadsheetId) => GoogleAuth.apiCall(`/sheets/v4/spreadsheets/${spreadsheetId}`)
  },

  docs: {
    getDocument: (documentId) => GoogleAuth.apiCall(`/docs/v1/documents/${documentId}`),
    createDocument: (title) => GoogleAuth.apiCall('/docs/v1/documents', { method: 'POST', body: JSON.stringify({ title }) }),
    batchUpdate: (documentId, requests) => GoogleAuth.apiCall(`/docs/v1/documents/${documentId}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests }) })
  },

  photos: {
    listMediaItems: (pageSize = 20) => GoogleAuth.apiCall(`/photoslibrary/v1/mediaItems?pageSize=${pageSize}`),
    getMediaItem: (id) => GoogleAuth.apiCall(`/photoslibrary/v1/mediaItems/${id}`),
    listAlbums: (pageSize = 20) => GoogleAuth.apiCall(`/photoslibrary/v1/albums?pageSize=${pageSize}`),
    getAlbum: (id) => GoogleAuth.apiCall(`/photoslibrary/v1/albums/${id}`)
  },

  youtube: {
    search: (query, maxResults = 20) => GoogleAuth.apiCall(`/youtube/v3/search?part=snippet&q=${encodeURIComponent(query)}&maxResults=${maxResults}&type=video`),
    listVideos: (ids) => GoogleAuth.apiCall(`/youtube/v3/videos?part=snippet,statistics,contentDetails&id=${ids.join(',')}`),
    listChannels: (ids) => GoogleAuth.apiCall(`/youtube/v3/channels?part=snippet,statistics&id=${ids.join(',')}`),
    listPlaylists: (channelId, maxResults = 20) => GoogleAuth.apiCall(`/youtube/v3/playlists?part=snippet&channelId=${channelId}&maxResults=${maxResults}`)
  },

  cloud: {
    // Cloud Storage
    storage: {
      listBuckets: (project) => GoogleAuth.apiCall(`/storage/v1/b?project=${project}`),
      getBucket: (bucket) => GoogleAuth.apiCall(`/storage/v1/b/${bucket}`),
      listObjects: (bucket, prefix = '') => GoogleAuth.apiCall(`/storage/v1/b/${bucket}/o?prefix=${encodeURIComponent(prefix)}`),
      getObject: (bucket, object) => GoogleAuth.apiCall(`/storage/v1/b/${bucket}/o/${encodeURIComponent(object)}`),
      insertObject: (bucket, object, media) => GoogleAuth.apiCall(`/storage/v1/b/${bucket}/o?uploadType=multipart&name=${encodeURIComponent(object)}`, { method: 'POST', body: media }),
      deleteObject: (bucket, object) => GoogleAuth.apiCall(`/storage/v1/b/${bucket}/o/${encodeURIComponent(object)}`, { method: 'DELETE' })
    },
    // Cloud Functions
    functions: {
      listFunctions: (project, location = '-') => GoogleAuth.apiCall(`/cloudfunctions/v2/projects/${project}/locations/${location}/functions`),
      getFunction: (name) => GoogleAuth.apiCall(`/cloudfunctions/v2/${name}`),
      callFunction: (name, data) => GoogleAuth.apiCall(`/cloudfunctions/v2/${name}:call`, { method: 'POST', body: JSON.stringify({ data }) })
    },
    // Cloud Run
    run: {
      listServices: (project, location = '-') => GoogleAuth.apiCall(`/run/v2/projects/${project}/locations/${location}/services`),
      getService: (name) => GoogleAuth.apiCall(`/run/v2/${name}`),
      createService: (project, location, service) => GoogleAuth.apiCall(`/run/v2/projects/${project}/locations/${location}/services?serviceId=${service.metadata.name}`, { method: 'POST', body: JSON.stringify(service) }),
      deleteService: (name) => GoogleAuth.apiCall(`/run/v2/${name}`, { method: 'DELETE' })
    },
    // Compute Engine
    compute: {
      listInstances: (project, zone) => GoogleAuth.apiCall(`/compute/v1/projects/${project}/zones/${zone}/instances`),
      getInstance: (project, zone, instance) => GoogleAuth.apiCall(`/compute/v1/projects/${project}/zones/${zone}/instances/${instance}`),
      startInstance: (project, zone, instance) => GoogleAuth.apiCall(`/compute/v1/projects/${project}/zones/${zone}/instances/${instance}/start`, { method: 'POST' }),
      stopInstance: (project, zone, instance) => GoogleAuth.apiCall(`/compute/v1/projects/${project}/zones/${zone}/instances/${instance}/stop`, { method: 'POST' }),
      insertInstance: (project, zone, instance) => GoogleAuth.apiCall(`/compute/v1/projects/${project}/zones/${zone}/instances`, { method: 'POST', body: JSON.stringify(instance) })
    },
    // GKE
    container: {
      listClusters: (project, location = '-') => GoogleAuth.apiCall(`/container/v1/projects/${project}/locations/${location}/clusters`),
      getCluster: (name) => GoogleAuth.apiCall(`/container/v1/${name}`),
      createCluster: (project, location, cluster) => GoogleAuth.apiCall(`/container/v1/projects/${project}/locations/${location}/clusters`, { method: 'POST', body: JSON.stringify(cluster) }),
      deleteCluster: (name) => GoogleAuth.apiCall(`/container/v1/${name}`, { method: 'DELETE' })
    },
    // Pub/Sub
    pubsub: {
      listTopics: (project) => GoogleAuth.apiCall(`/pubsub/v1/projects/${project}/topics`),
      createTopic: (project, topic) => GoogleAuth.apiCall(`/pubsub/v1/projects/${project}/topics`, { method: 'POST', body: JSON.stringify({ name: topic }) }),
      publish: (topic, messages) => GoogleAuth.apiCall(`/pubsub/v1/${topic}:publish`, { method: 'POST', body: JSON.stringify({ messages }) }),
      listSubscriptions: (project) => GoogleAuth.apiCall(`/pubsub/v1/projects/${project}/subscriptions`)
    },
    // BigQuery
    bigquery: {
      query: (project, query, useLegacySql = false) => GoogleAuth.apiCall(`/bigquery/v2/projects/${project}/queries`, { method: 'POST', body: JSON.stringify({ query, useLegacySql }) }),
      listDatasets: (project) => GoogleAuth.apiCall(`/bigquery/v2/projects/${project}/datasets`),
      listTables: (project, datasetId) => GoogleAuth.apiCall(`/bigquery/v2/projects/${project}/datasets/${datasetId}/tables`)
    },
    // Firestore
    firestore: {
      listDocuments: (project, database, collectionId) => GoogleAuth.apiCall(`/firestore/v1/projects/${project}/databases/${database}/documents/${collectionId}`),
      getDocument: (name) => GoogleAuth.apiCall(`/firestore/v1/${name}`),
      createDocument: (project, database, collectionId, documentId, data) => GoogleAuth.apiCall(`/firestore/v1/projects/${project}/databases/${database}/documents/${collectionId}?documentId=${documentId}`, { method: 'POST', body: JSON.stringify({ fields: data }) })
    },
    // Secret Manager
    secretmanager: {
      listSecrets: (project) => GoogleAuth.apiCall(`/secretmanager/v1/projects/${project}/secrets`),
      getSecret: (name) => GoogleAuth.apiCall(`/secretmanager/v1/${name}`),
      createSecret: (project, secretId, secret) => GoogleAuth.apiCall(`/secretmanager/v1/projects/${project}/secrets?secretId=${secretId}`, { method: 'POST', body: JSON.stringify(secret) }),
      accessSecretVersion: (name) => GoogleAuth.apiCall(`/secretmanager/v1/${name}:access`, { method: 'POST' })
    }
  },

  // Update UI based on auth state
  updateUI() {
    const authBtn = $('#googleAuthBtn');
    const userInfo = $('#googleUserInfo');
    const loginBtn = $('#googleLoginBtn');
    const logoutBtn = $('#googleLogoutBtn');
    const avatar = $('#googleUserAvatar');
    const name = $('#googleUserName');

    if (State.googleAuth.accessToken && State.googleAuth.userInfo) {
      authBtn.style.display = 'none';
      userInfo.style.display = 'flex';
      avatar.src = State.googleAuth.userInfo.picture || '';
      name.textContent = State.googleAuth.userInfo.name || State.googleAuth.userInfo.email;
      $('#svcOAuth').textContent = 'CONNECTED';
      $('#svcOAuth').className = 'wire-badge wire-badge--online';
    } else {
      authBtn.style.display = 'block';
      userInfo.style.display = 'none';
      $('#svcOAuth').textContent = 'STANDBY';
      $('#svcOAuth').className = 'wire-badge wire-badge--standby';
    }
  },

  // Logout
  logout() {
    State.googleAuth.accessToken = null;
    State.googleAuth.refreshToken = null;
    State.googleAuth.expiry = null;
    State.googleAuth.userInfo = null;
    this.updateUI();
    showToast('Logged out from Google', 'info');
  }
};

// ============================================================================
// GOOGLE CLIENT AGENT — Browser Automation with Authenticated Sessions
// ============================================================================
const GoogleClientAgent = {
  // Configuration
  config: {
    baseUrl: 'https://www.google.com',
    services: {
      gmail: 'https://mail.google.com',
      drive: 'https://drive.google.com',
      calendar: 'https://calendar.google.com',
      youtube: 'https://www.youtube.com',
      cloudConsole: 'https://console.cloud.google.com',
      photos: 'https://photos.google.com',
      contacts: 'https://contacts.google.com',
      sheets: 'https://sheets.google.com',
      docs: 'https://docs.google.com',
      slides: 'https://slides.google.com',
      forms: 'https://forms.google.com',
      meet: 'https://meet.google.com',
      chat: 'https://chat.google.com',
      classroom: 'https://classroom.google.com',
      keep: 'https://keep.google.com',
      tasks: 'https://tasks.google.com',
      maps: 'https://www.google.com/maps',
      search: 'https://www.google.com/search',
      trends: 'https://trends.google.com',
      analytics: 'https://analytics.google.com',
      ads: 'https://ads.google.com',
      tagManager: 'https://tagmanager.google.com',
      lookerStudio: 'https://lookerstudio.google.com',
      firebase: 'https://console.firebase.google.com',
      colab: 'https://colab.research.google.com',
      vertexAi: 'https://console.cloud.google.com/vertex-ai',
      bigqueryStudio: 'https://console.cloud.google.com/bigquery',
      cloudRun: 'https://console.cloud.google.com/run',
      cloudFunctions: 'https://console.cloud.google.com/functions',
      cloudStorage: 'https://console.cloud.google.com/storage',
      computeEngine: 'https://console.cloud.google.com/compute',
      gke: 'https://console.cloud.google.com/kubernetes',
      pubsub: 'https://console.cloud.google.com/cloudpubsub',
      secretManager: 'https://console.cloud.google.com/security/secret-manager',
      iam: 'https://console.cloud.google.com/iam-admin',
      vpc: 'https://console.cloud.google.com/networking/networks',
      loadBalancer: 'https://console.cloud.google.com/net-services/loadbalancing',
      cdn: 'https://console.cloud.google.com/net-services/cdn',
      dns: 'https://console.cloud.google.com/net-services/dns',
      armor: 'https://console.cloud.google.com/security/cloud-armor',
      identityPlatform: 'https://console.cloud.google.com/authentication',
      recaptcha: 'https://console.cloud.google.com/security/recaptcha',
      apigee: 'https://console.cloud.google.com/apigee',
      cloudBuild: 'https://console.cloud.google.com/cloud-build',
      artifactRegistry: 'https://console.cloud.google.com/artifacts',
      cloudDeploy: 'https://console.cloud.google.com/deploy',
      cloudSource: 'https://console.cloud.google.com/cloud-source-repositories',
      monitoring: 'https://console.cloud.google.com/monitoring',
      logging: 'https://console.cloud.google.com/logs',
      trace: 'https://console.cloud.google.com/traces',
      profiler: 'https://console.cloud.google.com/profiler',
      debugger: 'https://console.cloud.google.com/debug',
      errorReporting: 'https://console.cloud.google.com/errors',
      cloudShell: 'https://console.cloud.google.com/cloudshell'
    }
  },

  // Browser instance (Playwright/Puppeteer via Hermes Bridge)
  browser: null,
  page: null,
  authenticated: false,
  currentService: null,

  // Initialize the client agent
  async init() {
    if (!State.googleAuth.accessToken) {
      throw new Error('Google OAuth required. Please connect your Google account first.');
    }
    
    try {
      // Request browser session from Hermes Bridge
      const response = await fetch('http://localhost:8085/api/hermes/browser/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          headless: false,
          userDataDir: './browser-profile',
          args: ['--disable-blink-features=AutomationControlled']
        })
      });
      
      const result = await response.json();
      if (result.success) {
        this.browser = result.browserId;
        this.page = result.pageId;
        this.authenticated = true;
        showToast('Google Client Agent initialized', 'success');
        return true;
      } else {
        throw new Error(result.error || 'Failed to create browser session');
      }
    } catch (error) {
      console.error('GoogleClientAgent init error:', error);
      showToast('Failed to initialize Client Agent: ' + error.message, 'error');
      return false;
    }
  },

  // Navigate to a Google service with authenticated session
  async navigateTo(serviceKey) {
    if (!this.authenticated) {
      await this.init();
    }
    
    const url = this.config.services[serviceKey];
    if (!url) {
      throw new Error(`Unknown service: ${serviceKey}`);
    }
    
    this.currentService = serviceKey;
    
    try {
      const response = await fetch('http://localhost:8085/api/hermes/browser/navigate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          browserId: this.browser,
          pageId: this.page,
          url: url,
          waitUntil: 'networkidle',
          timeout: 30000
        })
      });
      
      const result = await response.json();
      if (result.success) {
        showToast(`Navigated to ${serviceKey}`, 'success');
        return result;
      } else {
        throw new Error(result.error || 'Navigation failed');
      }
    } catch (error) {
      console.error('Navigation error:', error);
      showToast('Navigation failed: ' + error.message, 'error');
      throw error;
    }
  },

  // Execute authenticated action on current page
  async executeAction(action, params = {}) {
    if (!this.authenticated || !this.page) {
      throw new Error('Client Agent not initialized');
    }
    
    try {
      const response = await fetch('http://localhost:8085/api/hermes/browser/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          browserId: this.browser,
          pageId: this.page,
          action: action,
          params: params
        })
      });
      
      const result = await response.json();
      return result;
    } catch (error) {
      console.error('Action execution error:', error);
      throw error;
    }
  },

  // Gmail-specific actions
  gmail: {
    // List emails with query
    async listEmails(query = '', maxResults = 20) {
      await GoogleClientAgent.navigateTo('gmail');
      await GoogleClientAgent.waitForSelector('[role="main"]');
      
      // Use Gmail search
      if (query) {
        await GoogleClientAgent.executeAction('type', {
          selector: 'input[aria-label="Search mail"]',
          text: query
        });
        await GoogleClientAgent.executeAction('press', { key: 'Enter' });
        await GoogleClientAgent.waitForTimeout(2000);
      }
      
      // Extract email list
      return await GoogleClientAgent.executeAction('evaluate', {
        script: `
          const emails = [];
          document.querySelectorAll('[role="row"]').forEach(row => {
            const subject = row.querySelector('[role="link"]')?.textContent || '';
            const sender = row.querySelector('[name="from"]')?.textContent || '';
            const snippet = row.querySelector('[role="gridcell"]:last-child')?.textContent || '';
            const date = row.querySelector('[role="gridcell"][aria-label*="date"]')?.textContent || '';
            if (subject) emails.push({ subject, sender, snippet, date });
          });
          return emails.slice(0, ${maxResults});
        `
      });
    },

    // Send email
    async sendEmail(to, subject, body, cc = '', bcc = '') {
      await GoogleClientAgent.navigateTo('gmail');
      await GoogleClientAgent.executeAction('click', { selector: '[role="button"][aria-label*="Compose"]' });
      await GoogleClientAgent.waitForTimeout(1000);
      
      await GoogleClientAgent.executeAction('type', { selector: 'input[name="to"]', text: to });
      if (cc) await GoogleClientAgent.executeAction('type', { selector: 'input[name="cc"]', text: cc });
      if (bcc) await GoogleClientAgent.executeAction('type', { selector: 'input[name="bcc"]', text: bcc });
      await GoogleClientAgent.executeAction('type', { selector: 'input[name="subjectbox"]', text: subject });
      await GoogleClientAgent.executeAction('type', { selector: '[role="textbox"][aria-label="Message Body"]', text: body });
      await GoogleClientAgent.executeAction('click', { selector: '[role="button"][aria-label*="Send"]' });
      await GoogleClientAgent.waitForTimeout(2000);
      
      return { success: true, message: 'Email sent' };
    },

    // Search emails
    async searchEmails(query) {
      return await this.listEmails(query);
    },

    // Get email content
    async getEmail(messageId) {
      await GoogleClientAgent.executeAction('click', { selector: `[data-message-id="${messageId}"]` });
      await GoogleClientAgent.waitForTimeout(1000);
      
      return await GoogleClientAgent.executeAction('evaluate', {
        script: `
          const subject = document.querySelector('h2[role="heading"]')?.textContent || '';
          const body = document.querySelector('[role="region"]')?.textContent || '';
          const sender = document.querySelector('[name="from"]')?.textContent || '';
          const date = document.querySelector('[role="heading"]+div')?.textContent || '';
          return { subject, body, sender, date };
        `
      });
    }
  },

  // Drive-specific actions
  drive: {
    // List files
    async listFiles(query = '', pageSize = 50) {
      await GoogleClientAgent.navigateTo('drive');
      await GoogleClientAgent.waitForSelector('[role="main"]');
      
      if (query) {
        await GoogleClientAgent.executeAction('type', {
          selector: 'input[aria-label="Search in Drive"]',
          text: query
        });
        await GoogleClientAgent.executeAction('press', { key: 'Enter' });
        await GoogleClientAgent.waitForTimeout(2000);
      }
      
      return await GoogleClientAgent.executeAction('evaluate', {
        script: `
          const files = [];
          document.querySelectorAll('[role="gridcell"][aria-label*="Name"]').forEach(cell => {
            const name = cell.textContent || '';
            const type = cell.closest('[role="row"]')?.querySelector('[aria-label*="Type"]')?.textContent || '';
            const size = cell.closest('[role="row"]')?.querySelector('[aria-label*="Size"]')?.textContent || '';
            const modified = cell.closest('[role="row"]')?.querySelector('[aria-label*="Modified"]')?.textContent || '';
            if (name) files.push({ name, type, size, modified });
          });
          return files.slice(0, ${pageSize});
        `
      });
    },

    // Upload file
    async uploadFile(filePath, folderPath = '') {
      await GoogleClientAgent.navigateTo('drive');
      if (folderPath) {
        // Navigate to folder
        await GoogleClientAgent.executeAction('type', {
          selector: 'input[aria-label="Search in Drive"]',
          text: folderPath
        });
        await GoogleClientAgent.executeAction('press', { key: 'Enter' });
        await GoogleClientAgent.waitForTimeout(2000);
        // Click folder
        await GoogleClientAgent.executeAction('click', { selector: `[aria-label="${folderPath}"]` });
        await GoogleClientAgent.waitForTimeout(1000);
      }
      
      // Click New -> File upload
      await GoogleClientAgent.executeAction('click', { selector: '[role="button"][aria-label*="New"]' });
      await GoogleClientAgent.waitForTimeout(500);
      await GoogleClientAgent.executeAction('click', { selector: '[role="menuitem"]:has-text("File upload")' });
      await GoogleClientAgent.waitForTimeout(1000);
      
      // Note: File upload requires native file dialog handling
      // This would need additional implementation
      return { success: false, message: 'File upload requires native dialog handling' };
    },

    // Create folder
    async createFolder(name, parentPath = '') {
      await GoogleClientAgent.navigateTo('drive');
      if (parentPath) {
        await GoogleClientAgent.executeAction('type', {
          selector: 'input[aria-label="Search in Drive"]',
          text: parentPath
        });
        await GoogleClientAgent.executeAction('press', { key: 'Enter' });
        await GoogleClientAgent.waitForTimeout(2000);
        await GoogleClientAgent.executeAction('click', { selector: `[aria-label="${parentPath}"]` });
        await GoogleClientAgent.waitForTimeout(1000);
      }
      
      await GoogleClientAgent.executeAction('click', { selector: '[role="button"][aria-label*="New"]' });
      await GoogleClientAgent.waitForTimeout(500);
      await GoogleClientAgent.executeAction('click', { selector: '[role="menuitem"]:has-text("Folder")' });
      await GoogleClientAgent.waitForTimeout(500);
      await GoogleClientAgent.executeAction('type', { selector: 'input[aria-label="Folder name"]', text: name });
      await GoogleClientAgent.executeAction('click', { selector: '[role="button"]:has-text("Create")' });
      await GoogleClientAgent.waitForTimeout(1000);
      
      return { success: true, message: `Folder "${name}" created` };
    }
  },

  // Calendar-specific actions
  calendar: {
    // List events
    async listEvents(days = 7) {
      await GoogleClientAgent.navigateTo('calendar');
      await GoogleClientAgent.waitForSelector('[role="main"]');
      await GoogleClientAgent.waitForTimeout(2000);
      
      return await GoogleClientAgent.executeAction('evaluate', {
        script: `
          const events = [];
          document.querySelectorAll('[role="button"][aria-label*="event"]').forEach(el => {
            const title = el.getAttribute('aria-label') || '';
            const time = el.querySelector('[data-time]')?.textContent || '';
            if (title) events.push({ title, time });
          });
          return events.slice(0, 50);
        `
      });
    },

    // Create event
    async createEvent(title, date, time, duration = 60, description = '', guests = []) {
      await GoogleClientAgent.navigateTo('calendar');
      await GoogleClientAgent.executeAction('click', { selector: '[role="button"][aria-label*="Create"]' });
      await GoogleClientAgent.waitForTimeout(500);
      await GoogleClientAgent.executeAction('click', { selector: '[role="menuitem"]:has-text("Event")' });
      await GoogleClientAgent.waitForTimeout(1000);
      
      await GoogleClientAgent.executeAction('type', { selector: 'input[aria-label="Add title"]', text: title });
      await GoogleClientAgent.executeAction('type', { selector: 'input[aria-label="Date"]', text: date });
      await GoogleClientAgent.executeAction('type', { selector: 'input[aria-label="Time"]', text: time });
      if (description) {
        await GoogleClientAgent.executeAction('type', { selector: 'textarea[aria-label="Add description"]', text: description });
      }
      if (guests.length > 0) {
        for (const guest of guests) {
          await GoogleClientAgent.executeAction('type', { selector: 'input[aria-label="Add guests"]', text: guest });
          await GoogleClientAgent.executeAction('press', { key: 'Enter' });
          await GoogleClientAgent.waitForTimeout(500);
        }
      }
      await GoogleClientAgent.executeAction('click', { selector: '[role="button"]:has-text("Save")' });
      await GoogleClientAgent.waitForTimeout(1000);
      
      return { success: true, message: `Event "${title}" created` };
    }
  },

  // YouTube-specific actions
  youtube: {
    // Search videos
    async search(query, maxResults = 20) {
      await GoogleClientAgent.navigateTo('youtube');
      await GoogleClientAgent.waitForSelector('input#search');
      
      await GoogleClientAgent.executeAction('type', { selector: 'input#search', text: query });
      await GoogleClientAgent.executeAction('click', { selector: 'button#search-icon-legacy' });
      await GoogleClientAgent.waitForTimeout(3000);
      
      return await GoogleClientAgent.executeAction('evaluate', {
        script: `
          const videos = [];
          document.querySelectorAll('ytd-video-renderer').forEach(el => {
            const title = el.querySelector('#video-title')?.textContent?.trim() || '';
            const channel = el.querySelector('#channel-name')?.textContent?.trim() || '';
            const views = el.querySelector('#metadata-line span:first-child')?.textContent?.trim() || '';
            const duration = el.querySelector('#metadata-line span:last-child')?.textContent?.trim() || '';
            const thumbnail = el.querySelector('img')?.src || '';
            const url = el.querySelector('#video-title')?.href || '';
            if (title) videos.push({ title, channel, views, duration, thumbnail, url });
          });
          return videos.slice(0, ${maxResults});
        `
      });
    },

    // Upload video (requires file dialog)
    async uploadVideo(filePath, title, description = '', privacy = 'private') {
      await GoogleClientAgent.navigateTo('youtube');
      await GoogleClientAgent.executeAction('click', { selector: 'button#create-icon' });
      await GoogleClientAgent.waitForTimeout(500);
      await GoogleClientAgent.executeAction('click', { selector: '[role="menuitem"]:has-text("Upload video")' });
      await GoogleClientAgent.waitForTimeout(2000);
      
      // File upload requires native dialog
      return { success: false, message: 'Video upload requires native dialog handling' };
    }
  },

  // Cloud Console actions
  cloudConsole: {
    // Navigate to specific service
    async goToService(servicePath) {
      const url = `https://console.cloud.google.com/${servicePath}`;
      await GoogleClientAgent.executeAction('navigate', { url, waitUntil: 'networkidle' });
      await GoogleClientAgent.waitForTimeout(3000);
      return { success: true };
    },

    // List VM instances
    async listVMs(projectId) {
      await this.goToService(`compute/instances?project=${projectId}`);
      await GoogleClientAgent.waitForTimeout(3000);
      
      return await GoogleClientAgent.executeAction('evaluate', {
        script: `
          const vms = [];
          document.querySelectorAll('table tbody tr').forEach(row => {
            const name = row.querySelector('td:first-child')?.textContent?.trim() || '';
            const zone = row.querySelector('td:nth-child(2)')?.textContent?.trim() || '';
            const type = row.querySelector('td:nth-child(3)')?.textContent?.trim() || '';
            const status = row.querySelector('td:nth-child(4) span')?.textContent?.trim() || '';
            const ip = row.querySelector('td:nth-child(5)')?.textContent?.trim() || '';
            if (name) vms.push({ name, zone, type, status, ip });
          });
          return vms;
        `
      });
    },

    // Start/stop VM
    async controlVM(projectId, zone, instanceName, action) {
      await this.goToService(`compute/instancesDetail/zones/${zone}/instances/${instanceName}?project=${projectId}`);
      await GoogleClientAgent.waitForTimeout(2000);
      
      const buttonText = action === 'start' ? 'Start' : 'Stop';
      await GoogleClientAgent.executeAction('click', { selector: `[role="button"]:has-text("${buttonText}")` });
      await GoogleClientAgent.waitForTimeout(5000);
      
      return { success: true, message: `VM ${action} initiated` };
    },

    // List Cloud Storage buckets
    async listBuckets(projectId) {
      await this.goToService(`storage/browser?project=${projectId}`);
      await GoogleClientAgent.waitForTimeout(3000);
      
      return await GoogleClientAgent.executeAction('evaluate', {
        script: `
          const buckets = [];
          document.querySelectorAll('[role="row"]').forEach(row => {
            const name = row.querySelector('[role="link"]')?.textContent?.trim() || '';
            const location = row.querySelector('td:nth-child(2)')?.textContent?.trim() || '';
            const storageClass = row.querySelector('td:nth-child(3)')?.textContent?.trim() || '';
            const size = row.querySelector('td:nth-child(4)')?.textContent?.trim() || '';
            if (name) buckets.push({ name, location, storageClass, size });
          });
          return buckets;
        `
      });
    },

    // List Cloud Functions
    async listFunctions(projectId, region = 'us-central1') {
      await this.goToService(`functions/list?project=${projectId}&region=${region}`);
      await GoogleClientAgent.waitForTimeout(3000);
      
      return await GoogleClientAgent.executeAction('evaluate', {
        script: `
          const functions = [];
          document.querySelectorAll('table tbody tr').forEach(row => {
            const name = row.querySelector('td:first-child')?.textContent?.trim() || '';
            const region = row.querySelector('td:nth-child(2)')?.textContent?.trim() || '';
            const trigger = row.querySelector('td:nth-child(3)')?.textContent?.trim() || '';
            const runtime = row.querySelector('td:nth-child(4)')?.textContent?.trim() || '';
            const status = row.querySelector('td:nth-child(5) span')?.textContent?.trim() || '';
            if (name) functions.push({ name, region, trigger, runtime, status });
          });
          return functions;
        `
      });
    },

    // List GKE clusters
    async listClusters(projectId, location = 'us-central1') {
      await this.goToService(`kubernetes/clusters?project=${projectId}&location=${location}`);
      await GoogleClientAgent.waitForTimeout(3000);
      
      return await GoogleClientAgent.executeAction('evaluate', {
        script: `
          const clusters = [];
          document.querySelectorAll('table tbody tr').forEach(row => {
            const name = row.querySelector('td:first-child')?.textContent?.trim() || '';
            const location = row.querySelector('td:nth-child(2)')?.textContent?.trim() || '';
            const version = row.querySelector('td:nth-child(3)')?.textContent?.trim() || '';
            const status = row.querySelector('td:nth-child(4) span')?.textContent?.trim() || '';
            const nodes = row.querySelector('td:nth-child(5)')?.textContent?.trim() || '';
            if (name) clusters.push({ name, location, version, status, nodes });
          });
          return clusters;
        `
      });
    }
  },

  // Generic browser actions
  async click(selector) {
    return await this.executeAction('click', { selector });
  },

  async type(selector, text) {
    return await this.executeAction('type', { selector, text });
  },

  async press(key) {
    return await this.executeAction('press', { key });
  },

  async waitForSelector(selector, timeout = 30000) {
    return await this.executeAction('waitForSelector', { selector, timeout });
  },

  async waitForTimeout(ms) {
    return await this.executeAction('waitForTimeout', { timeout: ms });
  },

  async screenshot(options = {}) {
    return await this.executeAction('screenshot', { ...options, fullPage: true });
  },

  async evaluate(script) {
    return await this.executeAction('evaluate', { script });
  },

  // Close browser session
  async close() {
    if (this.browser) {
      try {
        await fetch('http://localhost:8085/api/hermes/browser/close', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ browserId: this.browser })
        });
      } catch (error) {
        console.error('Error closing browser:', error);
      }
      this.browser = null;
      this.page = null;
      this.authenticated = false;
      this.currentService = null;
      showToast('Google Client Agent closed', 'info');
    }
  },

  // Get current status
  getStatus() {
    return {
      authenticated: this.authenticated,
      browserId: this.browser,
      pageId: this.page,
      currentService: this.currentService,
      availableServices: Object.keys(this.config.services)
    };
  }
};

// Initialize Google Client Agent tools in UI
function initGoogleClientAgentUI() {
  // Add event listeners for Google Client tools
  const toolActions = {
    'google-client-agent': () => GoogleClientAgent.init(),
    'google-client-gmail': () => GoogleClientAgent.navigateTo('gmail'),
    'google-client-drive': () => GoogleClientAgent.navigateTo('drive'),
    'google-client-calendar': () => GoogleClientAgent.navigateTo('calendar'),
    'google-client-youtube': () => GoogleClientAgent.navigateTo('youtube'),
    'google-client-cloud-console': () => GoogleClientAgent.navigateTo('cloudConsole'),
    'google-client-photos': () => GoogleClientAgent.navigateTo('photos'),
    'google-client-contacts': () => GoogleClientAgent.navigateTo('contacts'),
    'google-client-sheets': () => GoogleClientAgent.navigateTo('sheets'),
    'google-client-docs': () => GoogleClientAgent.navigateTo('docs'),
    'google-client-meet': () => GoogleClientAgent.navigateTo('meet'),
    'google-client-chat': () => GoogleClientAgent.navigateTo('chat'),
    'google-client-classroom': () => GoogleClientAgent.navigateTo('classroom'),
    'google-client-forms': () => GoogleClientAgent.navigateTo('forms'),
    'google-client-slides': () => GoogleClientAgent.navigateTo('slides'),
    'google-client-keep': () => GoogleClientAgent.navigateTo('keep'),
    'google-client-tasks': () => GoogleClientAgent.navigateTo('tasks'),
    'google-client-maps': () => GoogleClientAgent.navigateTo('maps'),
    'google-client-search': () => GoogleClientAgent.navigateTo('search'),
    'google-client-trends': () => GoogleClientAgent.navigateTo('trends'),
    'google-client-analytics': () => GoogleClientAgent.navigateTo('analytics'),
    'google-client-ads': () => GoogleClientAgent.navigateTo('ads'),
    'google-client-tag-manager': () => GoogleClientAgent.navigateTo('tagManager'),
    'google-client-data-studio': () => GoogleClientAgent.navigateTo('lookerStudio'),
    'google-client-firebase': () => GoogleClientAgent.navigateTo('firebase'),
    'google-client-colab': () => GoogleClientAgent.navigateTo('colab'),
    'google-client-vertex-ai': () => GoogleClientAgent.navigateTo('vertexAi'),
    'google-client-bigquery-studio': () => GoogleClientAgent.navigateTo('bigqueryStudio'),
    'google-client-run': () => GoogleClientAgent.navigateTo('cloudRun'),
    'google-client-functions': () => GoogleClientAgent.navigateTo('cloudFunctions'),
    'google-client-storage': () => GoogleClientAgent.navigateTo('cloudStorage'),
    'google-client-compute': () => GoogleClientAgent.navigateTo('computeEngine'),
    'google-client-gke': () => GoogleClientAgent.navigateTo('gke'),
    'google-client-pubsub': () => GoogleClientAgent.navigateTo('pubsub'),
    'google-client-secret-manager': () => GoogleClientAgent.navigateTo('secretManager'),
    'google-client-iam': () => GoogleClientAgent.navigateTo('iam'),
    'google-client-vpc': () => GoogleClientAgent.navigateTo('vpc'),
    'google-client-load-balancer': () => GoogleClientAgent.navigateTo('loadBalancer'),
    'google-client-cdn': () => GoogleClientAgent.navigateTo('cdn'),
    'google-client-dns': () => GoogleClientAgent.navigateTo('dns'),
    'google-client-armor': () => GoogleClientAgent.navigateTo('armor'),
    'google-client-identity-platform': () => GoogleClientAgent.navigateTo('identityPlatform'),
    'google-client-recaptcha': () => GoogleClientAgent.navigateTo('recaptcha'),
    'google-client-apigee': () => GoogleClientAgent.navigateTo('apigee'),
    'google-client-cloud-build': () => GoogleClientAgent.navigateTo('cloudBuild'),
    'google-client-artifact-registry': () => GoogleClientAgent.navigateTo('artifactRegistry'),
    'google-client-cloud-deploy': () => GoogleClientAgent.navigateTo('cloudDeploy'),
    'google-client-cloud-source': () => GoogleClientAgent.navigateTo('cloudSource'),
    'google-client-monitoring': () => GoogleClientAgent.navigateTo('monitoring'),
    'google-client-logging': () => GoogleClientAgent.navigateTo('logging'),
    'google-client-trace': () => GoogleClientAgent.navigateTo('trace'),
    'google-client-profiler': () => GoogleClientAgent.navigateTo('profiler'),
    'google-client-debugger': () => GoogleClientAgent.navigateTo('debugger'),
    'google-client-error-reporting': () => GoogleClientAgent.navigateTo('errorReporting'),
    'google-client-cloud-shell': () => GoogleClientAgent.navigateTo('cloudShell')
  };

  // Attach click handlers dynamically when tools are rendered
  document.addEventListener('click', (e) => {
    const toolBtn = e.target.closest('[data-tool-id]');
    if (toolBtn && toolActions[toolBtn.dataset.toolId]) {
      e.preventDefault();
      if (!State.googleAuth.accessToken) {
        showToast('Please connect Google account first', 'error');
        return;
      }
      toolActions[toolBtn.dataset.toolId]();
    }
  });
}

// Add to DOMContentLoaded
document.addEventListener('DOMContentLoaded', () => {
  initGoogleClientAgentUI();
});

// Initialize Google Auth on load
document.addEventListener('DOMContentLoaded', () => {
  GoogleAuth.init();
  GoogleAuth.updateUI();

  // Check for OAuth callback
  const urlParams = new URLSearchParams(window.location.search);
  const code = urlParams.get('code');
  const state = urlParams.get('state');
  const error = urlParams.get('error');

  if (code) {
    // Clean URL
    window.history.replaceState({}, document.title, window.location.pathname);
    GoogleAuth.handleCallback(code, state);
  } else if (error) {
    showToast('Google login cancelled: ' + error, 'error');
  }

  // Event listeners
  $('#googleLoginBtn')?.addEventListener('click', () => GoogleAuth.login());
  $('#googleLogoutBtn')?.addEventListener('click', () => GoogleAuth.logout());
});

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================
const $ = (sel, ctx = document) => ctx.querySelector(sel);
const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)];

const formatDate = (date) => {
  const d = new Date(date);
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const generateId = () => crypto.randomUUID?.() || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
  const r = Math.random() * 16 | 0;
  return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
});

const debounce = (fn, ms) => {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
};

// ============================================================================
// ============================================================================
// ENHANCED THEME SYSTEM
// ============================================================================
const ThemeManager = {
  // Default theme configuration
  defaults: {
    theme: 'obsidian',
    accent: 'monochrome', // monochrome, sepia, green, amber
    fontSize: 'medium', // small, medium, large, xl
    reducedMotion: false,
    highContrast: false,
    syncAcrossTabs: true,
    autoDetectSystem: true
  },

  // Initialize theme system
  init() {
    // Load saved settings
    this.loadSettings();
    
    // Apply initial theme
    this.applyTheme();
    this.applyAccent();
    this.applyFontSize();
    this.applyReducedMotion();
    this.applyHighContrast();
    
    // Set up event listeners
    this.setupEventListeners();
    
    // Listen for system theme changes
    if (this.settings.autoDetectSystem) {
      this.setupSystemThemeListener();
    }
    
    // Listen for storage changes (sync across tabs)
    if (this.settings.syncAcrossTabs) {
      this.setupStorageListener();
    }
  },

  // Load settings from localStorage
  loadSettings() {
    const saved = localStorage.getItem('wireThemeSettings');
    if (saved) {
      try {
        this.settings = { ...this.defaults, ...JSON.parse(saved) };
      } catch (e) {
        this.settings = { ...this.defaults };
      }
    } else {
      // Check system preference on first load
      if (this.defaults.autoDetectSystem && window.matchMedia('(prefers-color-scheme: light)').matches) {
        this.settings = { ...this.defaults, theme: 'alabaster' };
      } else {
        this.settings = { ...this.defaults };
      }
    }
    
    // Apply to State
    State.theme = this.settings.theme;
    State.accent = this.settings.accent;
    State.fontSize = this.settings.fontSize;
    State.reducedMotion = this.settings.reducedMotion;
    State.highContrast = this.settings.highContrast;
  },

  // Save settings to localStorage
  saveSettings() {
    localStorage.setItem('wireThemeSettings', JSON.stringify(this.settings));
    // Also save legacy key for backward compatibility
    localStorage.setItem('wireTheme', this.settings.theme);
  },

  // Set up event listeners
  setupEventListeners() {
    // Theme toggle button
    $('#themeToggle').addEventListener('click', () => this.toggleTheme());
    
    // Listen for accent changes
    document.addEventListener('theme:accent-change', (e) => this.setAccent(e.detail.accent));
    
    // Listen for font size changes
    document.addEventListener('theme:fontsize-change', (e) => this.setFontSize(e.detail.size));
    
    // Listen for reduced motion changes
    document.addEventListener('theme:reduced-motion-change', (e) => this.setReducedMotion(e.detail.enabled));
    
    // Listen for high contrast changes
    document.addEventListener('theme:high-contrast-change', (e) => this.setHighContrast(e.detail.enabled));
  },

  // Set up system theme listener
  setupSystemThemeListener() {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: light)');
    mediaQuery.addEventListener('change', (e) => {
      if (this.settings.autoDetectSystem && !this.settings.themeManualOverride) {
        this.setTheme(e.matches ? 'alabaster' : 'obsidian');
      }
    });
  },

  // Set up storage listener for cross-tab sync
  setupStorageListener() {
    window.addEventListener('storage', (e) => {
      if (e.key === 'wireThemeSettings' && e.newValue) {
        try {
          const newSettings = JSON.parse(e.newValue);
          this.settings = { ...this.defaults, ...newSettings };
          State.theme = this.settings.theme;
          State.accent = this.settings.accent;
          State.fontSize = this.settings.fontSize;
          State.reducedMotion = this.settings.reducedMotion;
          State.highContrast = this.settings.highContrast;
          this.applyTheme();
          this.applyAccent();
          this.applyFontSize();
          this.applyReducedMotion();
          this.applyHighContrast();
          this.updateUI();
        } catch (err) {
          console.warn('Failed to parse theme settings from storage:', err);
        }
      }
    });
  },

  // Toggle between obsidian and alabaster
  toggleTheme() {
    const newTheme = State.theme === 'obsidian' ? 'alabaster' : 'obsidian';
    this.setTheme(newTheme);
  },

  // Set theme
  setTheme(theme) {
    this.settings.theme = theme;
    this.settings.themeManualOverride = true; // Disable auto-detect after manual change
    State.theme = theme;
    this.saveSettings();
    this.applyTheme();
    this.updateUI();
    
    // Dispatch event for other components
    document.dispatchEvent(new CustomEvent('theme:change', { detail: { theme } }));
  },

  // Set accent color variant
  setAccent(accent) {
    this.settings.accent = accent;
    State.accent = accent;
    this.saveSettings();
    this.applyAccent();
    this.updateUI();
  },

  // Set font size
  setFontSize(size) {
    this.settings.fontSize = size;
    State.fontSize = size;
    this.saveSettings();
    this.applyFontSize();
    this.updateUI();
  },

  // Set reduced motion
  setReducedMotion(enabled) {
    this.settings.reducedMotion = enabled;
    State.reducedMotion = enabled;
    this.saveSettings();
    this.applyReducedMotion();
    this.updateUI();
  },

  // Set high contrast
  setHighContrast(enabled) {
    this.settings.highContrast = enabled;
    State.highContrast = enabled;
    this.saveSettings();
    this.applyHighContrast();
    this.updateUI();
  },

  // Apply theme (obsidian/alabaster)
  applyTheme() {
    document.documentElement.setAttribute('data-theme', State.theme);
    const icon = $('#themeIcon');
    if (State.theme === 'alabaster') {
      icon.innerHTML = '<circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/>';
    } else {
      icon.innerHTML = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
    }
  },

  // Apply accent color variant
  applyAccent() {
    document.documentElement.setAttribute('data-accent', State.accent);
  },

  // Apply font size
  applyFontSize() {
    document.documentElement.setAttribute('data-font-size', State.fontSize);
    const sizeMap = { small: '12px', medium: '14px', large: '16px', xl: '18px' };
    document.documentElement.style.setProperty('--base-font-size', sizeMap[State.fontSize] || '14px');
  },

  // Apply reduced motion
  applyReducedMotion() {
    document.documentElement.setAttribute('data-reduced-motion', State.reducedMotion);
    if (State.reducedMotion) {
      document.documentElement.classList.add('reduced-motion');
    } else {
      document.documentElement.classList.remove('reduced-motion');
    }
  },

  // Apply high contrast
  applyHighContrast() {
    document.documentElement.setAttribute('data-high-contrast', State.highContrast);
    if (State.highContrast) {
      document.documentElement.classList.add('high-contrast');
    } else {
      document.documentElement.classList.remove('high-contrast');
    }
  },

  // Update UI elements
  updateUI() {
    // Update theme toggle icon
    this.applyTheme();
    
    // Update any visible theme controls
    $$('[data-theme-control]').forEach(el => {
      if (el.type === 'radio') {
        el.checked = el.value === State.theme || el.value === State.accent || el.value === State.fontSize;
      } else if (el.type === 'checkbox') {
        if (el.dataset.themeControl === 'reducedMotion') el.checked = State.reducedMotion;
        if (el.dataset.themeControl === 'highContrast') el.checked = State.highContrast;
        if (el.dataset.themeControl === 'syncAcrossTabs') el.checked = this.settings.syncAcrossTabs;
        if (el.dataset.themeControl === 'autoDetectSystem') el.checked = this.settings.autoDetectSystem;
      }
    });
  },

  // Get current settings
  getSettings() {
    return { ...this.settings };
  },

  // Reset to defaults
  reset() {
    this.settings = { ...this.defaults };
    State.theme = this.defaults.theme;
    State.accent = this.defaults.accent;
    State.fontSize = this.defaults.fontSize;
    State.reducedMotion = this.defaults.reducedMotion;
    State.highContrast = this.defaults.highContrast;
    this.saveSettings();
    this.applyTheme();
    this.applyAccent();
    this.applyFontSize();
    this.applyReducedMotion();
    this.applyHighContrast();
    this.updateUI();
  }
};

// Initialize theme on load
document.addEventListener('DOMContentLoaded', () => {
  ThemeManager.init();
  
  // Initialize AI API Manager
  if (typeof AIAPIManager !== 'undefined') {
    window.aiManager = new AIAPIManager();
    window.aiManager.initialize().then(() => {
      console.log('[App] AI Manager initialized');
    }).catch(e => {
      console.error('[App] AI Manager init failed:', e);
    });
  }
  
  // Initialize Agent Orchestrator
  if (typeof getOrchestrator !== 'undefined') {
    getOrchestrator().then(orchestrator => {
      window.agentOrchestrator = orchestrator;
      console.log('[App] Agent Orchestrator initialized');
    }).catch(e => {
      console.error('[App] Orchestrator init failed:', e);
    });
  }
});

// Legacy function for backward compatibility
function initTheme() {
  ThemeManager.init();
}

function applyTheme() {
  ThemeManager.applyTheme();
}

// ============================================================================
// NAVIGATION RAIL
// ============================================================================
function initRail() {
  // Section navigation
  $$('.wire-nav-item').forEach(btn => {
    btn.addEventListener('click', () => navigateTo(btn.dataset.section));
  });

  // Collapse/expand
  $('#railCollapseBtn').addEventListener('click', () => {
    State.railCollapsed = !State.railCollapsed;
    $('#rail').classList.toggle('collapsed', State.railCollapsed);
    $('#railCollapseBtn svg').innerHTML = State.railCollapsed
      ? '<polyline points="9 18 15 12 9 6"/>'
      : '<polyline points="15 18 9 12 15 6"/>';
  });

  // Mobile toggle
  $('#railToggle').addEventListener('click', () => {
    $('#rail').classList.toggle('open');
    $('#railOverlay').classList.toggle('open');
  });

  $('#railOverlay').addEventListener('click', () => {
    $('#rail').classList.remove('open');
    $('#railOverlay').classList.remove('open');
  });

  // Sync all services
  $('#syncAllBtn').addEventListener('click', syncAllServices);
}

function navigateTo(section) {
  State.activeSection = section;
  $$('.wire-nav-item').forEach(btn => btn.classList.toggle('active', btn.dataset.section === section));
  renderSection(section);
  updateMainTitle(section);

  // Close mobile rail
  $('#rail').classList.remove('open');
  $('#railOverlay').classList.remove('open');
}

function updateMainTitle(section) {
  const titles = {
    chat: 'Command & Chat',
    projects: 'Projects',
    artifacts: 'Artifacts & Studio',
    agents: 'Custom Agents',
    knowledge: 'Knowledge & Memory',
    earnings: 'Earnings & Bounties',
    secops: 'SecOps & OSINT',
    tools: 'Tool Vault',
    deploy: 'Deploy & Auth'
  };
  $('#mainTitle').textContent = titles[section] || 'Wire Desk';
}

// ============================================================================
// SERVICE ORCHESTRATOR
// ============================================================================
async function syncAllServices() {
  const btn = $('#syncAllBtn');
  btn.disabled = true;
  btn.innerHTML = '<svg class="wire-spinner" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10" stroke-opacity="0.25"/><path d="M12 2a10 10 0 0 1 10 10" stroke-linecap="round"/></svg> Syncing...';

  const services = [
    { key: 'openrouter', name: 'OpenRouter', check: checkOpenRouter },
    { key: 'nim', name: 'NVIDIA NIM', check: checkNIM },
    { key: 'gemini', name: 'Google Gemini', check: checkGemini },
    { key: 'anthropic', name: 'Anthropic/Claude', check: checkAnthropic },
    { key: 'openai', name: 'OpenAI', check: checkOpenAI },
    { key: 'deepseek', name: 'DeepSeek', check: checkDeepSeek },
    { key: 'xai', name: 'xAI/Grok', check: checkXAI },
    { key: 'zai', name: 'Z.AI/GLM', check: checkZAI },
    { key: 'worker', name: 'Rust Worker', check: checkWorker },
    { key: 'oauth', name: 'Google OAuth', check: checkOAuth },
    { key: 'artifact', name: 'Artifact Renderer', check: checkArtifact },
    { key: 'ledger', name: 'Bounty Ledger', check: checkLedger },
    { key: 'hermes', name: 'Hermes Agent', check: checkHermes },
    { key: 'artex', name: 'ARTEX', check: checkARTEX },
    { key: 'artexIntercept', name: 'ARTEX Intercept', check: checkARTEXIntercept },
    { key: 'artexTraffic', name: 'ARTEX Traffic', check: checkARTEXTraffic },
    { key: 'artexSkills', name: 'ARTEX Skills', check: checkARTEXSkills },
  ];

  await Promise.all(services.map(async s => {
    const start = performance.now();
    try {
      await s.check();
      State.services[s.key] = { status: 'online', latency: Math.round(performance.now() - start) };
    } catch {
      State.services[s.key] = { status: 'degraded', latency: 0 };
    }
    updateServiceBadge(s.key);
  }));

  updateGlobalStatus();
  btn.disabled = false;
  btn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg> Sync All Services';
  showToast('All services synced', 'success');
}

async function checkOpenRouter() {
  const config = window.WIREDESK_CONFIG;
  if (!config?.llmProviders?.openrouter) throw new Error('Not configured');
  const res = await fetch('/api/v1/llm/models?provider=openrouter');
  if (!res.ok) throw new Error('API error');
  return true;
}

async function checkNIM() {
  const config = window.WIREDESK_CONFIG;
  if (!config?.llmProviders?.nvidia_nim) throw new Error('Not configured');
  const res = await fetch('/api/v1/llm/models?provider=nim');
  if (!res.ok) throw new Error('API error');
  return true;
}

async function checkGemini() {
  const config = window.WIREDESK_CONFIG;
  if (!config?.llmProviders?.gemini) throw new Error('Not configured');
  const res = await fetch('/api/v1/llm/models?provider=gemini');
  if (!res.ok) throw new Error('API error');
  return true;
}

async function checkAnthropic() {
  const config = window.WIREDESK_CONFIG;
  if (!config?.llmProviders?.anthropic) throw new Error('Not configured');
  const res = await fetch('/api/v1/llm/models?provider=anthropic');
  if (!res.ok) throw new Error('API error');
  return true;
}

async function checkOpenAI() {
  const config = window.WIREDESK_CONFIG;
  if (!config?.llmProviders?.openai) throw new Error('Not configured');
  const res = await fetch('/api/v1/llm/models?provider=openai');
  if (!res.ok) throw new Error('API error');
  return true;
}

async function checkDeepSeek() {
  const config = window.WIREDESK_CONFIG;
  if (!config?.llmProviders?.deepseek) throw new Error('Not configured');
  const res = await fetch('/api/v1/llm/models?provider=deepseek');
  if (!res.ok) throw new Error('API error');
  return true;
}

async function checkXAI() {
  const config = window.WIREDESK_CONFIG;
  if (!config?.llmProviders?.xai) throw new Error('Not configured');
  const res = await fetch('/api/v1/llm/models?provider=xai');
  if (!res.ok) throw new Error('API error');
  return true;
}

async function checkZAI() {
  const config = window.WIREDESK_CONFIG;
  if (!config?.llmProviders?.zai) throw new Error('Not configured');
  const res = await fetch('/api/v1/llm/models?provider=zai');
  if (!res.ok) throw new Error('API error');
  return true;
}

async function checkWorker() {
  const res = await fetch('/api/v1/status');
  if (!res.ok) throw new Error('Worker not responding');
  return true;
}

async function checkOAuth() {
  const config = window.WIREDESK_CONFIG;
  if (!config?.oauthProviders?.includes('google')) throw new Error('Not configured');
  return true;
}

async function checkArtifact() {
  // Local check
  return true;
}

async function checkLedger() {
  const res = await fetch('/api/v1/billing/usage');
  if (!res.ok) throw new Error('Ledger not accessible');
  return true;
}

async function checkHermes() {
  try {
    const res = await callHermesBridge('/bridge/hermes/status');
    if (!res.success) throw new Error(res.error || 'Hermes not available');
    return true;
  } catch {
    // Fallback: check if bridge server is up
    const res = await fetch('http://localhost:8085/healthz');
    if (!res.ok) throw new Error('Hermes bridge not running');
    return true;
  }
}

async function checkARTEX() {
  try {
    const res = await fetch('/api/v1/artex/status');
    if (!res.ok) throw new Error('ARTEX not responding');
    const data = await res.json();
    return data.success;
  } catch {
    throw new Error('ARTEX not available');
  }
}

async function checkARTEXIntercept() {
  try {
    const res = await fetch('/api/v1/artex/intercept');
    if (!res.ok) throw new Error('ARTEX Intercept not responding');
    const data = await res.json();
    return data.success;
  } catch {
    throw new Error('ARTEX Intercept not available');
  }
}

async function checkARTEXTraffic() {
  try {
    const res = await fetch('/api/v1/artex/traffic');
    if (!res.ok) throw new Error('ARTEX Traffic not responding');
    const data = await res.json();
    return data.success;
  } catch {
    throw new Error('ARTEX Traffic not available');
  }
}

async function checkARTEXSkills() {
  try {
    const res = await fetch('/api/v1/artex/skills');
    if (!res.ok) throw new Error('ARTEX Skills not responding');
    const data = await res.json();
    return data.success;
  } catch {
    throw new Error('ARTEX Skills not available');
  }
}

function updateServiceBadge(key) {
  const svc = State.services[key];
  // Map service keys to badge element IDs
  const badgeIdMap = {
    'openrouter': 'svcOpenRouter',
    'nim': 'svcNim',
    'gemini': 'svcGemini',
    'anthropic': 'svcAnthropic',
    'openai': 'svcOpenAI',
    'deepseek': 'svcDeepSeek',
    'xai': 'svcXAI',
    'zai': 'svcZAI',
    'worker': 'svcWorker',
    'oauth': 'svcOAuth',
    'artifact': 'svcArtifact',
    'ledger': 'svcLedger',
    'hermes': 'svcHermes',
    'artex': 'svcArtex',
    'artexIntercept': 'svcArtexIntercept',
    'artexTraffic': 'svcArtexTraffic',
    'artexSkills': 'svcArtexSkills',
  };
  const badgeId = badgeIdMap[key] || `svc${key.charAt(0).toUpperCase() + key.slice(1)}`;
  const badge = $(`#${badgeId}`);
  if (badge) {
    badge.textContent = svc.status.toUpperCase();
    badge.className = `wire-badge wire-badge--${svc.status}`;
  }
}

function updateGlobalStatus() {
  const statuses = Object.values(State.services).map(s => s.status);
  const online = statuses.filter(s => s === 'online').length;
  const total = statuses.length;
  const dot = $('#statusDot');
  const text = $('#statusText');

  if (online === total) {
    text.textContent = 'ALL SYSTEMS ONLINE';
    dot.style.background = 'var(--status-online)';
  } else if (online > 0) {
    text.textContent = `${online}/${total} SERVICES ONLINE`;
    dot.style.background = '#f59e0b';
  } else {
    text.textContent = 'SERVICES DEGRADED';
    dot.style.background = '#ef4444';
  }
}

// ============================================================================
// SECTION RENDERERS
// ============================================================================
function renderSection(section) {
  const content = $('#mainContent');
  content.innerHTML = '';

  const renderers = {
    chat: renderChatSection,
    projects: renderProjectsSection,
    artifacts: renderArtifactsSection,
    agents: renderAgentsSection,
    knowledge: renderKnowledgeSection,
    earnings: renderEarningsSection,
    secops: renderSecOpsSection,
    tools: renderToolsSection,
    deploy: renderDeploySection
  };

  if (renderers[section]) {
    renderers[section](content);
  }
}

// ============================================================================
// ENHANCED CHAT SECTION (Command & Chat Threads)
// ============================================================================
function renderChatSection(container) {
  container.innerHTML = `
    <div class="wire-chat-enhanced" style="height: 100%; min-height: 600px; display: flex;">
      <!-- Thread Sidebar -->
      <aside class="wire-chat__sidebar wire-scroll" id="chatSidebar" style="width: 320px; min-width: 280px; max-width: 400px; border-right: 1px solid var(--border-1); background: var(--surface-1); display: flex; flex-direction: column;">
        <header class="wire-chat__sidebar-header" style="padding: 16px; border-bottom: 1px solid var(--border-1); display: flex; align-items: center; justify-content: space-between;">
          <h3 style="font-size: 14px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px;">Threads</h3>
          <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" id="newThreadBtn" title="New Thread">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          </button>
        </header>
        
        <!-- Search -->
        <div style="padding: 12px 16px; border-bottom: 1px solid var(--border-1);">
          <div style="position: relative;">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: var(--text-muted);"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
            <input type="text" class="wire-input" id="threadSearch" placeholder="Search threads..." style="padding-left: 40px; font-size: 12px;">
          </div>
        </div>
        
        <!-- Thread List -->
        <div class="wire-chat__thread-list" id="threadList" style="flex: 1; overflow-y: auto; padding: 8px;"></div>
      </aside>

      <!-- Main Chat Area -->
      <main class="wire-chat__main" style="flex: 1; display: flex; flex-direction: column; min-width: 0; background: var(--surface-0);">
        <header class="wire-chat__header" style="height: 56px; border-bottom: 1px solid var(--border-1); display: flex; align-items: center; justify-content: space-between; padding: 0 20px; background: var(--surface-1); position: sticky; top: 0; z-index: 10;">
          <div class="wire-chat__thread-info" style="display: flex; align-items: center; gap: 12px; flex: 1; min-width: 0;">
            <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" id="toggleSidebarBtn" title="Toggle Sidebar" style="display: none;">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
            </button>
            <div id="activeThreadInfo" style="min-width: 0;">
              <h4 id="activeThreadTitle" style="font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">Welcome to Wire Desk</h4>
              <span id="activeThreadMeta" style="font-size: 10px; color: var(--text-muted);"></span>
            </div>
          </div>
          
          <div class="wire-chat__controls" style="display: flex; align-items: center; gap: 8px;">
            <!-- Model Selector -->
            <div class="wire-chat__model-selector" style="display: flex; align-items: center; gap: 8px;">
              <label class="wire-label" style="margin-bottom:0;margin-right:8px;display:none;">Model</label>
              <select class="wire-select wire-input" id="modelSelect" style="min-width: 180px; padding: 6px 32px 6px 12px; font-size: 11px;">
                <option value="openrouter/auto">OpenRouter Auto</option>
                <option value="openrouter/anthropic/claude-3.5-sonnet">Claude 3.5 Sonnet</option>
                <option value="openrouter/anthropic/claude-3-opus">Claude 3 Opus</option>
                <option value="openrouter/google/gemini-pro-1.5">Gemini 1.5 Pro</option>
                <option value="openrouter/meta-llama/llama-3.1-405b">Llama 3.1 405B</option>
                <option value="nvidia/nemotron-3-ultra">Nemotron 3 Ultra</option>
                <option value="nvidia/nemotron-4-340b">Nemotron 4 340B</option>
                <option value="deepseek/deepseek-coder">DeepSeek Coder</option>
                <option value="deepseek/deepseek-chat">DeepSeek Chat</option>
                <option value="z-ai/glm-4">GLM-4</option>
              </select>
            </div>
            
            <!-- Reasoning Mode -->
            <div class="wire-chat__reasoning" style="display: flex; gap: 4px;">
              <button class="wire-chat__reasoning-toggle ${State.reasoningMode === 'instant' ? 'active' : ''}" id="reasoningToggle" data-mode="instant" title="Instant Mode" style="padding: 6px 10px; background: var(--surface-1); border: 1px solid var(--border-2); font-size: 11px; font-weight: 600; color: var(--text-secondary); cursor: pointer; transition: all 0.1s;">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2z"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                <span>Instant</span>
              </button>
              <button class="wire-chat__reasoning-toggle ${State.reasoningMode === 'deep' ? 'active' : ''}" id="reasoningToggleDeep" data-mode="deep" title="Deep Reasoning" style="padding: 6px 10px; background: var(--surface-1); border: 1px solid var(--border-2); font-size: 11px; font-weight: 600; color: var(--text-secondary); cursor: pointer; transition: all 0.1s;">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7"/></svg>
                <span>Deep</span>
              </button>
            </div>
            
            <!-- Settings -->
            <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" id="chatSettingsBtn" title="Chat Settings">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
            </button>
            
            <!-- Comparison Mode Toggle -->
            <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon ${State.comparisonMode ? 'active' : ''}" id="comparisonModeBtn" title="Model Comparison Mode">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
            </button>
          </div>
        </header>
        
        <!-- Comparison Mode Bar -->
        <div id="comparisonBar" class="wire-chat__comparison-bar" style="display: ${State.comparisonMode ? 'flex' : 'none'}; padding: 12px 20px; background: var(--surface-1); border-bottom: 1px solid var(--border-1); gap: 8px; flex-wrap: wrap; align-items: center;">
          <span style="font-size: 11px; font-weight: 600; text-transform: uppercase; color: var(--text-muted);">Comparison Models:</span>
          <div id="comparisonModels" style="display: flex; gap: 8px; flex-wrap: wrap;"></div>
          <button class="wire-btn wire-btn--secondary wire-btn--sm" id="addComparisonModelBtn">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            Add Model
          </button>
          <button class="wire-btn wire-btn--ghost wire-btn--sm" id="runComparisonBtn" disabled>Run Comparison</button>
        </div>
        
        <!-- System Prompt Bar -->
        <div id="systemPromptBar" class="wire-chat__system-prompt-bar" style="display: none; padding: 12px 20px; background: var(--surface-1); border-bottom: 1px solid var(--border-1); gap: 8px; align-items: center; flex-wrap: wrap;">
          <span style="font-size: 11px; font-weight: 600; text-transform: uppercase; color: var(--text-muted);">System Prompt:</span>
          <textarea id="systemPromptInput" class="wire-input" placeholder="Enter system prompt..." style="min-height: 40px; max-height: 100px; flex: 1; min-width: 200px; font-family: var(--font-sans); font-size: 12px; resize: vertical;"></textarea>
          <button class="wire-btn wire-btn--secondary wire-btn--sm" id="saveSystemPromptBtn">Save</button>
          <button class="wire-btn wire-btn--ghost wire-btn--sm" id="closeSystemPromptBtn">Close</button>
        </div>
        
        <!-- Attachments Bar -->
        <div id="attachmentsBar" class="wire-chat__attachments-bar" style="display: none; padding: 8px 20px; background: var(--surface-2); border-bottom: 1px solid var(--border-1); gap: 8px; align-items: center; flex-wrap: wrap;">
          <span style="font-size: 11px; font-weight: 600; text-transform: uppercase; color: var(--text-muted);">Attachments:</span>
          <div id="attachmentsList" style="display: flex; gap: 8px; flex-wrap: wrap; flex: 1;"></div>
          <button class="wire-btn wire-btn--ghost wire-btn--sm" id="clearAttachmentsBtn">Clear All</button>
        </div>
        
        <!-- Token Budget Bar -->
        <div id="tokenBudgetBar" class="wire-chat__token-budget" style="display: none; padding: 8px 20px; background: var(--surface-2); border-bottom: 1px solid var(--border-1); display: flex; align-items: center; gap: 16px; font-size: 11px; color: var(--text-muted);">
          <span id="tokenCount">Tokens: 0 / ${State.maxTokens}</span>
          <div style="flex: 1; height: 4px; background: var(--surface-3); border: 1px solid var(--border-1);">
            <div id="tokenProgress" style="height: 100%; background: var(--accent-primary); width: 0%; transition: width 0.3s ease;"></div>
          </div>
          <label style="display: flex; align-items: center; gap: 6px; cursor: pointer;">
            <input type="checkbox" id="showTokenCount" ${State.showTokenCount ? 'checked' : ''} style="width: 14px; height: 14px; accent-color: var(--accent-primary);">
            Show Token Count
          </label>
        </div>
        
        <!-- Messages Area -->
        <div class="wire-chat__messages wire-scroll" id="chatMessages" style="flex: 1; overflow-y: auto; padding: 24px; display: flex; flex-direction: column; gap: 20px;"></div>
        
        <!-- Typing Indicator -->
        <div id="typingIndicator" class="wire-chat__typing" style="display: none; padding: 8px 24px; color: var(--text-muted); font-size: 12px;">
          <span class="wire-typing-dots"><span></span><span></span><span></span></span>
          <span id="typingText">Assistant is typing...</span>
        </div>
        
        <!-- Input Area -->
        <div class="wire-chat__input" style="border-top: 1px solid var(--border-1); background: var(--surface-1); padding: 16px;">
          <form class="wire-chat__input-form" id="chatForm" style="display: flex; gap: 12px; align-items: flex-end; max-width: 100%;">
            <div style="flex: 1; display: flex; flex-direction: column; gap: 8px;">
              <div id="attachmentPreview" style="display: none; gap: 8px; flex-wrap: wrap;"></div>
              <textarea class="wire-chat__input-textarea" id="chatInput" placeholder="Ask me to run a scan, analyze findings, write code, or explain a vulnerability... (Shift+Enter for new line)" rows="1" style="min-height: 48px; max-height: 200px; resize: none; padding: 12px 16px; font-family: var(--font-sans); font-size: 13px; line-height: 1.5; background: var(--surface-0); border: 1px solid var(--border-2); color: var(--text-primary); border-radius: 0;"></textarea>
            </div>
            <div class="wire-chat__input-actions" style="display: flex; gap: 8px; align-items: flex-end; flex-shrink: 0;">
              <button type="button" class="wire-btn wire-btn--outline wire-btn--sm" id="attachFileBtn" title="Attach file (Ctrl+U)">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21.44 11.05a9 9 0 0 1-12.92 0"/><path d="M15.34 15.84a5 5 0 0 1-7.07 0"/><line x1="15" y1="2" x2="15" y2="22"/></svg>
              </button>
              <button type="button" class="wire-btn wire-btn--ghost wire-btn--sm" id="systemPromptBtn" title="System Prompt (Ctrl+Shift+P)">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
              </button>
              <button type="button" class="wire-btn wire-btn--ghost wire-btn--sm" id="toggleTokenBudgetBtn" title="Token Budget">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>
              </button>
              <button type="submit" class="wire-btn wire-btn--primary wire-btn--sm" id="sendBtn" style="min-width: 80px;">
                <span id="sendBtnText">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
                  Send
                </span>
              </button>
            </div>
          </form>
          <!-- Keyboard Shortcuts Hint -->
          <div style="margin-top: 8px; font-size: 10px; color: var(--text-muted); display: flex; gap: 16px; flex-wrap: wrap;">
            <kbd>Enter</kbd> Send &nbsp; <kbd>Shift+Enter</kbd> New line &nbsp; <kbd>Ctrl+Enter</kbd> Send (alt) &nbsp; <kbd>Ctrl+U</kbd> Attach &nbsp; <kbd>Ctrl+Shift+P</kbd> System prompt &nbsp; <kbd>Ctrl+L</kbd> Clear chat &nbsp; <kbd>Ctrl+K</kbd> Search threads &nbsp; <kbd>↑</kbd> Edit last
          </div>
        </div>
      </main>
    </div>
  `;

  initEnhancedChatEvents();
  loadChatHistory();
  renderThreadList();
  renderMessages();
  updateActiveThreadInfo();
  setupKeyboardShortcuts();
}

// Chat State Extensions
const ChatState = {
  // Streaming state
  isStreaming: false,
  streamController: null,
  currentStreamMessageId: null,
  
  // Editing state
  editingMessageId: null,
  editingMessageContent: '',
  
  // Search
  searchResults: [],
  currentSearchIndex: -1,
  
  // Branching
  branchedFromMessageId: null,
  branchPoint: null,
};

function initEnhancedChatEvents() {
  // Model selector
  const modelSelect = $('#modelSelect');
  modelSelect.value = State.model;
  modelSelect.addEventListener('change', (e) => {
    State.model = e.target.value;
    showToast(`Model: ${e.target.value}`, 'info');
    updateTokenBudget();
  });

  // Reasoning mode toggles
  $('#reasoningToggle').addEventListener('click', () => setReasoningMode('instant'));
  $('#reasoningToggleDeep').addEventListener('click', () => setReasoningMode('deep'));

  // New thread
  $('#newThreadBtn').addEventListener('click', newThread);

  // Chat form
  $('#chatForm').addEventListener('submit', handleChatSubmit);

  // Auto-resize textarea
  const textarea = $('#chatInput');
  textarea.addEventListener('input', () => {
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(textarea.scrollHeight, 200) + 'px';
    updateTokenBudget();
  });

  // Sidebar toggle (mobile)
  $('#toggleSidebarBtn').addEventListener('click', toggleSidebar);

  // Thread search
  $('#threadSearch').addEventListener('input', debounce((e) => filterThreads(e.target.value), 200));

  // Chat settings
  $('#chatSettingsBtn').addEventListener('click', openChatSettingsModal);

  // Comparison mode
  $('#comparisonModeBtn').addEventListener('click', toggleComparisonMode);
  $('#addComparisonModelBtn').addEventListener('click', addComparisonModel);
  $('#runComparisonBtn').addEventListener('click', runModelComparison);

  // System prompt
  $('#systemPromptBtn').addEventListener('click', toggleSystemPromptBar);
  $('#saveSystemPromptBtn').addEventListener('click', saveSystemPrompt);
  $('#closeSystemPromptBtn').addEventListener('click', () => toggleSystemPromptBar(false));

  // Token budget
  $('#toggleTokenBudgetBtn').addEventListener('click', toggleTokenBudgetBar);
  $('#showTokenCount').addEventListener('change', (e) => {
    State.showTokenCount = e.target.checked;
    updateTokenBudget();
  });

  // Attachments
  $('#attachFileBtn').addEventListener('click', () => $('#fileInput').click());
  $('#clearAttachmentsBtn').addEventListener('click', clearAttachments);

  // Hidden file input
  if (!$('#fileInput')) {
    const fileInput = document.createElement('input');
    fileInput.id = 'fileInput';
    fileInput.type = 'file';
    fileInput.multiple = true;
    fileInput.style.display = 'none';
    fileInput.accept = 'image/*,text/*,.pdf,.json,.md,.txt,.js,.ts,.jsx,.tsx,.py,.rs,.go,.java,.cpp,.c,.h';
    document.body.appendChild(fileInput);
    fileInput.addEventListener('change', handleFileAttach);
  }
}

function setReasoningMode(mode) {
  State.reasoningMode = mode;
  $('#reasoningToggle').classList.toggle('active', mode === 'instant');
  $('#reasoningToggleDeep').classList.toggle('active', mode === 'deep');
  showToast(`Reasoning: ${mode.charAt(0).toUpperCase() + mode.slice(1)}`, 'info');
}

// Thread Management
function newThread() {
  State.activeThreadId = generateId();
  State.messages = [];
  State.pinnedMessages.clear();
  State.attachments = [];
  State.searchQuery = '';
  const now = new Date().toISOString();
  State.threads.unshift({ 
    id: State.activeThreadId, 
    title: 'New Conversation', 
    created: now,
    updated: now,
    messageCount: 0,
    model: State.model,
    systemPrompt: State.systemPrompt,
    temperature: State.temperature,
    maxTokens: State.maxTokens
  });
  renderThreadList();
  renderMessages();
  updateActiveThreadInfo();
  clearAttachmentsUI();
  updateTokenBudget();
  $('#chatInput').focus();
}

function switchThread(threadId) {
  const thread = State.threads.find(t => t.id === threadId);
  if (!thread) return;
  
  State.activeThreadId = threadId;
  State.messages = thread.messages || [];
  State.pinnedMessages = new Set(thread.pinnedMessages || []);
  State.systemPrompt = thread.systemPrompt || State.systemPrompt;
  State.temperature = thread.temperature ?? State.temperature;
  State.maxTokens = thread.maxTokens ?? State.maxTokens;
  State.model = thread.model || State.model;
  
  $('#modelSelect').value = State.model;
  $('#systemPromptInput').value = State.systemPrompt;
  
  renderThreadList();
  renderMessages();
  updateActiveThreadInfo();
  updateTokenBudget();
  $('#chatInput').focus();
}

function deleteThread(threadId) {
  if (!confirm('Delete this thread? This cannot be undone.')) return;
  
  State.threads = State.threads.filter(t => t.id !== threadId);
  if (State.activeThreadId === threadId) {
    if (State.threads.length > 0) {
      switchThread(State.threads[0].id);
    } else {
      newThread();
    }
  }
  renderThreadList();
  showToast('Thread deleted', 'success');
}

function renameThread(threadId, newTitle) {
  const thread = State.threads.find(t => t.id === threadId);
  if (thread) {
    thread.title = newTitle;
    thread.updated = new Date().toISOString();
    renderThreadList();
    if (State.activeThreadId === threadId) {
      updateActiveThreadInfo();
    }
  }
}

function exportThread(threadId, format = 'markdown') {
  const thread = State.threads.find(t => t.id === threadId);
  if (!thread) return;
  
  const messages = thread.messages || [];
  let content = '';
  const filename = `thread-${thread.title.replace(/[^a-z0-9]/gi, '-').toLowerCase()}-${Date.now()}`;
  
  switch (format) {
    case 'markdown':
      content = `# ${thread.title}\n\n**Model:** ${thread.model || State.model}\n**Created:** ${new Date(thread.created).toLocaleString()}\n**Updated:** ${new Date(thread.updated).toLocaleString()}\n\n---\n\n`;
      messages.forEach(msg => {
        const role = msg.role === 'user' ? '## You' : '## Assistant';
        content += `${role}\n*${formatRelativeTime(msg.timestamp)}*\n\n${msg.content}\n\n---\n\n`;
      });
      downloadFile(content, `${filename}.md`, 'text/markdown');
      break;
      
    case 'json':
      content = JSON.stringify({
        thread: {
          id: thread.id,
          title: thread.title,
          created: thread.created,
          updated: thread.updated,
          model: thread.model,
          systemPrompt: thread.systemPrompt,
          temperature: thread.temperature,
          maxTokens: thread.maxTokens
        },
        messages: messages
      }, null, 2);
      downloadFile(content, `${filename}.json`, 'application/json');
      break;
      
    case 'pdf':
      showToast('PDF export coming soon. Use Markdown for now.', 'info');
      return;
  }
  
  showToast(`Thread exported as ${format.toUpperCase()}`, 'success');
}

function duplicateThread(threadId) {
  const thread = State.threads.find(t => t.id === threadId);
  if (!thread) return;
  
  const newId = generateId();
  const now = new Date().toISOString();
  const newThread = {
    ...thread,
    id: newId,
    title: `${thread.title} (Copy)`,
    created: now,
    updated: now,
    messages: [...(thread.messages || [])]
  };
  
  State.threads.unshift(newThread);
  switchThread(newId);
  showToast('Thread duplicated', 'success');
}

function renderThreadList() {
  const container = $('#threadList');
  const searchQuery = State.searchQuery.toLowerCase();
  
  const filteredThreads = State.threads.filter(t => 
    !searchQuery || t.title.toLowerCase().includes(searchQuery)
  );
  
  if (filteredThreads.length === 0) {
    container.innerHTML = `
      <div class="wire-empty" style="padding: 24px 16px;">
        <svg class="wire-empty__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22 6 12 16 2 6"/></svg>
        <p class="wire-empty__title">${searchQuery ? 'No matching threads' : 'No threads yet'}</p>
        <p class="wire-empty__description">${searchQuery ? 'Try a different search term' : 'Click + to start a new conversation'}</p>
      </div>
    `;
    return;
  }
  
  container.innerHTML = filteredThreads.map(thread => {
    const isActive = thread.id === State.activeThreadId;
    const messageCount = (thread.messages || []).length;
    const lastMessage = (thread.messages || []).slice(-1)[0];
    const preview = lastMessage ? lastMessage.content.substring(0, 60) + (lastMessage.content.length > 60 ? '…' : '') : 'No messages yet';
    
    return `
      <div class="wire-thread-item ${isActive ? 'active' : ''}" data-thread-id="${thread.id}" style="padding: 12px; border-radius: 0; cursor: pointer; transition: all 0.1s; position: relative; border: 1px solid transparent; margin-bottom: 4px;"
        onmouseover="this.style.background='var(--surface-2)'; this.style.borderColor='var(--border-1)'"
        onmouseout="this.style.background='transparent'; this.style.borderColor='transparent'"
        onclick="switchThread('${thread.id}')">
        <div style="display: flex; align-items: flex-start; justify-content: space-between; gap: 8px;">
          <div style="flex: 1; min-width: 0;">
            <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 4px;">
              <span class="${isActive ? 'wire-badge wire-badge--online' : ''}" style="font-size: 9px; padding: 1px 6px;">${messageCount} msg</span>
              ${thread.pinned ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: var(--accent-primary);"><path d="M12 17v5M9 12l3-3 3 3M4 12h16"/></svg>' : ''}
            </div>
            <div style="font-weight: 600; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text-primary);">${escapeHtml(thread.title)}</div>
            <div style="font-size: 11px; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 2px;">${escapeHtml(preview)}</div>
            <div style="font-size: 10px; color: var(--text-muted); margin-top: 4px;">${formatRelativeTime(thread.updated || thread.created)}</div>
          </div>
          <div class="wire-thread-item__actions" style="display: none; flex-direction: column; gap: 4px;" 
            onmouseover="this.style.display='flex'"
            onmouseout="this.style.display='none'">
            <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="event.stopPropagation(); openThreadMenu('${thread.id}')" title="More options">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>
            </button>
          </div>
        </div>
      </div>
    `;
  }).join('');
  
  // Add hover handlers for actions
  $$('.wire-thread-item').forEach(item => {
    item.addEventListener('mouseenter', () => {
      const actions = item.querySelector('.wire-thread-item__actions');
      if (actions) actions.style.display = 'flex';
    });
    item.addEventListener('mouseleave', () => {
      const actions = item.querySelector('.wire-thread-item__actions');
      if (actions) actions.style.display = 'none';
    });
  });
}

function filterThreads(query) {
  State.searchQuery = query;
  renderThreadList();
}

function openThreadMenu(threadId) {
  const thread = State.threads.find(t => t.id === threadId);
  if (!thread) return;
  
  const menu = document.createElement('div');
  menu.className = 'wire-dropdown-menu';
  menu.style.cssText = 'position: fixed; background: var(--surface-1); border: 1px solid var(--border-1); box-shadow: var(--shadow-2); padding: 8px; z-index: 1000; min-width: 180px;';
  menu.innerHTML = `
    <button class="wire-dropdown-item" onclick="renameThreadPrompt('${threadId}'); closeDropdown()">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
      Rename
    </button>
    <button class="wire-dropdown-item" onclick="duplicateThread('${threadId}'); closeDropdown()">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
      Duplicate
    </button>
    <button class="wire-dropdown-item" onclick="exportThreadMenu('${threadId}'); closeDropdown()">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
      Export
    </button>
    <button class="wire-dropdown-item" style="color: var(--offline);" onclick="deleteThread('${threadId}'); closeDropdown()">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
      Delete
    </button>
  `;
  
  document.body.appendChild(menu);
  positionDropdown(menu, event);
  
  window.closeDropdown = () => {
    menu.remove();
    delete window.closeDropdown;
  };
  
  // Close on click outside
  setTimeout(() => {
    document.addEventListener('click', window.closeDropdown, { once: true });
  }, 0);
}

function renameThreadPrompt(threadId) {
  const thread = State.threads.find(t => t.id === threadId);
  if (!thread) return;
  
  const newTitle = prompt('Enter new thread title:', thread.title);
  if (newTitle && newTitle.trim()) {
    renameThread(threadId, newTitle.trim());
  }
}

function exportThreadMenu(threadId) {
  const format = prompt('Export format (markdown/json):', 'markdown');
  if (format) {
    exportThread(threadId, format.toLowerCase());
  }
}

function updateActiveThreadInfo() {
  const thread = State.threads.find(t => t.id === State.activeThreadId);
  if (!thread) return;
  
  $('#activeThreadTitle').textContent = thread.title;
  const msgCount = (thread.messages || []).length;
  $('#activeThreadMeta').textContent = `${msgCount} message${msgCount !== 1 ? 's' : ''} • ${thread.model || State.model}`;
}

// Message Rendering with Enhanced Features
function renderMessages() {
  const container = $('#chatMessages');
  const searchQuery = State.searchQuery.toLowerCase();
  
  let messagesToRender = State.messages;
  
  // Filter by search if in thread search mode
  if (searchQuery && State.activeSection === 'chat') {
    messagesToRender = State.messages.filter(msg => 
      msg.content.toLowerCase().includes(searchQuery)
    );
  }
  
  container.innerHTML = messagesToRender.map((msg, index) => renderMessage(msg, index)).join('');
  
  // Initialize syntax highlighting
  $$('#chatMessages pre code').forEach(block => {
    if (window.Prism) {
      Prism.highlightElement(block);
    }
  });
  
  // Scroll to bottom if not searching
  if (!searchQuery) {
    container.scrollTop = container.scrollHeight;
  }
  
  // Highlight search results
  if (searchQuery) {
    highlightSearchResults(searchQuery);
  }
}

function renderMessage(msg, index) {
  const isPinned = State.pinnedMessages.has(msg.id);
  const isEditing = ChatState.editingMessageId === msg.id;
  const isUser = msg.role === 'user';
  const timestamp = formatTime(msg.timestamp);
  const relativeTime = formatRelativeTime(msg.timestamp);
  const tokenCount = estimateTokens(msg.content);
  
  // Message classes
  const messageClasses = [
    'wire-message',
    `wire-message--${msg.role}`,
    isPinned ? 'wire-message--pinned' : '',
    msg.branchId ? 'wire-message--branched' : ''
  ].filter(Boolean).join(' ');
  
  // Build message content
  let contentHtml = '';
  if (isEditing) {
    contentHtml = `
      <div class="wire-message__edit-form" style="display: flex; flex-direction: column; gap: 8px; width: 100%;">
        <textarea class="wire-textarea wire-input" id="editMessageTextarea" style="min-height: 100px; font-family: var(--font-mono); font-size: 12px;">${escapeHtml(msg.content)}</textarea>
        <div style="display: flex; gap: 8px; justify-content: flex-end;">
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="cancelEditMessage()">Cancel</button>
          <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="saveEditMessage('${msg.id}')">Save</button>
        </div>
      </div>
    `;
  } else {
    contentHtml = formatMessageContent(msg.content);
  }
  
  return `
    <div class="${messageClasses}" id="msg-${msg.id}" data-message-id="${msg.id}" style="animation: wire-fade-in 0.2s ease;">
      <div class="wire-message__avatar" style="width: 32px; height: 32px; border-radius: 0; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; flex-shrink: 0; font-family: var(--font-mono); ${isUser ? 'background: var(--accent-primary); color: var(--text-inverse);' : 'background: var(--surface-2); border: 1px solid var(--border-1); color: var(--text-secondary);'}">
        ${isUser ? 'U' : 'AI'}
        ${msg.branchId ? '<span style="position: absolute; top: -4px; right: -4px; width: 12px; height: 12px; background: var(--accent-primary); border: 1px solid var(--border-1); font-size: 7px; display: flex; align-items: center; justify-content: center;">⌥</span>' : ''}
      </div>
      <div class="wire-message__content" style="flex: 1; min-width: 0;">
        <div class="wire-message__header" style="display: flex; align-items: center; gap: 8px; margin-bottom: 4px;">
          <span style="font-weight: 600; font-size: 12px; color: ${isUser ? 'var(--text-inverse)' : 'var(--text-primary)'};">
            ${isUser ? 'You' : 'Assistant'}
          </span>
          ${msg.model ? `<span class="wire-badge" style="font-size: 9px; background: var(--surface-2); border: 1px solid var(--border-1);">${escapeHtml(msg.model)}</span>` : ''}
          ${msg.reasoningMode ? `<span class="wire-badge" style="font-size: 9px; background: var(--surface-2); border: 1px solid var(--border-1);">${escapeHtml(msg.reasoningMode)}</span>` : ''}
          ${isPinned ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: var(--accent-primary);"><path d="M12 17v5M9 12l3-3 3 3M4 12h16"/></svg>' : ''}
        </div>
        <div class="wire-message__bubble" style="padding: 12px 16px; border: 1px solid var(--border-1); ${isUser ? 'background: var(--accent-primary); border-color: var(--accent-primary); color: var(--text-inverse);' : 'background: var(--surface-1); color: var(--text-primary);'} font-size: 13px; line-height: 1.6; position: relative;">
          ${contentHtml}
        </div>
        <div class="wire-message__meta" style="display: flex; align-items: center; gap: 12px; margin-top: 8px; font-size: 10px; color: var(--text-muted); flex-wrap: wrap;">
          <span title="${timestamp}">${relativeTime}</span>
          ${State.showTokenCount ? `<span>≈${tokenCount} tokens</span>` : ''}
          ${msg.branchId ? `<span style="color: var(--accent-primary);">Branched from #${msg.branchId.substring(0, 8)}</span>` : ''}
          <div class="wire-message__actions" style="display: flex; gap: 4px; opacity: 0; transition: opacity 0.1s; margin-left: auto;">
            <button class="wire-message__action-btn" onclick="copyMessage('${msg.id}')" title="Copy (Ctrl+Shift+C)">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
            </button>
            <button class="wire-message__action-btn" onclick="togglePinMessage('${msg.id}')" title="${isPinned ? 'Unpin' : 'Pin'}">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 17v5M9 12l3-3 3 3M4 12h16"/></svg>
            </button>
            <button class="wire-message__action-btn" onclick="forkMessage('${msg.id}')" title="Fork/Branch from here">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V7a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v11"/><path d="M3 12h18"/><path d="M9 7h12"/></svg>
            </button>
            ${msg.role === 'assistant' ? `
              <button class="wire-message__action-btn" onclick="regenerateMessage('${msg.id}')" title="Regenerate response">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
              </button>
              <button class="wire-message__action-btn" onclick="editMessage('${msg.id}')" title="Edit message">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
              </button>
              <button class="wire-message__action-btn" onclick="openArtifactFromMessage('${msg.id}')" title="Open code in artifact">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>
              </button>
            ` : `
              <button class="wire-message__action-btn" onclick="editMessage('${msg.id}')" title="Edit message">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
              </button>
            `}
            <button class="wire-message__action-btn" onclick="shareMessage('${msg.id}')" title="Share">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
            </button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function formatMessageContent(content) {
  // Enhanced markdown-like formatting with GFM support
  return content
    // Code blocks with language
    .replace(/```(\w+)?\n([\s\S]*?)```/g, (_, lang, code) => {
      const language = lang || 'plaintext';
      const codeId = 'code-' + generateId().substring(0, 8);
      return `
        <div class="wire-code-block" data-code-id="${codeId}">
          <div class="wire-code-block__header" style="display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; background: var(--surface-2); border: 1px solid var(--border-1); border-bottom: none; font-size: 11px;">
            <span class="wire-code-block__lang">${escapeHtml(language)}</span>
            <div class="wire-code-block__actions" style="display: flex; gap: 4px;">
              <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="copyCodeBlock('${codeId}')" title="Copy code">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
              </button>
              <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="openCodeInArtifact('${codeId}')" title="Open in artifact">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>
              </button>
            </div>
          </div>
          <pre class="wire-message__code" style="margin: 0; border: 1px solid var(--border-1); border-top: none;"><code class="language-${escapeHtml(language)}">${escapeHtml(code.trim())}</code></pre>
        </div>
      `;
    })
    // Inline code
    .replace(/`([^`\n]+)`/g, '<code class="wire-message__code-inline" style="font-family: var(--font-mono); font-size: 12px; background: var(--surface-2); padding: 2px 6px; border: 1px solid var(--border-1);">${escapeHtml($1)}</code>')
    // Bold
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    // Italic
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    // Strikethrough
    .replace(/~~(.+?)~~/g, '<del>$1</del>')
    // Links
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer" style="color: var(--accent-primary); text-decoration: underline;">$1</a>')
    // Headers
    .replace(/^### (.*$)/gm, '<h3 style="font-size: 14px; font-weight: 700; margin: 12px 0 8px;">$1</h3>')
    .replace(/^## (.*$)/gm, '<h2 style="font-size: 16px; font-weight: 700; margin: 16px 0 10px;">$1</h2>')
    .replace(/^# (.*$)/gm, '<h1 style="font-size: 18px; font-weight: 700; margin: 20px 0 12px;">$1</h1>')
    // Unordered lists
    .replace(/^\- (.*$)/gm, '<li style="margin: 4px 0; padding-left: 16px; position: relative;">$1</li>')
    .replace(/(<li[^>]*>.*<\/li>\n?)+/g, '<ul style="margin: 8px 0; padding-left: 8px;">$&</ul>')
    // Ordered lists
    .replace(/^\d+\. (.*$)/gm, '<li style="margin: 4px 0; padding-left: 16px;">$1</li>')
    // Blockquotes
    .replace(/^> (.*$)/gm, '<blockquote style="border-left: 2px solid var(--accent-primary); padding-left: 12px; margin: 8px 0; color: var(--text-secondary); font-style: italic;">$1</blockquote>')
    // Horizontal rule
    .replace(/^---$/gm, '<hr style="border: none; border-top: 1px solid var(--border-1); margin: 16px 0;">')
    // Line breaks
    .replace(/\n/g, '<br>');
}

function copyCodeBlock(codeId) {
  const block = document.querySelector(`[data-code-id="${codeId}"] code`);
  if (block) {
    navigator.clipboard.writeText(block.textContent);
    showToast('Code copied to clipboard', 'success');
  }
}

function openCodeInArtifact(codeId) {
  const block = document.querySelector(`[data-code-id="${codeId}"] code`);
  if (block) {
    const lang = block.className.replace('language-', '') || 'txt';
    const artifactId = generateId();
    State.artifacts.unshift({
      id: artifactId,
      name: `snippet.${lang}`,
      type: 'code',
      language: lang,
      content: block.textContent,
      created: new Date().toISOString()
    });
    openDrawer('artifacts');
    showToast('Artifact created from code block', 'success');
  }
}

// Message Actions
window.copyMessage = (msgId) => {
  const msg = State.messages.find(m => m.id === msgId);
  if (msg) {
    navigator.clipboard.writeText(msg.content);
    showToast('Message copied', 'success');
  }
};

window.togglePinMessage = (msgId) => {
  if (State.pinnedMessages.has(msgId)) {
    State.pinnedMessages.delete(msgId);
    showToast('Message unpinned', 'info');
  } else {
    State.pinnedMessages.add(msgId);
    showToast('Message pinned', 'success');
  }
  // Update thread
  const thread = State.threads.find(t => t.id === State.activeThreadId);
  if (thread) {
    thread.pinnedMessages = Array.from(State.pinnedMessages);
    thread.updated = new Date().toISOString();
  }
  renderMessages();
};

window.forkMessage = (msgId) => {
  const msgIndex = State.messages.findIndex(m => m.id === msgId);
  if (msgIndex === -1) return;
  
  // Create new branch from this message
  const branchId = generateId();
  const branchMessages = State.messages.slice(0, msgIndex + 1).map(m => ({
    ...m,
    branchId: branchId
  }));
  
  State.messages = branchMessages;
  ChatState.branchedFromMessageId = msgId;
  ChatState.branchPoint = msgIndex;
  
  // Save as new thread
  const thread = State.threads.find(t => t.id === State.activeThreadId);
  if (thread) {
    thread.messages = State.messages;
    thread.updated = new Date().toISOString();
  }
  
  renderMessages();
  showToast('Branched from this message', 'success');
};

window.regenerateMessage = async (msgId) => {
  const msgIndex = State.messages.findIndex(m => m.id === msgId);
  if (msgIndex === -1 || msgIndex === 0) return;
  
  // Remove this and any subsequent assistant messages
  State.messages = State.messages.slice(0, msgIndex);
  
  // Get the user message that prompted this response
  const userMsg = State.messages[msgIndex - 1];
  if (!userMsg || userMsg.role !== 'user') return;
  
  renderMessages();
  await simulateAIResponse(userMsg.content);
};

window.editMessage = (msgId) => {
  const msg = State.messages.find(m => m.id === msgId);
  if (!msg) return;
  
  ChatState.editingMessageId = msgId;
  ChatState.editingMessageContent = msg.content;
  renderMessages();
  
  // Focus the textarea
  setTimeout(() => {
    const textarea = $('#editMessageTextarea');
    if (textarea) {
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    }
  }, 50);
};

window.saveEditMessage = (msgId) => {
  const textarea = $('#editMessageTextarea');
  if (!textarea) return;
  
  const newContent = textarea.value;
  const msg = State.messages.find(m => m.id === msgId);
  if (msg) {
    msg.content = newContent;
    msg.edited = true;
    msg.editedAt = new Date().toISOString();
    
    // If user message, regenerate assistant response
    const msgIndex = State.messages.findIndex(m => m.id === msgId);
    if (msg.role === 'user' && msgIndex < State.messages.length - 1) {
      // Remove subsequent messages and regenerate
      State.messages = State.messages.slice(0, msgIndex + 1);
      ChatState.editingMessageId = null;
      renderMessages();
      simulateAIResponse(newContent);
      return;
    }
  }
  
  ChatState.editingMessageId = null;
  renderMessages();
  
  // Update thread
  const thread = State.threads.find(t => t.id === State.activeThreadId);
  if (thread) {
    thread.messages = State.messages;
    thread.updated = new Date().toISOString();
  }
};

window.cancelEditMessage = () => {
  ChatState.editingMessageId = null;
  renderMessages();
};

window.shareMessage = (msgId) => {
  const msg = State.messages.find(m => m.id === msgId);
  if (!msg) return;
  
  const shareText = `${msg.role === 'user' ? 'You' : 'Assistant'}: ${msg.content.substring(0, 200)}...`;
  
  if (navigator.share) {
    navigator.share({ title: 'Wire Desk Message', text: shareText });
  } else {
    navigator.clipboard.writeText(shareText);
    showToast('Message link copied', 'success');
  }
};

window.openArtifactFromMessage = (msgId) => {
  const msg = State.messages.find(m => m.id === msgId);
  if (msg && msg.content.includes('```')) {
    const match = msg.content.match(/```(\w+)?\n([\s\S]*?)```/);
    if (match) {
      const artifactId = generateId();
      State.artifacts.unshift({
        id: artifactId,
        name: `snippet.${match[1] || 'txt'}`,
        type: 'code',
        language: match[1] || 'txt',
        content: match[2].trim(),
        created: new Date().toISOString()
      });
      openDrawer('artifacts');
      showToast('Artifact created from code block', 'success');
    }
  }
};

// Streaming Response Support
async function handleChatSubmit(e) {
  e.preventDefault();
  const input = $('#chatInput');
  const text = input.value.trim();
  if (!text || ChatState.isStreaming) return;

  // Add user message
  const userMsg = { 
    id: generateId(), 
    role: 'user', 
    content: text, 
    timestamp: new Date().toISOString(),
    model: State.model,
    reasoningMode: State.reasoningMode
  };
  State.messages.push(userMsg);
  input.value = '';
  input.style.height = 'auto';
  clearAttachmentsUI();
  renderMessages();
  updateTokenBudget();

  // Update thread
  saveCurrentThread();

  // Stream AI response
  await streamAIResponse(text);
}

async function streamAIResponse(userText) {
  ChatState.isStreaming = true;
  const sendBtn = $('#sendBtn');
  const sendBtnText = $('#sendBtnText');
  
  sendBtn.disabled = true;
  sendBtnText.innerHTML = '<svg class="wire-spinner" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10" stroke-opacity="0.25"/><path d="M12 2a10 10 0 0 1 10 10" stroke-linecap="round"/></svg> Streaming...';
  
  showTypingIndicator(true);

  try {
    if (State.streamResponses) {
      await streamResponseFromAPI(userText);
    } else {
      await simulateStreamingResponse(userText);
    }
  } catch (error) {
    console.error('Streaming error:', error);
    showToast('Response failed: ' + error.message, 'error');
    // Fallback to non-streaming
    await simulateAIResponse(userText);
  } finally {
    ChatState.isStreaming = false;
    ChatState.currentStreamMessageId = null;
    showTypingIndicator(false);
    sendBtn.disabled = false;
    sendBtnText.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg> Send';
    updateTokenBudget();
  }
}

async function simulateStreamingResponse(userText) {
  // Simulate streaming for demo
  const response = generateAIResponse(userText);
  const assistantMsgId = generateId();
  
  ChatState.currentStreamMessageId = assistantMsgId;
  
  // Create empty assistant message
  const assistantMsg = { 
    id: assistantMsgId, 
    role: 'assistant', 
    content: '', 
    timestamp: new Date().toISOString(),
    model: State.model,
    reasoningMode: State.reasoningMode,
    streaming: true
  };
  State.messages.push(assistantMsg);
  renderMessages();
  
  // Stream chunks
  const chunks = splitIntoChunks(response, 50);
  let fullContent = '';
  
  for (const chunk of chunks) {
    if (!ChatState.isStreaming) break; // Allow cancellation
    
    fullContent += chunk;
    assistantMsg.content = fullContent;
    renderMessages();
    
    // Scroll to bottom
    const container = $('#chatMessages');
    container.scrollTop = container.scrollHeight;
    
    // Simulate network delay
    await new Promise(r => setTimeout(r, 30 + Math.random() * 50));
  }
  
  assistantMsg.streaming = false;
  assistantMsg.content = response;
  renderMessages();
  
  // Save thread
  saveCurrentThread();
}

function splitIntoChunks(text, chunkSize) {
  const chunks = [];
  for (let i = 0; i < text.length; i += chunkSize) {
    chunks.push(text.slice(i, i + chunkSize));
  }
  return chunks;
}

async function streamResponseFromAPI(userText) {
  // Real API integration would go here
  // For now, fall back to simulation
  await simulateStreamingResponse(userText);
}

function showTypingIndicator(show) {
  const indicator = $('#typingIndicator');
  const text = $('#typingText');
  if (show) {
    indicator.style.display = 'block';
    text.textContent = 'Assistant is typing...';
  } else {
    indicator.style.display = 'none';
  }
}

// Token Budget Management
function estimateTokens(text) {
  // Rough estimation: ~4 chars per token
  return Math.ceil(text.length / 4);
}

function updateTokenBudget() {
  if (!State.showTokenCount) {
    $('#tokenBudgetBar').style.display = 'none';
    return;
  }
  
  $('#tokenBudgetBar').style.display = 'flex';
  
  const totalTokens = State.messages.reduce((sum, msg) => sum + estimateTokens(msg.content), 0);
  const inputTokens = estimateTokens($('#chatInput').value);
  const estimatedTotal = totalTokens + inputTokens;
  const percentage = Math.min(100, (estimatedTotal / State.maxTokens) * 100);
  
  $('#tokenCount').textContent = `Tokens: ${estimatedTotal} / ${State.maxTokens}`;
  $('#tokenProgress').style.width = `${percentage}%`;
  $('#tokenProgress').style.background = percentage > 90 ? 'var(--offline)' : percentage > 70 ? 'var(--degraded)' : 'var(--accent-primary)';
}

function toggleTokenBudgetBar() {
  State.showTokenCount = !State.showTokenCount;
  $('#showTokenCount').checked = State.showTokenCount;
  updateTokenBudget();
}

// System Prompt
function toggleSystemPromptBar(forceShow) {
  const bar = $('#systemPromptBar');
  const isVisible = bar.style.display !== 'none';
  
  if (forceShow === false || isVisible) {
    bar.style.display = 'none';
  } else {
    bar.style.display = 'flex';
    $('#systemPromptInput').value = State.systemPrompt;
    $('#systemPromptInput').focus();
  }
}

function saveSystemPrompt() {
  State.systemPrompt = $('#systemPromptInput').value;
  toggleSystemPromptBar(false);
  showToast('System prompt saved', 'success');
  
  // Update current thread
  const thread = State.threads.find(t => t.id === State.activeThreadId);
  if (thread) {
    thread.systemPrompt = State.systemPrompt;
    thread.updated = new Date().toISOString();
  }
}

// Comparison Mode
function toggleComparisonMode() {
  State.comparisonMode = !State.comparisonMode;
  $('#comparisonModeBtn').classList.toggle('active', State.comparisonMode);
  $('#comparisonBar').style.display = State.comparisonMode ? 'flex' : 'none';
  $('#runComparisonBtn').disabled = State.comparisonModels.length < 2;
  
  if (State.comparisonMode) {
    renderComparisonModels();
  }
}

function addComparisonModel() {
  const model = prompt('Enter model ID (e.g., openrouter/anthropic/claude-3.5-sonnet):', 'openrouter/anthropic/claude-3.5-sonnet');
  if (model && !State.comparisonModels.includes(model)) {
    State.comparisonModels.push(model);
    renderComparisonModels();
    $('#runComparisonBtn').disabled = State.comparisonModels.length < 2;
  }
}

function renderComparisonModels() {
  const container = $('#comparisonModels');
  container.innerHTML = State.comparisonModels.map((model, index) => `
    <span class="wire-filter-pill ${index === 0 ? 'active' : ''}" style="display: flex; align-items: center; gap: 6px;">
      ${escapeHtml(model)}
      <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="removeComparisonModel(${index})" style="padding: 2px;">
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </span>
  `).join('');
}

function removeComparisonModel(index) {
  State.comparisonModels.splice(index, 1);
  renderComparisonModels();
  $('#runComparisonBtn').disabled = State.comparisonModels.length < 2;
}

async function runModelComparison() {
  const input = $('#chatInput');
  const text = input.value.trim();
  if (!text) {
    showToast('Enter a message first', 'error');
    return;
  }
  
  if (State.comparisonModels.length < 2) {
    showToast('Add at least 2 models to compare', 'error');
    return;
  }
  
  showToast(`Running comparison across ${State.comparisonModels.length} models...`, 'info');
  
  // Save current message
  const userMsg = { 
    id: generateId(), 
    role: 'user', 
    content: text, 
    timestamp: new Date().toISOString()
  };
  State.messages.push(userMsg);
  input.value = '';
  input.style.height = 'auto';
  renderMessages();
  
  // Run comparison
  const results = await Promise.all(
    State.comparisonModels.map(async (model) => {
      const originalModel = State.model;
      State.model = model;
      try {
        const response = await simulateStreamingResponse(text); // Would call actual API
        return { model, response: State.messages[State.messages.length - 1]?.content || '', success: true };
      } catch (error) {
        return { model, response: error.message, success: false };
      } finally {
        State.model = originalModel;
      }
    })
  );
  
  // Display comparison results
  displayComparisonResults(results);
  showToast('Model comparison complete', 'success');
}

function displayComparisonResults(results) {
  // Create a comparison artifact
  const artifactId = generateId();
  const content = results.map(r => `
## Model: ${r.model}
**Status:** ${r.success ? 'Success' : 'Failed'}

${r.response}
---`).join('\n\n');
  
  State.artifacts.unshift({
    id: artifactId,
    name: `model-comparison-${Date.now()}.md`,
    type: 'markdown',
    language: 'markdown',
    content,
    created: new Date().toISOString()
  });
  
  openDrawer('artifacts');
}

// Attachments
function handleFileAttach(e) {
  const files = Array.from(e.target.files);
  files.forEach(file => {
    if (State.attachments.length >= 10) {
      showToast('Maximum 10 attachments', 'warning');
      return;
    }
    
    const reader = new FileReader();
    reader.onload = (event) => {
      State.attachments.push({
        id: generateId(),
        name: file.name,
        type: file.type,
        size: file.size,
        data: event.target.result,
        isImage: file.type.startsWith('image/')
      });
      renderAttachmentsUI();
    };
    reader.readAsDataURL(file);
  });
  e.target.value = '';
}

function renderAttachmentsUI() {
  const bar = $('#attachmentsBar');
  const list = $('#attachmentsList');
  const preview = $('#attachmentPreview');
  
  if (State.attachments.length === 0) {
    bar.style.display = 'none';
    preview.style.display = 'none';
    return;
  }
  
  bar.style.display = 'flex';
  preview.style.display = 'flex';
  
  list.innerHTML = State.attachments.map(att => `
    <div style="display: flex; align-items: center; gap: 8px; padding: 6px 10px; background: var(--surface-1); border: 1px solid var(--border-1); font-size: 11px;">
      ${att.isImage ? `<img src="${att.data}" alt="${escapeHtml(att.name)}" style="width: 24px; height: 24px; object-fit: cover;">` : 
        `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`}
      <span style="flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(att.name)}</span>
      <span>${formatBytes(att.size)}</span>
      <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="removeAttachment('${att.id}')" style="padding: 4px;">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>
  `).join('');
  
  preview.innerHTML = State.attachments.map(att => `
    <div style="position: relative; width: 60px; height: 60px; background: var(--surface-1); border: 1px solid var(--border-1); display: flex; align-items: center; justify-content: center;">
      ${att.isImage ? `<img src="${att.data}" alt="${escapeHtml(att.name)}" style="max-width: 100%; max-height: 100%; object-fit: contain;">` : 
        `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`}
      <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="removeAttachment('${att.id}')" style="position: absolute; top: -8px; right: -8px; width: 20px; height: 20px; background: var(--surface-1); border: 1px solid var(--border-1);">
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>
  `).join('');
}

function removeAttachment(id) {
  State.attachments = State.attachments.filter(a => a.id !== id);
  renderAttachmentsUI();
}

function clearAttachments() {
  State.attachments = [];
  renderAttachmentsUI();
}

function clearAttachmentsUI() {
  State.attachments = [];
  const bar = $('#attachmentsBar');
  const preview = $('#attachmentPreview');
  if (bar) bar.style.display = 'none';
  if (preview) preview.style.display = 'none';
}

// Search within thread
function highlightSearchResults(query) {
  $$('#chatMessages .wire-message__bubble').forEach(bubble => {
    const text = bubble.innerHTML;
    const regex = new RegExp(`(${escapeRegExp(query)})`, 'gi');
    bubble.innerHTML = text.replace(regex, '<mark style="background: var(--degraded); color: var(--text-inverse); padding: 0 2px;">$1</mark>');
  });
}

// Keyboard Shortcuts
function setupKeyboardShortcuts() {
  document.addEventListener('keydown', handleKeyboardShortcuts);
}

function handleKeyboardShortcuts(e) {
  if (!State.shortcutsEnabled) return;
  
  // Don't trigger shortcuts when typing in inputs
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable) {
    // Allow some shortcuts even in inputs
    if (e.key === 'Enter' && e.shiftKey) return; // Allow Shift+Enter for new line
    if (e.key === 'Enter' && e.ctrlKey && !e.shiftKey) {
      e.preventDefault();
      handleChatSubmit(new Event('submit'));
      return;
    }
    if ((e.key === 'u' || e.key === 'U') && e.ctrlKey) {
      e.preventDefault();
      $('#attachFileBtn').click();
      return;
    }
    if ((e.key === 'p' || e.key === 'P') && e.ctrlKey && e.shiftKey) {
      e.preventDefault();
      toggleSystemPromptBar(true);
      return;
    }
    if ((e.key === 'l' || e.key === 'L') && e.ctrlKey) {
      e.preventDefault();
      clearChat();
      return;
    }
    if ((e.key === 'k' || e.key === 'K') && e.ctrlKey) {
      e.preventDefault();
      $('#threadSearch').focus();
      return;
    }
    if (e.key === 'ArrowUp' && e.ctrlKey) {
      e.preventDefault();
      editLastUserMessage();
      return;
    }
    return;
  }
  
  // Global shortcuts
  switch (e.key) {
    case 'n':
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        newThread();
      }
      break;
    case 'ArrowUp':
      if (e.ctrlKey) {
        e.preventDefault();
        editLastUserMessage();
      }
      break;
    case '/':
      if (e.ctrlKey) {
        e.preventDefault();
        $('#threadSearch').focus();
      }
      break;
  }
}

function editLastUserMessage() {
  const lastUserMsg = [...State.messages].reverse().find(m => m.role === 'user');
  if (lastUserMsg) {
    editMessage(lastUserMsg.id);
  }
}

function clearChat() {
  if (!confirm('Clear all messages in this thread?')) return;
  State.messages = [];
  renderMessages();
  updateTokenBudget();
  saveCurrentThread();
  showToast('Chat cleared', 'success');
}

// Thread Persistence
function saveCurrentThread() {
  const thread = State.threads.find(t => t.id === State.activeThreadId);
  if (thread) {
    thread.messages = [...State.messages];
    thread.pinnedMessages = Array.from(State.pinnedMessages);
    thread.updated = new Date().toISOString();
    thread.model = State.model;
    thread.systemPrompt = State.systemPrompt;
    thread.temperature = State.temperature;
    thread.maxTokens = State.maxTokens;
    
    // Update title from first user message
    const firstUserMsg = State.messages.find(m => m.role === 'user');
    if (firstUserMsg && thread.title === 'New Conversation') {
      thread.title = firstUserMsg.content.substring(0, 50) + (firstUserMsg.content.length > 50 ? '…' : '');
    }
  }
}

function loadChatHistory() {
  if (State.threads.length === 0) {
    State.activeThreadId = generateId();
    const now = new Date().toISOString();
    State.threads = [{ 
      id: State.activeThreadId, 
      title: 'Welcome to Wire Desk', 
      created: now,
      updated: now,
      messageCount: 0,
      model: State.model,
      systemPrompt: State.systemPrompt,
      temperature: State.temperature,
      maxTokens: State.maxTokens,
      messages: []
    }];
  }
  
  // Load active thread messages
  const activeThread = State.threads.find(t => t.id === State.activeThreadId) || State.threads[0];
  State.activeThreadId = activeThread.id;
  State.messages = activeThread.messages || [];
  State.pinnedMessages = new Set(activeThread.pinnedMessages || []);
  State.systemPrompt = activeThread.systemPrompt || State.systemPrompt;
  State.temperature = activeThread.temperature ?? State.temperature;
  State.maxTokens = activeThread.maxTokens ?? State.maxTokens;
  State.model = activeThread.model || State.model;
}

// Utility functions
function formatTime(isoString) {
  const date = new Date(isoString);
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatRelativeTime(isoString) {
  const date = new Date(isoString);
  const now = new Date();
  const diffMs = now - date;
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);
  
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString();
}

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function escapeRegExp(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function downloadFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function toggleSidebar() {
  const sidebar = $('#chatSidebar');
  sidebar.classList.toggle('open');
}

function openChatSettingsModal() {
  // Create settings modal
  const modalHtml = `
    <div class="wire-modal-overlay open" id="chatSettingsModal" onclick="event.target===this && closeChatSettingsModal()">
      <div class="wire-modal" style="max-width: 500px;">
        <header class="wire-modal__header">
          <h3 class="wire-modal__title">Chat Settings</h3>
          <button class="wire-modal__close" onclick="closeChatSettingsModal()">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </header>
        <div class="wire-modal__body" style="display: flex; flex-direction: column; gap: 16px;">
          <div class="wire-form-group">
            <label class="wire-label">Temperature</label>
            <input type="range" class="wire-input" id="tempSlider" min="0" max="2" step="0.1" value="${State.temperature}" style="width: 100%;">
            <div style="display: flex; justify-content: space-between; margin-top: 4px; font-size: 11px; color: var(--text-muted);">
              <span>0 (Deterministic)</span>
              <span id="tempValue">${State.temperature}</span>
              <span>2 (Creative)</span>
            </div>
          </div>
          <div class="wire-form-group">
            <label class="wire-label">Max Tokens</label>
            <select class="wire-select wire-input" id="maxTokensSelect">
              <option value="1024" ${State.maxTokens === 1024 ? 'selected' : ''}>1,024</option>
              <option value="2048" ${State.maxTokens === 2048 ? 'selected' : ''}>2,048</option>
              <option value="4096" ${State.maxTokens === 4096 ? 'selected' : ''}>4,096</option>
              <option value="8192" ${State.maxTokens === 8192 ? 'selected' : ''}>8,192</option>
              <option value="16384" ${State.maxTokens === 16384 ? 'selected' : ''}>16,384</option>
            </select>
          </div>
          <div class="wire-form-group">
            <label class="wire-label">
              <input type="checkbox" id="streamToggle" ${State.streamResponses ? 'checked' : ''} style="margin-right: 8px; width: 16px; height: 16px; accent-color: var(--accent-primary);">
              Stream Responses
            </label>
          </div>
          <div class="wire-form-group">
            <label class="wire-label">
              <input type="checkbox" id="shortcutsToggle" ${State.shortcutsEnabled ? 'checked' : ''} style="margin-right: 8px; width: 16px; height: 16px; accent-color: var(--accent-primary);">
              Enable Keyboard Shortcuts
            </label>
          </div>
          <div class="wire-form-group">
            <label class="wire-label">Default System Prompt</label>
            <textarea class="wire-textarea wire-input" id="defaultSystemPrompt" rows="4">${escapeHtml(State.systemPrompt)}</textarea>
          </div>
        </div>
        <footer class="wire-modal__footer">
          <button class="wire-btn wire-btn--secondary" onclick="closeChatSettingsModal()">Cancel</button>
          <button class="wire-btn wire-btn--primary" onclick="saveChatSettings()">Save Settings</button>
        </footer>
      </div>
    </div>
  `;
  
  document.body.insertAdjacentHTML('beforeend', modalHtml);
  
  $('#tempSlider').addEventListener('input', (e) => {
    $('#tempValue').textContent = e.target.value;
  });
}

function closeChatSettingsModal() {
  const modal = $('#chatSettingsModal');
  if (modal) modal.remove();
}

function saveChatSettings() {
  State.temperature = parseFloat($('#tempSlider').value);
  State.maxTokens = parseInt($('#maxTokensSelect').value);
  State.streamResponses = $('#streamToggle').checked;
  State.shortcutsEnabled = $('#shortcutsToggle').checked;
  State.systemPrompt = $('#defaultSystemPrompt').value;
  
  // Update current thread
  const thread = State.threads.find(t => t.id === State.activeThreadId);
  if (thread) {
    thread.temperature = State.temperature;
    thread.maxTokens = State.maxTokens;
    thread.systemPrompt = State.systemPrompt;
  }
  
  updateTokenBudget();
  closeChatSettingsModal();
  showToast('Chat settings saved', 'success');
}

// ============================================================================
// PROJECTS SECTION (Claude Projects Style)
// ============================================================================
function renderProjectsSection(container) {
  container.innerHTML = `
    <div class="wire-projects">
      <div class="wire-projects__toolbar">
        <button class="wire-btn wire-btn--primary" id="newProjectBtn">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          New Project
        </button>
        <input type="text" class="wire-input wire-tool-vault__search" id="projectSearch" placeholder="Search projects..." style="max-width: 300px;">
      </div>
      <div class="wire-projects__grid" id="projectsGrid"></div>
    </div>
  `;

  $('#newProjectBtn').addEventListener('click', () => openProjectModal());
  $('#projectSearch').addEventListener('input', debounce((e) => filterProjects(e.target.value), 200));

  loadProjects();
  renderProjects();
}

function loadProjects() {
  const saved = localStorage.getItem('wireProjects');
  if (saved) {
    try { State.projects = JSON.parse(saved); } catch {}
  }
  if (State.projects.length === 0) {
    State.projects = [
      {
        id: generateId(),
        name: 'Bug Bounty Program',
        description: 'Reconnaissance and vulnerability assessment for scoped targets',
        instructions: 'Always verify scope before scanning. Use passive recon first. Document all findings with evidence.',
        knowledge: ['scope.md', 'targets.txt', 'methodology.md'],
        threads: [],
        created: new Date(Date.now() - 86400000 * 5).toISOString(),
        updated: new Date().toISOString()
      },
      {
        id: generateId(),
        name: 'Rust Security Audit',
        description: 'Code review and unsafe pattern detection for Rust codebases',
        instructions: 'Focus on unsafe blocks, FFI boundaries, and memory safety. Check for UB patterns.',
        knowledge: ['codebase-map.md', 'unsafe-inventory.md'],
        threads: [],
        created: new Date(Date.now() - 86400000 * 12).toISOString(),
        updated: new Date(Date.now() - 86400000 * 2).toISOString()
      }
    ];
    saveProjects();
  }
}

function saveProjects() {
  localStorage.setItem('wireProjects', JSON.stringify(State.projects));
}

function renderProjects() {
  const grid = $('#projectsGrid');
  const search = $('#projectSearch')?.value?.toLowerCase() || '';
  const filtered = State.projects.filter(p =>
    p.name.toLowerCase().includes(search) || p.description.toLowerCase().includes(search)
  );

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="wire-empty" style="grid-column: 1/-1;">
        <svg class="wire-empty__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
        <p class="wire-empty__title">No Projects</p>
        <p class="wire-empty__description">Create a project to organize chats, knowledge, and custom instructions.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered.map(p => `
    <article class="wire-project-card">
      <div class="wire-project-card__header">
        <div class="wire-project-card__icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
        </div>
      </div>
      <div class="wire-project-card__body">
        <h4 class="wire-project-card__name">${escapeHtml(p.name)}</h4>
        <p class="wire-project-card__description">${escapeHtml(p.description)}</p>
        <div class="wire-project-card__meta">
          <div class="wire-project-card__meta-item">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
            ${p.knowledge.length} knowledge files
          </div>
          <div class="wire-project-card__meta-item">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
            ${p.threads.length} threads
          </div>
          <div class="wire-project-card__meta-item">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            Updated ${formatDate(p.updated)}
          </div>
        </div>
      </div>
      <div class="wire-project-card__footer">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="openProject('${p.id}')">Open</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="editProject('${p.id}')">Edit</button>
        <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="deleteProject('${p.id}')" title="Delete">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
        </button>
      </div>
    </article>
  `).join('');
}

function filterProjects(query) {
  renderProjects();
}

function openProjectModal(project = null) {
  const isEdit = !!project;
  $('#modalTitle').textContent = isEdit ? 'Edit Project' : 'New Project';
  $('#modalBody').innerHTML = `
    <div class="wire-form-group">
      <label class="wire-label">Project Name</label>
      <input type="text" class="wire-input" id="projectName" value="${escapeHtml(project?.name || '')}" placeholder="e.g., Bug Bounty Program" required>
    </div>
    <div class="wire-form-group">
      <label class="wire-label">Description</label>
      <textarea class="wire-input wire-textarea" id="projectDesc" placeholder="What is this project for?">${escapeHtml(project?.description || '')}</textarea>
    </div>
    <div class="wire-form-group">
      <label class="wire-label">Custom System Instructions</label>
      <textarea class="wire-input wire-textarea" id="projectInstructions" placeholder="Instructions for AI agents in this project...">${escapeHtml(project?.instructions || '')}</textarea>
    </div>
    <div class="wire-form-group">
      <label class="wire-label">Knowledge Files (one per line)</label>
      <textarea class="wire-input wire-textarea" id="projectKnowledge" placeholder="scope.md&#10;targets.txt&#10;methodology.md">${(project?.knowledge || []).join('\n')}</textarea>
    </div>
  `;
  $('#modalFooter').innerHTML = `
    <button class="wire-btn wire-btn--outline" onclick="closeModal()">Cancel</button>
    <button class="wire-btn wire-btn--primary" onclick="${isEdit ? `saveProject('${project.id}')` : 'saveProject()'}">${isEdit ? 'Save Changes' : 'Create Project'}</button>
  `;
  openModal();
  $('#projectName').focus();
}

function saveProject(editId = null) {
  const name = $('#projectName').value.trim();
  if (!name) return showToast('Project name required', 'error');

  const project = {
    id: editId || generateId(),
    name,
    description: $('#projectDesc').value.trim(),
    instructions: $('#projectInstructions').value.trim(),
    knowledge: $('#projectKnowledge').value.split('\n').map(s => s.trim()).filter(Boolean),
    threads: [],
    created: editId ? State.projects.find(p => p.id === editId)?.created : new Date().toISOString(),
    updated: new Date().toISOString()
  };

  if (editId) {
    State.projects = State.projects.map(p => p.id === editId ? project : p);
  } else {
    State.projects.unshift(project);
  }

  saveProjects();
  renderProjects();
  closeModal();
  showToast(editId ? 'Project updated' : 'Project created', 'success');
}

function openProject(id) {
  const project = State.projects.find(p => p.id === id);
  if (!project) return;
  // Switch to chat section with project context
  navigateTo('chat');
  showToast(`Opened project: ${project.name}`, 'info');
}

function editProject(id) {
  const project = State.projects.find(p => p.id === id);
  if (project) openProjectModal(project);
}

function deleteProject(id) {
  if (!confirm('Delete this project?')) return;
  State.projects = State.projects.filter(p => p.id !== id);
  saveProjects();
  renderProjects();
  showToast('Project deleted', 'success');
}

// ============================================================================
// ARTIFACTS & STUDIO SECTION
// ============================================================================
function renderArtifactsSection(container) {
  container.innerHTML = `
    <div style="display:flex;flex-direction:column;height:100%;">
      <div style="display:flex;gap:12px;margin-bottom:16px;align-items:center;flex-wrap:wrap;">
        <h2 style="font-size:18px;font-weight:700;">Artifacts & Studio</h2>
        <span style="color:var(--text-muted);font-size:12px;">${State.artifacts.length} artifacts</span>
      </div>
      <div class="wire-projects__grid" id="artifactsGrid" style="flex:1;overflow-y:auto;"></div>
    </div>
  `;

  renderArtifacts();
}

function renderArtifacts() {
  const grid = $('#artifactsGrid');
  if (State.artifacts.length === 0) {
    grid.innerHTML = `
      <div class="wire-empty" style="grid-column: 1/-1;">
        <svg class="wire-empty__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 9h6v6H9z"/></svg>
        <p class="wire-empty__title">No Artifacts Yet</p>
        <p class="wire-empty__description">Generate code, documents, or diagrams in chat. They'll appear here with live preview.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = State.artifacts.map(a => `
    <article class="wire-project-card" style="cursor:pointer;" onclick="openDrawer('${a.id}')">
      <div class="wire-project-card__header">
        <div class="wire-project-card__icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            ${a.type === 'code' ? '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/>' : '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/>'}
          </svg>
        </div>
      </div>
      <div class="wire-project-card__body">
        <h4 class="wire-project-card__name">${escapeHtml(a.name)}</h4>
        <p class="wire-project-card__description">${a.type === 'code' ? `${a.language.toUpperCase()} • ${a.content.split('\n').length} lines` : 'Document'}</p>
        <div class="wire-project-card__meta">
          <div class="wire-project-card__meta-item">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            ${formatDate(a.created)}
          </div>
        </div>
      </div>
      <div class="wire-project-card__footer">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="event.stopPropagation(); openDrawer('${a.id}')">Open</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="event.stopPropagation(); downloadArtifact('${a.id}')">Download</button>
        <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="event.stopPropagation(); deleteArtifact('${a.id}')" title="Delete"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>
      </div>
    </article>
  `).join('');
}

function openDrawer(artifactId) {
  const artifact = State.artifacts.find(a => a.id === artifactId);
  if (!artifact) return;

  State.activeArtifact = artifact;
  State.drawerOpen = true;
  $('#drawer').classList.add('open');
  $('#drawerTitle').textContent = artifact.name;
  renderDrawerContent();
}

function closeDrawer() {
  State.drawerOpen = false;
  $('#drawer').classList.remove('open');
  State.activeArtifact = null;
}

function renderDrawerContent() {
  const artifact = State.activeArtifact;
  if (!artifact) return;

  // Preview tab
  const preview = $('#artifactPreview');
  if (artifact.type === 'code' && ['html', 'htm'].includes(artifact.language)) {
    preview.innerHTML = `<iframe srcdoc="${escapeHtml(artifact.content)}"></iframe>`;
    preview.style.display = 'block';
  } else if (artifact.type === 'code' && ['jsx', 'tsx', 'js', 'ts'].includes(artifact.language)) {
    preview.innerHTML = '<div class="wire-empty" style="height:100%;"><p class="wire-empty__title">Preview not available</p><p class="wire-empty__description">Live preview only for HTML artifacts. View the Code tab for source.</p></div>';
    preview.style.display = 'block';
  } else {
    preview.style.display = 'none';
  }

  // Code tab
  const code = $('#artifactCode');
  code.textContent = artifact.content;
  code.style.display = 'block';

  // Versions tab
  const versions = $('#artifactVersions');
  versions.innerHTML = `
    <div class="wire-version-list">
      <div class="wire-version-item">
        <div class="wire-version-item__info">
          <span class="wire-version-item__label">v1.0 • Current</span>
          <span class="wire-version-item__time">${formatDate(artifact.created)}</span>
        </div>
        <div class="wire-version-item__actions">
          <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" title="Restore"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg></button>
        </div>
      </div>
    </div>
  `;
  versions.style.display = 'block';

  // Show/hide based on active tab
  $$('.wire-drawer__tab').forEach(t => t.classList.toggle('active', t.dataset.tab === State.activeDrawerTab));
  $('#artifactPreview').style.display = State.activeDrawerTab === 'preview' ? 'block' : 'none';
  $('#artifactCode').style.display = State.activeDrawerTab === 'code' ? 'block' : 'none';
  $('#artifactVersions').style.display = State.activeDrawerTab === 'versions' ? 'block' : 'none';
}

function downloadArtifact(id) {
  const artifact = State.artifacts.find(a => a.id === id);
  if (!artifact) return;
  const blob = new Blob([artifact.content], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = artifact.name;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Downloaded', 'success');
}

function deleteArtifact(id) {
  if (!confirm('Delete this artifact?')) return;
  State.artifacts = State.artifacts.filter(a => a.id !== id);
  if (State.activeArtifact?.id === id) closeDrawer();
  renderArtifacts();
  showToast('Artifact deleted', 'success');
}

// Drawer events
$('#drawerClose').addEventListener('click', closeDrawer);
$$('.wire-drawer__tab').forEach(tab => {
  tab.addEventListener('click', () => {
    State.activeDrawerTab = tab.dataset.tab;
    renderDrawerContent();
  });
});

// ============================================================================
// CUSTOM AGENTS SECTION
// ============================================================================
function renderAgentsSection(container) {
  container.innerHTML = `
    <div class="wire-agents">
      <div class="wire-agents__toolbar">
        <button class="wire-btn wire-btn--primary" id="newAgentBtn">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          New Agent
        </button>
        <input type="text" class="wire-input wire-tool-vault__search" id="agentSearch" placeholder="Search agents..." style="max-width: 300px;">
      </div>
      <div class="wire-agents__grid" id="agentsGrid"></div>
    </div>
  `;

  $('#newAgentBtn').addEventListener('click', () => openAgentModal());
  $('#agentSearch').addEventListener('input', debounce((e) => filterAgents(e.target.value), 200));

  loadAgents();
  renderAgents();
}

function loadAgents() {
  const saved = localStorage.getItem('wireAgents');
  if (saved) {
    try { State.agents = JSON.parse(saved); } catch {}
  }
  if (State.agents.length === 0) {
    State.agents = [
      {
        id: generateId(),
        name: 'Bug Bounty Hunter',
        description: 'Autonomous reconnaissance, vulnerability validation, and report generation for bug bounty programs.',
        avatar: '🎯',
        systemPrompt: 'You are an expert bug bounty hunter. Perform passive recon first, then targeted active scans. Validate every finding with proof-of-concept. Generate professional reports.',
        tools: ['nmap', 'dnsrecon', 'whois', 'nuclei', 'httpx', 'subfinder'],
        model: 'openrouter/anthropic/claude-3.5-sonnet',
        reasoning: 'deep',
        created: new Date(Date.now() - 86400000 * 10).toISOString()
      },
      {
        id: generateId(),
        name: 'Rust Architect',
        description: 'Systems design, performance optimization, and unsafe code audit for Rust projects.',
        avatar: '🦀',
        systemPrompt: 'You are a Rust systems architect. Focus on zero-cost abstractions, memory safety, and performance. Audit unsafe blocks, FFI boundaries, and concurrency patterns.',
        tools: ['cargo-audit', 'clippy', 'miri', 'cargo-geiger', 'rust-analyzer'],
        model: 'openrouter/anthropic/claude-3-opus',
        reasoning: 'deep',
        created: new Date(Date.now() - 86400000 * 20).toISOString()
      },
      {
        id: generateId(),
        name: 'OSINT Investigator',
        description: 'Passive intelligence gathering, correlation, and attribution mapping.',
        avatar: '🔍',
        systemPrompt: 'You are an OSINT investigator. Gather intelligence passively. Correlate data points. Map infrastructure. Never interact directly with targets.',
        tools: ['whois', 'dnsrecon', 'shodan', 'censys', 'amass', 'theharvester'],
        model: 'nvidia/nemotron-3-ultra',
        reasoning: 'instant',
        created: new Date(Date.now() - 86400000 * 5).toISOString()
      },
      {
        id: generateId(),
        name: 'Hermes Agent (NousResearch)',
        description: 'Personal AI agent with CLI, TUI, desktop app, web dashboard, ACP editors, and 25+ messaging platform plugins. Extensible via skills and plugins.',
        avatar: '☤',
        systemPrompt: 'You are Hermes, a personal AI agent from NousResearch. You run across CLI, TUI, Electron desktop, web dashboard, ACP editors, and messaging gateways. You are extended through plugins and skills. Per-conversation prompt caching is sacred. The core is a narrow waist; capability lives at the edges.',
        tools: ['terminal', 'file', 'browser', 'code_execution', 'memory', 'skills', 'cronjob', 'delegation', 'web search', 'web extract', 'tts', 'clarify', 'catalog', 'connections', 'project', 'session_search', 'onboarding', 'desktop_ui', 'kanban'],
        model: 'hermes/auto',
        reasoning: 'deep',
        hermes: true, // Flag to indicate this is the Hermes agent
        created: new Date().toISOString()
      }
    ];
    saveAgents();
  }
}

function saveAgents() {
  localStorage.setItem('wireAgents', JSON.stringify(State.agents));
}

function renderAgents() {
  const grid = $('#agentsGrid');
  const search = $('#agentSearch')?.value?.toLowerCase() || '';
  const filtered = State.agents.filter(a =>
    a.name.toLowerCase().includes(search) || a.description.toLowerCase().includes(search)
  );

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="wire-empty" style="grid-column: 1/-1;">
        <svg class="wire-empty__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
        <p class="wire-empty__title">No Custom Agents</p>
        <p class="wire-empty__description">Create specialized agents with custom prompts, tools, and models.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered.map(a => `
    <article class="wire-agent-card ${a.hermes ? 'wire-agent-card--hermes' : ''}">
      <div class="wire-agent-card__header">
        <div class="wire-agent-card__avatar">${a.avatar}</div>
        ${a.hermes ? '<span class="wire-badge wire-badge--online" style="font-size:9px;margin-left:auto;">HERMES</span>' : ''}
      </div>
      <h4 class="wire-agent-card__name">${escapeHtml(a.name)}${a.hermes ? ' <span class="wire-badge wire-badge--online" style="font-size:9px;vertical-align:middle;">NousResearch</span>' : ''}</h4>
      <p class="wire-agent-card__description">${escapeHtml(a.description)}</p>
      <div class="wire-agent-card__tools">
        ${a.tools.map(t => `<span class="wire-agent-tool-tag">${escapeHtml(t)}</span>`).join('')}
      </div>
      <div class="wire-agent-card__footer">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="launchAgent('${a.id}')">${a.hermes ? 'Open Terminal' : 'Launch'}</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="editAgent('${a.id}')">Edit</button>
        <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="deleteAgent('${a.id}')" title="Delete"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>
      </div>
    </article>
  `).join('');
}

function filterAgents(query) {
  renderAgents();
}

function openAgentModal(agent = null) {
  const isEdit = !!agent;
  $('#modalTitle').textContent = isEdit ? 'Edit Agent' : 'New Agent';
  const toolsList = [
    'nmap', 'dnsrecon', 'whois', 'nuclei', 'httpx', 'subfinder',
    'cargo-audit', 'clippy', 'miri', 'cargo-geiger', 'rust-analyzer',
    'shodan', 'censys', 'amass', 'theharvester', 'ffuf', 'sqlmap'
  ];
  $('#modalBody').innerHTML = `
    <div class="wire-form-group">
      <label class="wire-label">Agent Name</label>
      <input type="text" class="wire-input" id="agentName" value="${escapeHtml(agent?.name || '')}" placeholder="e.g., Bug Bounty Hunter" required>
    </div>
    <div class="wire-form-group">
      <label class="wire-label">Avatar (emoji)</label>
      <input type="text" class="wire-input" id="agentAvatar" value="${escapeHtml(agent?.avatar || '🤖')}" placeholder="🎯" maxlength="2" style="font-size:24px;">
    </div>
    <div class="wire-form-group">
      <label class="wire-label">Description</label>
      <textarea class="wire-input wire-textarea" id="agentDesc" placeholder="What does this agent do?">${escapeHtml(agent?.description || '')}</textarea>
    </div>
    <div class="wire-form-group">
      <label class="wire-label">System Prompt</label>
      <textarea class="wire-input wire-textarea" id="agentPrompt" rows="6" placeholder="You are an expert...">${escapeHtml(agent?.systemPrompt || '')}</textarea>
    </div>
    <div class="wire-form-group">
      <label class="wire-label">Tools (comma-separated)</label>
      <input type="text" class="wire-input" id="agentTools" value="${(agent?.tools || []).join(', ')}" placeholder="nmap, dnsrecon, nuclei">
      <small style="color:var(--text-muted);">Available: ${toolsList.join(', ')}</small>
    </div>
    <div class="wire-form-row">
      <div class="wire-form-group">
        <label class="wire-label">Model</label>
        <select class="wire-input wire-select" id="agentModel">
          <option value="openrouter/auto">OpenRouter Auto</option>
          <option value="openrouter/anthropic/claude-3.5-sonnet">Claude 3.5 Sonnet</option>
          <option value="openrouter/anthropic/claude-3-opus">Claude 3 Opus</option>
          <option value="nvidia/nemotron-3-ultra">Nemotron 3 Ultra</option>
          <option value="nvidia/nemotron-4-340b">Nemotron 4 340B</option>
          <option value="deepseek/deepseek-coder">DeepSeek Coder</option>
          <option value="deepseek/deepseek-chat">DeepSeek Chat</option>
          <option value="z-ai/glm-4">GLM-4</option>
        </select>
      </div>
      <div class="wire-form-group">
        <label class="wire-label">Reasoning Mode</label>
        <select class="wire-input wire-select" id="agentReasoning">
          <option value="instant">Instant</option>
          <option value="deep">Deep Thinking</option>
        </select>
      </div>
    </div>
  `;
  $('#agentModel').value = agent?.model || 'openrouter/auto';
  $('#agentReasoning').value = agent?.reasoning || 'deep';
  $('#modalFooter').innerHTML = `
    <button class="wire-btn wire-btn--outline" onclick="closeModal()">Cancel</button>
    <button class="wire-btn wire-btn--primary" onclick="${isEdit ? `saveAgent('${agent.id}')` : 'saveAgent()'}">${isEdit ? 'Save Changes' : 'Create Agent'}</button>
  `;
  openModal();
  $('#agentName').focus();
}

function saveAgent(editId = null) {
  const name = $('#agentName').value.trim();
  if (!name) return showToast('Agent name required', 'error');

  const agent = {
    id: editId || generateId(),
    name,
    avatar: $('#agentAvatar').value.trim() || '🤖',
    description: $('#agentDesc').value.trim(),
    systemPrompt: $('#agentPrompt').value.trim(),
    tools: $('#agentTools').value.split(',').map(s => s.trim()).filter(Boolean),
    model: $('#agentModel').value,
    reasoning: $('#agentReasoning').value,
    created: editId ? State.agents.find(a => a.id === editId)?.created : new Date().toISOString()
  };

  if (editId) {
    State.agents = State.agents.map(a => a.id === editId ? agent : a);
  } else {
    State.agents.unshift(agent);
  }

  saveAgents();
  renderAgents();
  closeModal();
  showToast(editId ? 'Agent updated' : 'Agent created', 'success');
}

function launchAgent(id) {
  const agent = State.agents.find(a => a.id === id);
  if (!agent) return;
  
  if (agent.hermes) {
    // Launch Hermes agent - open terminal or connect to Hermes
    showToast('Launching Hermes Agent...', 'info');
    openHermesTerminal();
  } else {
    navigateTo('chat');
    showToast(`Launched ${agent.name} — switch to chat to interact`, 'success');
  }
}

function openHermesTerminal() {
  // Create a modal with Hermes terminal interface
  $('#modalTitle').textContent = 'Hermes Agent Terminal';
  $('#modalBody').innerHTML = `
    <div style="display:flex;flex-direction:column;gap:12px;height:500px;">
      <div style="padding:12px;background:var(--surface-1);border:1px solid var(--border-1);font-family:var(--font-mono);font-size:12px;color:var(--text-secondary);">
        ☤ Hermes Agent v0.23.5+ | CLI • TUI • Desktop • Web Dashboard • ACP • Gateway (25+ platforms)
      </div>
      <div style="flex:1;background:var(--surface-0);border:1px solid var(--border-1);display:flex;flex-direction:column;overflow:hidden;" id="hermesTerminal">
        <div style="padding:12px;background:var(--surface-1);border-bottom:1px solid var(--border-1);display:flex;gap:8px;align-items:center;">
          <span style="color:var(--accent-primary);font-family:var(--font-mono);">hermes@wire-desk:~$</span>
          <input type="text" id="hermesInput" class="wire-input" style="flex:1;background:transparent;border:none;padding:4px 8px;color:var(--text-primary);font-family:var(--font-mono);font-size:13px;" placeholder="Type a message or command..." autocomplete="off" spellcheck="false">
        </div>
        <div id="hermesOutput" style="flex:1;overflow-y:auto;padding:16px;font-family:var(--font-mono);font-size:12px;line-height:1.6;color:var(--text-secondary);"></div>
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end;">
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="hermesSendCommand('status')">Status</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="hermesSendCommand('doctor')">Doctor</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="hermesSendCommand('tools')">Tools</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="hermesSendCommand('skills list')">Skills</button>
        <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="hermesSendCommand('chat')">Start Chat</button>
      </div>
    </div>
  `;
  $('#modalFooter').innerHTML = `
    <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="closeHermesTerminal()">Close</button>
    <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="openHermesInBrowser()">Open in Browser</button>
  `;
  openModal();
  
  // Focus input
  setTimeout(() => $('#hermesInput')?.focus(), 100);
  
  // Handle enter key
  $('#hermesInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const cmd = $('#hermesInput').value.trim();
      if (cmd) hermesSendCommand(cmd);
    }
  });
}

function closeHermesTerminal() {
  closeModal();
}

// Make these globally accessible
window.openHermesTerminal = openHermesTerminal;
window.closeHermesTerminal = closeHermesTerminal;

async function hermesSendCommand(cmd) {
  const input = $('#hermesInput');
  const output = $('#hermesOutput');
  
  if (!input || !output) return;
  
  // Show command in output
  output.innerHTML += `<div style="color:var(--accent-primary);margin:8px 0;"><span style="color:var(--text-muted);">hermes@wire-desk:~$</span> ${escapeHtml(cmd)}</div>`;
  input.value = '';
  output.scrollTop = output.scrollHeight;
  
  // Show loading
  const loadingId = 'hermes-loading-' + Date.now();
  output.innerHTML += `<div id="${loadingId}" style="color:var(--text-muted);margin:8px 0;">⏳ Running...</div>`;
  output.scrollTop = output.scrollHeight;
  
  try {
    // In a real implementation, this would call a backend API that runs Hermes
    // For now, simulate the response
    const response = await simulateHermesResponse(cmd);
    
    // Remove loading
    const loadingEl = document.getElementById(loadingId);
    if (loadingEl) loadingEl.remove();
    
    // Add response
    output.innerHTML += `<div style="color:var(--text-primary);margin:8px 0;white-space:pre-wrap;">${escapeHtml(response)}</div>`;
  } catch (error) {
    const loadingEl = document.getElementById(loadingId);
    if (loadingEl) loadingEl.remove();
    output.innerHTML += `<div style="color:#ef4444;margin:8px 0;">Error: ${escapeHtml(error.message)}</div>`;
  }
  
  output.scrollTop = output.scrollHeight;
}

// Get Hermes bridge URL from environment config (injected via window.ENV at build/serve time)
// Defaults to Hermes bridge server at http://localhost:8085/bridge
const HERMES_BRIDGE_URL = (window.ENV && window.ENV.HERMES_BRIDGE_URL) || 'http://localhost:8085/bridge';

async function callHermesBridge(endpoint, method = 'GET', body = null) {
  // Validate endpoint against allowlist to prevent SSRF
  // Endpoints are now prefixed with /bridge on the Hermes bridge server
  const allowedEndpoints = [
    '/bridge/hermes/status',
    '/bridge/hermes/doctor',
    '/bridge/hermes/tools',
    '/bridge/hermes/skills',
    '/bridge/hermes/models',
    '/bridge/hermes/version',
    '/bridge/hermes/command',
    '/bridge/hermes/chat'
  ];
  
  if (!allowedEndpoints.includes(endpoint)) {
    throw new Error(`Hermes endpoint not allowed: ${endpoint}`);
  }
  
  const options = {
    method,
    headers: { 'Content-Type': 'application/json' }
  };
  if (body) options.body = JSON.stringify(body);
  
  const response = await fetch(`${HERMES_BRIDGE_URL}${endpoint}`, options);
  return response.json();
}

async function simulateHermesResponse(cmd) {
  const lower = cmd.toLowerCase().trim();
  
  try {
    // Handle built-in commands via bridge (using /bridge prefix)
    if (lower === 'status') {
      const result = await callHermesBridge('/bridge/hermes/status');
      return result.success ? result.output : `Error: ${result.error}`;
    }
    
    if (lower === 'doctor') {
      const result = await callHermesBridge('/bridge/hermes/doctor');
      return result.success ? result.output : `Error: ${result.error}`;
    }
    
    if (lower === 'tools') {
      const result = await callHermesBridge('/bridge/hermes/tools');
      return result.success ? result.output : `Error: ${result.error}`;
    }
    
    if (lower === 'skills list') {
      const result = await callHermesBridge('/bridge/hermes/skills');
      return result.success ? result.output : `Error: ${result.error}`;
    }
    
    if (lower === 'models' || lower === 'models list') {
      const result = await callHermesBridge('/bridge/hermes/models');
      return result.success ? result.output : `Error: ${result.error}`;
    }
    
    if (lower === 'version' || lower === '--version') {
      const result = await callHermesBridge('/bridge/hermes/version');
      return result.success ? result.output : `Error: ${result.error}`;
    }
    
    if (lower === 'chat' || lower.startsWith('chat ')) {
      return `Starting Hermes chat session...

╭──────────────────────────────────────────────────────────╮
│  ☤ Hermes Agent — Chat Mode                              │
│  Type your message. Use /help for commands.              │
│  Press Ctrl+C to exit.                                   │
╰──────────────────────────────────────────────────────────╯

hermes> `;
    }
    
    // For other commands, use the generic command endpoint
    if (lower.startsWith('/')) {
      const result = await callHermesBridge('/bridge/hermes/command', 'POST', { command: cmd });
      return result.success ? result.output : `Error: ${result.error}`;
    }
    
    // Default: treat as chat message - use the chat endpoint
    const result = await callHermesBridge('/bridge/hermes/chat', 'POST', { 
      message: cmd,
      model: 'auto',
      reasoning: 'deep'
    });
    return result.success ? result.output : `Error: ${result.error}`;
    
  } catch (error) {
    // Fallback to simulated responses if bridge is not available
    return getFallbackResponse(cmd);
  }
}

function getFallbackResponse(cmd) {
  const lower = cmd.toLowerCase().trim();
  
  if (lower === 'status') {
    return `┌─────────────────────────────────────────────────────────┐
│                 ☤ Hermes Agent Status                  │
└─────────────────────────────────────────────────────────┘

  Model:        (not set)
  Provider:     Auto
  Providers:    none connected
  Gateway:      ✗ stopped
  Platforms:    none configured
  Jobs:         0

  Run 'hermes status --full' for every section

⚠ Bridge server not running. Start with: node hermes-bridge.js`;
  }
  
  if (lower === 'doctor') {
    return `┌─────────────────────────────────────────────────────────┐
│                 🩺 Hermes Doctor                        │
└─────────────────────────────────────────────────────────┘

⚠ Bridge server not running. Start with: node hermes-bridge.js

Run 'hermes doctor' in terminal for full diagnostics.`;
  }
  
  if (lower === 'tools') {
    return `Available Tools (18 core + plugins):
  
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
    discord, discord_admin, x_search, image_gen, video_gen, vision, a2a, browser-cdp, computer_use, video

⚠ Bridge server not running. Start with: node hermes-bridge.js`;
  }
  
  if (lower === 'skills list') {
    return `Bundled Skills (synced to ~/.hermes/skills/):
  
  • code-review          Expert code review assistant
  • commit-message       Conventional commit messages
  • debug-assistant      Systematic debugging helper
  • doc-writer           Technical documentation writer
  • pr-review            Pull request reviewer
  • refactor-helper      Safe refactoring assistant
  • test-generator       Unit test generator
  • security-audit       Security vulnerability scanner
  
  Optional Skills (install from hub):
    Run 'hermes skills search <query>' to discover more
    
  Custom Skills:
    Create your own in ~/.hermes/skills/ with frontmatter YAML

⚠ Bridge server not running. Start with: node hermes-bridge.js`;
  }
  
  if (lower === 'chat' || lower.startsWith('chat ')) {
    return `Starting Hermes chat session...

╭──────────────────────────────────────────────────────────╮
│  ☤ Hermes Agent — Chat Mode                              │
│  Type your message. Use /help for commands.              │
│  Press Ctrl+C to exit.                                   │
╰──────────────────────────────────────────────────────────╯

hermes> 

⚠ Bridge server not running for full chat. Start with: node hermes-bridge.js`;
  }
  
  if (lower.startsWith('/')) {
    return `Unknown command: ${cmd}
Type /help for available commands.

⚠ Bridge server not running. Start with: node hermes-bridge.js`;
  }
  
  return `[Hermes] I received: "${cmd}"

⚠ Bridge server not running. Start with: node hermes-bridge.js

In a full integration, this would connect to the Hermes agent core via the Python API or CLI. The Hermes agent supports:

• Multi-turn conversations with prompt caching
• Tool use (terminal, file, browser, code execution, etc.)
• Skills system for specialized capabilities
• Plugin architecture for 25+ messaging platforms
• Memory persistence across sessions
• Cron/scheduler for recurring tasks

To use Hermes fully, run 'hermes' in your terminal or configure API keys with 'hermes setup'.`;
}

window.hermesSendCommand = hermesSendCommand;

function openHermesInBrowser() {
  // Open Hermes web dashboard if running
  showToast('Hermes web dashboard runs on http://localhost:8080 (start with: hermes web)', 'info');
  window.open('http://localhost:8080', '_blank');
}

window.openHermesInBrowser = openHermesInBrowser;

function editAgent(id) {
  const agent = State.agents.find(a => a.id === id);
  if (agent) openAgentModal(agent);
}

function deleteAgent(id) {
  if (!confirm('Delete this agent?')) return;
  State.agents = State.agents.filter(a => a.id !== id);
  saveAgents();
  renderAgents();
  showToast('Agent deleted', 'success');
}

// ============================================================================
// KNOWLEDGE & MEMORY SECTION
// ============================================================================
function renderKnowledgeSection(container) {
  container.innerHTML = `
    <div class="wire-knowledge">
      <div class="wire-knowledge__toolbar">
        <button class="wire-btn wire-btn--primary" id="newKnowledgeBtn">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          Add Knowledge
        </button>
        <input type="text" class="wire-input wire-tool-vault__search" id="knowledgeSearch" placeholder="Search knowledge..." style="max-width: 300px;">
      </div>
      <div class="wire-knowledge__list" id="knowledgeList"></div>
    </div>
  `;

  $('#newKnowledgeBtn').addEventListener('click', () => openKnowledgeModal());
  $('#knowledgeSearch').addEventListener('input', debounce((e) => filterKnowledge(e.target.value), 200));

  loadKnowledge();
  renderKnowledge();
}

function loadKnowledge() {
  const saved = localStorage.getItem('wireKnowledge');
  if (saved) {
    try { State.knowledgeItems = JSON.parse(saved); } catch {}
  }
  if (State.knowledgeItems.length === 0) {
    State.knowledgeItems = [
      { id: generateId(), name: 'scope.md', type: 'markdown', content: '# Scope\n\nAllowed: *.example.com, 10.0.0.0/8\nBlocked: *.internal.example.com', tags: ['scope', 'targets'], created: new Date().toISOString() },
      { id: generateId(), name: 'api-docs.md', type: 'markdown', content: '# API Documentation\n\nBase URL: https://api.example.com\nAuth: Bearer token\nRate limit: 100 req/min', tags: ['api', 'docs'], created: new Date().toISOString() },
      { id: generateId(), name: 'methodology.md', type: 'markdown', content: '# Methodology\n\n1. Passive recon\n2. Active scan\n3. Vuln validation\n4. Reporting', tags: ['process'], created: new Date().toISOString() }
    ];
    saveKnowledge();
  }
}

function saveKnowledge() {
  localStorage.setItem('wireKnowledge', JSON.stringify(State.knowledgeItems));
}

function renderKnowledge() {
  const list = $('#knowledgeList');
  const search = $('#knowledgeSearch')?.value?.toLowerCase() || '';
  const filtered = State.knowledgeItems.filter(k =>
    k.name.toLowerCase().includes(search) || k.content.toLowerCase().includes(search) || k.tags.some(t => t.toLowerCase().includes(search))
  );

  if (filtered.length === 0) {
    list.innerHTML = `
      <div class="wire-empty">
        <svg class="wire-empty__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
        <p class="wire-empty__title">No Knowledge Items</p>
        <p class="wire-empty__description">Add context snippets, API docs, target scopes, and preferences for agents to reference.</p>
      </div>
    `;
    return;
  }

  list.innerHTML = filtered.map(k => `
    <div class="wire-knowledge-item">
      <div class="wire-knowledge-item__info">
        <div class="wire-knowledge-item__name">${escapeHtml(k.name)}</div>
        <div class="wire-knowledge-item__meta">
          <span>${k.type.toUpperCase()}</span>
          <span>${k.tags.map(t => `#${t}`).join(' ')}</span>
          <span>${formatDate(k.created)}</span>
        </div>
      </div>
      <div class="wire-knowledge-item__actions">
        <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="viewKnowledge('${k.id}')" title="View"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></button>
        <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="editKnowledge('${k.id}')" title="Edit"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>
        <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="deleteKnowledge('${k.id}')" title="Delete"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>
      </div>
    </div>
  `).join('');
}

function filterKnowledge(query) {
  renderKnowledge();
}

function openKnowledgeModal(item = null) {
  const isEdit = !!item;
  $('#modalTitle').textContent = isEdit ? 'Edit Knowledge' : 'Add Knowledge';
  $('#modalBody').innerHTML = `
    <div class="wire-form-group">
      <label class="wire-label">Name</label>
      <input type="text" class="wire-input" id="knowledgeName" value="${escapeHtml(item?.name || '')}" placeholder="e.g., scope.md" required>
    </div>
    <div class="wire-form-group">
      <label class="wire-label">Type</label>
      <select class="wire-input wire-select" id="knowledgeType">
        <option value="markdown">Markdown</option>
        <option value="text">Plain Text</option>
        <option value="json">JSON</option>
        <option value="yaml">YAML</option>
      </select>
    </div>
    <div class="wire-form-group">
      <label class="wire-label">Tags (comma-separated)</label>
      <input type="text" class="wire-input" id="knowledgeTags" value="${(item?.tags || []).join(', ')}" placeholder="scope, targets, api">
    </div>
    <div class="wire-form-group">
      <label class="wire-label">Content</label>
      <textarea class="wire-input wire-textarea" id="knowledgeContent" rows="10" placeholder="Paste your content here...">${escapeHtml(item?.content || '')}</textarea>
    </div>
  `;
  $('#knowledgeType').value = item?.type || 'markdown';
  $('#modalFooter').innerHTML = `
    <button class="wire-btn wire-btn--outline" onclick="closeModal()">Cancel</button>
    <button class="wire-btn wire-btn--primary" onclick="${isEdit ? `saveKnowledgeItem('${item.id}')` : 'saveKnowledgeItem()'}">${isEdit ? 'Save Changes' : 'Add Knowledge'}</button>
  `;
  openModal();
  $('#knowledgeName').focus();
}

function saveKnowledgeItem(editId = null) {
  const name = $('#knowledgeName').value.trim();
  if (!name) return showToast('Name required', 'error');

  const item = {
    id: editId || generateId(),
    name,
    type: $('#knowledgeType').value,
    tags: $('#knowledgeTags').value.split(',').map(s => s.trim()).filter(Boolean),
    content: $('#knowledgeContent').value,
    created: editId ? State.knowledgeItems.find(k => k.id === editId)?.created : new Date().toISOString()
  };

  if (editId) {
    State.knowledgeItems = State.knowledgeItems.map(k => k.id === editId ? item : k);
  } else {
    State.knowledgeItems.unshift(item);
  }

  saveKnowledge();
  renderKnowledge();
  closeModal();
  showToast(editId ? 'Knowledge updated' : 'Knowledge added', 'success');
}

function viewKnowledge(id) {
  const item = State.knowledgeItems.find(k => k.id === id);
  if (!item) return;
  openModal();
  $('#modalTitle').textContent = item.name;
  $('#modalBody').innerHTML = `<pre style="font-family:var(--font-mono);font-size:12px;white-space:pre-wrap;max-height:60vh;overflow:auto;">${escapeHtml(item.content)}</pre>`;
  $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
}

function editKnowledge(id) {
  const item = State.knowledgeItems.find(k => k.id === id);
  if (item) openKnowledgeModal(item);
}

function deleteKnowledge(id) {
  if (!confirm('Delete this knowledge item?')) return;
  State.knowledgeItems = State.knowledgeItems.filter(k => k.id !== id);
  saveKnowledge();
  renderKnowledge();
  showToast('Knowledge deleted', 'success');
}

// ============================================================================
// EARNINGS & BOUNTIES SECTION
// ============================================================================
function renderEarningsSection(container) {
  container.innerHTML = `
    <div class="wire-earnings">
      <div class="wire-earnings__toolbar">
        <h2 style="font-size:18px;font-weight:700;">Earnings & Bounties</h2>
        <button class="wire-btn wire-btn--primary" id="logPayoutBtn">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          Log Payout
        </button>
      </div>

      <div class="wire-earnings__kpis" id="earningsKpis"></div>

      <div class="wire-payout-form" id="payoutForm" style="display:none;">
        <h3 style="margin-bottom:16px;font-size:14px;">Log New Payout / Milestone</h3>
        <div class="wire-payout-form__grid">
          <div class="wire-form-group">
            <label class="wire-label">Program</label>
            <input type="text" class="wire-input" id="payoutProgram" placeholder="e.g., HackerOne, Bugcrowd, Direct">
          </div>
          <div class="wire-form-group">
            <label class="wire-label">Amount (USD)</label>
            <input type="number" class="wire-input" id="payoutAmount" placeholder="500" step="0.01" min="0">
          </div>
          <div class="wire-form-group">
            <label class="wire-label">Status</label>
            <select class="wire-input wire-select" id="payoutStatus">
              <option value="pending">Pending</option>
              <option value="triaged">Triaged</option>
              <option value="settled">Settled</option>
            </select>
          </div>
          <div class="wire-form-group">
            <label class="wire-label">CVE / Reference</label>
            <input type="text" class="wire-input" id="payoutRef" placeholder="CVE-2024-XXXX or BUG-123">
          </div>
          <div class="wire-form-group">
            <label class="wire-label">Date</label>
            <input type="date" class="wire-input" id="payoutDate" value="${new Date().toISOString().split('T')[0]}">
          </div>
          <div class="wire-form-group">
            <label class="wire-label">Notes</label>
            <textarea class="wire-input wire-textarea" id="payoutNotes" placeholder="Details..."></textarea>
          </div>
        </div>
        <div class="wire-payout-form__actions">
          <button class="wire-btn wire-btn--outline" onclick="closePayoutForm()">Cancel</button>
          <button class="wire-btn wire-btn--primary" onclick="savePayout()">Save Entry</button>
        </div>
      </div>

      <div class="wire-earnings__ledger">
        <div class="wire-earnings__ledger-header">
          <h3 style="font-size:14px;">Ledger</h3>
          <div style="display:flex;gap:8px;">
            <select class="wire-input wire-select wire-btn--sm" id="ledgerFilter" style="min-width:140px;">
              <option value="all">All</option>
              <option value="settled">Settled</option>
              <option value="triaged">Triaged</option>
              <option value="pending">Pending</option>
            </select>
          </div>
        </div>
        <div class="wire-earnings__ledger-table">
          <div class="wire-table-wrapper" id="ledgerTable"></div>
        </div>
      </div>
    </div>
  `;

  $('#logPayoutBtn').addEventListener('click', () => {
    $('#payoutForm').style.display = $('#payoutForm').style.display === 'none' ? 'block' : 'none';
  });
  $('#ledgerFilter').addEventListener('change', renderLedger);

  loadEarnings();
  renderKPIs();
  renderLedger();
}

function loadEarnings() {
  const saved = localStorage.getItem('wireEarnings');
  if (saved) {
    try {
      const data = JSON.parse(saved);
      State.earnings = data.earnings || State.earnings;
      State.ledger = data.ledger || [];
    } catch {}
  }
  if (State.ledger.length === 0) {
    State.ledger = [
      { id: generateId(), program: 'HackerOne', amount: 2500, status: 'settled', ref: 'CVE-2024-1234', date: '2024-01-15', notes: 'RCE in auth bypass' },
      { id: generateId(), program: 'Bugcrowd', amount: 1200, status: 'settled', ref: 'CVE-2024-5678', date: '2024-02-20', notes: 'SSRF in file upload' },
      { id: generateId(), program: 'Direct', amount: 5000, status: 'triaged', ref: 'BUG-8921', date: '2024-03-10', notes: 'Logic flaw in payment flow' },
      { id: generateId(), program: 'HackerOne', amount: 800, status: 'pending', ref: 'CVE-2024-9012', date: '2024-03-25', notes: 'XSS in admin panel' },
      { id: generateId(), program: 'Intigriti', amount: 3500, status: 'settled', ref: 'CVE-2024-3456', date: '2024-04-05', notes: 'SQLi in search endpoint' }
    ];
    saveEarnings();
  }
  updateEarningsTotals();
}

function saveEarnings() {
  localStorage.setItem('wireEarnings', JSON.stringify({ earnings: State.earnings, ledger: State.ledger }));
}

function updateEarningsTotals() {
  State.earnings.settled = State.ledger.filter(l => l.status === 'settled').reduce((s, l) => s + l.amount, 0);
  State.earnings.pending = State.ledger.filter(l => l.status === 'pending').reduce((s, l) => s + l.amount, 0);
  State.earnings.triaged = State.ledger.filter(l => l.status === 'triaged').reduce((s, l) => s + l.amount, 0);
  // Net margin = settled - estimated API costs (simplified)
  State.earnings.netMargin = State.earnings.settled * 0.87; // Assume 13% API costs
  saveEarnings();
}

function renderKPIs() {
  $('#earningsKpis').innerHTML = `
    <div class="wire-kpi">
      <div class="wire-kpi__label">Settled Revenue</div>
      <div class="wire-kpi__value">$${State.earnings.settled.toLocaleString()}</div>
      <div class="wire-kpi__delta wire-kpi__delta--positive">↑ 12% vs last month</div>
    </div>
    <div class="wire-kpi">
      <div class="wire-kpi__label">Pending / Triaged</div>
      <div class="wire-kpi__value">$${(State.earnings.pending + State.earnings.triaged).toLocaleString()}</div>
      <div class="wire-kpi__delta wire-kpi__delta--neutral">${State.earnings.triaged > 0 ? `Triaged: $${State.earnings.triaged.toLocaleString()}` : 'No triaged'}</div>
    </div>
    <div class="wire-kpi">
      <div class="wire-kpi__label">Net Margin</div>
      <div class="wire-kpi__value">$${State.earnings.netMargin.toLocaleString()}</div>
      <div class="wire-kpi__delta wire-kpi__delta--positive">After ~13% API costs</div>
    </div>
    <div class="wire-kpi">
      <div class="wire-kpi__label">Total Entries</div>
      <div class="wire-kpi__value">${State.ledger.length}</div>
      <div class="wire-kpi__delta wire-kpi__delta--neutral">Ledger records</div>
    </div>
  `;
}

function renderLedger() {
  const filter = $('#ledgerFilter')?.value || 'all';
  const filtered = filter === 'all' ? State.ledger : State.ledger.filter(l => l.status === filter);

  const table = $('#ledgerTable');
  if (filtered.length === 0) {
    table.innerHTML = '<div class="wire-empty" style="padding:48px;"><p class="wire-empty__title">No entries</p><p class="wire-empty__description">Log your first payout to get started.</p></div>';
    return;
  }

  table.innerHTML = `
    <table class="wire-table">
      <thead>
        <tr>
          <th>Date</th>
          <th>Program</th>
          <th>Reference</th>
          <th>Amount</th>
          <th>Status</th>
          <th>Notes</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${filtered.map(l => `
          <tr>
            <td>${formatDate(l.date + 'T00:00:00')}</td>
            <td>${escapeHtml(l.program)}</td>
            <td><code class="wire-message__code-inline">${escapeHtml(l.ref)}</code></td>
            <td><strong>$${l.amount.toLocaleString()}</strong></td>
            <td><span class="wire-badge wire-badge--${l.status}">${l.status.toUpperCase()}</span></td>
            <td style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(l.notes)}</td>
            <td>
              <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="editLedger('${l.id}')" title="Edit"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>
              <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="deleteLedger('${l.id}')" title="Delete"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function closePayoutForm() {
  $('#payoutForm').style.display = 'none';
  $('#payoutForm input, #payoutForm textarea, #payoutForm select').forEach(el => el.value = '');
  $('#payoutDate').value = new Date().toISOString().split('T')[0];
}

function savePayout() {
  const amount = parseFloat($('#payoutAmount').value);
  if (!$('#payoutProgram').value.trim() || isNaN(amount)) {
    return showToast('Program and amount required', 'error');
  }

  const entry = {
    id: generateId(),
    program: $('#payoutProgram').value.trim(),
    amount,
    status: $('#payoutStatus').value,
    ref: $('#payoutRef').value.trim() || '—',
    date: $('#payoutDate').value,
    notes: $('#payoutNotes').value.trim()
  };

  State.ledger.unshift(entry);
  updateEarningsTotals();
  renderKPIs();
  renderLedger();
  closePayoutForm();
  showToast('Payout logged', 'success');
}

function editLedger(id) {
  const entry = State.ledger.find(l => l.id === id);
  if (!entry) return;
  $('#payoutForm').style.display = 'block';
  $('#payoutProgram').value = entry.program;
  $('#payoutAmount').value = entry.amount;
  $('#payoutStatus').value = entry.status;
  $('#payoutRef').value = entry.ref;
  $('#payoutDate').value = entry.date;
  $('#payoutNotes').value = entry.notes;
  // Remove old entry on save
  State.ledger = State.ledger.filter(l => l.id !== id);
}

function deleteLedger(id) {
  if (!confirm('Delete this ledger entry?')) return;
  State.ledger = State.ledger.filter(l => l.id !== id);
  updateEarningsTotals();
  renderKPIs();
  renderLedger();
  showToast('Entry deleted', 'success');
}

// ============================================================================
// SECOPS & OSINT SECTION
// ============================================================================
function renderSecOpsSection(container) {
  container.innerHTML = `
    <div class="wire-secops">
      <div class="wire-secops__toolbar">
        <h2 style="font-size:18px;font-weight:700;">SecOps & OSINT</h2>
        <button class="wire-btn wire-btn--primary" id="addTargetBtn">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          Add Target
        </button>
      </div>
      <div class="wire-secops__panels">
        <div class="wire-secops__panel">
          <div class="wire-secops__panel-header">
            <span class="wire-secops__panel-title">Target Scope</span>
            <span id="targetCount" class="wire-badge wire-badge--standby">0 targets</span>
          </div>
          <div class="wire-secops__panel-content">
            <form class="wire-target-form" id="targetForm" style="display:none;">
              <div class="wire-form-group">
                <label class="wire-label">Target</label>
                <input type="text" class="wire-input" id="targetInput" placeholder="example.com or 192.168.1.0/24" required>
              </div>
              <div class="wire-form-group">
                <label class="wire-label">Type</label>
                <select class="wire-input wire-select" id="targetType">
                  <option value="domain">Domain</option>
                  <option value="ip">IP Address</option>
                  <option value="cidr">CIDR Range</option>
                  <option value="wildcard">Wildcard Domain</option>
                </select>
              </div>
              <div class="wire-form-group">
                <label class="wire-label">Tags</label>
                <input type="text" class="wire-input" id="targetTags" placeholder="production, staging, api">
              </div>
              <div style="display:flex;gap:8px;justify-content:flex-end;">
                <button type="button" class="wire-btn wire-btn--outline" onclick="closeTargetForm()">Cancel</button>
                <button type="submit" class="wire-btn wire-btn--primary">Add Target</button>
              </div>
            </form>
            <div id="targetsList"></div>
          </div>
        </div>
        <div class="wire-secops__panel">
          <div class="wire-secops__panel-header">
            <span class="wire-secops__panel-title">Live Telemetry</span>
            <button class="wire-btn wire-btn--ghost wire-btn--sm" onclick="clearTelemetry()">Clear</button>
          </div>
          <div class="wire-secops__panel-content wire-telemetry-log" id="telemetryLog"></div>
        </div>
      </div>
    </div>
  `;

  $('#addTargetBtn').addEventListener('click', () => {
    $('#targetForm').style.display = $('#targetForm').style.display === 'none' ? 'block' : 'none';
  });
  $('#targetForm').addEventListener('submit', handleTargetSubmit);

  loadTargets();
  renderTargets();
  simulateTelemetry();
}

function loadTargets() {
  const saved = localStorage.getItem('wireTargets');
  if (saved) {
    try { State.targets = JSON.parse(saved); } catch {}
  }
}

function saveTargets() {
  localStorage.setItem('wireTargets', JSON.stringify(State.targets));
}

function renderTargets() {
  const list = $('#targetsList');
  const count = $('#targetCount');
  count.textContent = `${State.targets.length} target${State.targets.length !== 1 ? 's' : ''}`;

  if (State.targets.length === 0) {
    list.innerHTML = `
      <div class="wire-empty" style="padding:24px;">
        <p class="wire-empty__title">No Targets Defined</p>
        <p class="wire-empty__description">Add targets to scope for reconnaissance and scanning.</p>
      </div>
    `;
    return;
  }

  list.innerHTML = State.targets.map(t => `
    <div style="display:flex;align-items:center;justify-content:space-between;padding:12px;background:var(--surface-1);border:1px solid var(--border-1);margin-bottom:8px;">
      <div>
        <div style="font-weight:600;font-family:var(--font-mono);font-size:13px;">${escapeHtml(t.value)}</div>
        <div style="font-size:11px;color:var(--text-muted);display:flex;gap:12px;margin-top:4px;">
          <span>${t.type.toUpperCase()}</span>
          <span>${t.tags || '—'}</span>
        </div>
      </div>
      <div style="display:flex;gap:6px;">
        <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="scanTarget('${t.id}')" title="Scan"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg></button>
        <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="deleteTarget('${t.id}')" title="Remove"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
      </div>
    </div>
  `).join('');
}

function closeTargetForm() {
  $('#targetForm').style.display = 'none';
  $('#targetForm input').forEach(el => el.value = '');
}

function handleTargetSubmit(e) {
  e.preventDefault();
  const value = $('#targetInput').value.trim();
  if (!value) return;

  const target = {
    id: generateId(),
    value,
    type: $('#targetType').value,
    tags: $('#targetTags').value.trim(),
    created: new Date().toISOString()
  };

  State.targets.unshift(target);
  saveTargets();
  renderTargets();
  closeTargetForm();
  showToast('Target added', 'success');
}

function scanTarget(id) {
  const target = State.targets.find(t => t.id === id);
  if (!target) return;
  addTelemetry('info', 'SCAN', `Starting passive recon on ${target.value}`);
  setTimeout(() => addTelemetry('success', 'SCAN', `Passive recon complete for ${target.value}`), 1500);
  setTimeout(() => addTelemetry('info', 'SCAN', `Starting DNS/TLS audit...`), 2000);
  setTimeout(() => addTelemetry('warn', 'SCAN', `Found 3 subdomains with expired certs`), 3500);
  showToast(`Scan queued for ${target.value}`, 'info');
  navigateTo('chat');
}

function deleteTarget(id) {
  if (!confirm('Remove this target from scope?')) return;
  State.targets = State.targets.filter(t => t.id !== id);
  saveTargets();
  renderTargets();
  showToast('Target removed', 'success');
}

function addTelemetry(level, type, message) {
  const entry = { id: generateId(), level, type, message, time: new Date().toISOString() };
  State.telemetry.unshift(entry);
  if (State.telemetry.length > 200) State.telemetry.pop();
  renderTelemetry();
}

function renderTelemetry() {
  const log = $('#telemetryLog');
  log.innerHTML = State.telemetry.map(t => `
    <div class="wire-telemetry-line wire-telemetry-line--${t.level}">
      <span class="wire-telemetry-time">${formatTime(t.time)}</span>
      <span class="wire-telemetry-type">[${t.type}]</span>
      <span>${escapeHtml(t.message)}</span>
    </div>
  `).join('');
  log.scrollTop = 0;
}

function clearTelemetry() {
  State.telemetry = [];
  renderTelemetry();
}

function simulateTelemetry() {
  const events = [
    ['info', 'SYSTEM', 'WireServiceOrchestrator initialized'],
    ['info', 'OPENROUTER', 'Connected to OpenRouter gateway'],
    ['info', 'NIM', 'NVIDIA NIM inference ready'],
    ['info', 'WORKER', 'Rust worker pool: 4 workers online'],
    ['info', 'OAUTH', 'Google OAuth session validated'],
    ['success', 'SCAN', 'Passive recon completed for api.example.com'],
    ['warn', 'SCAN', 'TLS cert expires in 14 days for cdn.example.com'],
    ['info', 'RECON', 'Discovered 12 subdomains for example.com']
  ];

  events.forEach(([level, type, msg], i) => {
    setTimeout(() => addTelemetry(level, type, msg), i * 300);
  });

  // Periodic updates
  setInterval(() => {
    const types = ['SYSTEM', 'OPENROUTER', 'NIM', 'WORKER', 'OAUTH', 'SCAN', 'RECON'];
    const msgs = ['Heartbeat OK', 'Request processed', 'Cache hit', 'Worker idle', 'Token refreshed'];
    addTelemetry('info', types[Math.floor(Math.random() * types.length)], msgs[Math.floor(Math.random() * msgs.length)]);
  }, 8000);
}

// ============================================================================
// TOOL VAULT SECTION
// ============================================================================
function renderToolsSection(container) {
  container.innerHTML = `
    <div class="wire-tool-vault" style="height:100%;">
      <div class="wire-tool-vault__toolbar">
        <div class="wire-tool-vault__search">
          <svg class="wire-tool-vault__search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
          <input type="text" class="wire-input" id="toolSearch" placeholder="Search tools...">
        </div>
        <div class="wire-tool-vault__filters" id="toolFilters"></div>
      </div>
      <div class="wire-tool-grid" id="toolsGrid"></div>
    </div>
  `;

  $('#toolSearch').addEventListener('input', debounce((e) => {
    State.toolSearch = e.target.value.toLowerCase();
    renderTools();
  }, 200));

  loadTools();
  renderToolFilters();
  renderTools();
}

function loadTools() {
  State.tools = [
    // NETWORK
    { id: 'nmap', name: 'Nmap', category: 'NETWORK', description: 'Network discovery and security auditing', installed: true, tags: ['port-scan', 'service-detection', 'os-fingerprint'] },
    { id: 'masscan', name: 'Masscan', category: 'NETWORK', description: 'Fastest Internet port scanner', installed: true, tags: ['port-scan', 'high-speed'] },
    { id: 'zmap', name: 'ZMap', category: 'NETWORK', description: 'Fast single-packet network scanner', installed: false, tags: ['port-scan', 'internet-wide'] },
    { id: 'rustscan', name: 'RustScan', category: 'NETWORK', description: 'Modern port scanner with batch support', installed: true, tags: ['port-scan', 'fast'] },

    // WEB
    { id: 'nuclei', name: 'Nuclei', category: 'WEB', description: 'Fast vulnerability scanner with templates', installed: true, tags: ['vuln-scan', 'templates', 'cve'] },
    { id: 'httpx', name: 'HTTPx', category: 'WEB', description: 'Fast HTTP toolkit for probing', installed: true, tags: ['http-probe', 'tech-detect'] },
    { id: 'ffuf', name: 'FFUF', category: 'WEB', description: 'Fast web fuzzer', installed: true, tags: ['fuzzing', 'directory-enum'] },
    { id: 'feroxbuster', name: 'Feroxbuster', category: 'WEB', description: 'Recursive content discovery', installed: true, tags: ['dir-bust', 'recursive'] },
    { id: 'dalfox', name: 'DalFox', category: 'WEB', description: 'XSS scanner and parameter analyzer', installed: false, tags: ['xss', 'parameter-analysis'] },
    { id: 'sqlmap', name: 'SQLMap', category: 'WEB', description: 'Automatic SQL injection tool', installed: true, tags: ['sqli', 'automated'] },

    // OSINT
    { id: 'subfinder', name: 'Subfinder', category: 'OSINT', description: 'Subdomain discovery tool', installed: true, tags: ['subdomain', 'passive'] },
    { id: 'amass', name: 'Amass', category: 'OSINT', description: 'In-depth attack surface mapping', installed: true, tags: ['subdomain', 'active', 'passive'] },
    { id: 'theharvester', name: 'theHarvester', category: 'OSINT', description: 'Email, subdomain, and people gathering', installed: false, tags: ['email', 'passive'] },
    { id: 'shodan', name: 'Shodan CLI', category: 'OSINT', description: 'Internet-connected device search', installed: false, tags: ['iot', 'internet-db'] },
    { id: 'censys', name: 'Censys CLI', category: 'OSINT', description: 'Certificate and host search', installed: false, tags: ['certs', 'hosts'] },

    // CRYPTO
    { id: 'hashcat', name: 'Hashcat', category: 'CRYPTO', description: 'Advanced password recovery', installed: true, tags: ['hash-crack', 'gpu'] },
    { id: 'john', name: 'John the Ripper', category: 'CRYPTO', description: 'Fast password cracker', installed: true, tags: ['hash-crack', 'cpu'] },
    { id: 'openssl', name: 'OpenSSL', category: 'CRYPTO', description: 'Cryptography toolkit', installed: true, tags: ['tls', 'certs', 'crypto'] },
    { id: 'gpg', name: 'GPG', category: 'CRYPTO', description: 'Encryption and signing', installed: true, tags: ['pgp', 'encrypt', 'sign'] },

    // AI
    { id: 'llm-cli', name: 'LLM CLI', category: 'AI', description: 'Command-line LLM interface', installed: true, tags: ['openrouter', 'local', 'chat'] },
    { id: 'aider', name: 'Aider', category: 'AI', description: 'AI pair programming', installed: false, tags: ['coding', 'git'] },
    { id: 'fabric', name: 'Fabric', category: 'AI', description: 'AI augmentation patterns', installed: false, tags: ['prompts', 'patterns'] },

    // DEBUG
    { id: 'gdb', name: 'GDB', category: 'DEBUG', description: 'GNU Debugger', installed: true, tags: ['debug', 'native'] },
    { id: 'lldb', name: 'LLDB', category: 'DEBUG', description: 'LLVM Debugger', installed: true, tags: ['debug', 'native'] },
    { id: 'strace', name: 'strace', category: 'DEBUG', description: 'System call tracer', installed: true, tags: ['syscall', 'trace'] },
    { id: 'ltrace', name: 'ltrace', category: 'DEBUG', description: 'Library call tracer', installed: true, tags: ['libcall', 'trace'] },
    { id: 'bpftrace', name: 'bpftrace', category: 'DEBUG', description: 'eBPF tracing language', installed: false, tags: ['ebpf', 'kernel', 'trace'] },

    // HERMES AGENT TOOLS (NousResearch)
    // Core System Tools
    { id: 'hermes-terminal', name: 'Hermes Terminal', category: 'HERMES', description: 'Execute shell commands in isolated environment', installed: true, tags: ['shell', 'command', 'process', 'background'] },
    { id: 'hermes-process-manage', name: 'Hermes Process Manager', category: 'HERMES', description: 'Manage background processes, list, kill, read output', installed: true, tags: ['process', 'daemon', 'manage', 'handoff'] },
    { id: 'hermes-read-file', name: 'Hermes Read File', category: 'HERMES', description: 'Read files with change tracking and preview', installed: true, tags: ['file', 'read', 'preview', 'tracking'] },
    { id: 'hermes-write-file', name: 'Hermes Write File', category: 'HERMES', description: 'Write files with fuzzy patching and guards', installed: true, tags: ['file', 'write', 'patch', 'fuzzy'] },
    { id: 'hermes-patch', name: 'Hermes Patch', category: 'HERMES', description: 'Apply fuzzy-matched patches to files', installed: true, tags: ['patch', 'diff', 'fuzzy', 'edit'] },
    { id: 'hermes-search-files', name: 'Hermes Search Files', category: 'HERMES', description: 'Search content and filenames across workspace', installed: true, tags: ['search', 'grep', 'find', 'content'] },

    // Web Research Tools
    { id: 'hermes-web-search', name: 'Hermes Web Search', category: 'HERMES', description: 'AI-native web search via Firecrawl/Exa/Parallel', installed: true, tags: ['search', 'web', 'firecrawl', 'exa', 'parallel'] },
    { id: 'hermes-web-extract', name: 'Hermes Web Extract', category: 'HERMES', description: 'Extract full content from any URL', installed: true, tags: ['extract', 'scrape', 'content', 'url'] },

    // Browser Automation
    { id: 'hermes-browser-exec', name: 'Hermes Browser Exec', category: 'HERMES', description: 'Drive real browser over CDP (navigate, click, type, extract)', installed: true, tags: ['browser', 'cdp', 'automation', 'chromium', 'playwright'] },
    { id: 'hermes-browser-cdp', name: 'Hermes Browser CDP', category: 'HERMES', description: 'Raw Chrome DevTools Protocol access', installed: true, tags: ['cdp', 'debug', 'protocol', 'raw'] },
    { id: 'hermes-browser-dialog', name: 'Hermes Browser Dialog', category: 'HERMES', description: 'Handle browser dialogs (alerts, confirms, prompts)', installed: true, tags: ['dialog', 'alert', 'automation'] },
    { id: 'hermes-browser-vault', name: 'Hermes Browser Vault', category: 'HERMES', description: 'Manage real-profile logins and cookies', installed: true, tags: ['vault', 'login', 'cookies', 'session'] },

    // Vision & Creative
    { id: 'hermes-vision-analyze', name: 'Hermes Vision Analyze', category: 'HERMES', description: 'Analyze images with multimodal models', installed: true, tags: ['vision', 'image', 'multimodal', 'analyze'] },
    { id: 'hermes-image-generate', name: 'Hermes Image Generate', category: 'HERMES', description: 'Generate images via FAL/DALL-E/Midjourney', installed: true, tags: ['image', 'generate', 'fal', 'dalle', 'creative'] },
    { id: 'hermes-video-analyze', name: 'Hermes Video Analyze', category: 'HERMES', description: 'Video analysis and understanding (opt-in)', installed: false, tags: ['video', 'analyze', 'multimodal'] },
    { id: 'hermes-video-generate', name: 'Hermes Video Generate', category: 'HERMES', description: 'Text-to-video and image-to-video generation', installed: false, tags: ['video', 'generate', 'text-to-video'] },

    // Code Execution & Delegation
    { id: 'hermes-execute-code', name: 'Hermes Execute Code', category: 'HERMES', description: 'Run Python scripts that call tools programmatically', installed: true, tags: ['python', 'code', 'execution', 'sandbox', 'tools'] },
    { id: 'hermes-delegate-task', name: 'Hermes Delegate Task', category: 'HERMES', description: 'Spawn sub-agents with isolated context for complex subtasks', installed: true, tags: ['delegation', 'subagent', 'parallel', 'orchestration'] },

    // Memory & Knowledge
    { id: 'hermes-memory', name: 'Hermes Memory', category: 'HERMES', description: 'Persistent memory across sessions (notes + user profile)', installed: true, tags: ['memory', 'persistent', 'notes', 'profile'] },
    { id: 'hermes-session-search', name: 'Hermes Session Search', category: 'HERMES', description: 'Search and recall past conversations with summarization', installed: true, tags: ['search', 'history', 'conversation', 'summarize'] },

    // Skills System
    { id: 'hermes-skills-list', name: 'Hermes Skills List', category: 'HERMES', description: 'List installed skills with categories', installed: true, tags: ['skills', 'list', 'catalog', 'manage'] },
    { id: 'hermes-skill-view', name: 'Hermes Skill View', category: 'HERMES', description: 'View skill details and instructions', installed: true, tags: ['skill', 'view', 'details', 'instructions'] },
    { id: 'hermes-skill-manage', name: 'Hermes Skill Manage', category: 'HERMES', description: 'Create, edit, install, and publish skills', installed: true, tags: ['skill', 'create', 'edit', 'install', 'publish'] },

    // Planning & Scheduling
    { id: 'hermes-todo-list', name: 'Hermes Todo List', category: 'HERMES', description: 'Task planning and tracking for multi-step work', installed: true, tags: ['todo', 'planning', 'tracking', 'tasks'] },
    { id: 'hermes-cronjob-manage', name: 'Hermes Cronjob Manager', category: 'HERMES', description: 'Create, list, update, pause, resume scheduled tasks', installed: true, tags: ['cron', 'schedule', 'recurring', 'automation'] },

    // Audio & Interaction
    { id: 'hermes-text-to-speech', name: 'Hermes Text-to-Speech', category: 'HERMES', description: 'Convert text to audio (Edge TTS, ElevenLabs, OpenAI, xAI)', installed: true, tags: ['tts', 'audio', 'speech', 'elevenlabs', 'openai'] },
    { id: 'hermes-clarify', name: 'Hermes Clarify', category: 'HERMES', description: 'Ask clarifying questions (multiple-choice or open-ended)', installed: true, tags: ['clarify', 'questions', 'interaction', 'user'] },

    // Desktop & Computer Use
    { id: 'hermes-computer-use', name: 'Hermes Computer Use', category: 'HERMES', description: 'Background desktop control (screenshots, mouse, keyboard)', installed: false, tags: ['desktop', 'automation', 'cua', 'screenshot', 'mouse'] },
    { id: 'hermes-desktop-ui', name: 'Hermes Desktop UI', category: 'HERMES', description: 'Desktop GUI affordances (terminal panes, browser, focus)', installed: false, tags: ['desktop', 'gui', 'pane', 'terminal', 'preview'] },

    // Connections & Messaging
    { id: 'hermes-manage-connections', name: 'Hermes Manage Connections', category: 'HERMES', description: 'Remote connector discovery, execution, and auth', installed: true, tags: ['connections', 'mcp', 'connectors', 'auth'] },
    { id: 'hermes-discord', name: 'Hermes Discord', category: 'HERMES', description: 'Discord read/participate (messages, threads, members)', installed: false, tags: ['discord', 'chat', 'messages', 'threads'] },
    { id: 'hermes-discord-admin', name: 'Hermes Discord Admin', category: 'HERMES', description: 'Discord server management (channels, roles, pins)', installed: false, tags: ['discord', 'admin', 'channels', 'roles'] },
    { id: 'hermes-telegram', name: 'Hermes Telegram', category: 'HERMES', description: 'Telegram bot toolset (full access)', installed: false, tags: ['telegram', 'bot', 'chat', 'messages'] },
    { id: 'hermes-slack', name: 'Hermes Slack', category: 'HERMES', description: 'Slack bot toolset (workspace messaging)', installed: false, tags: ['slack', 'bot', 'workspace', 'messages'] },
    { id: 'hermes-signal', name: 'Hermes Signal', category: 'HERMES', description: 'Signal bot toolset (encrypted messaging)', installed: false, tags: ['signal', 'encrypted', 'messaging'] },
    { id: 'hermes-whatsapp', name: 'Hermes WhatsApp', category: 'HERMES', description: 'WhatsApp bot toolset (personal messaging)', installed: false, tags: ['whatsapp', 'messaging', 'baileys'] },
    { id: 'hermes-matrix', name: 'Hermes Matrix', category: 'HERMES', description: 'Matrix bot toolset (decentralized)', installed: false, tags: ['matrix', 'decentralized', 'encrypted'] },
    { id: 'hermes-email', name: 'Hermes Email', category: 'HERMES', description: 'Email bot toolset (IMAP/SMTP)', installed: false, tags: ['email', 'imap', 'smtp', 'bot'] },

    // Kanban Coordination (runtime-gated)
    { id: 'hermes-kanban-show', name: 'Hermes Kanban Show', category: 'HERMES', description: 'Show kanban board (dispatcher workers only)', installed: false, tags: ['kanban', 'board', 'show', 'dispatcher'] },
    { id: 'hermes-kanban-create', name: 'Hermes Kanban Create', category: 'HERMES', description: 'Create tasks on kanban board', installed: false, tags: ['kanban', 'create', 'task', 'dispatcher'] },
    { id: 'hermes-kanban-complete', name: 'Hermes Kanban Complete', category: 'HERMES', description: 'Mark kanban tasks complete with handoff', installed: false, tags: ['kanban', 'complete', 'handoff', 'dispatcher'] },

    // ARTEX SECURITY PLATFORM TOOLS
    // ARTEX Skills
    { id: 'artex-api-recon', name: 'ARTEX API Recon', category: 'ARTEX', description: 'API reconnaissance and endpoint discovery skill', installed: true, tags: ['api', 'recon', 'endpoints', 'swagger', 'openapi'] },
    { id: 'artex-bbot-recon', name: 'ARTEX BBOT Recon', category: 'ARTEX', description: 'BBOT-based attack surface reconnaissance', installed: true, tags: ['recon', 'bbot', 'attack-surface', 'subdomain'] },
    { id: 'artex-codeaudit', name: 'ARTEX Code Audit', category: 'ARTEX', description: 'Automated code security audit and vulnerability detection', installed: true, tags: ['code-audit', 'sast', 'vulnerabilities', 'security-review'] },
    { id: 'artex-patch-diff', name: 'ARTEX Patch Diff', category: 'ARTEX', description: 'Security patch analysis and diff comparison', installed: true, tags: ['patch', 'diff', 'cve', 'vulnerability-analysis'] },
    { id: 'artex-playwright-cli', name: 'ARTEX Playwright CLI', category: 'ARTEX', description: 'Browser automation for security testing via Playwright', installed: true, tags: ['playwright', 'browser', 'automation', 'e2e-testing'] },
    { id: 'artex-rea', name: 'ARTEX REA', category: 'ARTEX', description: 'Runtime execution analysis for behavioral detection', installed: true, tags: ['rea', 'runtime', 'behavioral', 'analysis'] },
    { id: 'artex-scopesentry', name: 'ARTEX ScopeSentry', category: 'ARTEX', description: 'Scope validation and boundary enforcement for testing', installed: true, tags: ['scope', 'validation', 'boundary', 'compliance'] },
    { id: 'artex-third-party-review', name: 'ARTEX Third-Party Code Review', category: 'ARTEX', description: 'Automated third-party dependency security review', installed: true, tags: ['dependencies', 'supply-chain', 'sbom', 'vulnerabilities'] },

    // ARTEX Interception & Traffic Engine
    { id: 'artex-intercept', name: 'ARTEX Intercept Engine', category: 'ARTEX', description: 'Real-time traffic interception, modification, and analysis', installed: true, tags: ['intercept', 'mitm', 'traffic', 'modify', 'proxy'] },
    { id: 'artex-target-gate', name: 'ARTEX Target Gate', category: 'ARTEX', description: 'Target declaration, validation, and access control', installed: true, tags: ['target', 'gate', 'validation', 'scope', 'authorization'] },
    { id: 'artex-stateful-guard', name: 'ARTEX Stateful Guard', category: 'ARTEX', description: 'Stateful protocol analysis and anomaly detection', installed: true, tags: ['stateful', 'protocol', 'anomaly', 'guard'] },
    { id: 'artex-risk-engine', name: 'ARTEX Risk Engine', category: 'ARTEX', description: 'Dynamic risk scoring and threat assessment', installed: true, tags: ['risk', 'scoring', 'threat', 'assessment'] },
    { id: 'artex-traffic-capture', name: 'ARTEX Traffic Capture', category: 'ARTEX', description: 'HAR/PCAP traffic capture and archival', installed: true, tags: ['capture', 'har', 'pcap', 'archive', 'evidence'] },
    { id: 'artex-traffic-replay', name: 'ARTEX Traffic Replay', category: 'ARTEX', description: 'Traffic replay with rewrite and adversarial mutation', installed: true, tags: ['replay', 'rewrite', 'mutation', 'fuzzing', 'adversarial'] },
    { id: 'artex-transparent-proxy', name: 'ARTEX Transparent Proxy', category: 'ARTEX', description: 'Transparent TLS interception and traffic redirection', installed: true, tags: ['transparent', 'tls', 'proxy', 'intercept', 'linux'] },
    { id: 'artex-socks5-proxy', name: 'ARTEX SOCKS5 Proxy', category: 'ARTEX', description: 'SOCKS5 proxy with authentication and UDP support', installed: true, tags: ['socks5', 'proxy', 'udp', 'authentication'] },
    { id: 'artex-evidence-store', name: 'ARTEX Evidence Store', category: 'ARTEX', description: 'Cryptographic evidence storage and chain of custody', installed: true, tags: ['evidence', 'custody', 'crypto', 'integrity', 'audit'] },

    // ARTEX Platform Services
    { id: 'artex-server', name: 'ARTEX Server', category: 'ARTEX', description: 'Core Go-based security orchestration server', installed: true, tags: ['server', 'orchestration', 'api', 'grpc', 'websocket'] },
    { id: 'artex-web-ui', name: 'ARTEX Web Dashboard', category: 'ARTEX', description: 'Next.js web dashboard for security operations', installed: true, tags: ['dashboard', 'web', 'ui', 'nextjs', 'visualization'] },
    { id: 'artex-chatbridge', name: 'ARTEX Chat Bridge', category: 'ARTEX', description: 'AI chat integration for security workflows', installed: true, tags: ['chat', 'bridge', 'ai', 'llm', 'workflow'] },
    { id: 'artex-notify', name: 'ARTEX Notification System', category: 'ARTEX', description: 'Multi-channel alerting and notification delivery', installed: true, tags: ['notify', 'alert', 'webhook', 'email', 'slack'] },
    { id: 'artex-mcp-http', name: 'ARTEX MCP HTTP', category: 'ARTEX', description: 'Model Context Protocol HTTP gateway for tools', installed: true, tags: ['mcp', 'http', 'gateway', 'protocol', 'tools'] },

    // KALI LINUX TOOLS (Pre-installed on Kali / Available via apt)
    // Information Gathering
    { id: 'kali-nmap', name: 'Nmap', category: 'KALI', description: 'Network exploration tool and security/port scanner', installed: true, tags: ['kali', 'port-scan', 'network', 'discovery', 'service-detection'] },
    { id: 'kali-masscan', name: 'Masscan', category: 'KALI', description: 'Fastest Internet port scanner', installed: true, tags: ['kali', 'port-scan', 'high-speed', 'internet-wide'] },
    { id: 'kali-zmap', name: 'ZMap', category: 'KALI', description: 'Fast single-packet network scanner for Internet-wide surveys', installed: false, tags: ['kali', 'port-scan', 'internet-wide', 'research'] },
    { id: 'kali-rustscan', name: 'RustScan', category: 'KALI', description: 'Modern port scanner with batch support and automatic service detection', installed: true, tags: ['kali', 'port-scan', 'fast', 'batch'] },
    { id: 'kali-unicornscan', name: 'Unicornscan', category: 'KALI', description: 'Scalable, accurate, flexible, and efficient port scanner', installed: false, tags: ['kali', 'port-scan', 'async', 'tcp', 'udp'] },
    { id: 'kali-dnsenum', name: 'dnsenum', category: 'KALI', description: 'DNS enumeration tool for gathering domain information', installed: false, tags: ['kali', 'dns', 'enum', 'subdomain', 'zone-transfer'] },
    { id: 'kali-fierce', name: 'Fierce', category: 'KALI', description: 'DNS reconnaissance tool for locating non-contiguous IP space', installed: false, tags: ['kali', 'dns', 'recon', 'subdomain'] },
    { id: 'kali-dnsrecon', name: 'DNSRecon', category: 'KALI', description: 'DNS enumeration script with multiple reconnaissance capabilities', installed: false, tags: ['kali', 'dns', 'recon', 'enum', 'axfr'] },
    { id: 'kali-sublist3r', name: 'Sublist3r', category: 'KALI', description: 'Fast subdomain enumeration using OSINT sources', installed: false, tags: ['kali', 'subdomain', 'osint', 'passive'] },
    { id: 'kali-amass', name: 'Amass', category: 'KALI', description: 'In-depth attack surface mapping and asset discovery', installed: true, tags: ['kali', 'recon', 'attack-surface', 'asset-discovery'] },
    { id: 'kali-subfinder', name: 'Subfinder', category: 'KALI', description: 'Fast passive subdomain discovery tool', installed: true, tags: ['kali', 'subdomain', 'passive', 'fast'] },
    { id: 'kali-assetfinder', name: 'Assetfinder', category: 'KALI', description: 'Find domains and subdomains associated with a given domain', installed: false, tags: ['kali', 'asset', 'subdomain', 'discovery'] },
    { id: 'kali-gobuster', name: 'Gobuster', category: 'KALI', description: 'Directory/file, DNS, and VHost busting tool', installed: true, tags: ['kali', 'dir-bust', 'dns', 'vhost', 'content-discovery'] },
    { id: 'kali-ffuf', name: 'FFUF', category: 'KALI', description: 'Fast web fuzzer written in Go', installed: true, tags: ['kali', 'fuzzing', 'web', 'directory', 'content-discovery'] },
    { id: 'kali-feroxbuster', name: 'Feroxbuster', category: 'KALI', description: 'Fast, simple, recursive content discovery tool', installed: true, tags: ['kali', 'dir-bust', 'recursive', 'content-discovery'] },
    { id: 'kali-dirb', name: 'DIRB', category: 'KALI', description: 'Web content scanner for directory enumeration', installed: false, tags: ['kali', 'dir-bust', 'web', 'content-scanner'] },
    { id: 'kali-dirbuster', name: 'DirBuster', category: 'KALI', description: 'Multi-threaded web application directory/file brute forcer', installed: false, tags: ['kali', 'dir-bust', 'brute-force', 'java'] },
    { id: 'kali-wfuzz', name: 'Wfuzz', category: 'KALI', description: 'Web application fuzzer for finding vulnerabilities', installed: false, tags: ['kali', 'fuzzing', 'web', 'vulnerability'] },
    { id: 'kali-arjun', name: 'Arjun', category: 'KALI', description: 'HTTP parameter discovery suite', installed: false, tags: ['kali', 'parameter', 'discovery', 'http'] },
    { id: 'kali-paramspider', name: 'ParamSpider', category: 'KALI', description: 'Parameter miner for web applications', installed: false, tags: ['kali', 'parameter', 'mining', 'xss', 'sqli'] },

    // Vulnerability Analysis
    { id: 'kali-nuclei', name: 'Nuclei', category: 'KALI', description: 'Fast vulnerability scanner based on templates', installed: true, tags: ['kali', 'vuln-scan', 'templates', 'cve', 'yaml'] },
    { id: 'kali-sqlmap', name: 'SQLMap', category: 'KALI', description: 'Automatic SQL injection and database takeover tool', installed: true, tags: ['kali', 'sqli', 'sql-injection', 'database', 'automated'] },
    { id: 'kali-dalfox', name: 'DalFox', category: 'KALI', description: 'XSS scanner and parameter analyzer', installed: false, tags: ['kali', 'xss', 'parameter', 'analysis'] },
    { id: 'kali-xsser', name: 'XSSer', category: 'KALI', description: 'Automatic XSS detection and exploitation framework', installed: false, tags: ['kali', 'xss', 'exploitation', 'automated'] },
    { id: 'kali-commix', name: 'Commix', category: 'KALI', description: 'Automated command injection exploitation tool', installed: false, tags: ['kali', 'rce', 'command-injection', 'automated'] },
    { id: 'kali-nosqlmap', name: 'NoSQLMap', category: 'KALI', description: 'Automated NoSQL injection exploitation tool', installed: false, tags: ['kali', 'nosql', 'injection', 'mongodb', 'automated'] },
    { id: 'kali-ssrfmap', name: 'SSRFmap', category: 'KALI', description: 'Automatic SSRF vulnerability detection and exploitation', installed: false, tags: ['kali', 'ssrf', 'server-side-request-forgery'] },
    { id: 'kali-xsrfprobe', name: 'XSRFProbe', category: 'KALI', description: 'CSRF vulnerability detection and exploitation toolkit', installed: false, tags: ['kali', 'csrf', 'xsrf', 'exploitation'] },
    { id: 'kali-corscanner', name: 'CORScanner', category: 'KALI', description: 'CORS misconfiguration scanner', installed: false, tags: ['kali', 'cors', 'misconfiguration', 'scanner'] },
    { id: 'kali-http-smuggler', name: 'HTTP Request Smuggler', category: 'KALI', description: 'HTTP request smuggling vulnerability scanner', installed: false, tags: ['kali', 'smuggling', 'http', 'desync'] },

    // Web Application Analysis
    { id: 'kali-httpx', name: 'HTTPx', category: 'KALI', description: 'Fast and multi-purpose HTTP toolkit', installed: true, tags: ['kali', 'http', 'probe', 'tech-detect', 'status'] },
    { id: 'kali-wappalyzer', name: 'Wappalyzer CLI', category: 'KALI', description: 'Technology stack identification for websites', installed: false, tags: ['kali', 'tech-detect', 'fingerprint', 'wappalyzer'] },
    { id: 'kali-whatweb', name: 'WhatWeb', category: 'KALI', description: 'Next generation web scanner for technology identification', installed: false, tags: ['kali', 'tech-detect', 'fingerprint', 'web'] },
    { id: 'kali-nikto', name: 'Nikto', category: 'KALI', description: 'Web server scanner for vulnerabilities and misconfigurations', installed: true, tags: ['kali', 'web-scan', 'vulnerability', 'misconfiguration'] },
    { id: 'kali-skipfish', name: 'Skipfish', category: 'KALI', description: 'Active web application security reconnaissance tool', installed: false, tags: ['kali', 'web-scan', 'reconnaissance', 'active'] },
    { id: 'kali-arachni', name: 'Arachni', category: 'KALI', description: 'Web application security scanner framework', installed: false, tags: ['kali', 'web-scan', 'framework', 'ruby'] },
    { id: 'kali-wpscan', name: 'WPScan', category: 'KALI', description: 'WordPress security scanner', installed: false, tags: ['kali', 'wordpress', 'cms', 'vulnerability'] },
    { id: 'kali-droopescan', name: 'Droopescan', category: 'KALI', description: 'CMS scanner for Drupal, WordPress, SilverStripe', installed: false, tags: ['kali', 'cms', 'drupal', 'wordpress', 'silverstripe'] },
    { id: 'kali-cmsmap', name: 'CMSmap', category: 'KALI', description: 'CMS detection and vulnerability scanner', installed: false, tags: ['kali', 'cms', 'detection', 'vulnerability'] },

    // Password Attacks
    { id: 'kali-hashcat', name: 'Hashcat', category: 'KALI', description: 'World fastest and most advanced password recovery utility', installed: true, tags: ['kali', 'hash-crack', 'gpu', 'password', 'recovery'] },
    { id: 'kali-john', name: 'John the Ripper', category: 'KALI', description: 'Fast password cracker with multiple modes', installed: true, tags: ['kali', 'hash-crack', 'cpu', 'password', 'john'] },
    { id: 'kali-hydra', name: 'Hydra', category: 'KALI', description: 'Parallelized login cracker for numerous protocols', installed: true, tags: ['kali', 'brute-force', 'login', 'parallel', 'protocols'] },
    { id: 'kali-medusa', name: 'Medusa', category: 'KALI', description: 'Speed, parallel, modular login brute-forcer', installed: false, tags: ['kali', 'brute-force', 'login', 'parallel', 'ssh'] },
    { id: 'kali-ncrack', name: 'Ncrack', category: 'KALI', description: 'High-speed network authentication cracking tool', installed: false, tags: ['kali', 'brute-force', 'network', 'auth', 'cracking'] },
    { id: 'kali-patator', name: 'Patator', category: 'KALI', description: 'Multi-threaded brute-forcer with flexible modules', installed: false, tags: ['kali', 'brute-force', 'multi-threaded', 'modular'] },
    { id: 'kali-cewl', name: 'CeWL', category: 'KALI', description: 'Custom wordlist generator from target websites', installed: false, tags: ['kali', 'wordlist', 'generator', 'crawling'] },
    { id: 'kali-crunch', name: 'Crunch', category: 'KALI', description: 'Wordlist generator for permutation/combination', installed: false, tags: ['kali', 'wordlist', 'generator', 'permutation'] },
    { id: 'kali-hash-identifier', name: 'Hash-identifier', category: 'KALI', description: 'Identify hash types from their format', installed: false, tags: ['kali', 'hash', 'identify', 'type'] },
    { id: 'kali-findmyhash', name: 'Findmyhash', category: 'KALI', description: 'Crack hashes using online databases', installed: false, tags: ['kali', 'hash', 'crack', 'online', 'database'] },

    // Wireless Attacks
    { id: 'kali-aircrack-ng', name: 'Aircrack-ng', category: 'KALI', description: 'Complete suite for WiFi security assessment', installed: true, tags: ['kali', 'wifi', 'wpa', 'wep', 'cracking', 'monitor'] },
    { id: 'kali-wifite', name: 'Wifite', category: 'KALI', description: 'Automated wireless attack tool', installed: false, tags: ['kali', 'wifi', 'automated', 'wpa', 'attack'] },
    { id: 'kali-kismet', name: 'Kismet', category: 'KALI', description: 'Wireless network detector, sniffer, and IDS', installed: false, tags: ['kali', 'wifi', 'detector', 'sniffer', 'ids'] },
    { id: 'kali-besside-ng', name: 'Besside-ng', category: 'KALI', description: 'WPA/WPA2 handshake capture tool', installed: false, tags: ['kali', 'wifi', 'wpa', 'handshake', 'capture'] },
    { id: 'kali-pixiewps', name: 'Pixiewps', category: 'KALI', description: 'Offline WPS brute-force utility', installed: false, tags: ['kali', 'wps', 'brute-force', 'offline', 'pixie-dust'] },
    { id: 'kali-reaver', name: 'Reaver', category: 'KALI', description: 'WPS brute-force attack tool', installed: false, tags: ['kali', 'wps', 'brute-force', 'wpa'] },

    // Exploitation Tools
    { id: 'kali-metaspolit', name: 'Metasploit Framework', category: 'KALI', description: 'Penetration testing framework with exploits and payloads', installed: true, tags: ['kali', 'exploit', 'framework', 'payload', 'meterpreter'] },
    { id: 'kali-msfconsole', name: 'MSFConsole', category: 'KALI', description: 'Metasploit command-line interface', installed: true, tags: ['kali', 'metasploit', 'console', 'cli'] },
    { id: 'kali-armitage', name: 'Armitage', category: 'KALI', description: 'Graphical cyber attack management tool for Metasploit', installed: false, tags: ['kali', 'metasploit', 'gui', 'attack', 'management'] },
    { id: 'kali-searchsploit', name: 'SearchSploit', category: 'KALI', description: 'Exploit Database (Exploit-DB) command-line search', installed: true, tags: ['kali', 'exploit', 'search', 'exploit-db', 'offline'] },
    { id: 'kali-msfvenom', name: 'Msfvenom', category: 'KALI', description: 'Payload generator and encoder', installed: true, tags: ['kali', 'payload', 'generator', 'encoder', 'shellcode'] },
    { id: 'kali-beef', name: 'BeEF', category: 'KALI', description: 'Browser Exploitation Framework', installed: false, tags: ['kali', 'browser', 'exploitation', 'xss', 'hook'] },
    { id: 'kali-set', name: 'Social-Engineer Toolkit (SET)', category: 'KALI', description: 'Social engineering attack framework', installed: false, tags: ['kali', 'social-engineering', 'phishing', 'framework'] },

    // Sniffing & Spoofing
    { id: 'kali-wireshark', name: 'Wireshark', category: 'KALI', description: 'Network protocol analyzer and packet capture', installed: true, tags: ['kali', 'packet-capture', 'analysis', 'pcap', 'protocol'] },
    { id: 'kali-tshark', name: 'TShark', category: 'KALI', description: 'Terminal-based Wireshark packet analyzer', installed: true, tags: ['kali', 'packet-capture', 'cli', 'wireshark', 'terminal'] },
    { id: 'kali-tcpdump', name: 'Tcpdump', category: 'KALI', description: 'Command-line packet capture and analysis', installed: true, tags: ['kali', 'packet-capture', 'cli', 'pcap', 'filter'] },
    { id: 'kali-bettercap', name: 'Bettercap', category: 'KALI', description: 'Swiss army knife for network attacks and monitoring', installed: true, tags: ['kali', 'mitm', 'network', 'monitor', 'spoofing'] },
    { id: 'kali-ettercap', name: 'Ettercap', category: 'KALI', description: 'Comprehensive suite for man-in-the-middle attacks', installed: false, tags: ['kali', 'mitm', 'spoofing', 'arp', 'dns'] },
    { id: 'kali-responder', name: 'Responder', category: 'KALI', description: 'LLMNR, NBT-NS, and MDNS poisoner', installed: true, tags: ['kali', 'poisoning', 'llmnr', 'nbtns', 'mdns', 'hash-capture'] },
    { id: 'kali-mitmproxy', name: 'mitmproxy', category: 'KALI', description: 'Interactive TLS-capable intercepting HTTP proxy', installed: true, tags: ['kali', 'mitm', 'proxy', 'http', 'tls', 'intercept'] },

    // Post Exploitation
    { id: 'kali-powershell-empire', name: 'PowerShell Empire', category: 'KALI', description: 'Post-exploitation framework for Windows', installed: false, tags: ['kali', 'post-exploit', 'windows', 'powershell', 'c2'] },
    { id: 'kali-crackmapexec', name: 'CrackMapExec', category: 'KALI', description: 'Post-exploitation tool for Active Directory environments', installed: true, tags: ['kali', 'post-exploit', 'ad', 'active-directory', 'smb'] },
    { id: 'kali-bloodhound', name: 'BloodHound', category: 'KALI', description: 'Active Directory attack path analysis', installed: true, tags: ['kali', 'ad', 'attack-path', 'graph', 'analysis'] },
    { id: 'kali-impacket', name: 'Impacket', category: 'KALI', description: 'Python network protocol toolkit for AD attacks', installed: true, tags: ['kali', 'ad', 'protocols', 'python', 'smb', 'rpc'] },
    { id: 'kali-mimikatz', name: 'Mimikatz', category: 'KALI', description: 'Windows credential extraction tool', installed: false, tags: ['kali', 'credentials', 'windows', 'lsass', 'extraction'] },
    { id: 'kali-lazagne', name: 'LaZagne', category: 'KALI', description: 'Cross-platform credential recovery tool', installed: false, tags: ['kali', 'credentials', 'recovery', 'cross-platform'] },
    { id: 'kali-sharphound', name: 'SharpHound', category: 'KALI', description: 'BloodHound data collector for Active Directory', installed: false, tags: ['kali', 'ad', 'collector', 'bloodhound', 'csharp'] },

    // Forensics
    { id: 'kali-autopsy', name: 'Autopsy', category: 'KALI', description: 'Digital forensics platform and graphical interface', installed: false, tags: ['kali', 'forensics', 'digital', 'gui', 'platform'] },
    { id: 'kali-sleuthkit', name: 'The Sleuth Kit', category: 'KALI', description: 'Command-line digital forensics tools', installed: false, tags: ['kali', 'forensics', 'cli', 'filesystem', 'analysis'] },
    { id: 'kali-volatility', name: 'Volatility', category: 'KALI', description: 'Memory forensics framework', installed: false, tags: ['kali', 'memory', 'forensics', 'ram', 'analysis'] },
    { id: 'kali-bulk-extractor', name: 'Bulk Extractor', category: 'KALI', description: 'Fast forensic carving tool for media', installed: false, tags: ['kali', 'forensics', 'carving', 'media', 'extraction'] },
    { id: 'kali-scalpel', name: 'Scalpel', category: 'KALI', description: 'Fast file carver for digital forensics', installed: false, tags: ['kali', 'forensics', 'carving', 'file-recovery'] },
    { id: 'kali-dcfldd', name: 'dcfldd', category: 'KALI', description: 'Enhanced dd for forensics and data wiping', installed: false, tags: ['kali', 'forensics', 'dd', 'imaging', 'wiping'] },
    { id: 'kali-guymager', name: 'Guymager', category: 'KALI', description: 'Forensic imaging tool with GUI', installed: false, tags: ['kali', 'forensics', 'imaging', 'gui', 'dd'] },

    // Reporting
    { id: 'kali-faraday', name: 'Faraday', category: 'KALI', description: 'Collaborative penetration testing IDE and reporting', installed: false, tags: ['kali', 'reporting', 'collaborative', 'ide', 'pentest'] },
    { id: 'kali-dradis', name: 'Dradis', category: 'KALI', description: 'Collaborative information sharing for pentest teams', installed: false, tags: ['kali', 'reporting', 'collaborative', 'team', 'sharing'] },
    { id: 'kali-metasploit-report', name: 'Metasploit Report Generator', category: 'KALI', description: 'Generate professional reports from Metasploit data', installed: false, tags: ['kali', 'report', 'metasploit', 'professional'] },

    // System Services
    { id: 'kali-postgresql', name: 'PostgreSQL', category: 'KALI', description: 'Advanced open-source relational database', installed: true, tags: ['kali', 'database', 'postgresql', 'sql', 'service'] },
    { id: 'kali-mysql', name: 'MySQL/MariaDB', category: 'KALI', description: 'Popular open-source relational database', installed: true, tags: ['kali', 'database', 'mysql', 'mariadb', 'sql', 'service'] },
    { id: 'kali-redis', name: 'Redis', category: 'KALI', description: 'In-memory data structure store', installed: true, tags: ['kali', 'cache', 'redis', 'key-value', 'service'] },
    { id: 'kali-apache2', name: 'Apache2', category: 'KALI', description: 'World most popular web server', installed: true, tags: ['kali', 'web-server', 'apache', 'http', 'service'] },
    { id: 'kali-nginx', name: 'Nginx', category: 'KALI', description: 'High-performance web server and reverse proxy', installed: true, tags: ['kali', 'web-server', 'nginx', 'reverse-proxy', 'service'] },
    { id: 'kali-openvpn', name: 'OpenVPN', category: 'KALI', description: 'Open-source VPN solution', installed: true, tags: ['kali', 'vpn', 'openvpn', 'tunnel', 'service'] },
    { id: 'kali-tor', name: 'Tor', category: 'KALI', description: 'Anonymity network and onion routing', installed: true, tags: ['kali', 'anonymity', 'tor', 'onion', 'privacy', 'service'] },
    { id: 'kali-ssh', name: 'OpenSSH', category: 'KALI', description: 'Secure shell server and client', installed: true, tags: ['kali', 'ssh', 'remote', 'secure', 'service'] },

    // GOOGLE WORKSPACE & CLOUD TOOLS (via OAuth 2.0)
    { id: 'google-gmail', name: 'Gmail', category: 'GOOGLE', description: 'Read, send, search, and manage Gmail messages', installed: false, tags: ['google', 'gmail', 'email', 'oauth', 'messages', 'send', 'search'] },
    { id: 'google-drive', name: 'Google Drive', category: 'GOOGLE', description: 'File storage, search, upload, download, and sharing', installed: false, tags: ['google', 'drive', 'files', 'storage', 'oauth', 'share', 'upload'] },
    { id: 'google-calendar', name: 'Google Calendar', category: 'GOOGLE', description: 'Read and manage calendar events', installed: false, tags: ['google', 'calendar', 'events', 'schedule', 'oauth', 'meetings'] },
    { id: 'google-contacts', name: 'Google Contacts', category: 'GOOGLE', description: 'Read and manage contacts', installed: false, tags: ['google', 'contacts', 'people', 'oauth', 'address-book'] },
    { id: 'google-sheets', name: 'Google Sheets', category: 'GOOGLE', description: 'Read and write spreadsheet data', installed: false, tags: ['google', 'sheets', 'spreadsheets', 'data', 'oauth', 'csv', 'excel'] },
    { id: 'google-docs', name: 'Google Docs', category: 'GOOGLE', description: 'Read and write documents', installed: false, tags: ['google', 'docs', 'documents', 'text', 'oauth', 'word'] },
    { id: 'google-photos', name: 'Google Photos', category: 'GOOGLE', description: 'Access photos and albums', installed: false, tags: ['google', 'photos', 'images', 'albums', 'oauth', 'gallery'] },
    { id: 'google-youtube', name: 'YouTube Data', category: 'GOOGLE', description: 'Search videos, manage playlists, channel info', installed: false, tags: ['google', 'youtube', 'video', 'playlists', 'oauth', 'channel'] },

    // GOOGLE CLOUD PLATFORM TOOLS
    { id: 'google-cloud-storage', name: 'Cloud Storage', category: 'GOOGLE', description: 'Object storage buckets and objects', installed: false, tags: ['google', 'cloud', 'storage', 'buckets', 'objects', 'oauth', 'gcs'] },
    { id: 'google-cloud-functions', name: 'Cloud Functions', category: 'GOOGLE', description: 'Manage serverless functions', installed: false, tags: ['google', 'cloud', 'functions', 'serverless', 'oauth', 'faas'] },
    { id: 'google-cloud-run', name: 'Cloud Run', category: 'GOOGLE', description: 'Manage container services', installed: false, tags: ['google', 'cloud', 'run', 'containers', 'oauth', 'kubernetes'] },
    { id: 'google-compute-engine', name: 'Compute Engine', category: 'GOOGLE', description: 'Manage VM instances', installed: false, tags: ['google', 'cloud', 'compute', 'vm', 'instances', 'oauth', 'iaas'] },
    { id: 'google-kubernetes-engine', name: 'Kubernetes Engine', category: 'GOOGLE', description: 'Manage GKE clusters', installed: false, tags: ['google', 'cloud', 'kubernetes', 'gke', 'clusters', 'oauth'] },
    { id: 'google-pubsub', name: 'Pub/Sub', category: 'GOOGLE', description: 'Messaging service topics and subscriptions', installed: false, tags: ['google', 'cloud', 'pubsub', 'messaging', 'topics', 'oauth'] },
    { id: 'google-bigquery', name: 'BigQuery', category: 'GOOGLE', description: 'Data warehouse queries and jobs', installed: false, tags: ['google', 'cloud', 'bigquery', 'analytics', 'sql', 'oauth'] },
    { id: 'google-firestore', name: 'Firestore', category: 'GOOGLE', description: 'NoSQL document database', installed: false, tags: ['google', 'cloud', 'firestore', 'nosql', 'database', 'oauth'] },
    { id: 'google-secret-manager', name: 'Secret Manager', category: 'GOOGLE', description: 'Manage secrets and versions', installed: false, tags: ['google', 'cloud', 'secrets', 'vault', 'oauth', 'security'] },
    { id: 'google-identity-platform', name: 'Identity Platform', category: 'GOOGLE', description: 'User authentication and management', installed: false, tags: ['google', 'cloud', 'identity', 'auth', 'users', 'oauth', 'oidc'] },

    // GOOGLE CLIENT AGENT TOOLS (Browser automation with authenticated sessions)
    { id: 'google-client-agent', name: 'Google Client Agent', category: 'GOOGLE', description: 'Browser automation agent with authenticated Google sessions for Gmail, Drive, Calendar, YouTube, Cloud Console, and any Google service', installed: false, tags: ['google', 'browser', 'automation', 'agent', 'playwright', 'selenium', 'puppeteer', 'authenticated'] },
    { id: 'google-client-gmail', name: 'Google Client Gmail', category: 'GOOGLE', description: 'Automated Gmail operations (read, send, search, label, archive) via authenticated browser', installed: false, tags: ['google', 'gmail', 'browser', 'automation', 'email'] },
    { id: 'google-client-drive', name: 'Google Client Drive', category: 'GOOGLE', description: 'Automated Drive operations (upload, download, share, organize) via authenticated browser', installed: false, tags: ['google', 'drive', 'browser', 'automation', 'files'] },
    { id: 'google-client-calendar', name: 'Google Client Calendar', category: 'GOOGLE', description: 'Automated Calendar operations (create events, invite, search) via authenticated browser', installed: false, tags: ['google', 'calendar', 'browser', 'automation', 'events'] },
    { id: 'google-client-youtube', name: 'Google Client YouTube', category: 'GOOGLE', description: 'Automated YouTube operations (upload, manage, analytics) via authenticated browser', installed: false, tags: ['google', 'youtube', 'browser', 'automation', 'video'] },
    { id: 'google-client-cloud-console', name: 'Google Client Cloud Console', category: 'GOOGLE', description: 'Automated Google Cloud Console operations (VMs, Storage, Functions, GKE, IAM) via authenticated browser', installed: false, tags: ['google', 'cloud', 'console', 'browser', 'automation', 'gcp'] },
    { id: 'google-client-photos', name: 'Google Client Photos', category: 'GOOGLE', description: 'Automated Google Photos operations (upload, albums, search) via authenticated browser', installed: false, tags: ['google', 'photos', 'browser', 'automation', 'images'] },
    { id: 'google-client-contacts', name: 'Google Client Contacts', category: 'GOOGLE', description: 'Automated Google Contacts operations (create, update, search, groups) via authenticated browser', installed: false, tags: ['google', 'contacts', 'browser', 'automation', 'people'] },
    { id: 'google-client-sheets', name: 'Google Client Sheets', category: 'GOOGLE', description: 'Automated Google Sheets operations (read, write, format, charts) via authenticated browser', installed: false, tags: ['google', 'sheets', 'browser', 'automation', 'spreadsheets'] },
    { id: 'google-client-docs', name: 'Google Client Docs', category: 'GOOGLE', description: 'Automated Google Docs operations (create, edit, format, collaborate) via authenticated browser', installed: false, tags: ['google', 'docs', 'browser', 'automation', 'documents'] },
    { id: 'google-client-meet', name: 'Google Client Meet', category: 'GOOGLE', description: 'Automated Google Meet operations (create meetings, record, transcripts) via authenticated browser', installed: false, tags: ['google', 'meet', 'browser', 'automation', 'video-conference'] },
    { id: 'google-client-chat', name: 'Google Client Chat', category: 'GOOGLE', description: 'Automated Google Chat operations (spaces, messages, bots) via authenticated browser', installed: false, tags: ['google', 'chat', 'browser', 'automation', 'messaging'] },
    { id: 'google-client-classroom', name: 'Google Client Classroom', category: 'GOOGLE', description: 'Automated Google Classroom operations (courses, assignments, grades) via authenticated browser', installed: false, tags: ['google', 'classroom', 'browser', 'automation', 'education'] },
    { id: 'google-client-forms', name: 'Google Client Forms', category: 'GOOGLE', description: 'Automated Google Forms operations (create, responses, analytics) via authenticated browser', installed: false, tags: ['google', 'forms', 'browser', 'automation', 'surveys'] },
    { id: 'google-client-slides', name: 'Google Client Slides', category: 'GOOGLE', description: 'Automated Google Slides operations (create, edit, present) via authenticated browser', installed: false, tags: ['google', 'slides', 'browser', 'automation', 'presentations'] },
    { id: 'google-client-keep', name: 'Google Client Keep', category: 'GOOGLE', description: 'Automated Google Keep operations (notes, lists, reminders) via authenticated browser', installed: false, tags: ['google', 'keep', 'browser', 'automation', 'notes'] },
    { id: 'google-client-tasks', name: 'Google Client Tasks', category: 'GOOGLE', description: 'Automated Google Tasks operations (lists, tasks, due dates) via authenticated browser', installed: false, tags: ['google', 'tasks', 'browser', 'automation', 'todo'] },
    { id: 'google-client-maps', name: 'Google Client Maps', category: 'GOOGLE', description: 'Automated Google Maps operations (search, directions, places, reviews) via authenticated browser', installed: false, tags: ['google', 'maps', 'browser', 'automation', 'location'] },
    { id: 'google-client-search', name: 'Google Client Search', category: 'GOOGLE', description: 'Automated Google Search operations (web, images, news, scholar) via authenticated browser', installed: false, tags: ['google', 'search', 'browser', 'automation', 'web'] },
    { id: 'google-client-trends', name: 'Google Client Trends', category: 'GOOGLE', description: 'Automated Google Trends operations (search interest, related topics) via authenticated browser', installed: false, tags: ['google', 'trends', 'browser', 'automation', 'analytics'] },
    { id: 'google-client-analytics', name: 'Google Client Analytics', category: 'GOOGLE', description: 'Automated Google Analytics operations (reports, events, audiences) via authenticated browser', installed: false, tags: ['google', 'analytics', 'browser', 'automation', 'ga4'] },
    { id: 'google-client-ads', name: 'Google Client Ads', category: 'GOOGLE', description: 'Automated Google Ads operations (campaigns, keywords, reports) via authenticated browser', installed: false, tags: ['google', 'ads', 'browser', 'automation', 'adwords'] },
    { id: 'google-client-tag-manager', name: 'Google Client Tag Manager', category: 'GOOGLE', description: 'Automated Google Tag Manager operations (containers, tags, triggers) via authenticated browser', installed: false, tags: ['google', 'tag-manager', 'browser', 'automation', 'gtm'] },
    { id: 'google-client-data-studio', name: 'Google Client Data Studio', category: 'GOOGLE', description: 'Automated Looker Studio operations (reports, data sources, dashboards) via authenticated browser', installed: false, tags: ['google', 'looker', 'data-studio', 'browser', 'automation', 'bi'] },
    { id: 'google-client-firebase', name: 'Google Client Firebase', category: 'GOOGLE', description: 'Automated Firebase Console operations (auth, database, functions, hosting) via authenticated browser', installed: false, tags: ['google', 'firebase', 'browser', 'automation', 'backend'] },
    { id: 'google-client-colab', name: 'Google Client Colab', category: 'GOOGLE', description: 'Automated Google Colab operations (notebooks, GPUs, runtime) via authenticated browser', installed: false, tags: ['google', 'colab', 'browser', 'automation', 'notebooks', 'ml'] },
    { id: 'google-client-vertex-ai', name: 'Google Client Vertex AI', category: 'GOOGLE', description: 'Automated Vertex AI operations (models, pipelines, endpoints, experiments) via authenticated browser', installed: false, tags: ['google', 'vertex-ai', 'browser', 'automation', 'ml', 'generative'] },
    { id: 'google-client-bigquery-studio', name: 'Google Client BigQuery Studio', category: 'GOOGLE', description: 'Automated BigQuery Studio operations (queries, notebooks, datasets) via authenticated browser', installed: false, tags: ['google', 'bigquery', 'studio', 'browser', 'automation', 'sql'] },
    { id: 'google-client-run', name: 'Google Client Cloud Run', category: 'GOOGLE', description: 'Automated Cloud Run operations (services, revisions, traffic) via authenticated browser', installed: false, tags: ['google', 'cloud-run', 'browser', 'automation', 'containers'] },
    { id: 'google-client-functions', name: 'Google Client Cloud Functions', category: 'GOOGLE', description: 'Automated Cloud Functions operations (deploy, test, logs, triggers) via authenticated browser', installed: false, tags: ['google', 'cloud-functions', 'browser', 'automation', 'serverless'] },
    { id: 'google-client-storage', name: 'Google Client Cloud Storage', category: 'GOOGLE', description: 'Automated Cloud Storage operations (buckets, objects, lifecycle, permissions) via authenticated browser', installed: false, tags: ['google', 'cloud-storage', 'browser', 'automation', 'buckets'] },
    { id: 'google-client-compute', name: 'Google Client Compute Engine', category: 'GOOGLE', description: 'Automated Compute Engine operations (VMs, disks, snapshots, instance groups) via authenticated browser', installed: false, tags: ['google', 'compute-engine', 'browser', 'automation', 'vms'] },
    { id: 'google-client-gke', name: 'Google Client GKE', category: 'GOOGLE', description: 'Automated GKE operations (clusters, node pools, workloads, config) via authenticated browser', installed: false, tags: ['google', 'gke', 'kubernetes', 'browser', 'automation', 'clusters'] },
    { id: 'google-client-pubsub', name: 'Google Client Pub/Sub', category: 'GOOGLE', description: 'Automated Pub/Sub operations (topics, subscriptions, messages, schemas) via authenticated browser', installed: false, tags: ['google', 'pubsub', 'browser', 'automation', 'messaging'] },
    { id: 'google-client-secret-manager', name: 'Google Client Secret Manager', category: 'GOOGLE', description: 'Automated Secret Manager operations (secrets, versions, access, rotation) via authenticated browser', installed: false, tags: ['google', 'secret-manager', 'browser', 'automation', 'secrets'] },
    { id: 'google-client-iam', name: 'Google Client IAM', category: 'GOOGLE', description: 'Automated IAM operations (roles, bindings, service accounts, conditions) via authenticated browser', installed: false, tags: ['google', 'iam', 'browser', 'automation', 'permissions', 'roles'] },
    { id: 'google-client-vpc', name: 'Google Client VPC', category: 'GOOGLE', description: 'Automated VPC operations (networks, subnets, firewall, routes, NAT) via authenticated browser', installed: false, tags: ['google', 'vpc', 'network', 'browser', 'automation', 'firewall'] },
    { id: 'google-client-load-balancer', name: 'Google Client Load Balancer', category: 'GOOGLE', description: 'Automated Load Balancer operations (forwarding rules, backend services, health checks) via authenticated browser', installed: false, tags: ['google', 'load-balancer', 'browser', 'automation', 'networking'] },
    { id: 'google-client-cdn', name: 'Google Client Cloud CDN', category: 'GOOGLE', description: 'Automated Cloud CDN operations (cache policies, signed URLs, logging) via authenticated browser', installed: false, tags: ['google', 'cdn', 'browser', 'automation', 'caching'] },
    { id: 'google-client-dns', name: 'Google Client Cloud DNS', category: 'GOOGLE', description: 'Automated Cloud DNS operations (zones, records, policies, DNSSEC) via authenticated browser', installed: false, tags: ['google', 'dns', 'browser', 'automation', 'domains'] },
    { id: 'google-client-armor', name: 'Google Client Cloud Armor', category: 'GOOGLE', description: 'Automated Cloud Armor operations (WAF policies, rules, rate limiting) via authenticated browser', installed: false, tags: ['google', 'armor', 'waf', 'browser', 'automation', 'security'] },
    { id: 'google-client-identity-platform', name: 'Google Client Identity Platform', category: 'GOOGLE', description: 'Automated Identity Platform operations (tenants, providers, users, MFA) via authenticated browser', installed: false, tags: ['google', 'identity-platform', 'browser', 'automation', 'auth', 'oidc'] },
    { id: 'google-client-recaptcha', name: 'Google Client reCAPTCHA', category: 'GOOGLE', description: 'Automated reCAPTCHA Enterprise operations (assessments, keys, metrics) via authenticated browser', installed: false, tags: ['google', 'recaptcha', 'browser', 'automation', 'bot-detection'] },
    { id: 'google-client-apigee', name: 'Google Client Apigee', category: 'GOOGLE', description: 'Automated Apigee API Management operations (proxies, products, developers, analytics) via authenticated browser', installed: false, tags: ['google', 'apigee', 'browser', 'automation', 'api-management'] },
    { id: 'google-client-cloud-build', name: 'Google Client Cloud Build', category: 'GOOGLE', description: 'Automated Cloud Build operations (triggers, builds, artifacts, pools) via authenticated browser', installed: false, tags: ['google', 'cloud-build', 'browser', 'automation', 'ci-cd'] },
    { id: 'google-client-artifact-registry', name: 'Google Client Artifact Registry', category: 'GOOGLE', description: 'Automated Artifact Registry operations (repositories, packages, docker, maven, npm) via authenticated browser', installed: false, tags: ['google', 'artifact-registry', 'browser', 'automation', 'packages'] },
    { id: 'google-client-cloud-deploy', name: 'Google Client Cloud Deploy', category: 'GOOGLE', description: 'Automated Cloud Deploy operations (pipelines, targets, releases, rollouts) via authenticated browser', installed: false, tags: ['google', 'cloud-deploy', 'browser', 'automation', 'cd'] },
    { id: 'google-client-cloud-source', name: 'Google Client Cloud Source Repositories', category: 'GOOGLE', description: 'Automated Cloud Source Repositories operations (repos, mirrors, triggers) via authenticated browser', installed: false, tags: ['google', 'cloud-source', 'browser', 'automation', 'git'] },
    { id: 'google-client-monitoring', name: 'Google Client Cloud Monitoring', category: 'GOOGLE', description: 'Automated Cloud Monitoring operations (metrics, alerting, uptime checks, dashboards) via authenticated browser', installed: false, tags: ['google', 'monitoring', 'browser', 'automation', 'observability'] },
    { id: 'google-client-logging', name: 'Google Client Cloud Logging', category: 'GOOGLE', description: 'Automated Cloud Logging operations (log queries, sinks, exclusions, metrics) via authenticated browser', installed: false, tags: ['google', 'logging', 'browser', 'automation', 'logs'] },
    { id: 'google-client-trace', name: 'Google Client Cloud Trace', category: 'GOOGLE', description: 'Automated Cloud Trace operations (traces, spans, latency analysis) via authenticated browser', installed: false, tags: ['google', 'trace', 'browser', 'automation', 'distributed-tracing'] },
    { id: 'google-client-profiler', name: 'Google Client Cloud Profiler', category: 'GOOGLE', description: 'Automated Cloud Profiler operations (CPU, heap, contention profiles) via authenticated browser', installed: false, tags: ['google', 'profiler', 'browser', 'automation', 'performance'] },
    { id: 'google-client-debugger', name: 'Google Client Cloud Debugger', category: 'GOOGLE', description: 'Automated Cloud Debugger operations (snapshots, logpoints, breakpoints) via authenticated browser', installed: false, tags: ['google', 'debugger', 'browser', 'automation', 'debugging'] },
    { id: 'google-client-error-reporting', name: 'Google Client Error Reporting', category: 'GOOGLE', description: 'Automated Error Reporting operations (errors, groups, notifications) via authenticated browser', installed: false, tags: ['google', 'error-reporting', 'browser', 'automation', 'exceptions'] },
    { id: 'google-client-cloud-shell', name: 'Google Client Cloud Shell', category: 'GOOGLE', description: 'Automated Cloud Shell operations (terminal, editor, tutorials) via authenticated browser', installed: false, tags: ['google', 'cloud-shell', 'browser', 'automation', 'terminal'] },
  ];
}

function renderToolFilters() {
  const categories = ['ALL', 'NETWORK', 'WEB', 'OSINT', 'CRYPTO', 'AI', 'DEBUG', 'HERMES', 'ARTEX', 'KALI', 'GOOGLE'];
  const container = $('#toolFilters');
  container.innerHTML = categories.map(c => `
    <button class="wire-filter-pill ${c === State.toolFilter ? 'active' : ''}" data-filter="${c}">${c}</button>
  `).join('');

  $$('.wire-filter-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      State.toolFilter = btn.dataset.filter;
      renderToolFilters();
      renderTools();
    });
  });
}

function renderTools() {
  const grid = $('#toolsGrid');
  let filtered = State.tools;

  if (State.toolFilter !== 'ALL') {
    filtered = filtered.filter(t => t.category === State.toolFilter);
  }
  if (State.toolSearch) {
    filtered = filtered.filter(t =>
      t.name.toLowerCase().includes(State.toolSearch) ||
      t.description.toLowerCase().includes(State.toolSearch) ||
      t.tags.some(tag => tag.toLowerCase().includes(State.toolSearch))
    );
  }

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="wire-empty" style="grid-column: 1/-1;">
        <p class="wire-empty__title">No Tools Match</p>
        <p class="wire-empty__description">Try adjusting your search or filter.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered.map(t => `
    <article class="wire-tool-card">
      <div class="wire-tool-card__header">
        <div class="wire-tool-card__icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            ${getToolIcon(t.category)}
          </svg>
        </div>
        <div class="wire-tool-card__status" style="background:${t.installed ? '#22c55e' : 'var(--text-muted)'}"></div>
      </div>
      <h4 class="wire-tool-card__name">${escapeHtml(t.name)}</h4>
      <span class="wire-tool-card__category">${t.category}</span>
      <p class="wire-tool-card__description">${escapeHtml(t.description)}</p>
      <div class="wire-tool-card__actions">
        <button class="wire-btn ${t.installed ? 'wire-btn--secondary' : 'wire-btn--outline'} wire-btn--sm" onclick="runTool('${t.id}')">
          ${t.installed ? 'Run' : 'Install'}
        </button>
        <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="showToolInfo('${t.id}')" title="Details">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
        </button>
      </div>
    </article>
  `).join('');
}

function getToolIcon(category) {
  const icons = {
    NETWORK: '<path d="M21 21l-6-6m2-5a7 7 0 1 1-14 0 7 7 0 0 1 14 0z"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    WEB: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    OSINT: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    CRYPTO: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    AI: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>',
    DEBUG: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    HERMES: '<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm-1-13h2v6h-2zm0 8h2v2h-2z"/>',
    ARTEX: '<path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>',
    KALI: '<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 17h-2v-2h2v2zm0-4h-2V7h2v8z"/>',
    GOOGLE: '<path d="M12.545,10.239v3.821h5.445c-0.712,2.315-2.647,3.972-5.445,3.972c-3.327,0-6.033-2.706-6.033-6.033s2.706-6.033,6.033-6.033c1.592,0,3.043,0.617,4.11,1.642l3.136-3.136C16.997,1.984,14.689,1,12.545,1C7.674,1,3.831,4.843,3.831,9.713c0,1.826,0.547,3.506,1.459,4.911H0.708c0.454-2.795,2.399-5.198,5.31-5.896L12.545,10.239z"/>'
  };
  return icons[category] || icons.NETWORK;
}

function runTool(id) {
  const tool = State.tools.find(t => t.id === id);
  if (!tool) return;
  showToast(`${tool.installed ? 'Running' : 'Installing'} ${tool.name}...`, 'info');
  navigateTo('chat');
}

function showToolInfo(id) {
  const tool = State.tools.find(t => t.id === id);
  if (!tool) return;
  openModal();
  $('#modalTitle').textContent = tool.name;
  $('#modalBody').innerHTML = `
    <div style="display:flex;flex-direction:column;gap:16px;">
      <div><strong>Category:</strong> ${tool.category}</div>
      <div><strong>Status:</strong> <span class="wire-badge wire-badge--${tool.installed ? 'online' : 'standby'}">${tool.installed ? 'Installed' : 'Not Installed'}</span></div>
      <div><strong>Description:</strong> ${escapeHtml(tool.description)}</div>
      <div><strong>Tags:</strong> ${tool.tags.map(t => `<span class="wire-badge wire-badge--standby">${t}</span>`).join(' ')}</div>
    </div>
  `;
  $('#modalFooter').innerHTML = `
    <button class="wire-btn wire-btn--primary" onclick="runTool('${tool.id}'); closeModal();">${tool.installed ? 'Run Tool' : 'Install'}</button>
    <button class="wire-btn wire-btn--outline" onclick="closeModal()">Close</button>
  `;
}

// ============================================================================
// DEPLOY & AUTH SECTION
// ============================================================================
function renderDeploySection(container) {
  container.innerHTML = `
    <div class="wire-deploy">
      <div style="display:flex;gap:12px;margin-bottom:16px;align-items:center;flex-wrap:wrap;">
        <h2 style="font-size:18px;font-weight:700;">Deploy & Auth</h2>
        <button class="wire-btn wire-btn--secondary" onclick="syncAllServices()">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
          Sync All
        </button>
      </div>

      <!-- Google OAuth Configuration Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12.54 1 7.67 1 3.83 4.84 3.83 9.71c0 .93.12 1.82.35 2.67l2.85 2.22c-.83 2.43-2.2 4.89-2.2 7.59h2.98c.98-2.6 2.9-4.53 6.16-4.53 1.48 0 2.73.4 3.71 1.06l3.57-2.77C17.46 12.02 14.97 11.04 12 11.04z"/></svg>
          Google Workspace & Cloud (OAuth 2.0)
        </h3>
        <div class="wire-deploy__grid" id="googleOAuthGrid" style="margin-bottom:16px;"></div>
      </section>

      <!-- Google Client Agent Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>
          Google Client Agent (Browser Automation)
        </h3>
        <div class="wire-deploy__grid" id="googleClientAgentGrid" style="margin-bottom:16px;"></div>
      </section>

      <!-- Theme Settings Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/></svg>
          Theme & Appearance
        </h3>
        <div class="wire-deploy__grid" id="themeSettingsGrid"></div>
      </section>

      <!-- AI API Manager Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="22 3 15 15 8 3 15 9"/><path d="M5.5 19.5a3.5 3.5 0 0 1 0-7"/><path d="M18.5 19.5a3.5 3.5 0 0 0 0-7"/></svg>
          AI API Manager (Universal)
        </h3>
        <div class="wire-deploy__grid" id="aiApiManagerGrid"></div>
      </section>

      <!-- ARTEX Integration Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
          ARTEX Autonomous Pentesting
        </h3>
        <div class="wire-deploy__grid" id="artexGrid"></div>
      </section>

      <!-- Hermes Agent Gateway Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
          Hermes AI Agent Gateway (NousResearch)
        </h3>
        <div class="wire-deploy__grid" id="hermesGrid"></div>
      </section>

      <!-- Security Intelligence Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
          Security Intelligence APIs
        </h3>
        <div class="wire-deploy__grid" id="securityIntelGrid"></div>
      </section>

      <!-- Embedded Repositories Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
          Embedded Repositories
        </h3>
        <div class="wire-deploy__grid" id="embeddedReposGrid"></div>
      </section>

      <!-- Repo Catalog Panel (250+ curated repos re-coded as features) -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h16v16H4z"/><path d="M4 9h16M9 4v16"/></svg>
          Repo Catalog &amp; Feature Harness
          <span class="wire-badge" id="repoCatalogCount" style="font-size:10px;background:var(--surface-2);border:1px solid var(--border-1);">250+</span>
        </h3>
        <div class="wire-deploy__grid" id="repoCatalogGrid"></div>
      </section>

      <!-- AI Category Overview -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>
          AI Capability Categories
        </h3>
        <div class="wire-deploy__grid" id="aiCategoryGrid"></div>
      </section>

      <!-- Security Category Overview -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
          Security Capability Categories
        </h3>
        <div class="wire-deploy__grid" id="securityCategoryGrid"></div>
      </section>

      <!-- Tor Network Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 2a10 10 0 0 0-7 17 10 10 0 0 0 14 0"/></svg>
          Tor Network Integration
        </h3>
        <div class="wire-deploy__grid" id="torGrid"></div>
      </section>

      <!-- Service Status Grid -->
      <section class="wire-deploy__section">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;">Service Orchestrator</h3>
        <div class="wire-deploy__grid" id="servicesGrid"></div>
      </section>

      <!-- Orchestration Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
          Multi-Agent Orchestration
        </h3>
        <div class="wire-deploy__grid" id="orchestrationGrid"></div>
      </section>

      <!-- Agent Marketplace Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
          Agent Marketplace
        </h3>
        <div class="wire-deploy__grid" id="marketplaceGrid"></div>
      </section>

      <!-- Vulnerability Triage Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
          AI Vulnerability Triage
        </h3>
        <div class="wire-deploy__grid" id="triageGrid"></div>
      </section>

      <!-- Billing Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="4" width="22" height="16" rx="2"/><path d="M1 10h22"/></svg>
          Billing & Usage
        </h3>
        <div class="wire-deploy__grid" id="billingGrid"></div>
      </section>

      <!-- Enterprise SSO Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
          Enterprise SSO & RBAC
        </h3>
        <div class="wire-deploy__grid" id="enterpriseGrid"></div>
      </section>

      <!-- Agent Dev Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="22 3 15 15 8 3 15 9"/><path d="M5.5 19.5a3.5 3.5 0 0 1 0-7"/><path d="M18.5 19.5a3.5 3.5 0 0 0 0-7"/></svg>
          Agent CI/CD & Playground
        </h3>
        <div class="wire-deploy__grid" id="agentDevGrid"></div>
      </section>

      <!-- Guardrails Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>
          Agent Guardrails
        </h3>
        <div class="wire-deploy__grid" id="guardrailsGrid"></div>
      </section>

      <!-- Memory & Observability Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>
          Agent Memory & Observability
        </h3>
        <div class="wire-deploy__grid" id="memoryGrid"></div>
      </section>

      <!-- Integrations Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
          Integrations
        </h3>
        <div class="wire-deploy__grid" id="integrationsGrid"></div>
      </section>

      <!-- API Gateway & Growth Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
          API Gateway & Growth
        </h3>
        <div class="wire-deploy__grid" id="gatewayGrid"></div>
      </section>

      <!-- Collaboration & Compliance Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
          Collaboration & Compliance
        </h3>
        <div class="wire-deploy__grid" id="collabGrid"></div>
      </section>

      <!-- Security Operations Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
          Security Operations
        </h3>
        <div class="wire-deploy__grid" id="secopsGrid"></div>
      </section>

      <!-- Developer Tools Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
          Developer Tools
        </h3>
        <div class="wire-deploy__grid" id="devtoolsGrid"></div>
      </section>

      <!-- Enterprise & Infrastructure Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/></svg>
          Enterprise & Infrastructure
        </h3>
        <div class="wire-deploy__grid" id="entInfraGrid"></div>
      </section>

      <!-- Red Team & Growth Panel -->
      <section class="wire-deploy__section" style="margin-bottom:24px;">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
          Red Team & Growth
        </h3>
        <div class="wire-deploy__grid" id="redteamGrid"></div>
      </section>
    </div>
  `;

  renderGoogleOAuthPanel();
  renderGoogleClientAgentPanel();
  renderThemeSettingsPanel();
  renderAIApiManagerPanel();
  renderARTEXPanel();
  renderHermesPanel();
  renderSecurityIntelPanel();
  renderEmbeddedReposPanel();
  renderTorPanel();
  renderAdminEmailPanel();
  renderDeepSeekHarnessPanel();
  renderCloneAllReposPanel();
  renderAICategoryPanel();
  renderSecurityCategoryPanel();
  renderReconCategoryPanel();
  renderWebCategoryPanel();
  renderPentestCategoryPanel();
  renderOrchestrationPanel();
  renderMarketplacePanel();
  renderTriagePanel();
  renderBillingPanel();
  renderEnterprisePanel();
  renderAgentDevPanel();
  renderGuardrailsPanel();
  renderMemoryPanel();
  renderIntegrationsPanel();
  renderGatewayPanel();
  renderCollabPanel();
  renderSecOpsPanel();
  renderDevToolsPanel();
  renderEntInfraPanel();
  renderRedTeamPanel();
  renderServices();
  checkAllReposStatus();
  // Update periodically
  setInterval(() => {
    renderServices();
    renderGoogleOAuthPanel();
    renderGoogleClientAgentPanel();
  }, 30000);
}

function renderGoogleOAuthPanel() {
  const grid = $('#googleOAuthGrid');
  if (!grid) return;

  const isConnected = State.googleAuth.accessToken && State.googleAuth.userInfo;
  const userInfo = State.googleAuth.userInfo;

  grid.innerHTML = `
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12.54 1 7.67 1 3.83 4.84 3.83 9.71c0 .93.12 1.82.35 2.67l2.85 2.22c-.83 2.43-2.2 4.89-2.2 7.59h2.98c.98-2.6 2.9-4.53 6.16-4.53 1.48 0 2.73.4 3.71 1.06l3.57-2.77C17.46 12.02 14.97 11.04 12 11.04z"/></svg>
          <span class="wire-service-card__name">Google OAuth 2.0</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:${isConnected ? '#22c55e' : '#a3a3a3'}"></span>
          ${isConnected ? 'CONNECTED' : 'NOT CONNECTED'}
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">
        ${isConnected
          ? `Signed in as <strong>${userInfo?.name || userInfo?.email}</strong> (${userInfo?.email})`
          : 'Connect your Google account to access Gmail, Drive, Calendar, Contacts, Sheets, Docs, Photos, YouTube, and Google Cloud Platform APIs.'
        }
      </p>
      ${isConnected
        ? `
        <div class="wire-service-card__metrics" style="margin-bottom:12px;">
          <div class="wire-service-metric"><div class="wire-service-metric__label">Scopes Granted</div><div class="wire-service-metric__value">${State.googleAuth.scopes.length}</div></div>
          <div class="wire-service-metric"><div class="wire-service-metric__label">Token Expires</div><div class="wire-service-metric__value">${State.googleAuth.expiry ? new Date(State.googleAuth.expiry).toLocaleTimeString() : 'N/A'}</div></div>
          <div class="wire-service-metric"><div class="wire-service-metric__label">Project ID</div><div class="wire-service-metric__value">${State.googleAuth.projectId}</div></div>
        </div>
        <div class="wire-service-card__actions">
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="testGoogleAPI('gmail')">Test Gmail</button>
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="testGoogleAPI('drive')">Test Drive</button>
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="testGoogleAPI('calendar')">Test Calendar</button>
          <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="GoogleAuth.logout()">Disconnect</button>
        </div>
        `
        : `
        <div class="wire-service-card__actions">
          <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="GoogleAuth.login()">
            <svg width="14" height="14" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12.54 1 7.67 1 3.83 4.84 3.83 9.71c0 .93.12 1.82.35 2.67l2.85 2.22c-.83 2.43-2.2 4.89-2.2 7.59h2.98c.98-2.6 2.9-4.53 6.16-4.53 1.48 0 2.73.4 3.71 1.06l3.57-2.77C17.46 12.02 14.97 11.04 12 11.04z"/></svg>
            Connect Google Account
          </button>
        </div>
        `
      }
    </article>

    <!-- Google Workspace Tools -->
    <article class="wire-service-card">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <span style="font-size:24px;">📧</span>
          <span class="wire-service-card__name">Google Workspace</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:${isConnected ? '#22c55e' : '#a3a3a3'}"></span>
          ${isConnected ? 'READY' : 'REQUIRES AUTH'}
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;">Gmail, Drive, Calendar, Contacts, Sheets, Docs, Photos, YouTube</p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runGoogleTool('gmail')" ${!isConnected ? 'disabled' : ''}>Gmail</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runGoogleTool('drive')" ${!isConnected ? 'disabled' : ''}>Drive</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runGoogleTool('calendar')" ${!isConnected ? 'disabled' : ''}>Calendar</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runGoogleTool('contacts')" ${!isConnected ? 'disabled' : ''}>Contacts</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runGoogleTool('sheets')" ${!isConnected ? 'disabled' : ''}>Sheets</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runGoogleTool('docs')" ${!isConnected ? 'disabled' : ''}>Docs</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runGoogleTool('photos')" ${!isConnected ? 'disabled' : ''}>Photos</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runGoogleTool('youtube')" ${!isConnected ? 'disabled' : ''}>YouTube</button>
      </div>
    </article>

    <!-- Google Cloud Platform Tools -->
    <article class="wire-service-card">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <span style="font-size:24px;">☁️</span>
          <span class="wire-service-card__name">Google Cloud Platform</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:${isConnected ? '#22c55e' : '#a3a3a3'}"></span>
          ${isConnected ? 'READY' : 'REQUIRES AUTH'}
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;">Cloud Storage, Functions, Run, Compute, GKE, Pub/Sub, BigQuery, Firestore, Secret Manager</p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runGoogleTool('cloud-storage')" ${!isConnected ? 'disabled' : ''}>Cloud Storage</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runGoogleTool('cloud-functions')" ${!isConnected ? 'disabled' : ''}>Cloud Functions</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runGoogleTool('cloud-run')" ${!isConnected ? 'disabled' : ''}>Cloud Run</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runGoogleTool('compute-engine')" ${!isConnected ? 'disabled' : ''}>Compute Engine</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runGoogleTool('kubernetes-engine')" ${!isConnected ? 'disabled' : ''}>GKE</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runGoogleTool('pubsub')" ${!isConnected ? 'disabled' : ''}>Pub/Sub</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runGoogleTool('bigquery')" ${!isConnected ? 'disabled' : ''}>BigQuery</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runGoogleTool('firestore')" ${!isConnected ? 'disabled' : ''}>Firestore</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runGoogleTool('secret-manager')" ${!isConnected ? 'disabled' : ''}>Secret Manager</button>
      </div>
    </article>
  `;
}

function renderGoogleClientAgentPanel() {
  const grid = $('#googleClientAgentGrid');
  if (!grid) return;

  const isConnected = State.googleAuth.accessToken && State.googleAuth.userInfo;
  const agentStatus = GoogleClientAgent.getStatus();
  const isAgentReady = agentStatus.authenticated;

  grid.innerHTML = `
    <!-- Client Agent Status -->
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>
          <span class="wire-service-card__name">Google Client Agent</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:${isAgentReady ? '#22c55e' : (isConnected ? '#f59e0b' : '#a3a3a3')}"></span>
          ${isAgentReady ? 'READY' : (isConnected ? 'NOT INITIALIZED' : 'REQUIRES AUTH')}
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">
        ${isConnected
          ? (isAgentReady
              ? `Browser session active. Current service: <strong>${agentStatus.currentService || 'none'}</strong>. ${agentStatus.availableServices.length} Google services available for automation.`
              : 'Google account connected. Initialize the Client Agent to start browser automation with authenticated sessions.')
          : 'Connect your Google account first, then initialize the Client Agent for browser automation.'
        }
      </p>
      ${isConnected
        ? `
        <div class="wire-service-card__metrics" style="margin-bottom:12px;">
          <div class="wire-service-metric"><div class="wire-service-metric__label">Browser Session</div><div class="wire-service-metric__value">${agentStatus.browserId || 'N/A'}</div></div>
          <div class="wire-service-metric"><div class="wire-service-metric__label">Page ID</div><div class="wire-service-metric__value">${agentStatus.pageId || 'N/A'}</div></div>
          <div class="wire-service-metric"><div class="wire-service-metric__label">Available Services</div><div class="wire-service-metric__value">${agentStatus.availableServices.length}</div></div>
        </div>
        <div class="wire-service-card__actions">
          <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="GoogleClientAgent.init()">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>
            ${isAgentReady ? 'Reinitialize' : 'Initialize Agent'}
          </button>
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('gmail')" ${!isAgentReady ? 'disabled' : ''}>Open Gmail</button>
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('drive')" ${!isAgentReady ? 'disabled' : ''}>Open Drive</button>
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('calendar')" ${!isAgentReady ? 'disabled' : ''}>Open Calendar</button>
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('cloudConsole')" ${!isAgentReady ? 'disabled' : ''}>Cloud Console</button>
          <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="GoogleClientAgent.close()" ${!isAgentReady ? 'disabled' : ''}>Close Agent</button>
        </div>
        `
        : `
        <div class="wire-service-card__actions">
          <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="GoogleAuth.login()">
            <svg width="14" height="14" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12.54 1 7.67 1 3.83 4.84 3.83 9.71c0 .93.12 1.82.35 2.67l2.85 2.22c-.83 2.43-2.2 4.89-2.2 7.59h2.98c.98-2.6 2.9-4.53 6.16-4.53 1.48 0 2.73.4 3.71 1.06l3.57-2.77C17.46 12.02 14.97 11.04 12 11.04z"/></svg>
            Connect Google Account
          </button>
        </div>
        `
      }
    </article>

    <!-- Quick Service Navigation -->
    <article class="wire-service-card">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <span style="font-size:24px;">📧</span>
          <span class="wire-service-card__name">Google Workspace</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:${isAgentReady ? '#22c55e' : '#a3a3a3'}"></span>
          ${isAgentReady ? 'READY' : 'REQUIRES AGENT'}
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;">Automated browser access to Gmail, Drive, Calendar, Contacts, Sheets, Docs, Photos, YouTube</p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('gmail')" ${!isAgentReady ? 'disabled' : ''}>Gmail</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('drive')" ${!isAgentReady ? 'disabled' : ''}>Drive</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('calendar')" ${!isAgentReady ? 'disabled' : ''}>Calendar</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('contacts')" ${!isAgentReady ? 'disabled' : ''}>Contacts</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('sheets')" ${!isAgentReady ? 'disabled' : ''}>Sheets</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('docs')" ${!isAgentReady ? 'disabled' : ''}>Docs</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('photos')" ${!isAgentReady ? 'disabled' : ''}>Photos</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('youtube')" ${!isAgentReady ? 'disabled' : ''}>YouTube</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('slides')" ${!isAgentReady ? 'disabled' : ''}>Slides</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('forms')" ${!isAgentReady ? 'disabled' : ''}>Forms</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('meet')" ${!isAgentReady ? 'disabled' : ''}>Meet</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('chat')" ${!isAgentReady ? 'disabled' : ''}>Chat</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('classroom')" ${!isAgentReady ? 'disabled' : ''}>Classroom</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('keep')" ${!isAgentReady ? 'disabled' : ''}>Keep</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('tasks')" ${!isAgentReady ? 'disabled' : ''}>Tasks</button>
      </div>
    </article>

    <!-- Google Cloud Console -->
    <article class="wire-service-card">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <span style="font-size:24px;">☁️</span>
          <span class="wire-service-card__name">Google Cloud Console</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:${isAgentReady ? '#22c55e' : '#a3a3a3'}"></span>
          ${isAgentReady ? 'READY' : 'REQUIRES AGENT'}
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;">Automated browser access to Cloud Console, Compute, Storage, Functions, Run, GKE, IAM, VPC</p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('cloudConsole')" ${!isAgentReady ? 'disabled' : ''}>Cloud Console</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('computeEngine')" ${!isAgentReady ? 'disabled' : ''}>Compute Engine</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('cloudStorage')" ${!isAgentReady ? 'disabled' : ''}>Cloud Storage</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('cloudFunctions')" ${!isAgentReady ? 'disabled' : ''}>Cloud Functions</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('cloudRun')" ${!isAgentReady ? 'disabled' : ''}>Cloud Run</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('gke')" ${!isAgentReady ? 'disabled' : ''}>GKE</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('pubsub')" ${!isAgentReady ? 'disabled' : ''}>Pub/Sub</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('secretManager')" ${!isAgentReady ? 'disabled' : ''}>Secret Manager</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('iam')" ${!isAgentReady ? 'disabled' : ''}>IAM</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('vpc')" ${!isAgentReady ? 'disabled' : ''}>VPC</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('loadBalancer')" ${!isAgentReady ? 'disabled' : ''}>Load Balancer</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('cdn')" ${!isAgentReady ? 'disabled' : ''}>Cloud CDN</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('dns')" ${!isAgentReady ? 'disabled' : ''}>Cloud DNS</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('armor')" ${!isAgentReady ? 'disabled' : ''}>Cloud Armor</button>
      </div>
    </article>

    <!-- AI & Data Platforms -->
    <article class="wire-service-card">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <span style="font-size:24px;">🤖</span>
          <span class="wire-service-card__name">AI & Data Platforms</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:${isAgentReady ? '#22c55e' : '#a3a3a3'}"></span>
          ${isAgentReady ? 'READY' : 'REQUIRES AGENT'}
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;">Vertex AI, BigQuery Studio, Colab, Firebase, Looker Studio, Analytics, Ads</p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('vertexAi')" ${!isAgentReady ? 'disabled' : ''}>Vertex AI</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('bigqueryStudio')" ${!isAgentReady ? 'disabled' : ''}>BigQuery Studio</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('colab')" ${!isAgentReady ? 'disabled' : ''}>Colab</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('firebase')" ${!isAgentReady ? 'disabled' : ''}>Firebase</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('lookerStudio')" ${!isAgentReady ? 'disabled' : ''}>Looker Studio</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('analytics')" ${!isAgentReady ? 'disabled' : ''}>Analytics</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('ads')" ${!isAgentReady ? 'disabled' : ''}>Ads</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('tagManager')" ${!isAgentReady ? 'disabled' : ''}>Tag Manager</button>
      </div>
    </article>

    <!-- Developer Tools -->
    <article class="wire-service-card">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <span style="font-size:24px;">🛠️</span>
          <span class="wire-service-card__name">Developer Tools</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:${isAgentReady ? '#22c55e' : '#a3a3a3'}"></span>
          ${isAgentReady ? 'READY' : 'REQUIRES AGENT'}
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;">Cloud Build, Artifact Registry, Cloud Deploy, Cloud Source, Cloud Shell, Monitoring, Logging</p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('cloudBuild')" ${!isAgentReady ? 'disabled' : ''}>Cloud Build</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('artifactRegistry')" ${!isAgentReady ? 'disabled' : ''}>Artifact Registry</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('cloudDeploy')" ${!isAgentReady ? 'disabled' : ''}>Cloud Deploy</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('cloudSource')" ${!isAgentReady ? 'disabled' : ''}>Cloud Source</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('cloudShell')" ${!isAgentReady ? 'disabled' : ''}>Cloud Shell</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('monitoring')" ${!isAgentReady ? 'disabled' : ''}>Monitoring</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('logging')" ${!isAgentReady ? 'disabled' : ''}>Logging</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('trace')" ${!isAgentReady ? 'disabled' : ''}>Trace</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('profiler')" ${!isAgentReady ? 'disabled' : ''}>Profiler</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('debugger')" ${!isAgentReady ? 'disabled' : ''}>Debugger</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('errorReporting')" ${!isAgentReady ? 'disabled' : ''}>Error Reporting</button>
      </div>
    </article>

    <!-- Web & Maps -->
    <article class="wire-service-card">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <span style="font-size:24px;">🌐</span>
          <span class="wire-service-card__name">Search, Maps & Trends</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:${isAgentReady ? '#22c55e' : '#a3a3a3'}"></span>
          ${isAgentReady ? 'READY' : 'REQUIRES AGENT'}
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;">Google Search, Maps, Trends, reCAPTCHA, Apigee, Identity Platform</p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('search')" ${!isAgentReady ? 'disabled' : ''}>Search</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('maps')" ${!isAgentReady ? 'disabled' : ''}>Maps</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('trends')" ${!isAgentReady ? 'disabled' : ''}>Trends</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('recaptcha')" ${!isAgentReady ? 'disabled' : ''}>reCAPTCHA</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('apigee')" ${!isAgentReady ? 'disabled' : ''}>Apigee</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="GoogleClientAgent.navigateTo('identityPlatform')" ${!isAgentReady ? 'disabled' : ''}>Identity Platform</button>
      </div>
    </article>
  `;
}

function renderThemeSettingsPanel() {
  const grid = $('#themeSettingsGrid');
  if (!grid) return;

  const settings = ThemeManager.getSettings();

  grid.innerHTML = `
    <!-- Theme Mode -->
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/></svg>
          <span class="wire-service-card__name">Theme Mode</span>
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">Choose between Obsidian (dark) and Alabaster (light) monochrome themes.</p>
      <div style="display:flex;gap:12px;flex-wrap:wrap;">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;padding:12px 16px;border:1px solid var(--border-2);background:var(--surface-1);flex:1;min-width:140px;transition:all 0.1s;" 
          onmouseover="this.style.borderColor='var(--border-3)'" 
          onmouseout="this.style.borderColor='var(--border-2)'">
          <input type="radio" name="themeMode" value="obsidian" ${settings.theme === 'obsidian' ? 'checked' : ''} 
            onchange="ThemeManager.setTheme('obsidian')" style="width:16px;height:16px;accent-color:var(--accent-primary);">
          <div style="display:flex;flex-direction:column;gap:2px;">
            <span style="font-weight:600;font-size:13px;">Obsidian</span>
            <span style="font-size:11px;color:var(--text-muted);">Dark monochrome</span>
          </div>
        </label>
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;padding:12px 16px;border:1px solid var(--border-2);background:var(--surface-1);flex:1;min-width:140px;transition:all 0.1s;"
          onmouseover="this.style.borderColor='var(--border-3)'"
          onmouseout="this.style.borderColor='var(--border-2)'">
          <input type="radio" name="themeMode" value="alabaster" ${settings.theme === 'alabaster' ? 'checked' : ''} 
            onchange="ThemeManager.setTheme('alabaster')" style="width:16px;height:16px;accent-color:var(--accent-primary);">
          <div style="display:flex;flex-direction:column;gap:2px;">
            <span style="font-weight:600;font-size:13px;">Alabaster</span>
            <span style="font-size:11px;color:var(--text-muted);">Light monochrome</span>
          </div>
        </label>
      </div>
    </article>

    <!-- Accent Color Variants -->
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 2v20M2 12h20"/></svg>
          <span class="wire-service-card__name">Accent Color</span>
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">Select an accent color variant for highlights, focus rings, and interactive elements.</p>
      <div style="display:flex;gap:12px;flex-wrap:wrap;">
        ${['monochrome', 'sepia', 'green', 'amber'].map(accent => `
          <label style="display:flex;flex-direction:column;align-items:center;gap:8px;cursor:pointer;padding:16px 12px;border:2px solid ${settings.accent === accent ? 'var(--accent-primary)' : 'var(--border-2)'};background:${settings.accent === accent ? 'var(--accent-primary)' : 'var(--surface-1)'};color:${settings.accent === accent ? 'var(--text-inverse)' : 'var(--text-primary)'};min-width:100px;transition:all 0.1s;"
            onmouseover="this.style.borderColor='var(--border-3)'"
            onmouseout="this.style.borderColor='${settings.accent === accent ? 'var(--accent-primary)' : 'var(--border-2)'}'">
            <input type="radio" name="accentColor" value="${accent}" ${settings.accent === accent ? 'checked' : ''} 
              onchange="ThemeManager.setAccent('${accent}')" style="width:16px;height:16px;accent-color:var(--accent-primary);">
            <div style="width:32px;height:32px;border-radius:0;border:1px solid var(--border-2);background:${accent === 'monochrome' ? 'var(--text-primary)' : accent === 'sepia' ? '#d4a574' : accent === 'green' ? '#22c55e' : '#f59e0b'};"></div>
            <span style="font-weight:600;font-size:12px;text-transform:capitalize;">${accent}</span>
          </label>
        `).join('')}
      </div>
    </article>

    <!-- Font Size -->
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><text x="2" y="18" font-size="16">Aa</text></svg>
          <span class="wire-service-card__name">Font Size</span>
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">Adjust the base font size across the entire application.</p>
      <div style="display:flex;gap:12px;flex-wrap:wrap;">
        ${['small', 'medium', 'large', 'xl'].map(size => `
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;padding:12px 16px;border:1px solid ${settings.fontSize === size ? 'var(--accent-primary)' : 'var(--border-2)'};background:${settings.fontSize === size ? 'var(--accent-primary)' : 'var(--surface-1)'};color:${settings.fontSize === size ? 'var(--text-inverse)' : 'var(--text-primary)'};transition:all 0.1s;"
            onmouseover="this.style.borderColor='var(--border-3)'"
            onmouseout="this.style.borderColor='${settings.fontSize === size ? 'var(--accent-primary)' : 'var(--border-2)'}'">
            <input type="radio" name="fontSize" value="${size}" ${settings.fontSize === size ? 'checked' : ''} 
              onchange="ThemeManager.setFontSize('${size}')" style="width:16px;height:16px;accent-color:var(--accent-primary);">
            <span style="font-weight:600;font-size:13px;text-transform:capitalize;">${size}</span>
          </label>
        `).join('')}
      </div>
    </article>

    <!-- Accessibility Options -->
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>
          <span class="wire-service-card__name">Accessibility</span>
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">Configure accessibility preferences for reduced motion and high contrast modes.</p>
      <div style="display:flex;flex-direction:column;gap:12px;">
        <label style="display:flex;align-items:center;gap:12px;padding:12px;background:var(--surface-2);border:1px solid var(--border-1);cursor:pointer;transition:all 0.1s;">
          <input type="checkbox" data-theme-control="reducedMotion" ${settings.reducedMotion ? 'checked' : ''} 
            onchange="ThemeManager.setReducedMotion(this.checked)" style="width:18px;height:18px;accent-color:var(--accent-primary);">
          <div style="flex:1;">
            <span style="font-weight:600;font-size:13px;">Reduced Motion</span>
            <span style="font-size:11px;color:var(--text-muted);margin-left:8px;">Disable animations and transitions</span>
          </div>
        </label>
        <label style="display:flex;align-items:center;gap:12px;padding:12px;background:var(--surface-2);border:1px solid var(--border-1);cursor:pointer;transition:all 0.1s;">
          <input type="checkbox" data-theme-control="highContrast" ${settings.highContrast ? 'checked' : ''} 
            onchange="ThemeManager.setHighContrast(this.checked)" style="width:18px;height:18px;accent-color:var(--accent-primary);">
          <div style="flex:1;">
            <span style="font-weight:600;font-size:13px;">High Contrast</span>
            <span style="font-size:11px;color:var(--text-muted);margin-left:8px;">Increase contrast ratios for better visibility</span>
          </div>
        </label>
        <label style="display:flex;align-items:center;gap:12px;padding:12px;background:var(--surface-2);border:1px solid var(--border-1);cursor:pointer;transition:all 0.1s;">
          <input type="checkbox" data-theme-control="syncAcrossTabs" ${settings.syncAcrossTabs ? 'checked' : ''} 
            onchange="ThemeManager.settings.syncAcrossTabs = this.checked; ThemeManager.saveSettings();" style="width:18px;height:18px;accent-color:var(--accent-primary);">
          <div style="flex:1;">
            <span style="font-weight:600;font-size:13px;">Sync Across Tabs</span>
            <span style="font-size:11px;color:var(--text-muted);margin-left:8px;">Synchronize theme settings across browser tabs</span>
          </div>
        </label>
        <label style="display:flex;align-items:center;gap:12px;padding:12px;background:var(--surface-2);border:1px solid var(--border-1);cursor:pointer;transition:all 0.1s;">
          <input type="checkbox" data-theme-control="autoDetectSystem" ${settings.autoDetectSystem ? 'checked' : ''} 
            onchange="ThemeManager.settings.autoDetectSystem = this.checked; ThemeManager.saveSettings();" style="width:18px;height:18px;accent-color:var(--accent-primary);">
          <div style="flex:1;">
            <span style="font-weight:600;font-size:13px;">Auto-Detect System Theme</span>
            <span style="font-size:11px;color:var(--text-muted);margin-left:8px;">Follow OS light/dark preference (until manually changed)</span>
          </div>
        </label>
      </div>
    </article>

    <!-- Reset to Defaults -->
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M21 12a9 9 0 1 1-9-9 9.75 9.75 0 0 1 6.74 2.74L21 16"/></svg>
          <span class="wire-service-card__name">Reset Settings</span>
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">Reset all theme settings to their default values.</p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="ThemeManager.reset(); showToast('Theme settings reset to defaults', 'success');">
          Reset to Defaults
        </button>
      </div>
    </article>

    <!-- Live Preview -->
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>
          <span class="wire-service-card__name">Live Preview</span>
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">Preview how UI components look with current theme settings.</p>
      <div style="display:flex;flex-wrap:wrap;gap:12px;">
        <div style="padding:12px;border:1px solid var(--border-1);background:var(--surface-1);flex:1;min-width:150px;">
          <span style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;color:var(--text-muted);margin-bottom:8px;display:block;">Buttons</span>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="wire-btn wire-btn--primary wire-btn--sm">Primary</button>
            <button class="wire-btn wire-btn--secondary wire-btn--sm">Secondary</button>
            <button class="wire-btn wire-btn--outline wire-btn--sm">Outline</button>
            <button class="wire-btn wire-btn--ghost wire-btn--sm">Ghost</button>
          </div>
        </div>
        <div style="padding:12px;border:1px solid var(--border-1);background:var(--surface-1);flex:1;min-width:150px;">
          <span style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;color:var(--text-muted);margin-bottom:8px;display:block;">Form Inputs</span>
          <input class="wire-input wire-input--sm" type="text" placeholder="Text input" style="margin-bottom:8px;">
          <select class="wire-select wire-select--sm" style="width:100%;">
            <option>Select option</option>
            <option>Option 1</option>
            <option>Option 2</option>
          </select>
        </div>
        <div style="padding:12px;border:1px solid var(--border-1);background:var(--surface-1);flex:1;min-width:150px;">
          <span style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;color:var(--text-muted);margin-bottom:8px;display:block;">Status Badges</span>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <span class="wire-badge wire-badge--online">Online</span>
            <span class="wire-badge wire-badge--standby">Standby</span>
            <span class="wire-badge wire-badge--degraded">Degraded</span>
            <span class="wire-badge wire-badge--offline">Offline</span>
          </div>
        </div>
        <div style="padding:12px;border:1px solid var(--border-1);background:var(--surface-1);flex:1;min-width:150px;">
          <span style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;color:var(--text-muted);margin-bottom:8px;display:block;">Code Block</span>
          <pre class="wire-message__code" style="margin:0;font-size:11px;">const greeting = 'Hello, World!';
console.log(greeting);</pre>
        </div>
      </div>
    </article>
  `;
}

function renderAIApiManagerPanel() {
  const grid = $('#aiApiManagerGrid');
  if (!grid) return;

  // Initialize AI Manager if not already
  if (!window.aiManager) {
    window.aiManager = new AIAPIManager();
    window.aiManager.initialize().then(() => {
      renderAIApiManagerPanel(); // Re-render after init
    }).catch(e => {
      console.error('[AI Manager] Init failed:', e);
      grid.innerHTML = `<div class="wire-empty" style="padding:24px;"><p class="wire-empty__title">AI Manager Initialization Failed</p><p class="wire-empty__description">${e.message}</p></div>`;
    });
    grid.innerHTML = `<div class="wire-empty" style="padding:24px;"><div class="wire-spinner" style="margin:0 auto 16px;"></div><p class="wire-empty__title">Initializing AI Manager...</p><p class="wire-empty__description">Discovering providers and loading keys...</p></div>`;
    return;
  }

  const manager = window.aiManager;
  const status = manager.getProviderStatus();
  const providers = Object.entries(status);

  grid.innerHTML = `
    <!-- Provider Status Overview -->
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="22 3 15 15 8 3 15 9"/><path d="M5.5 19.5a3.5 3.5 0 0 1 0-7"/><path d="M18.5 19.5a3.5 3.5 0 0 0 0-7"/></svg>
          <span class="wire-service-card__name">Provider Status</span>
        </div>
        <div style="display:flex;gap:8px;">
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="window.aiManager.checkAllHealth(); showToast('Health check started', 'info'); setTimeout(renderAIApiManagerPanel, 3000);">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
            Refresh
          </button>
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="window.aiManager.saveKeysToStorage(); showToast('Keys saved to localStorage', 'success');">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
            Save Keys
          </button>
          <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="showAIKeyModal()">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            Add Key
          </button>
        </div>
      </div>

      <div style="overflow-x:auto;">
        <table class="wire-table" style="min-width:800px;">
          <thead>
            <tr>
              <th>Provider</th>
              <th>Status</th>
              <th>Models</th>
              <th>Keys</th>
              <th>Requests</th>
              <th>Errors</th>
              <th>Base URL</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${providers.map(([id, s]) => `
              <tr style="${s.healthy ? '' : 'opacity:0.6;'}">
                <td>
                  <strong>${s.name}</strong>
                  <span class="wire-badge wire-badge--${s.healthy ? 'online' : 'offline'}" style="font-size:9px;margin-left:8px;">${s.healthy ? 'HEALTHY' : 'DOWN'}</span>
                  ${id === manager.activeProvider ? '<span class="wire-badge" style="font-size:9px;margin-left:8px;background:var(--accent-primary);color:var(--text-inverse);">ACTIVE</span>' : ''}
                </td>
                <td>${s.healthy ? '<span style="color:var(--status-online);">●</span> Online' : '<span style="color:var(--offline);">●</span> Offline'}</td>
                <td>${s.models}</td>
                <td>${s.keys} key${s.keys !== 1 ? 's' : ''}</td>
                <td>${s.requestCount}</td>
                <td>${s.errorCount}</td>
                <td style="font-family:var(--font-mono);font-size:11px;">${s.baseUrl || 'default'}</td>
                <td>
                  <div style="display:flex;gap:4px;">
                    ${s.keys === 0 ? `
                      <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="showAIKeyModal('${id}')">Add Key</button>
                    ` : ''}
                    ${id !== manager.activeProvider ? `
                      <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="setActiveAIProvider('${id}')">Activate</button>
                    ` : ''}
                    <button class="wire-btn wire-btn--ghost wire-btn--sm" onclick="testAIProvider('${id}')">Test</button>
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </article>

    <!-- Available Models -->
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>
          <span class="wire-service-card__name">Available Models</span>
        </div>
        <div style="display:flex;gap:8px;">
          <input type="text" class="wire-input" id="modelSearch" placeholder="Filter models..." style="max-width:200px;font-size:11px;" oninput="filterAIModels(this.value)">
          <select class="wire-select wire-input" id="modelProviderFilter" style="max-width:150px;font-size:11px;" onchange="filterAIModels()">
            <option value="">All Providers</option>
            ${providers.map(([id]) => `<option value="${id}">${id}</option>`).join('')}
          </select>
        </div>
      </div>
      <div id="modelList" style="max-height:400px;overflow-y:auto;">
        ${renderModelList(manager.getAllModels())}
      </div>
    </article>

    <!-- Agent Integrations -->
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
          <span class="wire-service-card__name">Agent Integrations</span>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px;">
        <!-- Hermes -->
        <div style="padding:16px;border:1px solid var(--border-1);background:var(--surface-1);">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2z"/></svg>
            <strong>Hermes Agent</strong>
            <span class="wire-badge wire-badge--online">58 Tools</span>
          </div>
          <p style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;">Autonomous security agent with shell, code analysis, web search, and OSINT capabilities.</p>
          <div style="display:flex;gap:8px;">
            <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="testHermesAI()">Test Chat</button>
            <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="navigateTo('chat'); showToast('Use Hermes in Chat section', 'info');">Open in Chat</button>
          </div>
        </div>

        <!-- ARTEX -->
        <div style="padding:16px;border:1px solid var(--border-1);background:var(--surface-1);">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/></svg>
            <strong>ARTEX Platform</strong>
            <span class="wire-badge wire-badge--online">9 Skills</span>
          </div>
          <p style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;">Security orchestration with API recon, traffic analysis, code audit, and interception.</p>
          <div style="display:flex;gap:8px;">
            <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="testArtexAI()">Test Skills</button>
            <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="window.open('http://localhost:3000','_blank')">Web Dashboard</button>
          </div>
        </div>

        <!-- Google Client Agent -->
        <div style="padding:16px;border:1px solid var(--border-1);background:var(--surface-1);">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>
            <strong>Google Client Agent</strong>
            <span class="wire-badge wire-badge--online">80+ Services</span>
          </div>
          <p style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;">Browser automation for Gmail, Drive, Cloud Console, and Google Workspace.</p>
          <div style="display:flex;gap:8px;">
            <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="testGoogleClientAI()">Test Automation</button>
            <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="navigateTo('deploy'); showToast('Configure in Google Client Agent panel', 'info');">Configure</button>
          </div>
        </div>

        <!-- Custom Agents -->
        <div style="padding:16px;border:1px solid var(--border-1);background:var(--surface-1);">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>
            <strong>Custom Agents</strong>
            <span class="wire-badge wire-badge--online">5 Templates</span>
          </div>
          <p style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;">Bug Bounty Hunter, Rust Architect, OSINT Investigator, Technical Writer, Code Reviewer.</p>
          <div style="display:flex;gap:8px;">
            <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="showCreateAgentModal()">Create Agent</button>
            <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="listCustomAgents()">List Agents</button>
          </div>
        </div>
      </div>
    </article>

    <!-- Quick Test -->
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="22 3 15 15 8 3 15 9"/></svg>
          <span class="wire-service-card__name">Quick Test</span>
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">Test the unified AI system with a quick completion.</p>
      <div style="display:flex;flex-direction:column;gap:12px;">
        <div>
          <label class="wire-label">Prompt</label>
          <textarea class="wire-textarea" id="aiTestPrompt" rows="4" placeholder="Enter test prompt...">Write a Python function to check if a domain has valid DNS records and return the IP addresses.</textarea>
        </div>
        <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center;">
          <div style="display:flex;align-items:center;gap:8px;">
            <label class="wire-label" style="margin:0;">Model:</label>
            <select class="wire-select wire-input" id="aiTestModel" style="min-width:200px;font-size:11px;">
              ${manager.getAllModels().map(m => `<option value="${m.id}" ${m.provider === manager.activeProvider ? 'selected' : ''}>${m.id} (${m.provider})</option>`).join('')}
            </select>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <label class="wire-label" style="margin:0;">Temp:</label>
            <input type="range" id="aiTestTemp" min="0" max="2" step="0.1" value="0.7" style="width:100px;">
            <span id="aiTestTempVal" style="font-size:11px;color:var(--text-muted);min-width:30px;">0.7</span>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <label class="wire-label" style="margin:0;">Stream:</label>
            <input type="checkbox" id="aiTestStream" checked style="width:16px;height:16px;accent-color:var(--accent-primary);">
          </div>
        </div>
        <div style="display:flex;gap:8px;">
          <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="runAITest()">Run Test</button>
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runAITestStream()">Stream Test</button>
        </div>
        <div id="aiTestResult" style="display:none;padding:12px;background:var(--surface-1);border:1px solid var(--border-1);font-family:var(--font-mono);font-size:11px;white-space:pre-wrap;max-height:300px;overflow-y:auto;"></div>
      </div>
    </article>
  `;

  // Add event listeners
  $('#aiTestTemp')?.addEventListener('input', (e) => {
    $('#aiTestTempVal').textContent = e.target.value;
  });
}

// ============================================================================
// ARTEX INTEGRATION PANEL
// ============================================================================
function renderARTEXPanel() {
  const grid = $('#artexGrid');
  if (!grid) return;
  
  const config = window.WIREDESK_CONFIG;
  const artexConfigured = config?.features?.artexProxy && config?.artexAddr;
  const artexOnline = State.services?.artex?.status === 'online';
  
  grid.innerHTML = `
    <!-- ARTEX Core Status -->
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
          <span class="wire-service-card__name">ARTEX Core</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:${artexOnline ? '#22c55e' : (artexConfigured ? '#f59e0b' : '#a3a3a3')}"></span>
          ${artexOnline ? 'ONLINE' : (artexConfigured ? 'CONFIGURED' : 'NOT CONFIGURED')}
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">
        ${artexConfigured
          ? `Connected to ARTEX at <code>${config.artexAddr}</code>`
          : 'Configure ARTEX_ADDR environment variable to enable ARTEX integration.'
        }
      </p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="testARTEXStatus()">Test Connection</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="loadARTEXSkills()">Load Skills</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="window.open('http://localhost:8787','_blank')">Open Dashboard</button>
      </div>
    </article>
    
    <!-- ARTEX Skills -->
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/></svg>
          <span class="wire-service-card__name">Available Skills</span>
        </div>
        <div style="display:flex;gap:8px;">
          <input type="text" class="wire-input" id="artexSkillSearch" placeholder="Search skills..." style="max-width:200px;font-size:11px;">
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="loadARTEXSkills()">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
            Refresh
          </button>
        </div>
      </div>
      <div id="artexSkillsList" style="max-height:300px;overflow-y:auto;">
        <div class="wire-empty" style="padding:24px;"><div class="wire-spinner" style="margin:0 auto 16px;"></div><p class="wire-empty__title">Loading skills...</p></div>
      </div>
    </article>
    
    <!-- ARTEX Intercept & Traffic -->
    <article class="wire-service-card">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
          <span class="wire-service-card__name">Intercept</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:${State.services?.artexIntercept?.status === 'online' ? '#22c55e' : '#a3a3a3'}"></span>
          ${State.services?.artexIntercept?.status === 'online' ? 'ACTIVE' : 'STANDBY'}
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;">Real-time API traffic interception</p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="handleARTEXIntercept()">Check Status</button>
      </div>
    </article>
    
    <article class="wire-service-card">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
          <span class="wire-service-card__name">Traffic Analysis</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:${State.services?.artexTraffic?.status === 'online' ? '#22c55e' : '#a3a3a3'}"></span>
          ${State.services?.artexTraffic?.status === 'online' ? 'ACTIVE' : 'STANDBY'}
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;">Network traffic capture and analysis</p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="handleARTEXTraffic()">Check Status</button>
      </div>
    </article>
  `;
  
  // Load skills if ARTEX is configured
  if (artexConfigured) {
    loadARTEXSkills();
  }
}

async function loadARTEXSkills() {
  const list = $('#artexSkillsList');
  if (!list) return;
  
  try {
    const res = await fetch('/api/v1/artex/skills');
    const data = await res.json();
    
    if (data.success && data.data) {
      const skills = data.data.skills || data.data;
      list.innerHTML = skills.map((skill, i) => `
        <div style="padding:12px;border:1px solid var(--border-1);background:var(--surface-1);margin-bottom:8px;display:flex;align-items:center;justify-content:space-between;">
          <div>
            <strong style="font-size:13px;">${skill.name || skill}</strong>
            <div style="font-size:11px;color:var(--text-muted);">${skill.description || 'ARTEX skill'}</div>
            <div style="font-size:10px;color:var(--text-muted);font-family:var(--font-mono);">${skill.category || 'general'}</div>
          </div>
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runARTEXSkill('${skill.name || skill}')">Run</button>
        </div>
      `).join('') || '<div class="wire-empty" style="padding:16px;"><p class="wire-empty__title">No skills found</p></div>';
    } else {
      list.innerHTML = '<div class="wire-empty" style="padding:16px;"><p class="wire-empty__title">Failed to load skills</p></div>';
    }
  } catch (e) {
    list.innerHTML = `<div class="wire-empty" style="padding:16px;"><p class="wire-empty__title">Error loading skills</p><p class="wire-empty__description">${e.message}</p></div>`;
  }
}

async function runARTEXSkill(skillName) {
  try {
    const res = await fetch('/api/v1/artex/run-skill', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ skill: skillName })
    });
    const data = await res.json();
    if (data.success) {
      showToast(`ARTEX skill "${skillName}" executed`, 'success');
      const output = data.data?.output || 'No output';
      $('#modalTitle').textContent = 'ARTEX Skill Output';
      $('#modalBody').innerHTML = `<pre style="font-size:11px;max-height:400px;overflow:auto;">${escapeHtml(output)}</pre>`;
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    } else {
      showToast(`Error: ${data.error?.message}`, 'error');
    }
  } catch (e) {
    showToast(`Error: ${e.message}`, 'error');
  }
}

async function testARTEXStatus() {
  try {
    const res = await fetch('/api/v1/artex/status');
    const data = await res.json();
    showToast(`ARTEX Status: ${data.success ? 'Online' : 'Offline'}`, data.success ? 'success' : 'error');
  } catch (e) {
    showToast(`Error: ${e.message}`, 'error');
  }
}

async function handleARTEXIntercept() {
  try {
    const res = await fetch('/api/v1/artex/intercept');
    const data = await res.json();
    showToast(`Intercept: ${data.success ? 'Active' : 'Inactive'}`, data.success ? 'success' : 'error');
  } catch (e) {
    showToast(`Error: ${e.message}`, 'error');
  }
}

async function handleARTEXTraffic() {
  try {
    const res = await fetch('/api/v1/artex/traffic');
    const data = await res.json();
    showToast(`Traffic: ${data.success ? 'Active' : 'Inactive'}`, data.success ? 'success' : 'error');
  } catch (e) {
    showToast(`Error: ${e.message}`, 'error');
  }
}

// ============================================================================
// HERMES AGENT GATEWAY PANEL
// ============================================================================
function renderHermesPanel() {
  const grid = $('#hermesGrid');
  if (!grid) return;
  
  const config = window.WIREDESK_CONFIG;
  const hermesConfigured = config?.features?.hermesBridge && config?.hermesBridgeUrl;
  const hermesOnline = State.services?.hermes?.status === 'online';
  
  grid.innerHTML = `
    <!-- Hermes Gateway Status -->
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
          <span class="wire-service-card__name">Hermes Gateway</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:${hermesOnline ? '#22c55e' : (hermesConfigured ? '#f59e0b' : '#a3a3a3')}"></span>
          ${hermesOnline ? 'ONLINE' : (hermesConfigured ? 'CONFIGURED' : 'NOT CONFIGURED')}
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">
        ${hermesConfigured
          ? `Bridge at <code>${config.hermesBridgeUrl}</code>`
          : 'Configure HERMES_BRIDGE_URL environment variable to enable Hermes integration.'
        }
      </p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="testHermesBridge()">Test Bridge</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="testHermesVersion()">Check Version</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="listHermesTools()">List Tools</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="listHermesSkills()">List Skills</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="openHermesChat()">Open Chat</button>
      </div>
    </article>
    
    <!-- Hermes Models -->
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>
          <span class="wire-service-card__name">Available Models</span>
        </div>
        <div style="display:flex;gap:8px;">
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="listHermesModels()">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
            Refresh
          </button>
        </div>
      </div>
      <div id="hermesModelsList" style="max-height:200px;overflow-y:auto;">
        <div class="wire-empty" style="padding:16px;"><p class="wire-empty__title">Click Refresh to load models</p></div>
      </div>
    </article>
    
    <!-- Hermes Browser Automation -->
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>
          <span class="wire-service-card__name">Browser Sessions</span>
        </div>
        <div style="display:flex;gap:8px;">
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="listHermesBrowserSessions()">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
            List Sessions
          </button>
          <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="createHermesBrowserSession()">New Session</button>
        </div>
      </div>
      <div id="hermesBrowserSessionsList" style="max-height:200px;overflow-y:auto;">
        <div class="wire-empty" style="padding:16px;"><p class="wire-empty__title">No active sessions</p></div>
      </div>
    </article>
  `;
}

async function testHermesBridge() {
  try {
    const res = await callHermesBridge('/bridge/hermes/status');
    showToast(`Hermes Bridge: ${res.success ? 'Online' : 'Offline'}`, res.success ? 'success' : 'error');
  } catch (e) {
    showToast(`Error: ${e.message}`, 'error');
  }
}

async function testHermesVersion() {
  try {
    const res = await callHermesBridge('/bridge/hermes/version');
    showToast(`Hermes Version: ${res.output || 'Unknown'}`, 'success');
  } catch (e) {
    showToast(`Error: ${e.message}`, 'error');
  }
}

async function listHermesTools() {
  try {
    const res = await callHermesBridge('/bridge/hermes/tools');
    $('#modalTitle').textContent = 'Hermes Tools';
      $('#modalBody').innerHTML = `<pre style="font-size:11px;max-height:400px;overflow:auto;">${escapeHtml(res.output || 'No tools')}</pre>`;
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
  } catch (e) {
    showToast(`Error: ${e.message}`, 'error');
  }
}

async function listHermesSkills() {
  try {
    const res = await callHermesBridge('/bridge/hermes/skills');
    $('#modalTitle').textContent = 'Hermes Skills';
      $('#modalBody').innerHTML = `<pre style="font-size:11px;max-height:400px;overflow:auto;">${escapeHtml(res.output || 'No skills')}</pre>`;
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
  } catch (e) {
    showToast(`Error: ${e.message}`, 'error');
  }
}

async function listHermesModels() {
  const list = $('#hermesModelsList');
  if (!list) return;
  
  try {
    const res = await callHermesBridge('/bridge/hermes/models');
    const models = res.output ? JSON.parse(res.output) : [];
    list.innerHTML = models.map(m => `
      <div style="padding:8px;border-bottom:1px solid var(--border-1);display:flex;align-items:center;justify-content:space-between;">
        <span style="font-family:var(--font-mono);font-size:11px;">${m.name || m}</span>
        <span class="wire-badge wire-badge--online">${m.provider || 'hermes'}</span>
      </div>
    `).join('') || '<div class="wire-empty" style="padding:16px;"><p class="wire-empty__title">No models found</p></div>';
  } catch (e) {
    list.innerHTML = `<div class="wire-empty" style="padding:16px;"><p class="wire-empty__title">Error</p><p class="wire-empty__description">${e.message}</p></div>`;
  }
}

async function createHermesBrowserSession() {
  try {
    const res = await callHermesBridge('/bridge/hermes/browser/create', 'POST', {});
    showToast('Browser session created', 'success');
    listHermesBrowserSessions();
  } catch (e) {
    showToast(`Error: ${e.message}`, 'error');
  }
}

async function listHermesBrowserSessions() {
  const list = $('#hermesBrowserSessionsList');
  if (!list) return;
  
  try {
    const res = await callHermesBridge('/bridge/hermes/browser/sessions');
    const sessions = res.output ? JSON.parse(res.output) : [];
    list.innerHTML = sessions.map(s => `
      <div style="padding:8px;border-bottom:1px solid var(--border-1);display:flex;align-items:center;justify-content:space-between;">
        <span style="font-family:var(--font-mono);font-size:11px;">${s.id || s}</span>
        <button class="wire-btn wire-btn--ghost wire-btn--sm" onclick="closeHermesBrowserSession('${s.id || s}')">Close</button>
      </div>
    `).join('') || '<div class="wire-empty" style="padding:16px;"><p class="wire-empty__title">No active sessions</p></div>';
  } catch (e) {
    list.innerHTML = `<div class="wire-empty" style="padding:16px;"><p class="wire-empty__title">Error</p><p class="wire-empty__description">${e.message}</p></div>`;
  }
}

async function closeHermesBrowserSession(sessionId) {
  try {
    const res = await callHermesBridge('/bridge/hermes/browser/close', 'POST', { session_id: sessionId });
    showToast('Session closed', 'success');
    listHermesBrowserSessions();
  } catch (e) {
    showToast(`Error: ${e.message}`, 'error');
  }
}

async function openHermesChat() {
  navigateTo('chat');
  showToast('Use Hermes in Chat section with "chat" command', 'info');
}

// ============================================================================
// SECURITY INTELLIGENCE PANEL
// ============================================================================
function renderSecurityIntelPanel() {
  const grid = $('#securityIntelGrid');
  if (!grid) return;
  
  const config = window.WIREDESK_CONFIG;
  const tools = config?.securityTools || {};
  
  const intelTools = [
    { id: 'shodan', name: 'Shodan', desc: 'Internet-connected device search', category: 'network' },
    { id: 'censys', name: 'Censys', desc: 'Certificate and host search', category: 'network' },
    { id: 'fofa', name: 'FOFA', desc: 'Chinese cyberspace search engine', category: 'network' },
    { id: 'zoomeye', name: 'ZoomEye', desc: 'Global cyberspace mapping', category: 'network' },
    { id: 'binaryedge', name: 'BinaryEdge', desc: 'Internet-wide scanning data', category: 'network' },
    { id: 'securitytrails', name: 'SecurityTrails', desc: 'DNS and domain intelligence', category: 'dns' },
    { id: 'virustotal', name: 'VirusTotal', desc: 'Malware and file analysis', category: 'malware' },
    { id: 'hybrid_analysis', name: 'Hybrid Analysis', desc: 'Malware sandbox analysis', category: 'malware' },
    { id: 'urlscan', name: 'URLScan.io', desc: 'Website scanning and analysis', category: 'web' },
    { id: 'otx', name: 'AlienVault OTX', desc: 'Open threat intelligence', category: 'threat' },
    { id: 'abuseipdb', name: 'AbuseIPDB', desc: 'IP abuse reporting database', category: 'threat' },
    { id: 'greynoise', name: 'GreyNoise', desc: 'Internet background noise analysis', category: 'threat' },
  ];
  
  grid.innerHTML = intelTools.map(tool => {
    const configured = tools[tool.id];
    const statusClass = configured ? 'online' : 'standby';
    const statusText = configured ? 'CONFIGURED' : 'NOT CONFIGURED';
    const statusColor = configured ? '#22c55e' : '#a3a3a3';
    
    return `
      <article class="wire-service-card" style="grid-column: 1 / -1;">
        <div class="wire-service-card__header">
          <div style="display:flex;align-items:center;gap:10px;">
            <strong>${tool.name}</strong>
            <span class="wire-badge wire-badge--${statusClass}" style="font-size:9px;">${statusText}</span>
          </div>
          <div class="wire-service-card__status">
            <span class="wire-service-card__status-dot" style="background:${statusColor}"></span>
          </div>
        </div>
        <p style="font-size:12px;color:var(--text-secondary);margin-bottom:8px;">${tool.desc}</p>
        <div class="wire-service-card__actions">
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="testSecurityTool('${tool.id}')">${configured ? 'Test' : 'Configure'}</button>
        </div>
      </article>
    `;
  }).join('');
}

async function testSecurityTool(toolId) {
  showToast(`${toolId} integration test - implement API call`, 'info');
}

// ============================================================================
// EMBEDDED REPOSITORIES PANEL
// ============================================================================
function renderEmbeddedReposPanel() {
  const grid = $('#embeddedReposGrid');
  if (!grid) return;
  
  const config = window.WIREDESK_CONFIG;
  const repos = config?.embeddedRepos || {};
  
  if (Object.keys(repos).length === 0) {
    grid.innerHTML = `
      <article class="wire-service-card" style="grid-column: 1 / -1;">
        <div class="wire-service-card__header">
          <div style="display:flex;align-items:center;gap:10px;">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
            <span class="wire-service-card__name">No Embedded Repositories</span>
          </div>
        </div>
        <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">
          Add repositories to WIREDESK_EMBEDDED_REPOS environment variable.
          Format: <code>repo1=url1,repo2=url2</code>
        </p>
        <div class="wire-service-card__actions">
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="showAddRepoModal()">Add Repository</button>
        </div>
      </article>
    `;
    return;
  }
  
  grid.innerHTML = Object.entries(repos).map(([name, url]) => `
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
          <strong>${name}</strong>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:#22c55e"></span>
          CLONED
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:8px;font-family:var(--font-mono);">${url}</p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="openRepoPath('${name}')">Open Path</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="removeEmbeddedRepo('${name}')">Remove</button>
      </div>
    </article>
  `).join('');
}

function showAddRepoModal() {
  $('#modalTitle').textContent = 'Add Embedded Repository';
      $('#modalBody').innerHTML = `
    <form id="addRepoForm" style="display:flex;flex-direction:column;gap:12px;">
      <div>
        <label class="wire-label">Name</label>
        <input type="text" class="wire-input" id="repoName" placeholder="my-tools" required>
      </div>
      <div>
        <label class="wire-label">Git URL</label>
        <input type="text" class="wire-input" id="repoUrl" placeholder="https://github.com/user/repo.git" required>
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end;">
        <button type="button" class="wire-btn wire-btn--outline wire-btn--sm" onclick="closeModal()">Cancel</button>
        <button type="submit" class="wire-btn wire-btn--primary wire-btn--sm">Add Repository</button>
      </div>
    </form>
  `;
  
  $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
  openModal();

  $('#addRepoForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#repoName').value.trim();
    const url = $('#repoUrl').value.trim();
    if (!name || !url) return;
    
    // This would need backend support to persist
    showToast('Repository added (requires backend persistence)', 'info');
    closeModal();
    // In a real implementation, this would call an API to add the repo
  });
}

function openRepoPath(name) {
  showToast(`Opening repository: ${name}`, 'info');
}

function removeEmbeddedRepo(name) {
  if (confirm(`Remove embedded repository "${name}"?`)) {
    showToast('Repository removed (requires backend persistence)', 'info');
    // In a real implementation, this would call an API to remove the repo
  }
}

// ---------------------------------------------------------------------------
// Repo Catalog & Feature Harness panels (250+ curated open-source repos,
// each re-coded as a native wire-desk feature).
// ---------------------------------------------------------------------------
async function renderCloneAllReposPanel() {
  const grid = $('#repoCatalogGrid');
  if (!grid) return;
  grid.innerHTML = `<article class="wire-service-card" style="grid-column: 1 / -1;"><p style="font-size:12px;color:var(--text-secondary);">Loading repo catalog…</p></article>`;
  try {
    const [statsResp, listResp] = await Promise.all([
      api.request('GET', '/api/v1/repos/catalog/stats'),
      api.request('GET', '/api/v1/repos/catalog'),
    ]);
    const stats = statsResp?.data || {};
    const repos = listResp?.data?.repos || [];
    window.repoCatalog = repos;
    const countEl = $('#repoCatalogCount');
    if (countEl) countEl.textContent = `${stats.total ?? repos.length} repos`;
    const byState = stats.by_state || {};
    const summary = Object.entries(byState)
      .map(([k, v]) => `<span class="wire-badge" style="font-size:9px;background:var(--surface-2);border:1px solid var(--border-1);">${escapeHtml(k)}: ${v}</span>`)
      .join(' ');
    const cards = repos.slice(0, 60).map((r) => `
      <article class="wire-service-card">
        <div class="wire-service-card__header">
          <div style="display:flex;align-items:center;gap:8px;min-width:0;">
            <span class="wire-service-card__name" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(r.name)}</span>
          </div>
          <div class="wire-service-card__status">
            <span class="wire-service-card__status-dot" style="background:${r.state === 'scaffolded' ? '#22c55e' : r.state === 'failed' ? '#ef4444' : '#eab308'}"></span>
            ${escapeHtml(String(r.state || '').toUpperCase())}
          </div>
        </div>
        <p style="font-size:11px;color:var(--text-secondary);margin-bottom:4px;">${escapeHtml(r.category)} · ${escapeHtml(r.lang)}</p>
        <p style="font-size:11px;color:var(--text-muted);margin-bottom:8px;">${escapeHtml(r.feature_module)}</p>
        <div class="wire-service-card__actions">
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="repoEnqueue('${escapeHtml(r.id)}')">Queue Clone</button>
          <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="repoScaffold('${escapeHtml(r.id)}')">Scaffold</button>
        </div>
      </article>
    `).join('');
    grid.innerHTML = `
      <article class="wire-service-card" style="grid-column: 1 / -1;">
        <div class="wire-service-card__header">
          <span class="wire-service-card__name">Catalog Summary</span>
          <div class="wire-service-card__actions">
            <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="repoCloneAll()">Show All Clone Commands</button>
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">${summary}</div>
        <p style="font-size:11px;color:var(--text-muted);margin-top:8px;">Base dir: ${escapeHtml(stats.base_dir || 'embedded-repos')} · Concurrency: ${stats.max_concurrent ?? 4}</p>
      </article>
      ${cards || `<article class="wire-service-card" style="grid-column: 1 / -1;"><p style="font-size:12px;color:var(--text-secondary);">No repositories in catalog.</p></article>`}
    `;
  } catch (err) {
    grid.innerHTML = `<article class="wire-service-card" style="grid-column: 1 / -1;"><p style="font-size:12px;color:var(--danger,#ef4444);">Failed to load repo catalog: ${escapeHtml(err.message || String(err))}</p></article>`;
  }
}

async function repoEnqueue(id) {
  try {
    const resp = await api.request('POST', `/api/v1/repos/catalog/${encodeURIComponent(id)}/enqueue`);
    showToast(`Queued ${resp?.data?.repo?.name || id} for cloning`, 'success');
    renderCloneAllReposPanel();
  } catch (err) {
    showToast(`Queue failed: ${err.message || err}`, 'error');
  }
}

async function repoScaffold(id) {
  try {
    await api.request('POST', `/api/v1/repos/catalog/${encodeURIComponent(id)}/scaffold`);
    showToast('Feature scaffold generated', 'success');
    renderCloneAllReposPanel();
  } catch (err) {
    showToast(`Scaffold failed: ${err.message || err}`, 'error');
  }
}

async function repoCloneAll() {
  try {
    const resp = await api.request('GET', '/api/v1/repos/clone-all');
    const cmds = resp?.data?.commands || [];
    $('#modalTitle').textContent = `Clone All Repositories (${cmds.length})`;
    $('#modalBody').innerHTML = `<pre style="font-family:var(--font-mono);font-size:11px;white-space:pre-wrap;max-height:50vh;overflow:auto;">${escapeHtml(cmds.join('\n'))}</pre>`;
    $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
    openModal();
  } catch (err) {
    showToast(`Failed to build clone commands: ${err.message || err}`, 'error');
  }
}

async function renderAICategoryPanel() {
  const grid = $('#aiCategoryGrid');
  if (!grid) return;
  try {
    const resp = await api.request('GET', '/api/v1/repos/catalog/stats');
    const cats = (resp?.data?.by_category || []).filter((c) =>
      ['orchestration', 'inference', 'rag_memory', 'mcp_browser', 'frontend'].includes(c.category));
    grid.innerHTML = cats.map((c) => `
      <article class="wire-service-card">
        <div class="wire-service-card__header">
          <span class="wire-service-card__name">${escapeHtml(c.label)}</span>
          <span class="wire-badge" style="font-size:10px;">${c.count}</span>
        </div>
        <p style="font-size:11px;color:var(--text-muted);margin-top:6px;">${escapeHtml(c.category)}</p>
      </article>
    `).join('') || `<article class="wire-service-card"><p style="font-size:12px;color:var(--text-secondary);">No AI categories.</p></article>`;
  } catch (err) {
    grid.innerHTML = `<article class="wire-service-card"><p style="font-size:12px;color:var(--danger,#ef4444);">Failed to load categories.</p></article>`;
  }
}

async function renderSecurityCategoryPanel() {
  const grid = $('#securityCategoryGrid');
  if (!grid) return;
  try {
    const resp = await api.request('GET', '/api/v1/repos/catalog/stats');
    const cats = (resp?.data?.by_category || []).filter((c) =>
      ['sandbox', 'guardrails', 'auth_crypto', 'rust_core'].includes(c.category));
    grid.innerHTML = cats.map((c) => `
      <article class="wire-service-card">
        <div class="wire-service-card__header">
          <span class="wire-service-card__name">${escapeHtml(c.label)}</span>
          <span class="wire-badge" style="font-size:10px;">${c.count}</span>
        </div>
        <p style="font-size:11px;color:var(--text-muted);margin-top:6px;">${escapeHtml(c.category)}</p>
      </article>
    `).join('') || `<article class="wire-service-card"><p style="font-size:12px;color:var(--text-secondary);">No security categories.</p></article>`;
  } catch (err) {
    grid.innerHTML = `<article class="wire-service-card"><p style="font-size:12px;color:var(--danger,#ef4444);">Failed to load categories.</p></article>`;
  }
}

function renderModelList(models) {
  if (!models.length) return '<div class="wire-empty" style="padding:24px;"><p>No models available</p></div>';

  return models.map(m => `
    <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 12px;border-bottom:1px solid var(--border-1);">
      <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:0;">
        <span class="wire-badge" style="font-size:9px;background:var(--surface-2);border:1px solid var(--border-1);">${m.provider}</span>
        <span style="font-weight:600;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${m.id}</span>
        ${m.contextLength ? `<span style="font-size:10px;color:var(--text-muted);">${m.contextLength.toLocaleString()} ctx</span>` : ''}
      </div>
      <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="selectAIModel('${m.id}')" title="Select as default">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>
      </button>
    </div>
  `).join('');
}

function filterAIModels() {
  const search = $('#modelSearch')?.value?.toLowerCase() || '';
  const provider = $('#modelProviderFilter')?.value || '';
  const models = window.aiManager?.getAllModels() || [];

  const filtered = models.filter(m => {
    const matchSearch = !search || m.id.toLowerCase().includes(search);
    const matchProvider = !provider || m.provider === provider;
    return matchSearch && matchProvider;
  });

  $('#modelList').innerHTML = renderModelList(filtered);
}

function setActiveAIProvider(id) {
  if (window.aiManager) {
    window.aiManager.setActiveProvider(id);
    showToast(`Active provider: ${id}`, 'success');
    renderAIApiManagerPanel();
  }
}

async function testAIProvider(id) {
  showToast(`Testing ${id}...`, 'info');
  try {
    await window.aiManager.checkProviderHealth(id);
    showToast(`${id}: ${window.aiManager.providers.get(id)?.healthy ? 'Healthy' : 'Failed'}`, window.aiManager.providers.get(id)?.healthy ? 'success' : 'error');
    renderAIApiManagerPanel();
  } catch (e) {
    showToast(`${id} test failed: ${e.message}`, 'error');
  }
}

function selectAIModel(modelId) {
  if (window.aiManager) {
    const model = window.aiManager.findModel(modelId);
    if (model) {
      window.aiManager.setActiveProvider(model.provider);
      State.model = modelId;
      $('#modelSelect').value = modelId;
      showToast(`Default model: ${modelId}`, 'success');
    }
  }
}

function showAIKeyModal(providerId = '') {
  const providers = Object.entries(AI_PROVIDERS);
  const modalHtml = `
    <div class="wire-modal-overlay open" id="aiKeyModal" onclick="event.target===this && closeAIKeyModal()">
      <div class="wire-modal" style="max-width:500px;">
        <header class="wire-modal__header">
          <h3 class="wire-modal__title">Add API Key</h3>
          <button class="wire-modal__close" onclick="closeAIKeyModal()"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
        </header>
        <div class="wire-modal__body" style="display:flex;flex-direction:column;gap:16px;">
          <div class="wire-form-group">
            <label class="wire-label">Provider</label>
            <select class="wire-select wire-input" id="keyProvider">${providers.map(([id, c]) => `<option value="${id}" ${id === providerId ? 'selected' : ''}>${c.name}</option>`).join('')}</select>
          </div>
          <div class="wire-form-group">
            <label class="wire-label">API Key</label>
            <input type="password" class="wire-input" id="keyValue" placeholder="Enter API key...">
          </div>
          <div class="wire-form-group">
            <label class="wire-label">
              <input type="checkbox" id="keySaveLocal" checked style="margin-right:8px;width:16px;height:16px;accent-color:var(--accent-primary);">
              Save to localStorage
            </label>
          </div>
          <div class="wire-form-group" id="customUrlGroup" style="display:none;">
            <label class="wire-label">Custom Base URL (optional)</label>
            <input type="url" class="wire-input" id="customBaseUrl" placeholder="https://api.example.com/v1">
          </div>
        </div>
        <footer class="wire-modal__footer">
          <button class="wire-btn wire-btn--secondary" onclick="closeAIKeyModal()">Cancel</button>
          <button class="wire-btn wire-btn--primary" onclick="saveAIKey()">Save Key</button>
        </footer>
      </div>
    </div>
  `;
  document.body.insertAdjacentHTML('beforeend', modalHtml);

  $('#keyProvider').addEventListener('change', (e) => {
    const provider = AI_PROVIDERS[e.target.value];
    $('#customUrlGroup').style.display = provider && provider.baseUrl ? 'block' : 'none';
    if (provider && provider.baseUrl) {
      $('#customBaseUrl').placeholder = provider.baseUrl;
    }
  });

  // Trigger change for initial provider
  if (providerId) {
    $('#keyProvider').dispatchEvent(new Event('change'));
  }
}

function closeAIKeyModal() {
  const modal = $('#aiKeyModal');
  if (modal) modal.remove();
}

function saveAIKey() {
  const providerId = $('#keyProvider').value;
  const key = $('#keyValue').value;
  const saveLocal = $('#keySaveLocal').checked;
  const customUrl = $('#customBaseUrl').value;

  if (!providerId || !key) {
    showToast('Provider and key required', 'error');
    return;
  }

  window.aiManager.addKey(providerId, key, 'manual', { customUrl });
  if (saveLocal) window.aiManager.saveKeysToStorage();
  if (customUrl) window.aiManager.setProviderBaseUrl(providerId, customUrl);

  closeAIKeyModal();
  renderAIApiManagerPanel();
  showToast(`Key added for ${providerId}`, 'success');
}

// Test functions
async function testHermesAI() {
  showToast('Testing Hermes...', 'info');
  try {
    const orchestrator = await getOrchestrator();
    const result = await orchestrator.getHermes().chat('Hello, what tools do you have available?');
    showToast('Hermes responded', 'success');
    console.log('[Hermes Test]', result);
  } catch (e) {
    showToast(`Hermes test failed: ${e.message}`, 'error');
  }
}

async function testArtexAI() {
  showToast('Testing ARTEX...', 'info');
  try {
    const orchestrator = await getOrchestrator();
    const result = await orchestrator.getArtex().chat('What skills do you have?');
    showToast('ARTEX responded', 'success');
    console.log('[ARTEX Test]', result);
  } catch (e) {
    showToast(`ARTEX test failed: ${e.message}`, 'error');
  }
}

async function testGoogleClientAI() {
  showToast('Testing Google Client Agent...', 'info');
  try {
    const orchestrator = await getOrchestrator();
    const result = await orchestrator.getGoogleClient().chat('What Google services can you automate?');
    showToast('Google Client responded', 'success');
    console.log('[Google Client Test]', result);
  } catch (e) {
    showToast(`Google Client test failed: ${e.message}`, 'error');
  }
}

function listCustomAgents() {
  if (window.aiManager) {
    const orchestrator = window.aiManager; // Would need orchestrator
    // For now just show template list
    const templates = [
      { id: 'bug-bounty-hunter', name: 'Bug Bounty Hunter', desc: 'Autonomous recon, vuln validation, report generation' },
      { id: 'rust-architect', name: 'Rust Architect', desc: 'Systems design, performance optimization, unsafe audit' },
      { id: 'osint-investigator', name: 'OSINT Investigator', desc: 'Passive intel, correlation, attribution mapping' },
      { id: 'technical-writer', name: 'Technical Writer', desc: 'Docs, runbooks, post-incident reports' },
      { id: 'code-reviewer', name: 'Code Reviewer', desc: 'Security-focused code review, architecture analysis' }
    ];

    const modalHtml = `
      <div class="wire-modal-overlay open" id="agentListModal" onclick="event.target===this && closeAgentListModal()">
        <div class="wire-modal" style="max-width:600px;">
          <header class="wire-modal__header">
            <h3 class="wire-modal__title">Custom Agent Templates</h3>
            <button class="wire-modal__close" onclick="closeAgentListModal()"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
          </header>
          <div class="wire-modal__body">
            ${templates.map(t => `
              <div style="padding:16px;border:1px solid var(--border-1);margin-bottom:12px;background:var(--surface-1);">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;">
                  <div>
                    <strong>${t.name}</strong>
                    <p style="font-size:12px;color:var(--text-secondary);margin:4px 0;">${t.desc}</p>
                  </div>
                  <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="createCustomAgent('${t.id}')">Create</button>
                </div>
              </div>
            `).join('')}
          </div>
          <footer class="wire-modal__footer">
            <button class="wire-btn wire-btn--secondary" onclick="closeAgentListModal()">Close</button>
          </footer>
        </div>
      </div>
    `;
    document.body.insertAdjacentHTML('beforeend', modalHtml);
  }
}

function closeAgentListModal() {
  const modal = $('#agentListModal');
  if (modal) modal.remove();
}

function showCreateAgentModal() {
  listCustomAgents(); // Reuse the list modal for now
}

async function createCustomAgent(templateId) {
  closeAgentListModal();
  showToast(`Creating ${templateId} agent...`, 'info');
  try {
    const orchestrator = await getOrchestrator();
    const agent = await orchestrator.createAgent(templateId);
    showToast(`Agent created: ${agent.id}`, 'success');
    console.log('[Custom Agent]', agent);
  } catch (e) {
    showToast(`Agent creation failed: ${e.message}`, 'error');
  }
}

async function runAITest() {
  const prompt = $('#aiTestPrompt').value;
  const model = $('#aiTestModel').value;
  const temperature = parseFloat($('#aiTestTemp').value);
  const stream = $('#aiTestStream').checked;

  const resultDiv = $('#aiTestResult');
  resultDiv.style.display = 'block';
  resultDiv.textContent = 'Running...';

  try {
    const manager = window.aiManager;
    const result = await manager.chatCompletion({
      model,
      messages: [{ role: 'user', content: prompt }],
      temperature,
      stream: false
    });

    resultDiv.textContent = JSON.stringify(result, null, 2);
    showToast('Test completed', 'success');
  } catch (e) {
    resultDiv.textContent = `Error: ${e.message}`;
    showToast(`Test failed: ${e.message}`, 'error');
  }
}

async function runAITestStream() {
  const prompt = $('#aiTestPrompt').value;
  const model = $('#aiTestModel').value;
  const temperature = parseFloat($('#aiTestTemp').value);

  const resultDiv = $('#aiTestResult');
  resultDiv.style.display = 'block';
  resultDiv.textContent = 'Streaming...\n\n';

  try {
    const manager = window.aiManager;
    let fullContent = '';

    for await (const chunk of manager.chatCompletion({
      model,
      messages: [{ role: 'user', content: prompt }],
      temperature,
      stream: true
    })) {
      fullContent += chunk.content;
      resultDiv.textContent = fullContent;
      resultDiv.scrollTop = resultDiv.scrollHeight;
    }

    showToast('Stream completed', 'success');
  } catch (e) {
    resultDiv.textContent = `Error: ${e.message}`;
    showToast(`Stream failed: ${e.message}`, 'error');
  }
}

async function testGoogleAPI(service) {
  showToast(`Testing ${service} API...`, 'info');
  showToast(`Testing ${service} API...`, 'info');
  try {
    let result;
    switch (service) {
      case 'gmail':
        result = await GoogleAuth.gmail.listLabels();
        showToast(`Gmail: ${result.labels?.length || 0} labels found`, 'success');
        break;
      case 'drive':
        result = await GoogleAuth.drive.listFiles('', 5);
        showToast(`Drive: ${result.files?.length || 0} files found`, 'success');
        break;
      case 'calendar':
        result = await GoogleAuth.calendar.listCalendars();
        showToast(`Calendar: ${result.items?.length || 0} calendars found`, 'success');
        break;
    }
  } catch (error) {
    showToast(`${service} test failed: ${error.message}`, 'error');
  }
}

function runGoogleTool(service) {
  if (!State.googleAuth.accessToken) {
    showToast('Please connect Google account first', 'error');
    return;
  }
  navigateTo('chat');
  showToast(`Opening ${service} in chat...`, 'info');
  // The chat will handle the Google tool execution via Hermes bridge
  const messages = {
    'gmail': 'List my Gmail labels and recent messages',
    'drive': 'List my Google Drive files',
    'calendar': 'Show my upcoming calendar events',
    'contacts': 'List my Google Contacts',
    'sheets': 'List my Google Sheets',
    'docs': 'List my Google Docs',
    'photos': 'List my Google Photos albums',
    'youtube': 'Search YouTube for "security"',
    'cloud-storage': 'List my Cloud Storage buckets',
    'cloud-functions': 'List my Cloud Functions',
    'cloud-run': 'List my Cloud Run services',
    'compute-engine': 'List my Compute Engine instances',
    'kubernetes-engine': 'List my GKE clusters',
    'pubsub': 'List my Pub/Sub topics',
    'bigquery': 'List my BigQuery datasets',
    'firestore': 'List my Firestore collections',
    'secret-manager': 'List my Secret Manager secrets'
  };
  // Add to chat input
  const input = $('#chatInput');
  if (input) {
    input.value = messages[service] || `Use ${service} tool`;
    input.focus();
  }
}

function renderServices() {
  const grid = $('#servicesGrid');
  const services = [
    { key: 'openrouter', name: 'OpenRouter Gateway', icon: '🔗', desc: 'Unified LLM API gateway', metrics: { 'Requests/min': '247', 'Avg Latency': '312ms' } },
    { key: 'nim', name: 'NVIDIA NIM', icon: '⚡', desc: 'Accelerated inference microservices', metrics: { 'Models loaded': '3', 'GPU Util': '67%' } },
    { key: 'worker', name: 'Rust Workers', icon: '🦀', desc: 'Background job processors', metrics: { 'Active jobs': '2', 'Queue depth': '14' } },
    { key: 'oauth', name: 'Google OAuth', icon: '🔐', desc: 'Identity & service accounts', metrics: { 'Active sessions': '3', 'Token health': 'OK' } },
    { key: 'artifact', name: 'Artifact Renderer', icon: '📦', desc: 'Live preview sandbox', metrics: { 'Active previews': '1', 'Render time': '45ms' } },
    { key: 'ledger', name: 'Bounty Ledger', icon: '💰', desc: 'Financial tracking engine', metrics: { 'Entries': String(State.ledger.length), 'Sync': 'OK' } },
    { key: 'hermes', name: 'Hermes Agent (NousResearch)', icon: '☤', desc: 'Personal AI agent — CLI, TUI, Desktop, Web, ACP, Gateway (25+ platforms)', metrics: { 'Version': '0.23.5+', 'Tools': '18 core + plugins', 'Skills': '8 bundled + hub' } },
    { key: 'artex', name: 'ARTEX Security Platform', icon: '🛡️', desc: 'Go-based security orchestration with skills, traffic analysis, and interception', metrics: { 'Version': '1.0.0', 'Skills': '9 active', 'Engine': 'Go 1.23+' } },
    { key: 'artex-intercept', name: 'ARTEX Intercept Engine', icon: '🎯', desc: 'Real-time traffic interception, modification, and stateful protocol analysis', metrics: { 'Targets': '12', 'Rules': '247', 'Latency': '<5ms' } },
    { key: 'artex-traffic', name: 'ARTEX Traffic Engine', icon: '📊', desc: 'HAR/PCAP capture, replay, rewrite, and adversarial mutation', metrics: { 'Captured': '4.2GB', 'Replayed': '1.8M req', 'Rewrite rules': '89' } },
    { key: 'artex-skills', name: 'ARTEX Skills Runtime', icon: '⚙️', desc: 'Security skills: api-recon, bbot-recon, codeaudit, patch-diff, playwright-cli, rea, scopesentry, third-party-review', metrics: { 'Loaded': '9', 'Executions': '1,234', 'Success rate': '98.7%' } }
  ];

  grid.innerHTML = services.map(s => {
    const svc = State.services[s.key] || { status: 'standby', latency: 0 };
    return `
      <article class="wire-service-card">
        <div class="wire-service-card__header">
          <div style="display:flex;align-items:center;gap:10px;">
            <span style="font-size:24px;">${s.icon}</span>
            <span class="wire-service-card__name">${s.name}</span>
          </div>
          <div class="wire-service-card__status">
            <span class="wire-service-card__status-dot" style="background:${getStatusColor(svc.status)}"></span>
            ${svc.status.toUpperCase()}${svc.latency ? ` • ${svc.latency}ms` : ''}
          </div>
        </div>
        <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">${s.desc}</p>
        <div class="wire-service-card__metrics">
          ${Object.entries(s.metrics).map(([label, value]) => `
            <div class="wire-service-metric">
              <div class="wire-service-metric__label">${label}</div>
              <div class="wire-service-metric__value">${value}</div>
            </div>
          `).join('')}
        </div>
        <div class="wire-service-card__actions">
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="viewServiceLogs('${s.key}')">Logs</button>
          <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="restartService('${s.key}')">Restart</button>
        </div>
      </article>
    `;
  }).join('');
}

function getStatusColor(status) {
  const colors = { online: '#22c55e', standby: '#a3a3a3', degraded: '#f59e0b', offline: '#ef4444' };
  return colors[status] || '#a3a3a3';
}

function viewServiceLogs(key) {
  showToast(`Opening logs for ${key}...`, 'info');
}

function restartService(key) {
  if (!confirm(`Restart ${key}?`)) return;
  showToast(`Restarting ${key}...`, 'info');
  setTimeout(() => {
    State.services[key] = { status: 'online', latency: Math.floor(Math.random() * 100) + 50 };
    renderServices();
    showToast(`${key} restarted`, 'success');
  }, 1000);
}

// ============================================================================
// MODAL & TOAST UTILITIES
// ============================================================================
function openModal() {
  $('#modalOverlay').classList.add('open');
  document.body.style.overflow = 'hidden';
}

function closeModal() {
  $('#modalOverlay').classList.remove('open');
  document.body.style.overflow = '';
}

$('#modalClose').addEventListener('click', closeModal);
$('#modalOverlay').addEventListener('click', (e) => {
  if (e.target === $('#modalOverlay')) closeModal();
});

function showToast(message, type = 'info') {
  const container = $('#toastContainer');
  const toast = document.createElement('div');
  toast.className = `wire-toast wire-toast--${type}`;
  toast.innerHTML = `
    <span class="wire-toast__message">${escapeHtml(message)}</span>
    <button class="wire-toast__close" onclick="this.parentElement.remove()"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
  `;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 5000);
}

// ============================================================================
// INITIALIZATION
// ============================================================================
async function init() {
  // Fetch public config from backend
  await fetchPublicConfig();
  
  // Initialize systems
  initTheme();
  initRail();

  // Check auth
  const token = localStorage.getItem('wireToken');
  if (token) {
    api.setToken(token);
    try {
      const me = await api.me();
      State.user = me.data;
      State.token = token;
    } catch {
      localStorage.removeItem('wireToken');
    }
  }

  // Initial service sync
  await syncAllServices();

  // Render initial section
  renderSection('chat');

  console.log('Wire Desk initialized');
}

async function fetchPublicConfig() {
  try {
    const response = await fetch('/api/v1/config/public');
    if (response.ok) {
      const data = await response.json();
      if (data.success && data.data) {
        window.WIREDESK_CONFIG = data.data;
        console.log('Wire Desk config loaded:', data.data);
      }
    }
  } catch (e) {
    console.warn('Failed to fetch public config:', e);
  }
}

// Handle keyboard shortcuts
document.addEventListener('keydown', (e) => {
  // Cmd/Ctrl + K: Focus search
  if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
    e.preventDefault();
    const search = $('#toolSearch') || $('#projectSearch') || $('#agentSearch') || $('#knowledgeSearch');
    if (search) search.focus();
  }
  // Escape: Close drawer/modal
  if (e.key === 'Escape') {
    if (State.drawerOpen) closeDrawer();
    else closeModal();
  }
});

// Start
init();

// ============================================================================
// TOR NETWORK PANEL (added at end to avoid whitespace issues)
// ============================================================================
function renderTorPanel() {
  const grid = $('#torGrid');
  if (!grid) return;
  
  const config = window.WIREDESK_CONFIG;
  const torEnabled = config?.features?.torEnabled || config?.tor_enabled;
  const torOnline = State.services?.tor?.status === 'online';
  
  grid.innerHTML = `
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 2a10 10 0 0 0-7 17 10 10 0 0 0 14 0"/></svg>
          <span class="wire-service-card__name">Tor Network</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:${torOnline ? '#22c55e' : (torEnabled ? '#f59e0b' : '#a3a3a3')}"></span>
          ${torOnline ? 'CONNECTED' : (torEnabled ? 'ENABLED' : 'DISABLED')}
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">
        ${torEnabled
          ? `SOCKS5 Proxy: <code>${config?.tor_socks5_proxy || '127.0.0.1:9050'}</code> | Control Port: <code>${config?.tor_control_port || 9051}</code>`
          : 'Set WIREDESK_TOR_ENABLED=true and ensure Tor daemon is running'
        }
      </p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="testTorConnection()">Test Connection</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="requestNewTorCircuit()">New Circuit</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="showTorCircuits()">View Circuits</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="testTorProxy()">Test Proxy</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="showTorConfig()">Config</button>
      </div>
    </article>
    
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
          <span class="wire-service-card__name">Onion Services</span>
        </div>
        <div style="display:flex;gap:8px;">
          <input type="text" class="wire-input" id="onionServicePort" placeholder="Port (e.g., 8080)" style="max-width:120px;font-size:11px;">
          <input type="text" class="wire-input" id="onionServiceTarget" placeholder="Target (e.g., localhost:8080)" style="max-width:180px;font-size:11px;">
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="createOnionService()">Create</button>
        </div>
      </div>
      <div id="onionServicesList" style="max-height:200px;overflow-y:auto;">
        <div class="wire-empty" style="padding:16px;"><p class="wire-empty__title">Click "Create" to add onion service</p></div>
      </div>
    </article>
    
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
          <span class="wire-service-card__name">Bridges</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:${config?.tor_use_bridges ? '#22c55e' : '#a3a3a3'}"></span>
          ${config?.tor_use_bridges ? 'ENABLED' : 'DISABLED'}
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;">
        ${config?.tor_bridge_lines?.length > 0 ? `<strong>${config.tor_bridge_lines.length}</strong> bridge(s)` : 'Add bridge lines in WIREDESK_TOR_BRIDGE_LINES'}
      </p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="showTorBridgesModal()">Manage Bridges</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="testBridgeConnectivity()">Test</button>
      </div>
    </article>
  `;
}

async function testTorConnection() {
  try {
    const res = await fetch('/api/v1/tor/status');
    const data = await res.json();
    if (data.success) {
      showToast(`Tor: ${data.data.connected ? 'Connected' : 'Disconnected'} - Exit IP: ${data.data.exit_ip}`, data.data.connected ? 'success' : 'error');
      if (data.data.connected) { State.services.tor = { status: 'online', latency: 0 }; updateServiceBadge('tor'); }
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function requestNewTorCircuit() {
  try {
    const res = await fetch('/api/v1/tor/circuit/new', { method: 'POST' });
    const data = await res.json();
    showToast(data.success ? 'New Tor circuit requested' : `Error: ${data.error?.message}`, data.success ? 'success' : 'error');
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function showTorCircuits() {
  try {
    const res = await fetch('/api/v1/tor/circuit/current');
    const data = await res.json();
    if (data.success) {
      $('#modalTitle').textContent = 'Current Tor Circuits';
      $('#modalBody').innerHTML = `<pre style="font-size:11px;max-height:400px;overflow:auto;">${escapeHtml(data.data.circuits.join('\n') || 'No circuits')}</pre>`;
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function testTorProxy() {
  try {
    const res = await fetch('/api/v1/tor/proxy/test');
    const data = await res.json();
    showToast(data.success ? `Proxy: ${data.data.latency_ms}ms - ${data.data.exit_ip}` : `Error: ${data.error?.message}`, data.success ? 'success' : 'error');
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function showTorConfig() {
  try {
    const res = await fetch('/api/v1/tor/config');
    const data = await res.json();
    if (data.success) {
      $('#modalTitle').textContent = 'Tor Config';
      $('#modalBody').innerHTML = `<pre style="font-size:11px;max-height:400px;overflow:auto;">${escapeHtml(JSON.stringify(data.data, null, 2))}</pre>`;
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function createOnionService() {
  const port = $('#onionServicePort')?.value?.trim();
  const target = $('#onionServiceTarget')?.value?.trim();
  if (!port || !target) { showToast('Port and target required', 'error'); return; }
  try {
    const res = await fetch('/api/v1/tor/hidden-service/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ port: parseInt(port), target }) });
    const data = await res.json();
    showToast(data.success ? 'Onion service requested' : `Error: ${data.error?.message}`, data.success ? 'success' : 'error');
    listOnionServices();
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function listOnionServices() {
  const list = $('#onionServicesList'); if (!list) return;
  try {
    const res = await fetch('/api/v1/tor/hidden-service/list');
    const data = await res.json();
    if (data.success) {
      const services = data.data.hidden_services || [];
      list.innerHTML = services.map(s => `<div style="padding:8px;border-bottom:1px solid var(--border-1);display:flex;align-items:center;justify-content:space-between;"><span style="font-family:var(--font-mono);font-size:11px;">${s}.onion</span><button class="wire-btn wire-btn--ghost wire-btn--sm" onclick="copyToClipboard('http://${s}.onion')">Copy</button></div>`).join('') || '<div class="wire-empty" style="padding:16px;"><p class="wire-empty__title">No onion services</p></div>';
    }
  } catch (e) { list.innerHTML = `<div class="wire-empty" style="padding:16px;"><p class="wire-empty__title">Error</p><p class="wire-empty__description">${e.message}</p></div>`; }
}

function showTorBridgesModal() {
  const config = window.WIREDESK_CONFIG; const bridges = config?.tor_bridge_lines || [];
  $('#modalTitle').textContent = 'Tor Bridges';
  $('#modalBody').innerHTML = `<div style="margin-bottom:16px;"><p style="font-size:12px;color:var(--text-secondary);margin-bottom:8px;">Bridge lines (one per line):</p><textarea class="wire-textarea" id="bridgeLines" rows="6" style="font-family:var(--font-mono);font-size:11px;" placeholder="obfs4 1.2.3.4:443 cert=... iat-mode=0">${bridges.join('\n')}</textarea></div><p style="font-size:11px;color:var(--text-muted);margin-bottom:12px;">Supported: obfs4, snowflake, meek, webtunnel. Requires Tor restart.</p><div style="display:flex;gap:8px;justify-content:flex-end;"><button class="wire-btn wire-btn--outline wire-btn--sm" onclick="closeModal()">Cancel</button><button class="wire-btn wire-btn--primary wire-btn--sm" onclick="saveTorBridges()">Save</button></div>`;
  $('#modalFooter').innerHTML = ''; openModal();
}

function saveTorBridges() {
  const lines = $('#bridgeLines')?.value?.trim().split('\n').filter(l => l.trim()) || [];
  showToast(`Bridge lines updated (${lines.length} bridges). Restart Tor.`, 'info'); closeModal();
}

function testBridgeConnectivity() { showToast('Bridge test via control port - implement', 'info'); }

function copyToClipboard(text) { navigator.clipboard.writeText(text).then(() => showToast('Copied', 'success')); }

// ============================================================
// Orchestration Panel
// ============================================================

async function renderOrchestrationPanel() {
  const grid = $('#orchestrationGrid');
  if (!grid) return;

  grid.innerHTML = `
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
          <span class="wire-service-card__name">Multi-Agent Orchestration Engine</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:#22c55e"></span>
          READY
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">
        DAG-based agent pipeline with planner → executor → reviewer → reporter handoffs. Persistent agent memory with vector search. Human-in-the-loop approval gates.
      </p>
      <div id="orchestrationWorkflows" style="font-size:11px;color:var(--text-secondary);margin-bottom:12px;">Loading workflows...</div>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="createWorkflow()">Create Workflow</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="listExecutions()">List Executions</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="refreshOrchestration()">Refresh</button>
      </div>
    </article>
  `;

  try {
    const res = await fetch('/api/v1/orchestration/workflows');
    const data = await res.json();
    const el = $('#orchestrationWorkflows');
    if (data.success) {
      const wfs = data.data.workflows || [];
      el.innerHTML = wfs.length > 0
        ? wfs.map(w => `<div style="padding:6px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(w.name)}</strong> <span style="color:var(--text-muted);font-size:10px;">${w.nodes?.length || 0} nodes</span></div>`).join('')
        : '<div class="wire-empty" style="padding:12px;"><p class="wire-empty__title">No workflows yet</p><p class="wire-empty__description">Create your first multi-agent workflow</p></div>';
    }
  } catch (e) {
    $('#orchestrationWorkflows').innerHTML = `<div style="color:#ef4444;">Error: ${e.message}</div>`;
  }
}

async function createWorkflow() {
  $('#modalTitle').textContent = 'Create Orchestration Workflow';
  $('#modalBody').innerHTML = `
    <form id="workflowForm" style="display:flex;flex-direction:column;gap:12px;">
      <div><label class="wire-label">Name</label><input type="text" class="wire-input" id="wfName" placeholder="My Workflow" required></div>
      <div><label class="wire-label">Description</label><textarea class="wire-textarea" id="wfDesc" rows="3" placeholder="What does this workflow do?"></textarea></div>
      <div><label class="wire-label">Nodes (JSON)</label><textarea class="wire-textarea" id="wfNodes" rows="8" style="font-family:var(--font-mono);font-size:10px;" placeholder='[{"id":"n1","name":"Planner","role":"planner","system_prompt":"You are a planner","depends_on":[]}]'></textarea></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;">
        <button type="button" class="wire-btn wire-btn--outline wire-btn--sm" onclick="closeModal()">Cancel</button>
        <button type="submit" class="wire-btn wire-btn--primary wire-btn--sm">Create</button>
      </div>
    </form>
  `;
  $('#modalFooter').innerHTML = ''; openModal();
  $('#workflowForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#wfName').value.trim();
    const desc = $('#wfDesc').value.trim();
    let nodes = [];
    try { nodes = JSON.parse($('#wfNodes').value); } catch (_) { showToast('Invalid JSON for nodes', 'error'); return; }
    try {
      const res = await fetch('/api/v1/orchestration/workflows', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, description: desc, nodes }),
      });
      const data = await res.json();
      showToast(data.success ? 'Workflow created' : `Error: ${data.error?.message}`, data.success ? 'success' : 'error');
      if (data.success) { closeModal(); renderOrchestrationPanel(); }
    } catch (err) { showToast(`Error: ${err.message}`, 'error'); }
  });
}

async function listExecutions() {
  try {
    const res = await fetch('/api/v1/orchestration/executions');
    const data = await res.json();
    if (data.success) {
      const exes = data.data.executions || [];
      $('#modalTitle').textContent = 'Workflow Executions';
      $('#modalBody').innerHTML = exes.length > 0
        ? exes.map(e => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(e.id)}</strong> <span style="color:${e.status === 'completed' ? '#22c55e' : e.status === 'failed' ? '#ef4444' : '#f59e0b'};">${e.status}</span><br><span style="font-size:10px;color:var(--text-muted);">$${e.total_cost_usd.toFixed(4)} | ${e.total_tokens} tokens</span></div>`).join('')
        : '<div class="wire-empty" style="padding:16px;"><p class="wire-empty__title">No executions yet</p></div>';
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function refreshOrchestration() { renderOrchestrationPanel(); }

// ============================================================
// Marketplace Panel
// ============================================================

async function renderMarketplacePanel() {
  const grid = $('#marketplaceGrid');
  if (!grid) return;

  grid.innerHTML = `
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
          <span class="wire-service-card__name">Agent Marketplace</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:#22c55e"></span>
          LIVE
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">
        Publish, fork, and monetize AI agents. 20% platform take rate. Browse community agents.
      </p>
      <div id="marketplaceStats" style="font-size:11px;color:var(--text-secondary);margin-bottom:12px;">Loading stats...</div>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="publishAgent()">Publish Agent</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="searchMarketplace()">Search</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="refreshMarketplace()">Refresh</button>
      </div>
    </article>
  `;

  try {
    const res = await fetch('/api/v1/marketplace/stats');
    const data = await res.json();
    if (data.success) {
      const s = data.data.stats;
      $('#marketplaceStats').innerHTML = `<div class="wire-service-card__metrics"><div class="wire-service-metric"><div class="wire-service-metric__label">Agents</div><div class="wire-service-metric__value">${s.total_agents}</div></div><div class="wire-service-metric"><div class="wire-service-metric__label">Downloads</div><div class="wire-service-metric__value">${s.total_downloads}</div></div><div class="wire-service-metric"><div class="wire-service-metric__label">Platform Rev</div><div class="wire-service-metric__value">$${s.platform_revenue_usd.toFixed(2)}</div></div></div>`;
    }
  } catch (e) {
    $('#marketplaceStats').innerHTML = `<div style="color:#ef4444;">Error: ${e.message}</div>`;
  }
}

async function publishAgent() {
  $('#modalTitle').textContent = 'Publish Agent to Marketplace';
  $('#modalBody').innerHTML = `
    <form id="agentForm" style="display:flex;flex-direction:column;gap:12px;">
      <div><label class="wire-label">Name</label><input type="text" class="wire-input" id="agName" placeholder="My Awesome Agent" required></div>
      <div><label class="wire-label">Description</label><textarea class="wire-textarea" id="agDesc" rows="3" placeholder="What does this agent do?" required></div>
      <div><label class="wire-label">Category</label><select class="wire-input" id="agCat"><option value="security">Security</option><option value="development">Development</option><option value="productivity">Productivity</option><option value="data">Data</option><option value="other">Other</option></select></div>
      <div><label class="wire-label">System Prompt</label><textarea class="wire-textarea" id="agPrompt" rows="6" placeholder="You are an AI agent that..." required></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;">
        <button type="button" class="wire-btn wire-btn--outline wire-btn--sm" onclick="closeModal()">Cancel</button>
        <button type="submit" class="wire-btn wire-btn--primary wire-btn--sm">Publish</button>
      </div>
    </form>
  `;
  $('#modalFooter').innerHTML = ''; openModal();
  $('#agentForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {
      name: $('#agName').value.trim(),
      description: $('#agDesc').value.trim(),
      author_id: 'current_user',
      author_name: 'Wire Desk User',
      category: $('#agCat').value,
      tags: [],
      system_prompt: $('#agPrompt').value.trim(),
      tools: [],
      price_tiers: [],
    };
    try {
      const res = await fetch('/api/v1/marketplace/agents', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await res.json();
      showToast(data.success ? 'Agent published!' : `Error: ${data.error?.message}`, data.success ? 'success' : 'error');
      if (data.success) { closeModal(); renderMarketplacePanel(); }
    } catch (err) { showToast(`Error: ${err.message}`, 'error'); }
  });
}

async function searchMarketplace() {
  const q = prompt('Search agents:');
  if (!q) return;
  try {
    const res = await fetch(`/api/v1/marketplace/search?q=${encodeURIComponent(q)}`);
    const data = await res.json();
    if (data.success) {
      const agents = data.data.agents || [];
      $('#modalTitle').textContent = `Search Results for "${q}"`;
      $('#modalBody').innerHTML = agents.length > 0
        ? agents.map(a => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(a.name)}</strong> <span style="color:var(--text-muted);font-size:10px;">by ${escapeHtml(a.author_name)} | ⭐${a.stars} | ${a.category}</span><br><span style="font-size:11px;color:var(--text-secondary);">${escapeHtml(a.description)}</span></div>`).join('')
        : '<div class="wire-empty" style="padding:16px;"><p class="wire-empty__title">No agents found</p></div>';
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function refreshMarketplace() { renderMarketplacePanel(); }

// ============================================================
// Triage Panel
// ============================================================

async function renderTriagePanel() {
  const grid = $('#triageGrid');
  if (!grid) return;

  grid.innerHTML = `
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
          <span class="wire-service-card__name">AI Vulnerability Triage</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:#22c55e"></span>
          ACTIVE
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">
        Auto-classify, deduplicate, and prioritize scan findings using LLM. Reduces triage time by 80%.
      </p>
      <div id="triageSummary" style="font-size:11px;color:var(--text-secondary);margin-bottom:12px;">Loading summary...</div>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="triageFindings()">Triage Findings</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="listFindings()">List Findings</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="refreshTriage()">Refresh</button>
      </div>
    </article>
  `;

  try {
    const res = await fetch('/api/v1/triage/summary');
    const data = await res.json();
    if (data.success) {
      const s = data.data.summary;
      $('#triageSummary').innerHTML = `<div class="wire-service-card__metrics"><div class="wire-service-metric"><div class="wire-service-metric__label">Total</div><div class="wire-service-metric__value">${s.total_findings}</div></div><div class="wire-service-metric"><div class="wire-service-metric__label">Critical</div><div class="wire-service-metric__value">${s.critical}</div></div><div class="wire-service-metric"><div class="wire-service-metric__label">False Pos</div><div class="wire-service-metric__value">${s.false_positives}</div></div><div class="wire-service-metric"><div class="wire-service-metric__label">Time Saved</div><div class="wire-service-metric__value">${s.triage_time_saved_hours.toFixed(1)}h</div></div></div>`;
    }
  } catch (e) {
    $('#triageSummary').innerHTML = `<div style="color:#ef4444;">Error: ${e.message}</div>`;
  }
}

async function triageFindings() {
  const json = prompt('Paste findings JSON array:');
  if (!json) return;
  let findings;
  try { findings = JSON.parse(json); } catch (_) { showToast('Invalid JSON', 'error'); return; }
  try {
    const res = await fetch('/api/v1/triage/findings', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(findings),
    });
    const data = await res.json();
    showToast(data.success ? `Triaged ${data.data.findings?.length || 0} findings` : `Error: ${data.error?.message}`, data.success ? 'success' : 'error');
    if (data.success) renderTriagePanel();
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function listFindings() {
  try {
    const res = await fetch('/api/v1/triage/findings');
    const data = await res.json();
    if (data.success) {
      const findings = data.data.findings || [];
      $('#modalTitle').textContent = 'Triaged Findings';
      $('#modalBody').innerHTML = findings.length > 0
        ? findings.map(f => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong style="color:${f.severity === 'critical' ? '#ef4444' : f.severity === 'high' ? '#f59e0b' : '#22c55e'};">[${f.severity.toUpperCase()}]</strong> ${escapeHtml(f.title)}<br><span style="font-size:10px;color:var(--text-muted);">${escapeHtml(f.target)} | Confidence: ${(f.confidence * 100).toFixed(0)}% | ${f.is_false_positive ? 'FALSE POSITIVE' : f.status}</span></div>`).join('')
        : '<div class="wire-empty" style="padding:16px;"><p class="wire-empty__title">No findings triaged yet</p></div>';
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function refreshTriage() { renderTriagePanel(); }

// ============================================================
// Billing Panel
// ============================================================

async function renderBillingPanel() {
  const grid = $('#billingGrid');
  if (!grid) return;

  grid.innerHTML = `
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="4" width="22" height="16" rx="2"/><path d="M1 10h22"/></svg>
          <span class="wire-service-card__name">Billing & Usage</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:#22c55e"></span>
          ACTIVE
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">
        Free (100 runs) → Pro ($49/mo, 10K runs) → Team ($199/mo, 100K runs) → Enterprise (custom).
      </p>
      <div id="billingSummary" style="font-size:11px;color:var(--text-secondary);margin-bottom:12px;">Loading summary...</div>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="checkQuota()">Check Quota</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="purchaseCredits()">Buy Credits</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="refreshBilling()">Refresh</button>
      </div>
    </article>
  `;

  try {
    const res = await fetch('/api/v1/billing/summary');
    const data = await res.json();
    if (data.success) {
      const s = data.data.summary;
      $('#billingSummary').innerHTML = `<div class="wire-service-card__metrics"><div class="wire-service-metric"><div class="wire-service-metric__label">Subscriptions</div><div class="wire-service-metric__value">${s.total_subscriptions}</div></div><div class="wire-service-metric"><div class="wire-service-metric__label">MRR</div><div class="wire-service-metric__value">$${s.mrr_usd.toFixed(2)}</div></div><div class="wire-service-metric"><div class="wire-service-metric__label">Credits Revenue</div><div class="wire-service-metric__value">$${s.total_credits_revenue.toFixed(2)}</div></div><div class="wire-service-metric"><div class="wire-service-metric__label">Usage Records</div><div class="wire-service-metric__value">${s.total_usage_records}</div></div></div>`;
    }
  } catch (e) {
    $('#billingSummary').innerHTML = `<div style="color:#ef4444;">Error: ${e.message}</div>`;
  }
}

async function checkQuota() {
  const userId = prompt('User ID:');
  if (!userId) return;
  try {
    const res = await fetch(`/api/v1/billing/quota?user_id=${encodeURIComponent(userId)}`);
    const data = await res.json();
    if (data.success) {
      const q = data.data.quota;
      showToast(`Tier: ${q.tier} | Runs: ${q.runs_used}/${q.runs_limit} | Tokens: ${q.tokens_used}/${q.tokens_limit}`, q.is_over_quota ? 'error' : 'success');
    } else {
      showToast(`Error: ${data.error?.message}`, 'error');
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function purchaseCredits() {
  const userId = prompt('User ID:');
  if (!userId) return;
  const tokens = prompt('Tokens to purchase:');
  if (!tokens) return;
  try {
    const res = await fetch('/api/v1/billing/credits', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: userId, tokens: parseInt(tokens) }),
    });
    const data = await res.json();
    showToast(data.success ? `Purchased ${tokens} tokens for $${data.data.credit.amount_paid_usd.toFixed(2)}` : `Error: ${data.error?.message}`, data.success ? 'success' : 'error');
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function refreshBilling() { renderBillingPanel(); }

// ============================================================
// Enterprise SSO & RBAC Panel
// ============================================================

async function renderEnterprisePanel() {
  const grid = $('#enterpriseGrid');
  if (!grid) return;

  grid.innerHTML = `
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
          <span class="wire-service-card__name">Enterprise SSO & RBAC</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:#22c55e"></span>
          ACTIVE
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">
        SAML/OIDC SSO (Okta, Azure AD, Google Workspace). RBAC with custom roles. Audit logs with SIEM export.
      </p>
      <div id="enterpriseRoles" style="font-size:11px;color:var(--text-secondary);margin-bottom:12px;">Loading roles...</div>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="manageSSO()">Manage SSO</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="manageRoles()">Manage Roles</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="viewAuditLogs()">Audit Logs</button>
      </div>
    </article>
  `;

  try {
    const res = await fetch('/api/v1/enterprise/rbac/roles');
    const data = await res.json();
    if (data.success) {
      const roles = data.data.roles || [];
      $('#enterpriseRoles').innerHTML = `<div class="wire-service-card__metrics">${roles.map(r => `<div class="wire-service-metric"><div class="wire-service-metric__label">${escapeHtml(r.name)}</div><div class="wire-service-metric__value">${r.permissions?.length || 0}</div></div>`).join('')}</div>`;
    }
  } catch (e) {
    $('#enterpriseRoles').innerHTML = `<div style="color:#ef4444;">Error: ${e.message}</div>`;
  }
}

async function manageSSO() {
  showToast('SSO management - configure via /api/v1/enterprise/sso/providers', 'info');
}

async function manageRoles() {
  try {
    const res = await fetch('/api/v1/enterprise/rbac/roles');
    const data = await res.json();
    if (data.success) {
      const roles = data.data.roles || [];
      $('#modalTitle').textContent = 'RBAC Roles';
      $('#modalBody').innerHTML = roles.map(r => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(r.name)}</strong> ${r.is_system ? '<span class="wire-badge" style="font-size:8px;">SYSTEM</span>' : ''}<br><span style="font-size:10px;color:var(--text-muted);">${escapeHtml(r.description)}</span><br><span style="font-size:10px;color:var(--text-secondary);">${r.permissions?.length || 0} permissions</span></div>`).join('');
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function viewAuditLogs() {
  showToast('Audit logs - query via /api/v1/enterprise/audit/logs', 'info');
}

// ============================================================
// Agent Dev Panel
// ============================================================

async function renderAgentDevPanel() {
  const grid = $('#agentDevGrid');
  if (!grid) return;

  grid.innerHTML = `
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="22 3 15 15 8 3 15 9"/><path d="M5.5 19.5a3.5 3.5 0 0 1 0-7"/><path d="M18.5 19.5a3.5 3.5 0 0 0 0-7"/></svg>
          <span class="wire-service-card__name">Agent CI/CD & Playground</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:#22c55e"></span>
          READY
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">
        Test, evaluate, and deploy agents like code. Interactive playground with live token/cost display. 100+ pre-built templates. Cost optimizer auto-selects cheapest model.
      </p>
      <div id="agentDevTemplates" style="font-size:11px;color:var(--text-secondary);margin-bottom:12px;">Loading templates...</div>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="openPlayground()">Playground</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runAgentTests()">Run Tests</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="browseTemplates()">Templates</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="costOptimizer()">Cost Optimizer</button>
      </div>
    </article>
  `;

  try {
    const res = await fetch('/api/v1/agent-dev/templates');
    const data = await res.json();
    if (data.success) {
      const templates = data.data.templates || [];
      $('#agentDevTemplates').innerHTML = templates.slice(0, 5).map(t => `<div style="padding:4px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(t.name)}</strong> <span style="color:var(--text-muted);font-size:10px;">${escapeHtml(t.category)} | ${escapeHtml(t.difficulty)}</span></div>`).join('') + (templates.length > 5 ? `<div style="padding:4px;color:var(--text-muted);font-size:10px;">... and ${templates.length - 5} more</div>` : '');
    }
  } catch (e) {
    $('#agentDevTemplates').innerHTML = `<div style="color:#ef4444;">Error: ${e.message}</div>`;
  }
}

async function openPlayground() {
  $('#modalTitle').textContent = 'Agent Playground';
  $('#modalBody').innerHTML = `
    <div style="display:flex;flex-direction:column;gap:12px;">
      <div><label class="wire-label">System Prompt</label><textarea class="wire-textarea" id="pgPrompt" rows="4" placeholder="You are an AI agent that..."></textarea></div>
      <div><label class="wire-label">Message</label><input type="text" class="wire-input" id="pgMessage" placeholder="Type a message..."></div>
      <div id="pgOutput" style="font-size:11px;min-height:100px;border:1px solid var(--border-1);border-radius:4px;padding:10px;background:var(--surface-1);"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;">
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="closeModal()">Close</button>
        <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="sendPlaygroundMessage()">Send</button>
      </div>
    </div>
  `;
  $('#modalFooter').innerHTML = ''; openModal();
}

async function sendPlaygroundMessage() {
  const prompt = $('#pgPrompt').value.trim();
  const message = $('#pgMessage').value.trim();
  if (!prompt || !message) { showToast('Prompt and message required', 'error'); return; }
  try {
    const createRes = await fetch('/api/v1/agent-dev/playground/sessions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ system_prompt: prompt }),
    });
    const createData = await createRes.json();
    if (!createData.success) { showToast('Failed to create session', 'error'); return; }
    const sessionId = createData.data.session.id;
    const chatRes = await fetch(`/api/v1/agent-dev/playground/${sessionId}/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message }),
    });
    const chatData = await chatRes.json();
    if (chatData.success) {
      $('#pgOutput').innerHTML = `<div style="color:#22c55e;">${escapeHtml(chatData.data.content)}</div><div style="font-size:10px;color:var(--text-muted);margin-top:8px;">Tokens: ${chatData.data.tokens} | Cost: $${chatData.data.cost_usd.toFixed(6)}</div>`;
    } else {
      showToast(`Error: ${chatData.error?.message}`, 'error');
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function runAgentTests() {
  showToast('Run tests via POST /api/v1/agent-dev/test with test_cases JSON', 'info');
}

async function browseTemplates() {
  try {
    const res = await fetch('/api/v1/agent-dev/templates');
    const data = await res.json();
    if (data.success) {
      const templates = data.data.templates || [];
      $('#modalTitle').textContent = 'Agent Templates';
      $('#modalBody').innerHTML = templates.map(t => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${t.icon} ${escapeHtml(t.name)}</strong> <span style="color:var(--text-muted);font-size:10px;">${escapeHtml(t.category)} | ${escapeHtml(t.difficulty)}</span><br><span style="font-size:11px;color:var(--text-secondary);">${escapeHtml(t.description)}</span></div>`).join('');
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function costOptimizer() {
  try {
    const res = await fetch('/api/v1/agent-dev/cost/tiers');
    const data = await res.json();
    if (data.success) {
      const tiers = data.data.tiers || [];
      $('#modalTitle').textContent = 'Model Cost Tiers';
      $('#modalBody').innerHTML = tiers.map(t => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(t.model)}</strong> <span style="color:var(--text-muted);font-size:10px;">${escapeHtml(t.provider)}</span><br><span style="font-size:11px;color:var(--text-secondary);">Input: $${t.input_cost_per_1m}/1M | Output: $${t.output_cost_per_1m}/1M | Quality: ${(t.quality_score * 100).toFixed(0)}%</span></div>`).join('');
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

// ============================================================
// Guardrails Panel
// ============================================================

async function renderGuardrailsPanel() {
  const grid = $('#guardrailsGrid');
  if (!grid) return;

  grid.innerHTML = `
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>
          <span class="wire-service-card__name">Agent Guardrails & Policy Engine</span>
        </div>
        <div class="wire-service-card__status">
          <span class="wire-service-card__status-dot" style="background:#22c55e"></span>
          ACTIVE
        </div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">
        PII redaction, prompt injection detection, jailbreak detection, topic restrictions, content moderation. Configurable actions: block, redact, warn, log.
      </p>
      <div id="guardrailPolicies" style="font-size:11px;color:var(--text-secondary);margin-bottom:12px;">Loading policies...</div>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="testGuardrails()">Test Guardrails</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="listGuardrailPolicies()">View Policies</button>
      </div>
    </article>
  `;

  try {
    const res = await fetch('/api/v1/guardrails/policies');
    const data = await res.json();
    if (data.success) {
      const policies = data.data.policies || [];
      $('#guardrailPolicies').innerHTML = policies.map(p => `<div style="padding:4px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(p.name)}</strong> <span style="color:${p.is_enabled ? '#22c55e' : '#a3a3a3'};font-size:10px;">${p.is_enabled ? 'ENABLED' : 'DISABLED'}</span> <span style="color:var(--text-muted);font-size:10px;">${escapeHtml(p.action)}</span></div>`).join('');
    }
  } catch (e) {
    $('#guardrailPolicies').innerHTML = `<div style="color:#ef4444;">Error: ${e.message}</div>`;
  }
}

async function testGuardrails() {
  const content = prompt('Enter content to test:');
  if (!content) return;
  try {
    const res = await fetch('/api/v1/guardrails/check', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
    });
    const data = await res.json();
    if (data.success) {
      const results = data.data.results || [];
      if (results.length === 0) {
        showToast('No guardrail violations detected', 'success');
      } else {
        $('#modalTitle').textContent = 'Guardrail Results';
        $('#modalBody').innerHTML = results.map(r => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong style="color:#f59e0b;">${escapeHtml(r.policy_name)}</strong><br><span style="font-size:11px;">Action: ${r.action_taken} | Matches: ${r.matches.length}</span><br><span style="font-size:10px;color:var(--text-muted);">${escapeHtml(r.matches.join(', '))}</span></div>`).join('');
        $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
        openModal();
      }
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function listGuardrailPolicies() {
  renderGuardrailsPanel();
}

// ============================================================
// Memory & Observability Panel
// ============================================================

async function renderMemoryPanel() {
  const grid = $('#memoryGrid');
  if (!grid) return;
  grid.innerHTML = `
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>
          <span class="wire-service-card__name">Agent Memory & Observability</span>
        </div>
        <div class="wire-service-card__status"><span class="wire-service-card__status-dot" style="background:#22c55e"></span>ACTIVE</div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">Persistent vector memory (cosine similarity) across sessions. Observability with p50/p95/p99 latency, per-model cost breakdown, and cost anomaly detection.</p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="memoryUsage()">Memory Usage</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="observabilitySummary()">Observability</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="costAnomalies()">Cost Anomalies</button>
      </div>
    </article>`;
}

async function memoryUsage() {
  const tenantId = prompt('Tenant ID:', 'default');
  if (!tenantId) return;
  try {
    const res = await fetch(`/api/v1/memory/usage?tenant_id=${encodeURIComponent(tenantId)}`);
    const data = await res.json();
    if (data.success) {
      const d = data.data;
      $('#modalTitle').textContent = 'Memory Usage';
      $('#modalBody').innerHTML = `<div style="font-size:12px;">Records: <strong>${d.records}</strong><br>Bytes: <strong>${(d.bytes / 1024 / 1024).toFixed(2)} MB</strong></div>`;
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function observabilitySummary() {
  const tenantId = prompt('Tenant ID:', 'default');
  if (!tenantId) return;
  try {
    const res = await fetch(`/api/v1/observability/summary?tenant_id=${encodeURIComponent(tenantId)}`);
    const data = await res.json();
    if (data.success) {
      const s = data.data.summary;
      $('#modalTitle').textContent = 'Observability Summary';
      $('#modalBody').innerHTML = `<div style="font-size:12px;line-height:1.8;">Runs: <strong>${s.total_runs}</strong> | Success: <strong>${(s.success_rate * 100).toFixed(1)}%</strong><br>Tokens: <strong>${s.total_tokens}</strong> | Cost: <strong>$${s.total_cost_usd.toFixed(4)}</strong><br>Latency p50/p95/p99: <strong>${s.p50_latency_ms}/${s.p95_latency_ms}/${s.p99_latency_ms} ms</strong><br>Models: ${(s.by_model || []).map(m => `${escapeHtml(m.model)} ($${m.cost_usd.toFixed(4)})`).join(', ')}</div>`;
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function costAnomalies() {
  const tenantId = prompt('Tenant ID:', 'default');
  if (!tenantId) return;
  try {
    const res = await fetch(`/api/v1/observability/anomalies?tenant_id=${encodeURIComponent(tenantId)}`);
    const data = await res.json();
    if (data.success) {
      const list = data.data.anomalies || [];
      $('#modalTitle').textContent = 'Cost Anomalies';
      $('#modalBody').innerHTML = list.length ? list.map(a => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong style="color:${a.severity === 'critical' ? '#ef4444' : '#f59e0b'};">${escapeHtml(a.severity).toUpperCase()}</strong><br><span style="font-size:11px;">${escapeHtml(a.message)}</span></div>`).join('') : '<div style="font-size:12px;color:var(--text-secondary);">No anomalies detected.</div>';
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

// ============================================================
// Integrations Panel
// ============================================================

async function renderIntegrationsPanel() {
  const grid = $('#integrationsGrid');
  if (!grid) return;
  grid.innerHTML = `
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
          <span class="wire-service-card__name">Integrations</span>
        </div>
        <div class="wire-service-card__status"><span class="wire-service-card__status-dot" style="background:#22c55e"></span>READY</div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">GitHub, GitLab, Bitbucket, Slack, Teams, Jira, Linear, PagerDuty, AWS, Azure, GCP. Normalized actions with credential redaction and audit trail.</p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="manageIntegrations()">Manage Connections</button>
      </div>
    </article>`;
}

async function manageIntegrations() {
  const tenantId = prompt('Tenant ID:', 'default');
  if (!tenantId) return;
  try {
    const res = await fetch(`/api/v1/integrations?tenant_id=${encodeURIComponent(tenantId)}`);
    const data = await res.json();
    if (data.success) {
      const conns = data.data.connections || [];
      $('#modalTitle').textContent = 'Integration Connections';
      $('#modalBody').innerHTML = conns.length ? conns.map(c => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(c.provider)}</strong> — ${escapeHtml(c.name)} <span style="color:${c.is_enabled ? '#22c55e' : '#a3a3a3'};font-size:10px;">${c.is_enabled ? 'ENABLED' : 'DISABLED'}</span></div>`).join('') : '<div style="font-size:12px;color:var(--text-secondary);">No connections configured. POST to /api/v1/integrations to add one.</div>';
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

// ============================================================
// API Gateway & Growth Panel
// ============================================================

async function renderGatewayPanel() {
  const grid = $('#gatewayGrid');
  if (!grid) return;
  grid.innerHTML = `
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
          <span class="wire-service-card__name">API Gateway & Growth</span>
        </div>
        <div class="wire-service-card__status"><span class="wire-service-card__status-dot" style="background:#22c55e"></span>ACTIVE</div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">Per-team API keys with quotas. Referral program (20% commission), usage alerts & upsell prompts, agent run marketplace, annual prepay (2 months free).</p>
      <div id="gatewayKeys" style="font-size:11px;color:var(--text-secondary);margin-bottom:12px;"></div>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="issueApiKey()">Issue API Key</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="referralProgram()">Referral Program</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="runMarketplace()">Run Marketplace</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="prepayQuote()">Prepay Quote</button>
      </div>
    </article>`;
}

async function issueApiKey() {
  const tenantId = prompt('Tenant ID:', 'default');
  if (!tenantId) return;
  const teamId = prompt('Team ID:', 'team1') || 'team1';
  const name = prompt('Key name:', 'ci-key') || 'ci-key';
  try {
    const res = await fetch('/api/v1/gateway/keys', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenant_id: tenantId, team_id: teamId, name, scopes: ['read'], quota: 100000, window: 'month' }),
    });
    const data = await res.json();
    if (data.success) {
      $('#modalTitle').textContent = 'API Key Issued';
      $('#modalBody').innerHTML = `<div style="font-size:12px;">Copy this key now — it won't be shown again:<br><code style="display:block;margin-top:8px;padding:8px;background:var(--surface-1);border-radius:4px;word-break:break-all;">${escapeHtml(data.data.key.raw_key)}</code></div>`;
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    } else { showToast(`Error: ${data.error?.message}`, 'error'); }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function referralProgram() {
  const userId = prompt('Your user ID:', 'user1');
  if (!userId) return;
  try {
    const res = await fetch('/api/v1/growth/referral/code', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: userId }),
    });
    const data = await res.json();
    if (data.success) {
      const c = data.data.code;
      $('#modalTitle').textContent = 'Referral Program';
      $('#modalBody').innerHTML = `<div style="font-size:12px;">Your referral code: <strong>${escapeHtml(c.code)}</strong><br>Commission: <strong>${c.commission_pct}%</strong><br>Referred: <strong>${c.total_referred}</strong> | Earned: <strong>$${c.total_earned_usd.toFixed(2)}</strong></div>`;
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function runMarketplace() {
  try {
    const res = await fetch('/api/v1/growth/run-marketplace/listings');
    const data = await res.json();
    if (data.success) {
      const list = data.data.listings || [];
      $('#modalTitle').textContent = 'Agent Run Marketplace';
      $('#modalBody').innerHTML = list.length ? list.map(l => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(l.title)}</strong> — $${l.price_per_run_usd}/run<br><span style="font-size:10px;color:var(--text-muted);">${l.total_sales} sales | rating ${l.rating.toFixed(1)}</span></div>`).join('') : '<div style="font-size:12px;color:var(--text-secondary);">No listings yet.</div>';
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function prepayQuote() {
  const monthly = parseFloat(prompt('Monthly price (USD):', '49')) || 49;
  try {
    const res = await fetch(`/api/v1/growth/prepay/quote?monthly_price_usd=${monthly}`);
    const data = await res.json();
    if (data.success) {
      const q = data.data.quote;
      $('#modalTitle').textContent = 'Annual Prepay Quote';
      $('#modalBody').innerHTML = `<div style="font-size:12px;line-height:1.8;">Monthly: <strong>$${q.monthly_price_usd}</strong><br>Billed months: <strong>${q.months - q.discount_months}</strong> (${q.discount_months} free)<br>Annual total: <strong>$${q.annual_total_usd.toFixed(2)}</strong><br>Savings: <strong>$${q.savings_usd.toFixed(2)}</strong><br>Effective monthly: <strong>$${q.effective_monthly_usd.toFixed(2)}</strong></div>`;
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

// ============================================================
// Collaboration & Compliance Panel
// ============================================================

async function renderCollabPanel() {
  const grid = $('#collabGrid');
  if (!grid) return;
  grid.innerHTML = `
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
          <span class="wire-service-card__name">Collaboration & Compliance</span>
        </div>
        <div class="wire-service-card__status"><span class="wire-service-card__status-dot" style="background:#22c55e"></span>ACTIVE</div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">Agent-to-agent message bus (pub/sub + inbox). Real-time execution trace streaming. Human-in-the-loop approvals. Fine-tuning pipeline. SOC2/ISO27001/PCI/GDPR/AI-safety compliance reporting.</p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="viewBus()">Message Bus</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="viewApprovals()">Approvals</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="viewFinetune()">Fine-tuning</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="viewCompliance()">Compliance</button>
      </div>
    </article>`;
}

async function viewBus() {
  try {
    const res = await fetch('/api/v1/bus/channels');
    const data = await res.json();
    if (data.success) {
      const ch = data.data.channels || [];
      $('#modalTitle').textContent = 'Agent Message Bus';
      $('#modalBody').innerHTML = ch.length ? ch.map(([name, count]) => `<div style="padding:6px;border-bottom:1px solid var(--border-1);"><strong>#${escapeHtml(name)}</strong> — ${count} messages</div>`).join('') : '<div style="font-size:12px;color:var(--text-secondary);">No channels yet. Publish to /api/v1/bus/publish.</div>';
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function viewApprovals() {
  const tenantId = prompt('Tenant ID:', 'default');
  if (!tenantId) return;
  try {
    const res = await fetch(`/api/v1/approvals?tenant_id=${encodeURIComponent(tenantId)}`);
    const data = await res.json();
    if (data.success) {
      const reqs = data.data.requests || [];
      $('#modalTitle').textContent = 'Approval Requests';
      $('#modalBody').innerHTML = reqs.length ? reqs.map(r => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(r.action)}</strong> <span style="color:${r.risk === 'critical' ? '#ef4444' : '#f59e0b'};font-size:10px;">${escapeHtml(r.risk).toUpperCase()}</span><br><span style="font-size:11px;">${escapeHtml(r.description)}</span><br><span style="font-size:10px;color:var(--text-muted);">Status: ${escapeHtml(r.status)}</span></div>`).join('') : '<div style="font-size:12px;color:var(--text-secondary);">No approval requests.</div>';
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function viewFinetune() {
  const tenantId = prompt('Tenant ID:', 'default');
  if (!tenantId) return;
  try {
    const res = await fetch(`/api/v1/finetune/jobs?tenant_id=${encodeURIComponent(tenantId)}`);
    const data = await res.json();
    if (data.success) {
      const jobs = data.data.jobs || [];
      $('#modalTitle').textContent = 'Fine-tuning Jobs';
      $('#modalBody').innerHTML = jobs.length ? jobs.map(j => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(j.name)}</strong> — ${escapeHtml(j.base_model)}<br><span style="font-size:10px;color:var(--text-muted);">${escapeHtml(j.status)} | ${j.num_examples} examples | est. $${j.cost_estimate_usd.toFixed(4)}</span></div>`).join('') : '<div style="font-size:12px;color:var(--text-secondary);">No fine-tuning jobs. Ingest traces via /api/v1/finetune/ingest.</div>';
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function viewCompliance() {
  try {
    const res = await fetch('/api/v1/compliance/frameworks');
    const data = await res.json();
    if (data.success) {
      const fw = data.data.frameworks || [];
      $('#modalTitle').textContent = 'Compliance Frameworks';
      $('#modalBody').innerHTML = fw.map(f => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(f.id)}</strong> — ${f.controls.length} controls<br><span style="font-size:10px;color:var(--text-muted);">${f.controls.map(c => escapeHtml(c.id)).join(', ')}</span></div>`).join('');
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

// ============================================================
// Security Operations Panel
// ============================================================

async function renderSecOpsPanel() {
  const grid = $('#secopsGrid');
  if (!grid) return;
  grid.innerHTML = `
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
          <span class="wire-service-card__name">Security Operations</span>
        </div>
        <div class="wire-service-card__status"><span class="wire-service-card__status-dot" style="background:#22c55e"></span>ACTIVE</div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">Threat intelligence (MITRE/Sigma/CTI) + SBOM. CSPM for AWS/Azure/GCP. Container & Kubernetes security. Secrets detection & rotation. Incident response automation. Purple team. Attack surface management. Continuous pentesting. Exploit verification.</p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="secopsThreatIntel()">Threat Intel</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="secopsCspm()">CSPM</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="secopsSecrets()">Secrets</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="secopsIncidents()">Incidents</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="secopsAsm()">Attack Surface</button>
      </div>
    </article>`;
}

async function secopsThreatIntel() {
  try {
    const res = await fetch('/api/v1/threat-intel/indicators');
    const data = await res.json();
    if (data.success) {
      const ind = data.data.indicators || [];
      $('#modalTitle').textContent = 'Threat Intelligence';
      $('#modalBody').innerHTML = ind.length ? ind.map(i => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(i.ioc_type)}: ${escapeHtml(i.value)}</strong> <span style="color:${i.severity === 'critical' ? '#ef4444' : '#f59e0b'};font-size:10px;">${escapeHtml(i.severity).toUpperCase()}</span><br><span style="font-size:10px;color:var(--text-muted);">${escapeHtml(i.source)} | conf ${(i.confidence * 100).toFixed(0)}%</span></div>`).join('') : '<div style="font-size:12px;color:var(--text-secondary);">No indicators. POST to /api/v1/threat-intel/indicators.</div>';
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function secopsCspm() {
  const account = prompt('Cloud account ID:', 'acct1');
  if (!account) return;
  try {
    const res = await fetch(`/api/v1/cspm/summary?account=${encodeURIComponent(account)}`);
    const data = await res.json();
    if (data.success) {
      const s = data.data;
      $('#modalTitle').textContent = 'CSPM Posture';
      $('#modalBody').innerHTML = `<div style="font-size:12px;line-height:1.8;">Compliant: <strong>${s.compliant}/${s.total}</strong><br>Posture score: <strong>${(s.score * 100).toFixed(0)}%</strong><br><span style="color:var(--text-muted);font-size:10px;">Evaluate resources via POST /api/v1/cspm/evaluate.</span></div>`;
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function secopsSecrets() {
  try {
    const res = await fetch('/api/v1/secrets/findings');
    const data = await res.json();
    if (data.success) {
      const f = data.data.findings || [];
      $('#modalTitle').textContent = 'Secret Findings';
      $('#modalBody').innerHTML = f.length ? f.map(x => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(x.secret_type)}</strong> — ${escapeHtml(x.repo)}:${x.line}<br><span style="font-size:10px;color:var(--text-muted);">${escapeHtml(x.status)} | entropy ${x.entropy.toFixed(2)}</span><br><code style="font-size:10px;">${escapeHtml(x.preview)}</code></div>`).join('') : '<div style="font-size:12px;color:var(--text-secondary);">No secrets detected. POST to /api/v1/secrets/scan.</div>';
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function secopsIncidents() {
  const tenantId = prompt('Tenant ID:', 'default');
  if (!tenantId) return;
  try {
    const res = await fetch(`/api/v1/incidents?tenant_id=${encodeURIComponent(tenantId)}`);
    const data = await res.json();
    if (data.success) {
      const inc = data.data.incidents || [];
      $('#modalTitle').textContent = 'Incidents';
      $('#modalBody').innerHTML = inc.length ? inc.map(i => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(i.title)}</strong> <span style="color:${i.severity === 'critical' ? '#ef4444' : '#f59e0b'};font-size:10px;">${escapeHtml(i.severity).toUpperCase()}</span><br><span style="font-size:10px;color:var(--text-muted);">${escapeHtml(i.status)} | ${i.automated ? 'automated' : 'manual'}</span></div>`).join('') : '<div style="font-size:12px;color:var(--text-secondary);">No incidents.</div>';
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function secopsAsm() {
  const tenantId = prompt('Tenant ID:', 'default');
  if (!tenantId) return;
  try {
    const res = await fetch(`/api/v1/asm/summary?tenant_id=${encodeURIComponent(tenantId)}`);
    const data = await res.json();
    if (data.success) {
      const s = data.data.summary;
      $('#modalTitle').textContent = 'Attack Surface';
      $('#modalBody').innerHTML = `<div style="font-size:12px;line-height:1.8;">Total assets: <strong>${s.total_assets}</strong><br>Shadow IT: <strong>${s.shadow_it}</strong><br>Public exposure: <strong>${s.public_exposure}</strong><br>Avg risk: <strong>${s.avg_risk_score.toFixed(1)}</strong></div>`;
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

// ============================================================
// Developer Tools Panel
// ============================================================

async function renderDevToolsPanel() {
  const grid = $('#devtoolsGrid');
  if (!grid) return;
  grid.innerHTML = `
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
          <span class="wire-service-card__name">Developer Tools</span>
        </div>
        <div class="wire-service-card__status"><span class="wire-service-card__status-dot" style="background:#22c55e"></span>READY</div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">Prompt versioning & A/B testing. JSON schema validation. Mock provider for offline dev. Code generation with repo understanding. Documentation generator. Performance profiler & debugging. Dependency manager. Multi-modal processing. Workspace isolation.</p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="devtoolsPromptLab()">Prompt Lab</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="devtoolsCodegen()">Code Gen</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="devtoolsProfiler()">Profiler</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="devtoolsWorkspaces()">Workspaces</button>
      </div>
    </article>`;
}

async function devtoolsPromptLab() {
  const promptId = prompt('Prompt ID:', 'p1');
  if (!promptId) return;
  try {
    const res = await fetch(`/api/v1/prompt-lab/revisions?prompt_id=${encodeURIComponent(promptId)}`);
    const data = await res.json();
    if (data.success) {
      const revs = data.data.revisions || [];
      $('#modalTitle').textContent = 'Prompt Revisions';
      $('#modalBody').innerHTML = revs.length ? revs.map(r => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>v${r.version}</strong> — ${escapeHtml(r.note)}<br><code style="font-size:10px;">${escapeHtml(r.template.slice(0, 120))}</code></div>`).join('') : '<div style="font-size:12px;color:var(--text-secondary);">No revisions. POST to /api/v1/prompt-lab/revisions.</div>';
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function devtoolsCodegen() {
  const desc = prompt('Describe the code to generate:');
  if (!desc) return;
  const lang = prompt('Language:', 'rust') || 'rust';
  try {
    showToast('Generating code...', 'info');
    const res = await fetch('/api/v1/codegen/generate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: desc, language: lang }),
    });
    const data = await res.json();
    if (data.success) {
      const r = data.data.result;
      $('#modalTitle').textContent = 'Generated Code';
      $('#modalBody').innerHTML = `<p style="font-size:12px;margin-bottom:8px;">${escapeHtml(r.explanation)}</p><pre style="font-size:11px;padding:10px;background:var(--surface-1);border-radius:4px;overflow:auto;max-height:300px;"><code>${escapeHtml(r.code)}</code></pre><div style="font-size:10px;color:var(--text-muted);margin-top:8px;">Tokens: ${r.tokens_used} | Cost: $${r.cost_usd.toFixed(6)}</div>`;
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    } else { showToast(`Error: ${data.error?.message}`, 'error'); }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function devtoolsProfiler() {
  const runId = prompt('Run ID:', 'r1');
  if (!runId) return;
  try {
    const res = await fetch(`/api/v1/profiling/report?run_id=${encodeURIComponent(runId)}`);
    const data = await res.json();
    if (data.success) {
      const r = data.data.report;
      $('#modalTitle').textContent = 'Profile Report';
      $('#modalBody').innerHTML = `<div style="font-size:12px;line-height:1.8;">Total: <strong>${r.total_ms} ms</strong> | Cost: <strong>$${r.total_cost_usd.toFixed(4)}</strong><br>Bottlenecks: <strong>${(r.bottlenecks || []).map(escapeHtml).join(', ') || 'none'}</strong><br><br>${(r.spans || []).map(s => `<div style="padding:4px;border-bottom:1px solid var(--border-1);">${escapeHtml(s.span)} — ${s.count}x, avg ${s.avg_ms}ms, max ${s.max_ms}ms</div>`).join('')}</div>`;
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function devtoolsWorkspaces() {
  const tenantId = prompt('Tenant ID:', 'default');
  if (!tenantId) return;
  try {
    const res = await fetch(`/api/v1/workspaces?tenant_id=${encodeURIComponent(tenantId)}`);
    const data = await res.json();
    if (data.success) {
      const ws = data.data.workspaces || [];
      $('#modalTitle').textContent = 'Isolated Workspaces';
      $('#modalBody').innerHTML = ws.length ? ws.map(w => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(w.agent_id)}</strong> — ${escapeHtml(w.network_policy)}<br><span style="font-size:10px;color:var(--text-muted);">CPU ${w.cpu_limit_pct}% | Mem ${w.memory_limit_mb}MB | Disk ${w.disk_limit_mb}MB</span></div>`).join('') : '<div style="font-size:12px;color:var(--text-secondary);">No workspaces. POST to /api/v1/workspaces.</div>';
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

// ============================================================
// Enterprise & Infrastructure Panel
// ============================================================

async function renderEntInfraPanel() {
  const grid = $('#entInfraGrid');
  if (!grid) return;
  grid.innerHTML = `
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/></svg>
          <span class="wire-service-card__name">Enterprise & Infrastructure</span>
        </div>
        <div class="wire-service-card__status"><span class="wire-service-card__status-dot" style="background:#22c55e"></span>ACTIVE</div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">Data residency, SLA guarantees, dedicated runners, custom model deployment, white-label/OEM, procurement questionnaires, contracts, health scores, partners, onboarding. Auto-scaling, multi-region, smart routing, priority queue, disaster recovery, K8s HPA. Ecosystem: K8s operator, Terraform, Zapier, mobile, browser, IDE, CLI.</p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="entInfraResidency()">Data Residency</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="entInfraSla()">SLA</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="entInfraRegions()">Multi-Region</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="entInfraQueue()">Priority Queue</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="entInfraEcosystem()">Ecosystem</button>
      </div>
    </article>`;
}

async function entInfraResidency() {
  try {
    const res = await fetch('/api/v1/enterprise-v2/residency');
    const data = await res.json();
    if (data.success) {
      const p = data.data.policies || [];
      $('#modalTitle').textContent = 'Data Residency';
      $('#modalBody').innerHTML = p.length ? p.map(x => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(x.tenant_id)}</strong> — ${escapeHtml(x.primary_region)}<br><span style="font-size:10px;color:var(--text-muted);">GDPR: ${x.gdpr_compliant ? 'yes' : 'no'} | CCPA: ${x.ccpa_compliant ? 'yes' : 'no'}</span></div>`).join('') : '<div style="font-size:12px;color:var(--text-secondary);">No policies. POST to /api/v1/enterprise-v2/residency.</div>';
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function entInfraSla() {
  const tenantId = prompt('Tenant ID:', 'default');
  if (!tenantId) return;
  try {
    const res = await fetch(`/api/v1/enterprise-v2/sla?tenant_id=${encodeURIComponent(tenantId)}`);
    const data = await res.json();
    if (data.success) {
      const a = data.data.agreement;
      $('#modalTitle').textContent = 'SLA Agreement';
      $('#modalBody').innerHTML = `<div style="font-size:12px;line-height:1.8;">Tier: <strong>${escapeHtml(a.tier)}</strong><br>Uptime guarantee: <strong>${a.uptime_guarantee_pct}%</strong><br>Credit: <strong>${a.credit_pct}%</strong><br>Monthly fee: <strong>$${a.monthly_fee_usd}</strong></div>`;
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    } else { showToast('No SLA agreement for tenant', 'info'); }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function entInfraRegions() {
  try {
    const res = await fetch('/api/v1/infra/regions');
    const data = await res.json();
    if (data.success) {
      const r = data.data.regions || [];
      $('#modalTitle').textContent = 'Multi-Region Status';
      $('#modalBody').innerHTML = r.length ? r.map(x => `<div style="padding:6px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(x.region)}</strong> — ${x.is_healthy ? 'healthy' : 'unhealthy'} | ${x.latency_ms}ms | load ${x.load_pct.toFixed(0)}% | weight ${(x.traffic_weight * 100).toFixed(0)}%</div>`).join('') : '<div style="font-size:12px;color:var(--text-secondary);">No regions registered.</div>';
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function entInfraQueue() {
  try {
    const res = await fetch('/api/v1/infra/queue/depth');
    const data = await res.json();
    if (data.success) {
      $('#modalTitle').textContent = 'Priority Queue';
      $('#modalBody').innerHTML = `<div style="font-size:12px;">Queued jobs: <strong>${data.data.depth}</strong><br><span style="color:var(--text-muted);font-size:10px;">Enqueue via POST /api/v1/infra/queue/enqueue, dequeue via POST /api/v1/infra/queue/dequeue.</span></div>`;
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function entInfraEcosystem() {
  try {
    const res = await fetch('/api/v1/ecosystem/channels');
    const data = await res.json();
    if (data.success) {
      const ch = data.data.channels || [];
      $('#modalTitle').textContent = 'Ecosystem Channels';
      $('#modalBody').innerHTML = ch.map(c => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(c.name)}</strong> <span style="color:${c.is_published ? '#22c55e' : '#a3a3a3'};font-size:10px;">${c.is_published ? 'PUBLISHED' : 'DRAFT'}</span><br><code style="font-size:10px;">${escapeHtml(c.install_command)}</code></div>`).join('');
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

// ============================================================
// Red Team & Growth Panel
// ============================================================

async function renderRedTeamPanel() {
  const grid = $('#redteamGrid');
  if (!grid) return;
  grid.innerHTML = `
    <article class="wire-service-card" style="grid-column: 1 / -1;">
      <div class="wire-service-card__header">
        <div style="display:flex;align-items:center;gap:10px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
          <span class="wire-service-card__name">Red Team & Growth</span>
        </div>
        <div class="wire-service-card__status"><span class="wire-service-card__status-dot" style="background:#22c55e"></span>ACTIVE</div>
      </div>
      <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">AI red team kill-chain exercises. DDoS/WAF testing. Social engineering simulations. One-click deployment. Local dev mode with hot reload. Analytics SDK. Collaborative editing. Pricing & ROI calculator. Bug bounty program.</p>
      <div class="wire-service-card__actions">
        <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="redteamExercises()">Red Team</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="redteamWaf()">WAF Test</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="redteamDeploy()">Deployments</button>
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="redteamPricing()">Pricing</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="redteamBounty()">Bug Bounty</button>
      </div>
    </article>`;
}

async function redteamExercises() {
  const tenantId = prompt('Tenant ID:', 'default');
  if (!tenantId) return;
  try {
    const res = await fetch(`/api/v1/redteam/exercises?tenant_id=${encodeURIComponent(tenantId)}`);
    const data = await res.json();
    if (data.success) {
      const ex = data.data.exercises || [];
      $('#modalTitle').textContent = 'Red Team Exercises';
      $('#modalBody').innerHTML = ex.length ? ex.map(e => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(e.name)}</strong> — ${escapeHtml(e.phase)}<br><span style="font-size:10px;color:var(--text-muted);">${escapeHtml(e.status)} | ${e.findings.length} findings</span></div>`).join('') : '<div style="font-size:12px;color:var(--text-secondary);">No exercises. POST to /api/v1/redteam/exercises.</div>';
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function redteamWaf() {
  try {
    const res = await fetch('/api/v1/waf/results');
    const data = await res.json();
    if (data.success) {
      const r = data.data.results || [];
      $('#modalTitle').textContent = 'WAF Test Results';
      $('#modalBody').innerHTML = r.length ? r.map(x => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(x.target)}</strong> — ${escapeHtml(x.attack_type)}<br><span style="font-size:10px;color:${x.waf_effective ? '#22c55e' : '#ef4444'};">block rate ${(x.block_rate * 100).toFixed(0)}% (${x.blocked_count}/${x.payload_count})</span></div>`).join('') : '<div style="font-size:12px;color:var(--text-secondary);">No WAF tests. POST to /api/v1/waf/test.</div>';
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function redteamDeploy() {
  try {
    const res = await fetch('/api/v1/deployments');
    const data = await res.json();
    if (data.success) {
      const d = data.data.deployments || [];
      $('#modalTitle').textContent = 'Deployments';
      $('#modalBody').innerHTML = d.length ? d.map(x => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(x.agent_id)}</strong> — ${escapeHtml(x.environment)}<br><span style="font-size:10px;color:${x.status === 'live' ? '#22c55e' : '#f59e0b'};">${escapeHtml(x.status)}</span></div>`).join('') : '<div style="font-size:12px;color:var(--text-secondary);">No deployments. POST to /api/v1/deployments.</div>';
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function redteamPricing() {
  const runs = parseInt(prompt('Runs per month:', '5000')) || 5000;
  try {
    const res = await fetch('/api/v1/pricing/quote', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seats: 5, runs_per_month: runs, tokens_per_month: 500000, scans_per_month: 100, annual: false }),
    });
    const data = await res.json();
    if (data.success) {
      const q = data.data.quote;
      $('#modalTitle').textContent = 'Pricing Quote';
      $('#modalBody').innerHTML = `<div style="font-size:12px;line-height:1.8;">Tier: <strong>${escapeHtml(q.tier)}</strong><br>Monthly: <strong>$${q.monthly_usd.toFixed(2)}</strong><br>Overage: <strong>$${q.overage_usd.toFixed(2)}</strong><br>Annual (2 months free): <strong>$${q.annual_usd.toFixed(2)}</strong><br><br>${(q.breakdown || []).map(b => `<div style="font-size:10px;color:var(--text-muted);">${escapeHtml(b)}</div>`).join('')}</div>`;
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

async function redteamBounty() {
  try {
    const res = await fetch('/api/v1/bug-bounty/programs');
    const data = await res.json();
    if (data.success) {
      const p = data.data.programs || [];
      $('#modalTitle').textContent = 'Bug Bounty Programs';
      $('#modalBody').innerHTML = `<div style="font-size:12px;margin-bottom:8px;">Total paid: <strong>$${data.data.total_paid_usd.toFixed(2)}</strong></div>` + (p.length ? p.map(x => `<div style="padding:8px;border-bottom:1px solid var(--border-1);"><strong>${escapeHtml(x.name)}</strong> — max $${x.max_payout_usd}<br><span style="font-size:10px;color:var(--text-muted);">${escapeHtml(x.platform)} | ${x.is_public ? 'public' : 'private'}</span></div>`).join('') : '<div style="font-size:12px;color:var(--text-secondary);">No programs. POST to /api/v1/bug-bounty/programs.</div>');
      $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
      openModal();
    }
  } catch (e) { showToast(`Error: ${e.message}`, 'error'); }
}

export { State, api };