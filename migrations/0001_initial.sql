-- Wire Desk — initial schema (SQLite, idempotent migration runner)
-- Applied on every startup via the embedded migration runner.
-- All timestamps stored as ISO-8601 UTC TEXT (YYYY-MM-DDTHH:MM:SSZ).
-- Columns use snake_case per repository naming convention.

PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA temp_store = MEMORY;

-- Migration tracking (idempotent: repeated startup never fails).
CREATE TABLE IF NOT EXISTS _migrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
);

-- Tenants (multi-tenant root; every owned record carries tenant_id).
CREATE TABLE IF NOT EXISTS tenants (
    id TEXT PRIMARY KEY,                       -- UUID
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    plan_tier TEXT NOT NULL DEFAULT 'free' CHECK (plan_tier IN ('free','pro','team','enterprise')),
    stripe_customer_id TEXT,
    stripe_subscription_id TEXT,
    monthly_token_quota INTEGER NOT NULL DEFAULT 50000,
    monthly_scan_quota INTEGER NOT NULL DEFAULT 100,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tenants_slug ON tenants(slug);
CREATE INDEX IF NOT EXISTS idx_tenants_plan ON tenants(plan_tier);

-- Users (belong to a tenant; RBAC roles).
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,                       -- UUID
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('owner','admin','analyst','viewer')),
    password_hash TEXT NOT NULL,
    api_key_prefix TEXT NOT NULL DEFAULT 'wd_live',
    api_key_hash TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_tenant ON users(tenant_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users(email) WHERE email IS NOT NULL;

-- Workspaces (isolated per tenant; independent scope allowlists, quotas, config).
CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,                       -- UUID
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    scope_allowlist_json TEXT NOT NULL DEFAULT '[]',
    rate_limit_rps REAL NOT NULL DEFAULT 5.0,
    config_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_workspaces_tenant ON workspaces(tenant_id);

-- Agent runs (multi-agent orchestration records).
CREATE TABLE IF NOT EXISTS agent_runs (
    id TEXT PRIMARY KEY,                       -- UUID
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    goal TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','waiting_approval','completed','failed','cancelled')),
    model_used TEXT,
    iterations INTEGER NOT NULL DEFAULT 0,
    tokens_in INTEGER NOT NULL DEFAULT 0,
    tokens_out INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0.0,
    error_message TEXT,
    trace_json TEXT NOT NULL DEFAULT '[]',
    started_at TEXT,
    completed_at TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_runs_tenant ON agent_runs(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_runs_status ON agent_runs(status, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_runs_workspace ON agent_runs(workspace_id);

-- Agent steps (step-by-step trace within a run).
CREATE TABLE IF NOT EXISTS agent_steps (
    id TEXT PRIMARY KEY,                       -- UUID
    run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
    step_index INTEGER NOT NULL,
    phase TEXT NOT NULL CHECK (phase IN ('plan','tool_call','tool_result','reflection','final')),
    tool_name TEXT,
    input_json TEXT NOT NULL DEFAULT '{}',
    output_json TEXT NOT NULL DEFAULT '{}',
    tokens_used INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_steps_run ON agent_steps(run_id, step_index);

-- Security scans.
CREATE TABLE IF NOT EXISTS security_scans (
    id TEXT PRIMARY KEY,                       -- UUID
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    target TEXT NOT NULL,
    scan_type TEXT NOT NULL CHECK (scan_type IN ('passive_recon','dns_tls_audit','sast_repo','dep_audit','ssrf_check')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','completed','failed','cancelled')),
    findings_count INTEGER NOT NULL DEFAULT 0,
    critical_count INTEGER NOT NULL DEFAULT 0,
    high_count INTEGER NOT NULL DEFAULT 0,
    started_at TEXT,
    completed_at TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_security_scans_tenant ON security_scans(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_security_scans_status ON security_scans(status, created_at);

-- Security findings (deduplicated by fingerprint).
CREATE TABLE IF NOT EXISTS security_findings (
    id TEXT PRIMARY KEY,                       -- UUID
    scan_id TEXT NOT NULL REFERENCES security_scans(id) ON DELETE CASCADE,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL,                 -- SHA-256 of (workspace_id, category, target, title/location)
    category TEXT NOT NULL,
    severity TEXT NOT NULL CHECK (severity IN ('critical','high','medium','low','info')),
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    evidence TEXT NOT NULL DEFAULT '',
    remediation TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','triaged','resolved','false_positive')),
    created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_security_findings_fingerprint ON security_findings(workspace_id, fingerprint);
CREATE INDEX IF NOT EXISTS idx_security_findings_scan ON security_findings(scan_id);
CREATE INDEX IF NOT EXISTS idx_security_findings_severity ON security_findings(tenant_id, severity, created_at);

-- Jobs (durable job queue with leasing).
CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,                       -- UUID
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    job_type TEXT NOT NULL CHECK (job_type IN ('agent_run','security_scan','webhook_delivery','report_export')),
    payload_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','completed','failed','dead_letter')),
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 3,
    lease_expires_at TEXT,
    run_after_at TEXT NOT NULL,
    last_error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_jobs_pending ON jobs(status, run_after_at);
CREATE INDEX IF NOT EXISTS idx_jobs_tenant ON jobs(tenant_id, created_at);

-- Usage events (metering for billing & quotas).
CREATE TABLE IF NOT EXISTS usage_events (
    id TEXT PRIMARY KEY,                       -- UUID
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    metric_type TEXT NOT NULL CHECK (metric_type IN ('ai_tokens','ai_runs','scans','sandbox_sec','api_calls')),
    quantity INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0.0,
    idempotency_key TEXT NOT NULL UNIQUE,
    recorded_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_usage_events_tenant ON usage_events(tenant_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_usage_events_idempotency ON usage_events(idempotency_key);

-- Webhook endpoints (outbound signed deliveries).
CREATE TABLE IF NOT EXISTS webhook_endpoints (
    id TEXT PRIMARY KEY,                       -- UUID
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    secret_hash TEXT NOT NULL,
    events_json TEXT NOT NULL DEFAULT '[]',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_webhook_endpoints_tenant ON webhook_endpoints(tenant_id);

-- Audit logs (immutable, chronological).
CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,                       -- UUID
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    ip_hash TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant ON audit_logs(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action, created_at);

-- Kali Linux tool catalog (from Katoolin3 / tools.json).
CREATE TABLE IF NOT EXISTS kali_tools (
    id TEXT PRIMARY KEY,                       -- UUID
    name TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL,
    command TEXT NOT NULL DEFAULT '',
    description TEXT DEFAULT '',
    installed INTEGER NOT NULL DEFAULT 0,
    installed_at TEXT,
    version TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_kali_tools_category ON kali_tools(category);
CREATE INDEX IF NOT EXISTS idx_kali_tools_installed ON kali_tools(installed);

-- Kali tool install attempts (recorded, never shell-executed from user input).
CREATE TABLE IF NOT EXISTS kali_installs (
    id TEXT PRIMARY KEY,                       -- UUID
    tool_name TEXT NOT NULL,
    command_json TEXT NOT NULL,                -- JSON array of args used for the install
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','failed')),
    output TEXT DEFAULT '',
    exit_code INTEGER,
    started_at TEXT,
    completed_at TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_kali_installs_tool ON kali_installs(tool_name);
CREATE INDEX IF NOT EXISTS idx_kali_installs_status ON kali_installs(status, created_at);

-- OAuth providers (GitHub, Google, etc.)
CREATE TABLE IF NOT EXISTS oauth_providers (
    id TEXT PRIMARY KEY,                       -- 'github', 'google', etc.
    name TEXT NOT NULL,
    client_id TEXT NOT NULL,
    client_secret_hash TEXT NOT NULL,          -- Argon2id hash of client secret
    redirect_uri TEXT NOT NULL,
    auth_url TEXT NOT NULL,
    token_url TEXT NOT NULL,
    user_info_url TEXT NOT NULL,
    scopes_json TEXT NOT NULL DEFAULT '[]',
    is_enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- User OAuth account links
CREATE TABLE IF NOT EXISTS oauth_accounts (
    id TEXT PRIMARY KEY,                       -- UUID
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider_id TEXT NOT NULL REFERENCES oauth_providers(id) ON DELETE CASCADE,
    provider_user_id TEXT NOT NULL,            -- Subject from provider (sub claim)
    email TEXT,
    name TEXT,
    avatar_url TEXT,
    access_token_hash TEXT,                    -- Argon2id hash of access token
    refresh_token_hash TEXT,                   -- Argon2id hash of refresh token
    token_expires_at TEXT,
    scope TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_oauth_accounts_provider_user ON oauth_accounts(provider_id, provider_user_id);
CREATE INDEX IF NOT EXISTS idx_oauth_accounts_user ON oauth_accounts(user_id);

-- OAuth state tokens (for CSRF protection during auth flow)
CREATE TABLE IF NOT EXISTS oauth_states (
    id TEXT PRIMARY KEY,                       -- UUID
    state TEXT NOT NULL UNIQUE,                -- Random state token
    provider_id TEXT NOT NULL,
    redirect_after TEXT,                       -- Where to redirect after auth
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oauth_states_expires ON oauth_states(expires_at);

-- Hermes AI Agent sessions (spec #342).
-- Maps Wire Desk tenant/user/conversation to Hermes session IDs/keys.
CREATE TABLE IF NOT EXISTS hermes_sessions (
    id TEXT PRIMARY KEY,                       -- UUID
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    conversation_id TEXT NOT NULL,             -- User's conversation identifier
    hermes_session_id TEXT NOT NULL,           -- Derived Hermes session ID
    hermes_session_key TEXT NOT NULL,          -- Derived Hermes session key
    title TEXT NOT NULL DEFAULT 'Hermes Session',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_hermes_sessions_tenant_user ON hermes_sessions(tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_hermes_sessions_conversation ON hermes_sessions(conversation_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_hermes_sessions_unique ON hermes_sessions(tenant_id, user_id, conversation_id);

-- Record this migration.
INSERT OR IGNORE INTO _migrations (version, name, applied_at)
VALUES ('0001', 'initial', datetime('now'));

-- ============================================================
-- Orchestration tables (multi-agent DAG workflows)
-- ============================================================

CREATE TABLE IF NOT EXISTS orchestration_workflows (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    nodes_json TEXT NOT NULL DEFAULT '[]',
    edges_json TEXT NOT NULL DEFAULT '[]',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orch_workflows_name ON orchestration_workflows(name);

CREATE TABLE IF NOT EXISTS orchestration_executions (
    id TEXT PRIMARY KEY,
    workflow_id TEXT NOT NULL REFERENCES orchestration_workflows(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending',
    input TEXT NOT NULL DEFAULT '',
    output TEXT NOT NULL DEFAULT '',
    context_json TEXT NOT NULL DEFAULT '{}',
    node_executions_json TEXT NOT NULL DEFAULT '[]',
    total_tokens INTEGER NOT NULL DEFAULT 0,
    total_cost_usd REAL NOT NULL DEFAULT 0.0,
    created_at TEXT NOT NULL,
    completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_orch_executions_workflow ON orchestration_executions(workflow_id, created_at);
CREATE INDEX IF NOT EXISTS idx_orch_executions_status ON orchestration_executions(status, created_at);

CREATE TABLE IF NOT EXISTS agent_memories (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    key TEXT NOT NULL,
    content TEXT NOT NULL,
    embedding_json TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    importance REAL NOT NULL DEFAULT 0.5,
    access_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    last_accessed TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_memories_agent ON agent_memories(agent_id, key);
CREATE INDEX IF NOT EXISTS idx_agent_memories_importance ON agent_memories(agent_id, importance DESC);

-- ============================================================
-- Marketplace tables
-- ============================================================

CREATE TABLE IF NOT EXISTS marketplace_agents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    author_id TEXT NOT NULL,
    author_name TEXT NOT NULL,
    category TEXT NOT NULL,
    tags_json TEXT NOT NULL DEFAULT '[]',
    version TEXT NOT NULL DEFAULT '1.0.0',
    system_prompt TEXT NOT NULL,
    tools_json TEXT NOT NULL DEFAULT '[]',
    model_config_json TEXT NOT NULL DEFAULT '{}',
    price_tiers_json TEXT NOT NULL DEFAULT '[]',
    forked_from TEXT,
    stars INTEGER NOT NULL DEFAULT 0,
    forks INTEGER NOT NULL DEFAULT 0,
    downloads INTEGER NOT NULL DEFAULT 0,
    rating REAL NOT NULL DEFAULT 0.0,
    is_verified INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_marketplace_category ON marketplace_agents(category);
CREATE INDEX IF NOT EXISTS idx_marketplace_author ON marketplace_agents(author_id);
CREATE INDEX IF NOT EXISTS idx_marketplace_stars ON marketplace_agents(stars DESC);

CREATE TABLE IF NOT EXISTS marketplace_purchases (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES marketplace_agents(id) ON DELETE CASCADE,
    buyer_id TEXT NOT NULL,
    tier TEXT NOT NULL,
    amount_usd REAL NOT NULL,
    platform_fee_usd REAL NOT NULL,
    author_earnings_usd REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    expires_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_marketplace_purchases_agent ON marketplace_purchases(agent_id);
CREATE INDEX IF NOT EXISTS idx_marketplace_purchases_buyer ON marketplace_purchases(buyer_id);

-- ============================================================
-- Triage tables
-- ============================================================

CREATE TABLE IF NOT EXISTS triage_findings (
    id TEXT PRIMARY KEY,
    original_id TEXT NOT NULL,
    scanner TEXT NOT NULL,
    target TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    severity TEXT NOT NULL,
    cvss REAL,
    cve TEXT,
    status TEXT NOT NULL DEFAULT 'new',
    confidence REAL NOT NULL DEFAULT 0.5,
    is_false_positive INTEGER NOT NULL DEFAULT 0,
    duplicate_of TEXT,
    ai_reasoning TEXT NOT NULL DEFAULT '',
    remediation TEXT NOT NULL DEFAULT '',
    evidence TEXT NOT NULL DEFAULT '',
    affected_assets_json TEXT NOT NULL DEFAULT '[]',
    business_impact TEXT NOT NULL DEFAULT '',
    triage_notes TEXT NOT NULL DEFAULT '',
    triaged_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_triage_severity ON triage_findings(severity, triaged_at);
CREATE INDEX IF NOT EXISTS idx_triage_status ON triage_findings(status, triaged_at);
CREATE INDEX IF NOT EXISTS idx_triage_target ON triage_findings(target);

-- ============================================================
-- Billing tables
-- ============================================================

CREATE TABLE IF NOT EXISTS subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL UNIQUE,
    tier TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    billing_cycle TEXT NOT NULL DEFAULT 'monthly',
    runs_used INTEGER NOT NULL DEFAULT 0,
    tokens_used INTEGER NOT NULL DEFAULT 0,
    runs_limit INTEGER NOT NULL,
    tokens_limit INTEGER NOT NULL,
    overage_rate_per_1k_runs REAL NOT NULL DEFAULT 5.0,
    overage_rate_per_1m_tokens REAL NOT NULL DEFAULT 2.0,
    current_period_start TEXT NOT NULL,
    current_period_end TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_tier ON subscriptions(tier, status);

CREATE TABLE IF NOT EXISTS token_credits (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    tokens INTEGER NOT NULL,
    amount_paid_usd REAL NOT NULL,
    tokens_remaining INTEGER NOT NULL,
    purchased_at TEXT NOT NULL,
    expires_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_token_credits_user ON token_credits(user_id, tokens_remaining);

CREATE TABLE IF NOT EXISTS usage_records (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    cost_usd REAL NOT NULL DEFAULT 0.0,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    recorded_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_usage_records_user ON usage_records(user_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_usage_records_type ON usage_records(resource_type, recorded_at);

-- ============================================================
-- Enterprise SSO tables
-- ============================================================

CREATE TABLE IF NOT EXISTS sso_providers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    provider_type TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    client_id TEXT,
    client_secret TEXT,
    issuer_url TEXT,
    authorization_endpoint TEXT,
    token_endpoint TEXT,
    userinfo_endpoint TEXT,
    jwks_uri TEXT,
    saml_entity_id TEXT,
    saml_sso_url TEXT,
    saml_certificate TEXT,
    scopes_json TEXT NOT NULL DEFAULT '[]',
    attribute_mapping_json TEXT NOT NULL DEFAULT '{}',
    is_enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sso_providers_tenant ON sso_providers(tenant_id);

CREATE TABLE IF NOT EXISTS sso_sessions (
    id TEXT PRIMARY KEY,
    provider_id TEXT NOT NULL REFERENCES sso_providers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    email TEXT NOT NULL,
    name TEXT,
    groups_json TEXT NOT NULL DEFAULT '[]',
    access_token TEXT,
    refresh_token TEXT,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sso_sessions_user ON sso_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sso_sessions_provider ON sso_sessions(provider_id);

-- ============================================================
-- RBAC tables
-- ============================================================

CREATE TABLE IF NOT EXISTS roles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    permissions_json TEXT NOT NULL DEFAULT '[]',
    is_system INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS role_assignments (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    tenant_id TEXT NOT NULL,
    assigned_by TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_role_assignments_user ON role_assignments(user_id);
CREATE INDEX IF NOT EXISTS idx_role_assignments_tenant ON role_assignments(tenant_id);

-- ============================================================
-- Audit log tables
-- ============================================================

CREATE TABLE IF NOT EXISTS audit_logs_v2 (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    user_id TEXT,
    action TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    ip_hash TEXT,
    severity TEXT NOT NULL DEFAULT 'info',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_v2_tenant ON audit_logs_v2(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_v2_action ON audit_logs_v2(action, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_v2_severity ON audit_logs_v2(severity, created_at);

CREATE TABLE IF NOT EXISTS siem_destinations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    siem_type TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    api_key TEXT,
    is_enabled INTEGER NOT NULL DEFAULT 1
);

-- ============================================================
-- Agent CI/CD tables
-- ============================================================

CREATE TABLE IF NOT EXISTS agent_pipelines (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    stage TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'running',
    results_json TEXT NOT NULL DEFAULT '[]',
    evaluation_json TEXT,
    started_at TEXT NOT NULL,
    completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_agent_pipelines_agent ON agent_pipelines(agent_id, started_at);

-- ============================================================
-- Agent playground tables
-- ============================================================

CREATE TABLE IF NOT EXISTS playground_sessions (
    id TEXT PRIMARY KEY,
    agent_id TEXT,
    system_prompt TEXT NOT NULL,
    messages_json TEXT NOT NULL DEFAULT '[]',
    total_tokens INTEGER NOT NULL DEFAULT 0,
    total_cost_usd REAL NOT NULL DEFAULT 0.0,
    created_at TEXT NOT NULL
);

-- ============================================================
-- Guardrails tables
-- ============================================================

CREATE TABLE IF NOT EXISTS guardrail_policies (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    policy_type TEXT NOT NULL,
    config_json TEXT NOT NULL DEFAULT '{}',
    is_enabled INTEGER NOT NULL DEFAULT 1,
    action TEXT NOT NULL DEFAULT 'block',
    created_at TEXT NOT NULL
);

-- ============================================================
-- Agent memory (vector DB) tables
-- ============================================================

CREATE TABLE IF NOT EXISTS agent_memory (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    session_id TEXT,
    content TEXT NOT NULL,
    embedding_json TEXT NOT NULL DEFAULT '[]',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    importance REAL NOT NULL DEFAULT 0.5,
    access_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    last_accessed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_memory_agent ON agent_memory(agent_id);
CREATE INDEX IF NOT EXISTS idx_agent_memory_tenant ON agent_memory(tenant_id, agent_id);

-- ============================================================
-- Observability tables
-- ============================================================

CREATE TABLE IF NOT EXISTS run_metrics (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    model TEXT NOT NULL,
    tokens_in INTEGER NOT NULL DEFAULT 0,
    tokens_out INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0.0,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    success INTEGER NOT NULL DEFAULT 1,
    error_code TEXT,
    recorded_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_run_metrics_tenant ON run_metrics(tenant_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_run_metrics_agent ON run_metrics(agent_id, recorded_at);

CREATE TABLE IF NOT EXISTS cost_anomalies (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    agent_id TEXT,
    observed_cost_usd REAL NOT NULL,
    baseline_cost_usd REAL NOT NULL,
    deviation_pct REAL NOT NULL,
    severity TEXT NOT NULL DEFAULT 'warning',
    message TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cost_anomalies_tenant ON cost_anomalies(tenant_id, created_at);

-- ============================================================
-- Agent versioning tables
-- ============================================================

CREATE TABLE IF NOT EXISTS agent_versions (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    system_prompt TEXT NOT NULL,
    tools_json TEXT NOT NULL DEFAULT '[]',
    model TEXT,
    config_json TEXT NOT NULL DEFAULT '{}',
    message TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    is_current INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_agent_versions_agent ON agent_versions(agent_id, version);

-- ============================================================
-- Integrations tables
-- ============================================================

CREATE TABLE IF NOT EXISTS integration_connections (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    name TEXT NOT NULL,
    credential TEXT NOT NULL,
    account_ref TEXT,
    scopes_json TEXT NOT NULL DEFAULT '[]',
    is_enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_integration_connections_tenant ON integration_connections(tenant_id, provider);

CREATE TABLE IF NOT EXISTS integration_results (
    id TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL REFERENCES integration_connections(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    action TEXT NOT NULL,
    success INTEGER NOT NULL DEFAULT 1,
    external_id TEXT,
    message TEXT NOT NULL DEFAULT '',
    executed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_integration_results_conn ON integration_results(connection_id, executed_at);

-- ============================================================
-- API gateway tables
-- ============================================================

CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    team_id TEXT NOT NULL,
    name TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    prefix TEXT NOT NULL,
    scopes_json TEXT NOT NULL DEFAULT '[]',
    quota INTEGER NOT NULL DEFAULT 0,
    used INTEGER NOT NULL DEFAULT 0,
    window TEXT NOT NULL DEFAULT 'month',
    is_active INTEGER NOT NULL DEFAULT 1,
    last_used_at TEXT,
    created_at TEXT NOT NULL,
    expires_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_api_keys_tenant ON api_keys(tenant_id, team_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys(key_hash);

-- ============================================================
-- Growth tables
-- ============================================================

CREATE TABLE IF NOT EXISTS referral_codes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    commission_pct REAL NOT NULL DEFAULT 20.0,
    total_referred INTEGER NOT NULL DEFAULT 0,
    total_earned_usd REAL NOT NULL DEFAULT 0.0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS referral_conversions (
    id TEXT PRIMARY KEY,
    referral_code TEXT NOT NULL,
    referred_user_id TEXT NOT NULL,
    plan TEXT NOT NULL,
    mrr_usd REAL NOT NULL DEFAULT 0.0,
    commission_usd REAL NOT NULL DEFAULT 0.0,
    converted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS usage_alerts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    resource TEXT NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    quota INTEGER NOT NULL DEFAULT 0,
    pct REAL NOT NULL DEFAULT 0.0,
    severity TEXT NOT NULL DEFAULT 'info',
    message TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS run_listings (
    id TEXT PRIMARY KEY,
    seller_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    price_per_run_usd REAL NOT NULL,
    total_sales INTEGER NOT NULL DEFAULT 0,
    rating REAL NOT NULL DEFAULT 0.0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS run_purchases (
    id TEXT PRIMARY KEY,
    listing_id TEXT NOT NULL REFERENCES run_listings(id) ON DELETE CASCADE,
    buyer_id TEXT NOT NULL,
    price_usd REAL NOT NULL,
    platform_fee_usd REAL NOT NULL,
    seller_payout_usd REAL NOT NULL,
    purchased_at TEXT NOT NULL
);

-- ============================================================
-- Artifact & cache tables
-- ============================================================

CREATE TABLE IF NOT EXISTS artifacts (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    agent_id TEXT,
    name TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    content_hash TEXT NOT NULL,
    content_base64 TEXT,
    s3_key TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_artifacts_tenant ON artifacts(tenant_id, created_at);

CREATE TABLE IF NOT EXISTS result_cache (
    cache_key TEXT PRIMARY KEY,
    result_json TEXT NOT NULL,
    tokens_saved INTEGER NOT NULL DEFAULT 0,
    cost_saved_usd REAL NOT NULL DEFAULT 0.0,
    hit_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

-- ============================================================
-- Agent message bus tables
-- ============================================================

CREATE TABLE IF NOT EXISTS agent_messages (
    id TEXT PRIMARY KEY,
    from_agent TEXT NOT NULL,
    to_agent TEXT,
    channel TEXT,
    msg_type TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    priority TEXT NOT NULL DEFAULT 'normal',
    correlation_id TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_messages_to ON agent_messages(to_agent, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_messages_channel ON agent_messages(channel, created_at);

CREATE TABLE IF NOT EXISTS agent_subscriptions (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    channel TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_subscriptions_agent ON agent_subscriptions(agent_id);

-- ============================================================
-- Streaming trace tables
-- ============================================================

CREATE TABLE IF NOT EXISTS run_traces (
    run_id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'running',
    started_at TEXT NOT NULL,
    completed_at TEXT,
    total_tokens INTEGER NOT NULL DEFAULT 0,
    total_cost_usd REAL NOT NULL DEFAULT 0.0
);

CREATE TABLE IF NOT EXISTS trace_events (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES run_traces(run_id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    agent_id TEXT,
    content TEXT NOT NULL DEFAULT '',
    tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0.0,
    timestamp TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_trace_events_run ON trace_events(run_id, seq);

-- ============================================================
-- Approval workflow tables
-- ============================================================

CREATE TABLE IF NOT EXISTS approval_requests (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    run_id TEXT,
    action TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    risk TEXT NOT NULL DEFAULT 'high',
    params_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'pending',
    requested_by TEXT NOT NULL DEFAULT '',
    reviewed_by TEXT,
    review_note TEXT,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_approval_requests_tenant ON approval_requests(tenant_id, status);

-- ============================================================
-- Fine-tuning tables
-- ============================================================

CREATE TABLE IF NOT EXISTS finetune_jobs (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    name TEXT NOT NULL,
    base_model TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    num_examples INTEGER NOT NULL DEFAULT 0,
    epochs INTEGER NOT NULL DEFAULT 3,
    learning_rate REAL NOT NULL DEFAULT 0.00002,
    cost_estimate_usd REAL NOT NULL DEFAULT 0.0,
    provider_job_id TEXT,
    fine_tuned_model TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_finetune_jobs_tenant ON finetune_jobs(tenant_id, created_at);

CREATE TABLE IF NOT EXISTS finetune_examples (
    id TEXT PRIMARY KEY,
    tenant_id TEXT,
    messages_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- ============================================================
-- Compliance tables
-- ============================================================

CREATE TABLE IF NOT EXISTS compliance_reports (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    framework TEXT NOT NULL,
    title TEXT NOT NULL,
    overall_status TEXT NOT NULL,
    compliant_controls INTEGER NOT NULL DEFAULT 0,
    total_controls INTEGER NOT NULL DEFAULT 0,
    score REAL NOT NULL DEFAULT 0.0,
    controls_json TEXT NOT NULL DEFAULT '[]',
    generated_at TEXT NOT NULL,
    valid_until TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_compliance_reports_tenant ON compliance_reports(tenant_id, generated_at);

-- ============================================================
-- Threat intelligence & SBOM tables
-- ============================================================

CREATE TABLE IF NOT EXISTS threat_indicators (
    id TEXT PRIMARY KEY,
    ioc_type TEXT NOT NULL,
    value TEXT NOT NULL,
    threat_type TEXT NOT NULL,
    severity TEXT NOT NULL,
    confidence REAL NOT NULL DEFAULT 0.5,
    source TEXT NOT NULL,
    mitre_techniques_json TEXT NOT NULL DEFAULT '[]',
    first_seen TEXT NOT NULL,
    last_seen TEXT NOT NULL,
    tags_json TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX IF NOT EXISTS idx_threat_indicators_value ON threat_indicators(ioc_type, value);
CREATE INDEX IF NOT EXISTS idx_threat_indicators_severity ON threat_indicators(severity);

CREATE TABLE IF NOT EXISTS asset_threat_matches (
    id TEXT PRIMARY KEY,
    indicator_id TEXT NOT NULL,
    asset_id TEXT NOT NULL,
    asset_type TEXT NOT NULL,
    match_reason TEXT NOT NULL DEFAULT '',
    detected_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sboms (
    id TEXT PRIMARY KEY,
    project TEXT NOT NULL,
    total_components INTEGER NOT NULL DEFAULT 0,
    vulnerable_components INTEGER NOT NULL DEFAULT 0,
    components_json TEXT NOT NULL DEFAULT '[]',
    generated_at TEXT NOT NULL,
    format TEXT NOT NULL DEFAULT 'cyclonedx'
);

-- ============================================================
-- Cloud & container security tables
-- ============================================================

CREATE TABLE IF NOT EXISTS cspm_findings (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    account TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT NOT NULL,
    rule_id TEXT NOT NULL,
    title TEXT NOT NULL,
    severity TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    remediation TEXT NOT NULL DEFAULT '',
    is_compliant INTEGER NOT NULL DEFAULT 0,
    detected_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cspm_findings_account ON cspm_findings(account, detected_at);

CREATE TABLE IF NOT EXISTS container_findings (
    id TEXT PRIMARY KEY,
    image TEXT NOT NULL,
    category TEXT NOT NULL,
    rule TEXT NOT NULL,
    severity TEXT NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    remediation TEXT NOT NULL DEFAULT ''
);

-- ============================================================
-- Secrets detection tables
-- ============================================================

CREATE TABLE IF NOT EXISTS secret_findings (
    id TEXT PRIMARY KEY,
    repo TEXT NOT NULL,
    file TEXT NOT NULL,
    line INTEGER NOT NULL DEFAULT 0,
    secret_type TEXT NOT NULL,
    severity TEXT NOT NULL,
    preview TEXT NOT NULL DEFAULT '',
    entropy REAL NOT NULL DEFAULT 0.0,
    is_verified INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'open',
    detected_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_secret_findings_status ON secret_findings(status, detected_at);

CREATE TABLE IF NOT EXISTS secret_rotations (
    id TEXT PRIMARY KEY,
    finding_id TEXT NOT NULL,
    secret_type TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    requested_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    completed_at TEXT
);

-- ============================================================
-- Incident response & purple team tables
-- ============================================================

CREATE TABLE IF NOT EXISTS incidents (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    title TEXT NOT NULL,
    severity TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    description TEXT NOT NULL DEFAULT '',
    affected_assets_json TEXT NOT NULL DEFAULT '[]',
    indicators_json TEXT NOT NULL DEFAULT '[]',
    assigned_to TEXT,
    automated INTEGER NOT NULL DEFAULT 0,
    timeline_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_incidents_tenant ON incidents(tenant_id, status);

CREATE TABLE IF NOT EXISTS purple_findings (
    id TEXT PRIMARY KEY,
    exercise_id TEXT NOT NULL,
    side TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    mitre_technique TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    shared_with TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_purple_findings_exercise ON purple_findings(exercise_id);

-- ============================================================
-- Attack surface & continuous pentest tables
-- ============================================================

CREATE TABLE IF NOT EXISTS external_assets (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    asset_type TEXT NOT NULL,
    value TEXT NOT NULL,
    source TEXT NOT NULL,
    is_known INTEGER NOT NULL DEFAULT 1,
    exposure TEXT NOT NULL DEFAULT 'public',
    risk_score REAL NOT NULL DEFAULT 0.0,
    first_seen TEXT NOT NULL,
    last_seen TEXT NOT NULL,
    tags_json TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX IF NOT EXISTS idx_external_assets_tenant ON external_assets(tenant_id, asset_type);

CREATE TABLE IF NOT EXISTS pentest_runs (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    target_scope_json TEXT NOT NULL DEFAULT '[]',
    phase TEXT NOT NULL DEFAULT 'recon',
    status TEXT NOT NULL DEFAULT 'running',
    findings_count INTEGER NOT NULL DEFAULT 0,
    schedule TEXT NOT NULL DEFAULT '',
    started_at TEXT NOT NULL,
    completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_pentest_runs_tenant ON pentest_runs(tenant_id, started_at);

CREATE TABLE IF NOT EXISTS exploit_verifications (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    cve TEXT NOT NULL,
    target TEXT NOT NULL,
    is_exploitable INTEGER NOT NULL DEFAULT 0,
    confidence REAL NOT NULL DEFAULT 0.0,
    method TEXT NOT NULL DEFAULT '',
    evidence TEXT NOT NULL DEFAULT '',
    verified_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_exploit_verifications_tenant ON exploit_verifications(tenant_id, verified_at);

-- ============================================================
-- Prompt lab tables
-- ============================================================

CREATE TABLE IF NOT EXISTS prompt_revisions (
    id TEXT PRIMARY KEY,
    prompt_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    template TEXT NOT NULL,
    model TEXT,
    params_json TEXT NOT NULL DEFAULT '{}',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_prompt_revisions_prompt ON prompt_revisions(prompt_id, version);

CREATE TABLE IF NOT EXISTS prompt_variants (
    id TEXT PRIMARY KEY,
    experiment_id TEXT NOT NULL,
    revision_id TEXT NOT NULL,
    name TEXT NOT NULL,
    weight REAL NOT NULL DEFAULT 0.5,
    runs INTEGER NOT NULL DEFAULT 0,
    quality_sum REAL NOT NULL DEFAULT 0.0
);

CREATE INDEX IF NOT EXISTS idx_prompt_variants_experiment ON prompt_variants(experiment_id);

-- ============================================================
-- Code generation tables
-- ============================================================

CREATE TABLE IF NOT EXISTS repo_contexts (
    id TEXT PRIMARY KEY,
    repo TEXT NOT NULL,
    files_json TEXT NOT NULL DEFAULT '[]',
    languages_json TEXT NOT NULL DEFAULT '[]',
    architecture_summary TEXT NOT NULL DEFAULT '',
    entry_points_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
);

-- ============================================================
-- Profiling & debugging tables
-- ============================================================

CREATE TABLE IF NOT EXISTS profile_samples (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    span TEXT NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0.0,
    timestamp TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_profile_samples_run ON profile_samples(run_id);

CREATE TABLE IF NOT EXISTS breakpoints (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    location TEXT NOT NULL,
    condition TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    hit_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS debug_snapshots (
    id TEXT PRIMARY KEY,
    breakpoint_id TEXT NOT NULL,
    variables_json TEXT NOT NULL DEFAULT '{}',
    call_stack_json TEXT NOT NULL DEFAULT '[]',
    captured_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_dependencies (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    name TEXT NOT NULL,
    version TEXT NOT NULL,
    ecosystem TEXT NOT NULL,
    "constraint" TEXT NOT NULL DEFAULT ''
);

-- ============================================================
-- Multimodal & workspace tables
-- ============================================================

CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    root_path TEXT NOT NULL,
    cpu_limit_pct INTEGER NOT NULL DEFAULT 50,
    memory_limit_mb INTEGER NOT NULL DEFAULT 512,
    disk_limit_mb INTEGER NOT NULL DEFAULT 1024,
    network_policy TEXT NOT NULL DEFAULT 'deny_all',
    allowed_hosts_json TEXT NOT NULL DEFAULT '[]',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_workspaces_tenant ON workspaces(tenant_id, agent_id);

-- ============================================================
-- Enterprise v2 tables
-- ============================================================

CREATE TABLE IF NOT EXISTS residency_policies (
    tenant_id TEXT PRIMARY KEY,
    primary_region TEXT NOT NULL,
    replica_regions_json TEXT NOT NULL DEFAULT '[]',
    gdpr_compliant INTEGER NOT NULL DEFAULT 0,
    ccpa_compliant INTEGER NOT NULL DEFAULT 0,
    data_localization INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sla_agreements (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    tier TEXT NOT NULL,
    monthly_fee_usd REAL NOT NULL DEFAULT 0.0,
    uptime_guarantee_pct REAL NOT NULL,
    credit_pct REAL NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dedicated_runners (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    name TEXT NOT NULL,
    region TEXT NOT NULL,
    instance_type TEXT NOT NULL,
    agent_slots INTEGER NOT NULL DEFAULT 10,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dedicated_runners_tenant ON dedicated_runners(tenant_id);

CREATE TABLE IF NOT EXISTS custom_models (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    name TEXT NOT NULL,
    base_model TEXT NOT NULL,
    vpc_id TEXT,
    endpoint_url TEXT,
    status TEXT NOT NULL DEFAULT 'deploying',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS white_label_configs (
    partner_id TEXT PRIMARY KEY,
    brand_name TEXT NOT NULL,
    logo_url TEXT,
    primary_color TEXT NOT NULL DEFAULT '#6366f1',
    custom_domain TEXT,
    hide_powered_by INTEGER NOT NULL DEFAULT 0,
    annual_fee_usd REAL NOT NULL DEFAULT 0.0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contracts (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    type TEXT NOT NULL,
    total_value_usd REAL NOT NULL,
    payment_terms TEXT NOT NULL DEFAULT 'net30',
    po_number TEXT,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_contracts_tenant ON contracts(tenant_id);

CREATE TABLE IF NOT EXISTS health_scores (
    tenant_id TEXT PRIMARY KEY,
    usage_score REAL NOT NULL DEFAULT 0,
    engagement_score REAL NOT NULL DEFAULT 0,
    support_score REAL NOT NULL DEFAULT 0,
    overall REAL NOT NULL DEFAULT 0,
    renewal_risk TEXT NOT NULL DEFAULT 'low',
    computed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS partners (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    partner_type TEXT NOT NULL,
    margin_pct REAL NOT NULL DEFAULT 20.0,
    tier TEXT NOT NULL DEFAULT 'silver',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS onboarding_engagements (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    type TEXT NOT NULL,
    fee_usd REAL NOT NULL DEFAULT 0.0,
    status TEXT NOT NULL DEFAULT 'scheduled',
    milestones_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
);

-- ============================================================
-- Infrastructure tables
-- ============================================================

CREATE TABLE IF NOT EXISTS runner_pools (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    current_workers INTEGER NOT NULL DEFAULT 1,
    min_workers INTEGER NOT NULL DEFAULT 1,
    max_workers INTEGER NOT NULL DEFAULT 10,
    queue_depth INTEGER NOT NULL DEFAULT 0,
    target_queue_per_worker INTEGER NOT NULL DEFAULT 5
);

CREATE TABLE IF NOT EXISTS region_status (
    region TEXT PRIMARY KEY,
    is_healthy INTEGER NOT NULL DEFAULT 1,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    load_pct REAL NOT NULL DEFAULT 0.0,
    traffic_weight REAL NOT NULL DEFAULT 0.0
);

CREATE TABLE IF NOT EXISTS queue_jobs (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    priority INTEGER NOT NULL DEFAULT 1,
    payload_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'queued',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_queue_jobs_status ON queue_jobs(status, priority);

CREATE TABLE IF NOT EXISTS backup_snapshots (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    region TEXT NOT NULL,
    is_verified INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS recovery_objectives (
    tenant_id TEXT PRIMARY KEY,
    rpo_minutes INTEGER NOT NULL DEFAULT 60,
    rto_minutes INTEGER NOT NULL DEFAULT 240,
    last_backup_at TEXT NOT NULL,
    cross_region_replication INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS hpa_configs (
    deployment TEXT PRIMARY KEY,
    min_replicas INTEGER NOT NULL DEFAULT 1,
    max_replicas INTEGER NOT NULL DEFAULT 10,
    target_cpu_pct INTEGER NOT NULL DEFAULT 70,
    scale_to_zero INTEGER NOT NULL DEFAULT 0,
    current_replicas INTEGER NOT NULL DEFAULT 1
);

-- ============================================================
-- Ecosystem tables
-- ============================================================

CREATE TABLE IF NOT EXISTS channel_manifests (
    channel TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    version TEXT NOT NULL,
    install_command TEXT NOT NULL,
    config_schema_json TEXT NOT NULL DEFAULT '{}',
    is_published INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

-- ============================================================
-- Red team & attack simulation tables
-- ============================================================

CREATE TABLE IF NOT EXISTS redteam_exercises (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    name TEXT NOT NULL,
    scope_json TEXT NOT NULL DEFAULT '[]',
    phase TEXT NOT NULL DEFAULT 'recon',
    status TEXT NOT NULL DEFAULT 'running',
    findings_json TEXT NOT NULL DEFAULT '[]',
    mitre_techniques_json TEXT NOT NULL DEFAULT '[]',
    started_at TEXT NOT NULL,
    completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_redteam_exercises_tenant ON redteam_exercises(tenant_id);

CREATE TABLE IF NOT EXISTS waf_test_results (
    id TEXT PRIMARY KEY,
    target TEXT NOT NULL,
    attack_type TEXT NOT NULL,
    payload_count INTEGER NOT NULL DEFAULT 0,
    blocked_count INTEGER NOT NULL DEFAULT 0,
    bypass_count INTEGER NOT NULL DEFAULT 0,
    block_rate REAL NOT NULL DEFAULT 0.0,
    waf_effective INTEGER NOT NULL DEFAULT 0,
    tested_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS phishing_campaigns (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    name TEXT NOT NULL,
    template TEXT NOT NULL DEFAULT '',
    target_count INTEGER NOT NULL DEFAULT 0,
    sent_count INTEGER NOT NULL DEFAULT 0,
    click_count INTEGER NOT NULL DEFAULT 0,
    credential_count INTEGER NOT NULL DEFAULT 0,
    click_rate REAL NOT NULL DEFAULT 0.0,
    status TEXT NOT NULL DEFAULT 'draft',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_phishing_campaigns_tenant ON phishing_campaigns(tenant_id);

-- ============================================================
-- Dev mode tables
-- ============================================================

CREATE TABLE IF NOT EXISTS deployments (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    template_id TEXT,
    environment TEXT NOT NULL DEFAULT 'dev',
    status TEXT NOT NULL DEFAULT 'deploying',
    endpoint_url TEXT,
    deployed_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dev_sessions (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    hot_reload INTEGER NOT NULL DEFAULT 1,
    mock_provider INTEGER NOT NULL DEFAULT 0,
    watch_paths_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'running',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS analytics_events (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    properties_json TEXT NOT NULL DEFAULT '{}',
    tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0.0,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    timestamp TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_analytics_events_agent ON analytics_events(agent_id, timestamp);

CREATE TABLE IF NOT EXISTS editor_sessions (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    participants_json TEXT NOT NULL DEFAULT '[]',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS edit_operations (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES editor_sessions(id) ON DELETE CASCADE,
    author TEXT NOT NULL,
    op_type TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    content TEXT NOT NULL DEFAULT '',
    timestamp TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_edit_operations_session ON edit_operations(session_id);

-- ============================================================
-- Bug bounty tables
-- ============================================================

CREATE TABLE IF NOT EXISTS bounty_programs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    is_public INTEGER NOT NULL DEFAULT 1,
    scope_json TEXT NOT NULL DEFAULT '[]',
    max_payout_usd REAL NOT NULL DEFAULT 0.0,
    platform TEXT NOT NULL DEFAULT 'hackerone',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bounty_submissions (
    id TEXT PRIMARY KEY,
    program_id TEXT NOT NULL REFERENCES bounty_programs(id) ON DELETE CASCADE,
    researcher TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    severity TEXT NOT NULL DEFAULT 'low',
    status TEXT NOT NULL DEFAULT 'new',
    payout_usd REAL NOT NULL DEFAULT 0.0,
    cve TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bounty_submissions_program ON bounty_submissions(program_id, status);

-- Repo catalog & clone harness: 250+ embedded open-source repositories
-- re-coded as native wire-desk features. State tracks the clone lifecycle.
CREATE TABLE IF NOT EXISTS repo_catalog (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    category TEXT NOT NULL,
    lang TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    feature_module TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'catalogued',
    local_path TEXT,
    error TEXT,
    cloned_at TEXT,
    scaffolded_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_repo_catalog_category ON repo_catalog(category, state);
CREATE INDEX IF NOT EXISTS idx_repo_catalog_state ON repo_catalog(state);
