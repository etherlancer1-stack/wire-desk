//! REST API route definitions (specs #201-207, #175-179).
//! Consistent API envelope (spec #194), request ID propagation (spec #196).

use crate::auth::{Auth, OAuthProviderConfig};
use crate::error::{ErrorCode, WireError, WireResult};
use crate::hermes_routes::hermes_router as hermes_routes_router;
use crate::middleware::AppState;
use crate::models::{
    utc_now, ApiEnvelope, NewTenant, NewUser, OAuthAccount, OAuthProvider, OAuthState, User,
};
use axum::{
    extract::{Extension, Path, Query, State},
    response::{IntoResponse, Json, Redirect},
    routing::{delete, get, patch, post, put},
    Router,
};
use chrono::{Duration, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use tower_http::services::ServeDir;
use urlencoding;

pub fn router(state: Arc<AppState>) -> Router {
    // Resolve the static web root: explicit env override -> ./web -> compile-time fallback.
    let web_dir = std::env::var("WIREDESK_WEB_DIR")
        .ok()
        .map(PathBuf::from)
        .filter(|p| p.exists())
        .or_else(|| {
            let local = PathBuf::from("./web");
            if local.exists() {
                Some(local)
            } else {
                None
            }
        })
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../web"));

    Router::new()
        // Public health / status (no auth).
        .route("/healthz", get(healthz))
        .route("/readyz", get(readyz))
        .route("/api/v1/status", get(status))
        .route("/api/v1/openapi.json", get(openapi_spec))
        // Frontend config endpoint (public, no auth)
        .route("/api/v1/config/public", get(public_config))
        // Auth routes (spec #201).
        .route("/api/v1/auth/register", post(auth_register))
        .route("/api/v1/auth/login", post(auth_login))
        .route("/api/v1/auth/me", get(auth_me))
        // OAuth routes (GitHub, Google).
        .route("/api/v1/auth/oauth/providers", get(list_oauth_providers))
        .route("/api/v1/auth/oauth/start/:provider", get(oauth_start))
        .route("/api/v1/auth/callback/:provider", get(oauth_callback))
        // Google PKCE token exchange (for frontend-initiated PKCE flow).
        .route("/api/v1/auth/google/token", post(google_token_exchange))
        .route("/api/v1/auth/google/refresh", post(google_token_refresh))
        // API key routes (spec #202).
        .route("/api/v1/keys", post(create_api_key).get(list_api_keys))
        .route("/api/v1/keys/:id", delete(delete_api_key))
        // Workspace routes (spec #203).
        // Workspace routes (spec #203) — real DB-backed handlers registered below.
        .route(
            "/api/v1/workspaces/:id/scope",
            patch(update_workspace_scope),
        )
        // Agent routes (spec #204).
        .route(
            "/api/v1/agents/runs",
            post(create_agent_run).get(list_agent_runs),
        )
        .route("/api/v1/agents/runs/:id", get(get_agent_run))
        .route("/api/v1/agents/runs/:id/cancel", post(cancel_agent_run))
        .route("/api/v1/agents/runs/:id/stream", get(stream_agent_run))
        // Security scan routes (spec #205).
        .route("/api/v1/scans", post(create_scan).get(list_scans))
        .route("/api/v1/scans/:id", get(get_scan))
        .route("/api/v1/scans/:id/findings", get(list_findings))
        .route("/api/v1/findings/:id", patch(update_finding))
        .route("/api/v1/scans/:id/report", get(get_scan_report))
        // Billing & usage routes (spec #206).
        .route("/api/v1/billing/plans", get(billing_plans))
        .route("/api/v1/billing/checkout", post(billing_checkout))
        .route("/api/v1/billing/portal", post(billing_portal))
        .route("/api/v1/webhooks/stripe", post(stripe_webhook))
        // Webhook & admin routes (spec #207).
        .route("/api/v1/webhooks", post(create_webhook).get(list_webhooks))
        .route("/api/v1/audit-logs", get(list_audit_logs))
        .route("/api/v1/admin/overview", get(admin_overview))
        .route("/api/v1/export", get(export_tenant))
        // Public security grader (spec #179).
        .route(
            "/api/v1/public/security-grade",
            post(public_security_grader),
        )
        // LLM models by provider (for service health checks)
        .route("/api/v1/llm/models", get(llm_models_by_provider))
        // Kali / offensive tool routes (spec #161).
        .route("/api/v1/kali/sync", post(kali_sync))
        .route("/api/v1/kali/install", post(kali_install))
        .route("/api/v1/kali/tools", get(kali_tools))
        .route("/api/v1/changelog", get(changelog))
        // ARTEX proxy routes (proxies to ARTEX backend on :8787).
        .route("/api/v1/artex/skills", get(artex_skills))
        .route("/api/v1/artex/status", get(artex_status))
        .route("/api/v1/artex/intercept", get(artex_intercept))
        .route("/api/v1/artex/traffic", get(artex_traffic))
        .route("/api/v1/artex/skills/load", post(artex_load_skill))
        .route("/api/v1/artex/run-skill", post(artex_run_skill))
        // Full ARTEX API proxy (all endpoints)
        .route("/api/v1/artex/health", get(artex_health))
        .route("/api/v1/artex/ready", get(artex_ready))
        .route("/api/v1/artex/stats", get(artex_stats))
        .route("/api/v1/artex/logs", get(artex_logs))
        .route("/api/v1/artex/logs/history", get(artex_logs_history))
        .route("/api/v1/artex/logs/stream", get(artex_logs_stream))
        .route(
            "/api/v1/artex/tasks",
            get(artex_list_tasks).post(artex_create_task),
        )
        .route("/api/v1/artex/tasks/:id", get(artex_get_task))
        .route("/api/v1/artex/tasks/:id/outcome", get(artex_task_outcome))
        .route("/api/v1/artex/tasks/:id/lessons", get(artex_task_lessons))
        .route(
            "/api/v1/artex/tasks/:id/lessons/extract",
            post(artex_extract_lessons),
        )
        .route(
            "/api/v1/artex/tasks/:id/intercept-rules",
            get(artex_list_intercept_rules).post(artex_create_intercept_rule),
        )
        .route(
            "/api/v1/artex/tasks/{id}/intercept-rules/:rid",
            put(artex_update_intercept_rule).delete(artex_delete_intercept_rule),
        )
        .route(
            "/api/v1/artex/tasks/{id}/intercept-rules/:rid/toggle",
            post(artex_toggle_intercept_rule),
        )
        .route(
            "/api/v1/artex/tasks/:id/target-pins",
            get(artex_list_target_pins),
        )
        .route(
            "/api/v1/artex/tasks/{id}/target-pins/:pid/revoke",
            post(artex_revoke_target_pin),
        )
        .route(
            "/api/v1/artex/tasks/:id/credentials",
            get(artex_list_credentials).post(artex_add_credential),
        )
        .route(
            "/api/v1/artex/tasks/{id}/credentials/:cid",
            delete(artex_delete_credential),
        )
        .route("/api/v1/artex/tasks/:id/archive", post(artex_archive_task))
        .route("/api/v1/artex/tasks/:id/coverage", get(artex_task_coverage))
        .route(
            "/api/v1/artex/tasks/:id/coverage-graph",
            get(artex_task_coverage_graph),
        )
        .route(
            "/api/v1/artex/tasks/:id/asset-refs",
            get(artex_task_asset_refs),
        )
        .route(
            "/api/v1/artex/tasks/:id/assets",
            post(artex_attach_assets).delete(artex_detach_asset),
        )
        .route(
            "/api/v1/artex/tasks/:id/intent-assets",
            get(artex_task_intent_assets),
        )
        .route(
            "/api/v1/artex/tasks/:id/scope",
            get(artex_task_scope_list).post(artex_task_scope_add),
        )
        .route(
            "/api/v1/artex/tasks/{id}/scope/:sid",
            delete(artex_task_scope_delete),
        )
        .route(
            "/api/v1/artex/tasks/:id/goals",
            get(artex_list_goals).post(artex_add_goal),
        )
        .route(
            "/api/v1/artex/tasks/{id}/goals/:gid",
            patch(artex_edit_goal).delete(artex_delete_goal),
        )
        .route(
            "/api/v1/artex/tasks/:id/constraints",
            get(artex_list_constraints).post(artex_add_constraint),
        )
        .route(
            "/api/v1/artex/tasks/{id}/constraints/:cid",
            patch(artex_edit_constraint).delete(artex_delete_constraint),
        )
        .route("/api/v1/artex/tasks/:id/control", post(artex_control_task))
        .route(
            "/api/v1/artex/tasks/:id/retarget",
            post(artex_retarget_task),
        )
        .route("/api/v1/artex/tasks/:id/extend", post(artex_extend_task))
        .route("/api/v1/artex/tasks/:id/llm", put(artex_update_task_llm))
        .route(
            "/api/v1/artex/tasks/:id/llm/resolution",
            get(artex_task_llm_resolution),
        )
        .route(
            "/api/v1/artex/tasks/{id}/intents/:iid/control",
            post(artex_control_intent),
        )
        .route(
            "/api/v1/artex/tasks/{id}/intents/:iid/messages",
            post(artex_send_worker_message),
        )
        .route(
            "/api/v1/artex/tasks/{id}/intents/:iid/rerun",
            post(artex_rerun_intent),
        )
        .route(
            "/api/v1/artex/tasks/:id/intents/rerun-blocked",
            post(artex_rerun_blocked),
        )
        .route(
            "/api/v1/artex/task-categories",
            get(artex_list_categories).post(artex_create_category),
        )
        .route(
            "/api/v1/artex/task-categories/:id",
            patch(artex_rename_category).delete(artex_delete_category),
        )
        .route(
            "/api/v1/artex/task-templates",
            get(artex_list_templates).post(artex_create_template),
        )
        .route(
            "/api/v1/artex/task-templates/:id",
            patch(artex_update_template).delete(artex_delete_template),
        )
        .route(
            "/api/v1/artex/tasks/category/batch",
            post(artex_batch_update_category),
        )
        .route(
            "/api/v1/artex/tasks/control/batch",
            post(artex_batch_control),
        )
        .route("/api/v1/artex/task-archives", get(artex_list_archives))
        .route(
            "/api/v1/artex/task-archives/:id",
            get(artex_get_archive).delete(artex_delete_archive),
        )
        .route(
            "/api/v1/artex/task-archives/:id/restore",
            post(artex_restore_archive),
        )
        .route("/api/v1/artex/active", post(artex_set_active))
        .route("/api/v1/artex/llm", get(artex_get_llm).post(artex_set_llm))
        .route("/api/v1/artex/llm/test", post(artex_test_llm))
        .route(
            "/api/v1/artex/assets",
            get(artex_list_assets)
                .post(artex_insert_assets)
                .delete(artex_delete_assets),
        )
        .route("/api/v1/artex/assets/counts", get(artex_asset_counts))
        .route(
            "/api/v1/artex/companies",
            get(artex_list_companies).post(artex_create_company),
        )
        .route("/api/v1/artex/workspace/list", get(artex_ws_list))
        .route("/api/v1/artex/workspace/read", get(artex_ws_read))
        .route("/api/v1/artex/workspace/write", post(artex_ws_write))
        .route("/api/v1/artex/workspace/mkdir", post(artex_ws_mkdir))
        .route("/api/v1/artex/workspace/delete", delete(artex_ws_delete))
        .route("/api/v1/artex/workspace/download", get(artex_ws_download))
        .route("/api/v1/artex/workspace/upload", post(artex_ws_upload))
        .route("/api/v1/artex/auth/status", get(artex_auth_status))
        .route("/api/v1/artex/auth/init", post(artex_auth_init))
        .route("/api/v1/artex/auth/login", post(artex_auth_login))
        .route(
            "/api/v1/artex/auth/change-password",
            post(artex_auth_change_password),
        )
        .route(
            "/api/v1/artex/side-questions/:requestID/events",
            get(artex_side_events),
        )
        .route(
            "/api/v1/artex/side-questions/:requestID/cancel",
            post(artex_cancel_side_request),
        )
        // Finding traffic endpoints
        .route(
            "/api/v1/artex/findings/:id/traffic",
            get(artex_finding_traffic).post(artex_bind_finding_traffic),
        )
        .route(
            "/api/v1/artex/findings/{id}/traffic/:binding_id",
            patch(artex_edit_finding_traffic).delete(artex_edit_finding_traffic),
        )
        .route(
            "/api/v1/artex/findings/:id/traffic/order",
            put(artex_edit_finding_traffic),
        )
        .route(
            "/api/v1/artex/findings/{id}/traffic/:binding_id/body",
            get(artex_finding_traffic_body),
        )
        // Embedded Repositories routes
        .route(
            "/api/v1/repos/embedded",
            get(list_embedded_repos).post(add_embedded_repo),
        )
        .route("/api/v1/repos/embedded/:name", delete(remove_embedded_repo))
        // Tor Network routes
        .route("/api/v1/tor/status", get(tor_status))
        .route("/api/v1/tor/circuit/new", post(tor_new_circuit))
        .route("/api/v1/tor/circuit/current", get(tor_current_circuit))
        .route(
            "/api/v1/tor/hidden-service/create",
            post(tor_create_hidden_service),
        )
        .route(
            "/api/v1/tor/hidden-service/list",
            get(tor_list_hidden_services),
        )
        .route("/api/v1/tor/proxy/test", get(tor_test_proxy))
        .route("/api/v1/tor/config", get(tor_get_config))
        // Hermes AI Agent routes (spec #342).
        .merge(hermes_routes_router(state.clone()))
        // Multi-agent orchestration routes
        .route(
            "/api/v1/orchestration/workflows",
            get(list_workflows).post(create_workflow),
        )
        .route("/api/v1/orchestration/workflows/:id", get(get_workflow))
        .route(
            "/api/v1/orchestration/executions",
            get(list_executions).post(start_execution),
        )
        .route("/api/v1/orchestration/executions/:id", get(get_execution))
        .route(
            "/api/v1/orchestration/executions/:id/approve/:node_id",
            post(approve_node),
        )
        .route(
            "/api/v1/orchestration/memory/:agent_id",
            get(get_memory).post(store_memory),
        )
        // Agent marketplace routes
        .route(
            "/api/v1/marketplace/agents",
            get(list_marketplace_agents).post(publish_agent),
        )
        .route("/api/v1/marketplace/agents/:id", get(get_marketplace_agent))
        .route("/api/v1/marketplace/agents/:id/fork", post(fork_agent))
        .route(
            "/api/v1/marketplace/agents/:id/purchase",
            post(purchase_agent),
        )
        .route("/api/v1/marketplace/search", get(search_marketplace))
        .route("/api/v1/marketplace/stats", get(marketplace_stats))
        // Vulnerability triage routes
        .route(
            "/api/v1/triage/findings",
            get(list_triaged_findings).post(triage_findings),
        )
        .route("/api/v1/triage/findings/:id", get(get_triaged_finding))
        .route("/api/v1/triage/findings/:id/accept", post(accept_finding))
        .route("/api/v1/triage/findings/:id/resolve", post(resolve_finding))
        .route("/api/v1/triage/summary", get(triage_summary))
        // Billing routes
        .route(
            "/api/v1/billing/subscription",
            get(get_subscription).post(create_subscription),
        )
        .route("/api/v1/billing/quota", get(check_quota))
        .route(
            "/api/v1/billing/credits",
            get(list_credits).post(purchase_credits),
        )
        .route("/api/v1/billing/usage", get(list_usage))
        .route("/api/v1/billing/summary", get(billing_summary))
        // Enterprise SSO routes
        .route(
            "/api/v1/enterprise/sso/providers",
            get(list_sso_providers).post(register_sso_provider),
        )
        .route(
            "/api/v1/enterprise/sso/providers/:id",
            get(get_sso_provider).delete(remove_sso_provider),
        )
        .route(
            "/api/v1/enterprise/sso/auth-url/:id",
            get(build_sso_auth_url),
        )
        // RBAC routes
        .route(
            "/api/v1/enterprise/rbac/roles",
            get(list_roles).post(create_role),
        )
        .route("/api/v1/enterprise/rbac/assign", post(assign_role))
        .route(
            "/api/v1/enterprise/rbac/permissions/:user_id",
            get(get_user_permissions),
        )
        // Audit log routes
        .route("/api/v1/enterprise/audit/logs", get(query_audit_logs))
        .route(
            "/api/v1/enterprise/audit/siem",
            get(list_siem_destinations).post(add_siem_destination),
        )
        // Agent CI/CD routes
        .route(
            "/api/v1/agent-dev/pipelines",
            get(list_pipelines).post(create_pipeline),
        )
        .route("/api/v1/agent-dev/pipelines/:id", get(get_pipeline))
        .route("/api/v1/agent-dev/test", post(run_agent_tests))
        .route("/api/v1/agent-dev/evaluate", post(evaluate_agent))
        // Agent playground routes
        .route(
            "/api/v1/agent-dev/playground/sessions",
            get(list_playground_sessions).post(create_playground_session),
        )
        .route(
            "/api/v1/agent-dev/playground/:id/chat",
            post(playground_chat),
        )
        // Agent templates routes
        .route("/api/v1/agent-dev/templates", get(list_templates))
        .route("/api/v1/agent-dev/templates/search", get(search_templates))
        // Cost optimizer routes
        .route("/api/v1/agent-dev/cost/tiers", get(list_cost_tiers))
        .route("/api/v1/agent-dev/cost/select", get(select_cost_model))
        // Guardrails routes
        .route("/api/v1/guardrails/check", post(check_guardrails))
        .route(
            "/api/v1/guardrails/policies",
            get(list_guardrail_policies).post(add_guardrail_policy),
        )
        // Memory (vector DB) routes
        .route("/api/v1/memory/store", post(memory_store))
        .route("/api/v1/memory/search", post(memory_search))
        .route("/api/v1/memory/list", get(memory_list))
        .route("/api/v1/memory/:id", get(memory_get).delete(memory_delete))
        .route("/api/v1/memory/usage", get(memory_usage))
        // Observability routes
        .route("/api/v1/observability/summary", get(observability_summary))
        .route("/api/v1/observability/record", post(observability_record))
        .route(
            "/api/v1/observability/anomalies",
            get(observability_anomalies),
        )
        .route("/api/v1/observability/export", get(observability_export))
        // Agent versioning routes
        .route("/api/v1/versioning/commit", post(version_commit))
        .route("/api/v1/versioning/list", get(version_list))
        .route("/api/v1/versioning/current", get(version_current))
        .route("/api/v1/versioning/rollback", post(version_rollback))
        .route("/api/v1/versioning/diff", get(version_diff))
        // Integrations routes
        .route(
            "/api/v1/integrations",
            get(integrations_list).post(integrations_connect),
        )
        .route(
            "/api/v1/integrations/:id",
            get(integrations_get).delete(integrations_disconnect),
        )
        .route(
            "/api/v1/integrations/:id/execute",
            post(integrations_execute),
        )
        .route("/api/v1/integrations/results", get(integrations_results))
        // API gateway routes
        .route(
            "/api/v1/gateway/keys",
            get(gateway_list_keys).post(gateway_issue_key),
        )
        .route("/api/v1/gateway/keys/:id", delete(gateway_revoke_key))
        .route("/api/v1/gateway/keys/:id/reset", post(gateway_reset_key))
        // Growth routes
        .route("/api/v1/growth/referral/code", post(referral_create_code))
        .route("/api/v1/growth/referral/stats", get(referral_stats))
        .route("/api/v1/growth/referral/convert", post(referral_convert))
        .route("/api/v1/growth/usage-alerts", get(usage_alerts_list))
        .route(
            "/api/v1/growth/usage-alerts/evaluate",
            post(usage_alerts_evaluate),
        )
        .route(
            "/api/v1/growth/run-marketplace/listings",
            get(run_marketplace_listings).post(run_marketplace_create),
        )
        .route(
            "/api/v1/growth/run-marketplace/purchase",
            post(run_marketplace_purchase),
        )
        .route("/api/v1/growth/prepay/quote", get(prepay_quote))
        // Artifact & cache routes
        .route("/api/v1/artifacts", get(artifacts_list).post(artifacts_put))
        .route(
            "/api/v1/artifacts/:id",
            get(artifacts_get).delete(artifacts_delete),
        )
        .route("/api/v1/cache/stats", get(cache_stats))
        // Agent message bus routes
        .route("/api/v1/bus/publish", post(bus_publish))
        .route("/api/v1/bus/inbox/:agent_id", get(bus_inbox))
        .route("/api/v1/bus/channels", get(bus_channels))
        .route("/api/v1/bus/channel/:channel", get(bus_channel_messages))
        .route("/api/v1/bus/subscribe", post(bus_subscribe))
        .route(
            "/api/v1/bus/subscriptions/:agent_id",
            get(bus_subscriptions),
        )
        // Streaming trace routes
        .route("/api/v1/streaming/start", post(streaming_start))
        .route("/api/v1/streaming/:run_id/push", post(streaming_push))
        .route("/api/v1/streaming/:run_id", get(streaming_get))
        .route("/api/v1/streaming", get(streaming_list))
        // Approval workflow routes
        .route(
            "/api/v1/approvals",
            get(approvals_list).post(approvals_request),
        )
        .route("/api/v1/approvals/pending", get(approvals_pending))
        .route(
            "/api/v1/approvals/:id",
            get(approvals_get).post(approvals_resolve),
        )
        // Fine-tuning routes
        .route(
            "/api/v1/finetune/jobs",
            get(finetune_list).post(finetune_create),
        )
        .route("/api/v1/finetune/jobs/:id", get(finetune_get))
        .route("/api/v1/finetune/ingest", post(finetune_ingest))
        .route("/api/v1/finetune/export", get(finetune_export))
        // Compliance routes
        .route(
            "/api/v1/compliance/reports",
            get(compliance_list).post(compliance_generate),
        )
        .route("/api/v1/compliance/reports/:id", get(compliance_get))
        .route("/api/v1/compliance/frameworks", get(compliance_frameworks))
        // Threat intelligence & SBOM routes
        .route(
            "/api/v1/threat-intel/indicators",
            get(threat_list).post(threat_ingest),
        )
        .route("/api/v1/threat-intel/match", post(threat_match))
        .route("/api/v1/threat-intel/matches", get(threat_matches))
        .route("/api/v1/sbom", get(sbom_list).post(sbom_generate))
        .route("/api/v1/sbom/:id", get(sbom_get))
        // Cloud & container security routes
        .route("/api/v1/cspm/evaluate", post(cspm_evaluate))
        .route("/api/v1/cspm/findings", get(cspm_findings))
        .route("/api/v1/cspm/summary", get(cspm_summary))
        .route("/api/v1/container/scan-image", post(container_scan_image))
        .route("/api/v1/container/scan-k8s", post(container_scan_k8s))
        // Secrets detection routes
        .route("/api/v1/secrets/scan", post(secrets_scan))
        .route("/api/v1/secrets/findings", get(secrets_findings))
        .route("/api/v1/secrets/rotate", post(secrets_rotate))
        .route("/api/v1/secrets/rotations", get(secrets_rotations))
        // Incident response & purple team routes
        .route(
            "/api/v1/incidents",
            get(incidents_list).post(incidents_create),
        )
        .route("/api/v1/incidents/:id", get(incidents_get))
        .route(
            "/api/v1/incidents/:id/transition",
            post(incidents_transition),
        )
        .route(
            "/api/v1/incidents/:id/auto-contain",
            post(incidents_auto_contain),
        )
        .route("/api/v1/purple-team/share", post(purple_share))
        .route("/api/v1/purple-team/findings", get(purple_list))
        .route("/api/v1/purple-team/ack/:id", post(purple_ack))
        // Attack surface & continuous pentest routes
        .route("/api/v1/asm/assets", get(asm_list).post(asm_upsert))
        .route("/api/v1/asm/summary", get(asm_summary))
        .route(
            "/api/v1/pentest/runs",
            get(pentest_list).post(pentest_start),
        )
        .route("/api/v1/pentest/runs/:id", get(pentest_get))
        .route("/api/v1/pentest/runs/:id/advance", post(pentest_advance))
        .route("/api/v1/exploit/verify", post(exploit_verify))
        .route("/api/v1/exploit/verifications", get(exploit_list))
        // Prompt lab routes
        .route(
            "/api/v1/prompt-lab/revisions",
            get(prompt_revisions).post(prompt_commit),
        )
        .route("/api/v1/prompt-lab/experiment", post(prompt_experiment))
        .route("/api/v1/prompt-lab/pick", get(prompt_pick))
        .route("/api/v1/prompt-lab/quality", post(prompt_quality))
        .route("/api/v1/prompt-lab/results", get(prompt_results))
        .route("/api/v1/prompt-lab/validate", post(prompt_validate))
        .route("/api/v1/prompt-lab/mock", post(prompt_mock))
        // Code generation routes
        .route("/api/v1/codegen/index", post(codegen_index))
        .route("/api/v1/codegen/generate", post(codegen_generate))
        .route("/api/v1/codegen/docs", post(codegen_docs))
        .route("/api/v1/codegen/contexts", get(codegen_contexts))
        // Profiling & debugging routes
        .route("/api/v1/profiling/record", post(profiling_record))
        .route("/api/v1/profiling/report", get(profiling_report))
        .route(
            "/api/v1/debug/breakpoints",
            get(debug_breakpoints).post(debug_set_breakpoint),
        )
        .route("/api/v1/debug/capture", post(debug_capture))
        .route("/api/v1/debug/snapshots", get(debug_snapshots))
        .route("/api/v1/deps/manifest", post(deps_set_manifest))
        .route("/api/v1/deps/resolve", get(deps_resolve))
        // Multimodal & workspace routes
        .route("/api/v1/multimodal/process", post(multimodal_process))
        .route(
            "/api/v1/workspaces",
            get(workspaces_list).post(workspaces_create),
        )
        .route(
            "/api/v1/workspaces/:id",
            get(workspaces_get).delete(workspaces_destroy),
        )
        .route(
            "/api/v1/workspaces/:id/allow-host",
            post(workspaces_allow_host),
        )
        .route(
            "/api/v1/workspaces/:id/host-allowed",
            get(workspaces_host_allowed),
        )
        // Enterprise v2 routes
        .route(
            "/api/v1/enterprise-v2/residency",
            get(residency_list).post(residency_set),
        )
        .route("/api/v1/enterprise-v2/sla", get(sla_get).post(sla_create))
        .route(
            "/api/v1/enterprise-v2/dedicated",
            get(dedicated_list).post(dedicated_provision),
        )
        .route(
            "/api/v1/enterprise-v2/custom-models",
            get(custom_models_list).post(custom_model_deploy),
        )
        .route(
            "/api/v1/enterprise-v2/white-label",
            get(white_label_get).post(white_label_configure),
        )
        .route("/api/v1/enterprise-v2/procurement", get(procurement_list))
        .route(
            "/api/v1/enterprise-v2/contracts",
            get(contracts_list).post(contract_create),
        )
        .route(
            "/api/v1/enterprise-v2/contracts/:id/activate",
            post(contract_activate),
        )
        .route(
            "/api/v1/enterprise-v2/health",
            get(health_get).post(health_compute),
        )
        .route(
            "/api/v1/enterprise-v2/partners",
            get(partners_list).post(partner_enroll),
        )
        .route(
            "/api/v1/enterprise-v2/onboarding",
            get(onboarding_list).post(onboarding_schedule),
        )
        // Infrastructure routes
        .route(
            "/api/v1/infra/autoscale/pools",
            get(pools_list).post(pool_register),
        )
        .route("/api/v1/infra/autoscale/scale", post(pool_scale))
        .route(
            "/api/v1/infra/regions",
            get(regions_list).post(region_register),
        )
        .route("/api/v1/infra/regions/update", post(region_update))
        .route("/api/v1/infra/regions/rebalance", post(regions_rebalance))
        .route("/api/v1/infra/router/route", get(router_route))
        .route("/api/v1/infra/queue/enqueue", post(queue_enqueue))
        .route("/api/v1/infra/queue/dequeue", post(queue_dequeue))
        .route("/api/v1/infra/queue/depth", get(queue_depth))
        .route(
            "/api/v1/infra/dr/snapshots",
            get(dr_snapshots).post(dr_snapshot),
        )
        .route("/api/v1/infra/dr/objectives", post(dr_objectives))
        .route("/api/v1/infra/hpa", get(hpa_list).post(hpa_register))
        .route("/api/v1/infra/hpa/compute", post(hpa_compute))
        // Ecosystem routes
        .route("/api/v1/ecosystem/channels", get(ecosystem_list))
        .route("/api/v1/ecosystem/channels/:channel", get(ecosystem_get))
        .route(
            "/api/v1/ecosystem/channels/:channel/publish",
            post(ecosystem_publish),
        )
        .route(
            "/api/v1/ecosystem/terraform-snippet",
            get(ecosystem_terraform),
        )
        // Repo catalog & harness routes
        .route("/api/v1/repos/catalog", get(repo_catalog_list))
        .route("/api/v1/repos/catalog/stats", get(repo_catalog_stats))
        .route("/api/v1/repos/catalog/:id", get(repo_catalog_get))
        .route("/api/v1/repos/catalog/:id/enqueue", post(repo_enqueue))
        .route("/api/v1/repos/catalog/:id/clone", post(repo_clone))
        .route("/api/v1/repos/catalog/:id/scaffold", post(repo_scaffold))
        .route("/api/v1/repos/clone-all", get(repo_clone_all))
        // Red team & attack simulation routes
        .route(
            "/api/v1/redteam/exercises",
            get(redteam_list).post(redteam_start),
        )
        .route("/api/v1/redteam/exercises/:id", get(redteam_get))
        .route(
            "/api/v1/redteam/exercises/:id/advance",
            post(redteam_advance),
        )
        .route("/api/v1/waf/test", post(waf_test))
        .route("/api/v1/waf/results", get(waf_results))
        .route(
            "/api/v1/social/campaigns",
            get(social_list).post(social_create),
        )
        .route("/api/v1/social/campaigns/:id/record", post(social_record))
        // Dev mode routes
        .route(
            "/api/v1/deployments",
            get(deployments_list).post(deployment_deploy),
        )
        .route("/api/v1/deployments/:id/live", post(deployment_live))
        .route("/api/v1/dev/sessions", get(dev_sessions).post(dev_start))
        .route("/api/v1/dev/sessions/:id/stop", post(dev_stop))
        .route("/api/v1/analytics/track", post(analytics_track))
        .route("/api/v1/analytics/summary", get(analytics_summary))
        .route("/api/v1/collab/sessions", post(collab_open))
        .route("/api/v1/collab/sessions/:id/join", post(collab_join))
        .route("/api/v1/collab/sessions/:id/apply", post(collab_apply))
        .route("/api/v1/collab/sessions/:id", get(collab_get))
        // Pricing & bug bounty routes
        .route("/api/v1/pricing/quote", post(pricing_quote))
        .route("/api/v1/pricing/tiers", get(pricing_tiers))
        .route("/api/v1/pricing/roi", post(pricing_roi))
        .route(
            "/api/v1/bug-bounty/programs",
            get(bounty_programs).post(bounty_create_program),
        )
        .route(
            "/api/v1/bug-bounty/submissions",
            get(bounty_submissions).post(bounty_submit),
        )
        .route(
            "/api/v1/bug-bounty/submissions/:id/triage",
            post(bounty_triage),
        )
        .route("/api/v1/bug-bounty/submissions/:id/pay", post(bounty_pay))
        // Static file serving for frontend (must be last for catch-all)
        .nest_service(
            "/",
            ServeDir::new(web_dir).append_index_html_on_directories(true),
        )
        .with_state(state)
}

// ----- Request/Response DTOs -----

#[derive(Debug, Deserialize)]
pub struct RegisterReq {
    pub email: String,
    pub password: String,
    pub tenant_name: Option<String>,
    pub tenant_slug: Option<String>,
}
#[derive(Debug, Deserialize)]
pub struct LoginReq {
    pub email: String,
    pub password: String,
}

// OAuth DTOs
#[derive(Debug, Serialize)]
pub struct OAuthProviderInfo {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Deserialize)]
pub struct OAuthCallbackQuery {
    pub code: Option<String>,
    pub state: Option<String>,
    pub error: Option<String>,
    pub error_description: Option<String>,
}

/* ---------------------------------------------------------------- */
/* Handlers                                                         */
/* ---------------------------------------------------------------- */

async fn healthz() -> impl IntoResponse {
    Json(ApiEnvelope::ok(
        serde_json::json!({ "ok": true }),
        crate::models::new_id(),
    ))
}

async fn readyz() -> impl IntoResponse {
    Json(ApiEnvelope::ok(
        serde_json::json!({ "ready": true }),
        crate::models::new_id(),
    ))
}

async fn status() -> impl IntoResponse {
    Json(ApiEnvelope::ok(
        serde_json::json!({ "status": "operational", "utc": utc_now() }),
        crate::models::new_id(),
    ))
}

async fn openapi_spec() -> impl IntoResponse {
    Json(
        serde_json::json!({ "openapi": "3.1.0", "info": { "title": "Wire Desk API", "version": "0.1.0" } }),
    )
}

/// Public configuration endpoint for frontend.
/// Returns only non-sensitive configuration needed by the UI.
async fn public_config(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let config = &state.config;
    let mut oauth_providers = Vec::new();

    if config.github_client_id.is_some() {
        oauth_providers.push("github");
    }
    if config.google_client_id.is_some() {
        oauth_providers.push("google");
    }
    if config.gitlab_client_id.is_some() {
        oauth_providers.push("gitlab");
    }
    if config.microsoft_client_id.is_some() {
        oauth_providers.push("microsoft");
    }
    if config.slack_client_id.is_some() {
        oauth_providers.push("slack");
    }
    if config.discord_client_id.is_some() {
        oauth_providers.push("discord");
    }

    let json = json!({
        "env": config.env,
        "version": env!("CARGO_PKG_VERSION"),
        "apiBase": "/api/v1",
        "wsBase": "/ws",
        "hmsBridgeUrl": config.hermes_bridge_url,
        "artexAddr": config.artex_addr,
        "oauthProviders": oauth_providers,
        "googleClientId": config.google_client_id,
        "githubClientId": config.github_client_id,
        "gitlabClientId": config.gitlab_client_id,
        "microsoftClientId": config.microsoft_client_id,
        "slackClientId": config.slack_client_id,
        "discordClientId": config.discord_client_id,
        "features": {
            "hermesBridge": config.feature_hermes_bridge,
            "artexProxy": config.feature_artex_proxy,
            "kaliTools": config.feature_kali_tools,
            "aiCostTracking": config.feature_ai_cost_tracking,
            "securityScanners": config.feature_security_scanners,
            "publicRoutes": config.feature_public_routes,
            "billingEnforcement": config.feature_billing_enforcement,
        },
        "models": {
            "fast": config.model_fast,
            "strong": config.model_strong,
            "coding": config.model_coding,
            "reasoning": config.model_reasoning,
        },
        "llmProviders": {
            "openrouter": config.openrouter_api_key.is_some(),
            "nvidia_nim": config.nvidia_nim_api_key.is_some(),
            "gemini": config.gemini_api_key.is_some(),
            "vertex_ai": config.vertex_ai_project_id.is_some(),
            "deepseek": config.deepseek_api_key.is_some(),
            "anthropic": config.anthropic_api_key.is_some(),
            "openai": config.openai_api_key.is_some(),
            "xai": config.xai_api_key.is_some(),
            "zai": config.zai_api_key.is_some(),
            "local": true,
            "custom": config.custom_api_url.is_some(),
        },
        "securityTools": {
            "shodan": config.shodan_api_key.is_some(),
            "censys": config.censys_api_id.is_some(),
            "fofa": config.fofa_email.is_some(),
            "zoomeye": config.zoomeye_api_key.is_some(),
            "binaryedge": config.binaryedge_api_key.is_some(),
            "securitytrails": config.securitytrails_api_key.is_some(),
            "virustotal": config.virustotal_api_key.is_some(),
            "hybrid_analysis": config.hybrid_analysis_api_key.is_some(),
            "urlscan": config.urlscan_api_key.is_some(),
            "otx": config.otx_api_key.is_some(),
            "abuseipdb": config.abuseipdb_api_key.is_some(),
            "greynoise": config.greynoise_api_key.is_some(),
        },
        "browsing": {
            "browserless": config.browserless_url.is_some(),
            "firecrawl": config.firecrawl_api_key.is_some(),
        },
        "notifications": {
            "slack": config.slack_webhook_url.is_some(),
            "discord": config.discord_webhook_url.is_some(),
            "teams": config.teams_webhook_url.is_some(),
            "pagerduty": config.pagerduty_integration_key.is_some(),
            "opsgenie": config.opsgenie_api_key.is_some(),
        },
        "devTools": {
            "github": config.github_token.is_some(),
            "gitlab": config.gitlab_token.is_some(),
            "docker": config.docker_username.is_some(),
        },
        "sandbox": {
            "e2b": config.e2b_api_key.is_some(),
        },
        "stripe": config.stripe_publishable_key.is_some(),
    });

    Json(ApiEnvelope::ok(json, crate::models::new_id())).into_response()
}

async fn auth_register(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<RegisterReq>,
) -> impl IntoResponse {
    let email = payload.email.trim().to_lowercase();
    let password = payload.password.clone();
    if email.is_empty() || !email.contains('@') || password.len() < 8 {
        return Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: ErrorCode::ValidationError,
                message: "a valid email and a password of >= 8 chars are required".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response();
    }
    let hash = match crate::auth::Auth::hash_password(&password) {
        Ok(h) => h,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::InternalError,
                    message: e.to_string(),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response()
        }
    };
    let tenant_name = payload
        .tenant_name
        .clone()
        .unwrap_or_else(|| format!("{}'s workspace", email));
    let tenant_slug = payload
        .tenant_slug
        .clone()
        .unwrap_or_else(|| format!("t-{}", &uuid::Uuid::new_v4().to_string()[..8]));
    let db_path = state.db_path.clone();
    let email_for_db = email.clone();
    let created =
        tokio::task::spawn_blocking(move || -> WireResult<(String, String, String, String)> {
            let repo = crate::repository::Repository::new(&db_path);
            if repo.get_user_by_email(&email_for_db)?.is_some() {
                return Err(WireError::Validation("email already registered".into()));
            }
            let tenant = repo.create_tenant(&NewTenant {
                name: tenant_name,
                slug: tenant_slug,
                plan_tier: Some("free".into()),
            })?;
            let user = repo.create_user_with_tenant(
                &tenant.id,
                &NewUser {
                    email: email_for_db,
                    password: String::new(),
                    role: Some("owner".into()),
                },
                &hash,
            )?;
            Ok((user.id, user.tenant_id, user.email, user.role))
        })
        .await;

    match created {
        Ok(Ok((uid, tid, email, role))) => {
            let token = match state.auth.issue_token(&uid, &tid, &email, &role) {
                Ok(t) => t,
                Err(e) => {
                    return Json(ApiEnvelope::<serde_json::Value>::err(
                        crate::error::ApiErrorBody {
                            code: ErrorCode::InternalError,
                            message: e.to_string(),
                            details: None,
                        },
                        crate::models::new_id(),
                    ))
                    .into_response()
                }
            };
            Json(ApiEnvelope::ok(
                json!({ "token": token, "user_id": uid, "tenant_id": tid, "role": role }),
                crate::models::new_id(),
            ))
            .into_response()
        }
        Ok(Err(e)) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: ErrorCode::InternalError,
                message: format!("registration task failed: {}", e),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn auth_login(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<LoginReq>,
) -> impl IntoResponse {
    let email = payload.email.trim().to_lowercase();
    let password = payload.password.clone();
    let db_path = state.db_path.clone();
    let verified = tokio::task::spawn_blocking(
        move || -> WireResult<Option<(String, String, String, String)>> {
            let repo = crate::repository::Repository::new(&db_path);
            let user = match repo.get_user_by_email(&email)? {
                Some(u) => u,
                None => return Ok(None),
            };
            if !user.is_active {
                return Ok(None);
            }
            if !crate::auth::Auth::verify_password(&password, &user.password_hash)? {
                return Ok(None);
            }
            Ok(Some((user.id, user.tenant_id, user.email, user.role)))
        },
    )
    .await;

    match verified {
        Ok(Ok(Some((uid, tid, email, role)))) => {
            let token = match state.auth.issue_token(&uid, &tid, &email, &role) {
                Ok(t) => t,
                Err(e) => {
                    return Json(ApiEnvelope::<serde_json::Value>::err(
                        crate::error::ApiErrorBody {
                            code: ErrorCode::InternalError,
                            message: e.to_string(),
                            details: None,
                        },
                        crate::models::new_id(),
                    ))
                    .into_response()
                }
            };
            Json(ApiEnvelope::ok(
                json!({ "token": token, "user_id": uid, "tenant_id": tid, "role": role }),
                crate::models::new_id(),
            ))
            .into_response()
        }
        _ => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: ErrorCode::Unauthorized,
                message: "invalid credentials".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn auth_me() -> impl IntoResponse {
    Json(ApiEnvelope::ok(
        serde_json::json!({ "user": "placeholder" }),
        crate::models::new_id(),
    ))
}

/// List available OAuth providers.
async fn list_oauth_providers(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let conn = match state.db_pool.get() {
        Ok(c) => c,
        Err(_) => {
            return Json(ApiEnvelope::<Vec<OAuthProviderInfo>>::ok(
                vec![],
                crate::models::new_id(),
            ))
            .into_response()
        }
    };
    let providers = tokio::task::spawn_blocking(move || -> WireResult<Vec<OAuthProviderInfo>> {
        let mut stmt =
            conn.prepare("SELECT id, name FROM oauth_providers WHERE is_enabled = 1 ORDER BY id")?;
        let rows = stmt.query_map([], |row| {
            Ok(OAuthProviderInfo {
                id: row.get(0)?,
                name: row.get(1)?,
            })
        })?;
        let mut result = Vec::new();
        for row in rows {
            result.push(row?);
        }
        Ok(result)
    })
    .await
    .unwrap_or_else(|_| Ok(vec![]));

    match providers {
        Ok(list) => Json(ApiEnvelope::ok(list, crate::models::new_id())).into_response(),
        Err(_e) => Json(ApiEnvelope::<Vec<OAuthProviderInfo>>::ok(
            vec![],
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

/// Initiate OAuth flow for a provider.
async fn oauth_start(
    State(state): State<Arc<AppState>>,
    Path(provider_id): Path<String>,
    Query(params): Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    // Get provider config from database
    let conn = match state.db_pool.get() {
        Ok(c) => c,
        Err(_) => {
            return Json(ApiEnvelope::<()>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::InternalError,
                    message: "DB pool error".into(),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response()
        }
    };
    let provider_id_for_db = provider_id.clone();
    let provider = tokio::task::spawn_blocking(move || -> WireResult<Option<OAuthProvider>> {
        let mut stmt = conn.prepare(
            "SELECT id, name, client_id, client_secret_hash, redirect_uri, auth_url, token_url, user_info_url, scopes_json FROM oauth_providers WHERE id = ? AND is_enabled = 1",
        )?;
        let mut rows = stmt.query_map([&provider_id_for_db], |row| {
            Ok(OAuthProvider {
                id: row.get(0)?,
                name: row.get(1)?,
                client_id: row.get(2)?,
                client_secret_hash: row.get(3)?,
                redirect_uri: row.get(4)?,
                auth_url: row.get(5)?,
                token_url: row.get(6)?,
                user_info_url: row.get(7)?,
                scopes_json: row.get(8)?,
                is_enabled: true,
                created_at: String::new(),
                updated_at: String::new(),
            })
        })?;
        Ok(rows.next().transpose()?)
    })
    .await
    .unwrap_or_else(|_| Ok(None));

    let provider = match provider {
        Ok(Some(p)) => p,
        Ok(None) => {
            return Json(ApiEnvelope::<()>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::NotFound,
                    message: "OAuth provider not found".into(),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response();
        }
        Err(e) => {
            return Json(ApiEnvelope::<()>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::InternalError,
                    message: format!("DB error: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response();
        }
    };

    // Get client secret from cached startup config (never read from env at request time).
    let client_secret = match state
        .oauth_client_secrets
        .get(&provider_id.to_lowercase())
        .cloned()
    {
        Some(s) => s,
        None => {
            return Json(ApiEnvelope::<()>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::InternalError,
                    message: "OAuth provider not configured (secret not loaded at startup)".into(),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response();
        }
    };

    // Generate state token for CSRF protection
    let state_token = crate::auth::generate_oauth_state();
    let redirect_after = params
        .get("redirect_after")
        .cloned()
        .unwrap_or_else(|| "/".to_string());

    // Store state in database with expiry
    let conn = match state.db_pool.get() {
        Ok(c) => c,
        Err(_) => {
            return Json(ApiEnvelope::<()>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::InternalError,
                    message: "DB pool error".into(),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response()
        }
    };
    let state_id = crate::models::new_id();
    let expires_at = (Utc::now() + Duration::minutes(10))
        .format("%Y-%m-%dT%H:%M:%SZ")
        .to_string();
    let state_token_for_store = state_token.clone();
    let provider_id_for_store = provider_id.clone();
    let redirect_after_for_store = redirect_after.clone();

    let store_result = tokio::task::spawn_blocking(move || -> WireResult<()> {
        conn.execute(
            "INSERT INTO oauth_states (id, state, provider_id, redirect_after, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            rusqlite::params![state_id, state_token_for_store, provider_id_for_store, redirect_after_for_store, expires_at, utc_now()],
        )?;
        Ok(())
    })
    .await;

    if store_result.is_err() {
        return Json(ApiEnvelope::<()>::err(
            crate::error::ApiErrorBody {
                code: ErrorCode::InternalError,
                message: "Failed to store OAuth state".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response();
    }

    // Build OAuth config with client secret
    let scopes: Vec<String> = serde_json::from_str(&provider.scopes_json).unwrap_or_default();
    let oauth_config = OAuthProviderConfig {
        id: provider.id.clone(),
        name: provider.name.clone(),
        client_id: provider.client_id.clone(),
        client_secret,
        redirect_uri: provider.redirect_uri.clone(),
        auth_url: provider.auth_url.clone(),
        token_url: provider.token_url.clone(),
        user_info_url: provider.user_info_url.clone(),
        scopes,
    };

    // Redirect to provider's authorization URL
    let auth_url = oauth_config.auth_url(&state_token);
    Redirect::to(&auth_url).into_response()
}

/// Handle OAuth callback from provider.
async fn oauth_callback(
    State(state): State<Arc<AppState>>,
    Path(provider_id): Path<String>,
    Query(params): Query<OAuthCallbackQuery>,
) -> impl IntoResponse {
    // Check for OAuth error
    if let Some(error) = params.error {
        let msg = params.error_description.unwrap_or_else(|| error.clone());
        return Redirect::to(&format!("/?oauth_error={}", urlencoding::encode(&msg)))
            .into_response();
    }

    let code = match params.code {
        Some(c) => c,
        None => return Redirect::to("/?oauth_error=missing_code").into_response(),
    };

    let state_token = match params.state {
        Some(s) => s,
        None => return Redirect::to("/?oauth_error=missing_state").into_response(),
    };

    // Verify and consume state token
    let conn = match state.db_pool.get() {
        Ok(c) => c,
        Err(_) => return Redirect::to("/?oauth_error=db_pool_error").into_response(),
    };
    let state_token_for_query = state_token.clone();
    let provider_id_for_query = provider_id.clone();
    let state_record = tokio::task::spawn_blocking(move || -> WireResult<Option<OAuthState>> {
        let mut stmt = conn.prepare(
            "SELECT id, state, provider_id, redirect_after, expires_at, created_at FROM oauth_states WHERE state = ? AND provider_id = ?",
        )?;
        let mut rows = stmt.query_map(rusqlite::params![&state_token_for_query, &provider_id_for_query], |row| {
            Ok(OAuthState {
                id: row.get(0)?,
                state: row.get(1)?,
                provider_id: row.get(2)?,
                redirect_after: row.get(3)?,
                expires_at: row.get(4)?,
                created_at: row.get(5)?,
            })
        })?;
        Ok(rows.next().transpose()?)
    })
    .await
    .unwrap_or_else(|_| Ok(None));

    let state_record = match state_record {
        Ok(Some(s)) => s,
        Ok(None) => return Redirect::to("/?oauth_error=invalid_state").into_response(),
        Err(_) => return Redirect::to("/?oauth_error=db_error").into_response(),
    };

    // Check expiry
    let expires_at = chrono::DateTime::parse_from_rfc3339(&state_record.expires_at)
        .map(|dt| dt.with_timezone(&Utc))
        .unwrap_or_else(|_| Utc::now());
    if expires_at < Utc::now() {
        return Redirect::to("/?oauth_error=expired_state").into_response();
    }

    // Delete used state token
    let conn2 = match state.db_pool.get() {
        Ok(c) => c,
        Err(_) => return Redirect::to("/?oauth_error=db_pool_error").into_response(),
    };
    let _ = tokio::task::spawn_blocking(move || -> WireResult<()> {
        conn2.execute(
            "DELETE FROM oauth_states WHERE id = ?",
            rusqlite::params![state_record.id],
        )?;
        Ok(())
    })
    .await;

    // Get provider config
    let conn3 = match state.db_pool.get() {
        Ok(c) => c,
        Err(_) => return Redirect::to("/?oauth_error=db_pool_error").into_response(),
    };
    let provider_id_for_provider = provider_id.clone();
    let provider = tokio::task::spawn_blocking(move || -> WireResult<Option<OAuthProvider>> {
        let mut stmt = conn3.prepare(
            "SELECT id, name, client_id, client_secret_hash, redirect_uri, auth_url, token_url, user_info_url, scopes_json FROM oauth_providers WHERE id = ? AND is_enabled = 1",
        )?;
        let mut rows = stmt.query_map([&provider_id_for_provider], |row| {
            Ok(OAuthProvider {
                id: row.get(0)?,
                name: row.get(1)?,
                client_id: row.get(2)?,
                client_secret_hash: row.get(3)?,
                redirect_uri: row.get(4)?,
                auth_url: row.get(5)?,
                token_url: row.get(6)?,
                user_info_url: row.get(7)?,
                scopes_json: row.get(8)?,
                is_enabled: true,
                created_at: String::new(),
                updated_at: String::new(),
            })
        })?;
        Ok(rows.next().transpose()?)
    })
    .await
    .unwrap_or_else(|_| Ok(None));

    let provider = match provider {
        Ok(Some(p)) => p,
        _ => return Redirect::to("/?oauth_error=provider_not_found").into_response(),
    };

    // Get client secret from cached startup config (never read from env at request time).
    let client_secret = match state.oauth_client_secrets.get(&provider_id.to_lowercase()) {
        Some(s) => s.clone(),
        None => return Redirect::to("/?oauth_error=provider_not_configured").into_response(),
    };

    // Build OAuth config
    let scopes: Vec<String> = serde_json::from_str(&provider.scopes_json).unwrap_or_default();
    let oauth_config = OAuthProviderConfig {
        id: provider.id.clone(),
        name: provider.name.clone(),
        client_id: provider.client_id.clone(),
        client_secret,
        redirect_uri: provider.redirect_uri.clone(),
        auth_url: provider.auth_url.clone(),
        token_url: provider.token_url.clone(),
        user_info_url: provider.user_info_url.clone(),
        scopes,
    };

    // Exchange code for token
    let token_response = match oauth_config.exchange_code(&code).await {
        Ok(t) => t,
        Err(e) => {
            return Redirect::to(&format!(
                "/?oauth_error={}",
                urlencoding::encode(&e.to_string())
            ))
            .into_response()
        }
    };

    // Fetch user info
    let user_info = match oauth_config
        .fetch_user_info(&token_response.access_token)
        .await
    {
        Ok(u) => u,
        Err(e) => {
            return Redirect::to(&format!(
                "/?oauth_error={}",
                urlencoding::encode(&e.to_string())
            ))
            .into_response()
        }
    };

    // Check if OAuth account already exists
    let conn4 = match state.db_pool.get() {
        Ok(c) => c,
        Err(_) => return Redirect::to("/?oauth_error=db_pool_error").into_response(),
    };
    let provider_id_for_account = provider_id.clone();
    let user_info_id_for_account = user_info.id.clone();
    let existing_account = tokio::task::spawn_blocking(move || -> WireResult<Option<OAuthAccount>> {
        let mut stmt = conn4.prepare(
            "SELECT id, user_id, provider_id, provider_user_id, email, name, avatar_url, access_token_hash, refresh_token_hash, token_expires_at, scope, created_at, updated_at FROM oauth_accounts WHERE provider_id = ? AND provider_user_id = ?",
        )?;
        let mut rows = stmt.query_map(rusqlite::params![&provider_id_for_account, &user_info_id_for_account], |row| {
            Ok(OAuthAccount {
                id: row.get(0)?,
                user_id: row.get(1)?,
                provider_id: row.get(2)?,
                provider_user_id: row.get(3)?,
                email: row.get(4)?,
                name: row.get(5)?,
                avatar_url: row.get(6)?,
                access_token_hash: row.get(7)?,
                refresh_token_hash: row.get(8)?,
                token_expires_at: row.get(9)?,
                scope: row.get(10)?,
                created_at: row.get(11)?,
                updated_at: row.get(12)?,
            })
        })?;
        Ok(rows.next().transpose()?)
    })
    .await
    .unwrap_or_else(|_| Ok(None));

    let (user_id, _is_new_user) = match existing_account {
        Ok(Some(account)) => (account.user_id, false),
        _ => {
            // Create or find user by email
            let email = user_info
                .email
                .clone()
                .unwrap_or_else(|| format!("{}@oauth.local", user_info.id));
            let conn5 = match state.db_pool.get() {
                Ok(c) => c,
                Err(_) => return Redirect::to("/?oauth_error=db_pool_error").into_response(),
            };
            let email_for_user = email.clone();
            let user = tokio::task::spawn_blocking(move || -> WireResult<Option<User>> {
                let mut stmt = conn5.prepare("SELECT id, tenant_id, email, role, password_hash, api_key_prefix, api_key_hash, is_active, created_at FROM users WHERE email = ?")?;
                let mut rows = stmt.query_map([&email_for_user], |row| {
                    Ok(User {
                        id: row.get(0)?,
                        tenant_id: row.get(1)?,
                        email: row.get(2)?,
                        role: row.get(3)?,
                        password_hash: row.get(4)?,
                        api_key_prefix: row.get(5)?,
                        api_key_hash: row.get(6)?,
                        is_active: row.get(7)?,
                        created_at: row.get(8)?,
                    })
                })?;
                Ok(rows.next().transpose()?)
            })
            .await
            .unwrap_or_else(|_| Ok(None));

            match user {
                Ok(Some(u)) => (u.id, false),
                _ => {
                    // Create new user with a placeholder password (OAuth-only user)
                    let new_user_id = crate::models::new_id();
                    let tenant_id = "tenant_demo_000000000001"; // Default demo tenant
                    let password_hash = crate::auth::Auth::hash_password(&format!(
                        "oauth_{}",
                        crate::models::new_id()
                    ))
                    .unwrap_or_default();
                    let email_for_insert = email.clone();
                    let new_user_id_for_insert = new_user_id.clone();

                    let conn6 = match state.db_pool.get() {
                        Ok(c) => c,
                        Err(_) => {
                            return Redirect::to("/?oauth_error=db_pool_error").into_response()
                        }
                    };
                    let _ = tokio::task::spawn_blocking(move || -> WireResult<()> {
                        conn6.execute(
                            "INSERT INTO users (id, tenant_id, email, role, password_hash, api_key_prefix, api_key_hash, is_active, created_at) VALUES (?, ?, ?, 'viewer', ?, 'wd_live', '', 1, ?)",
                            rusqlite::params![new_user_id_for_insert, tenant_id, email_for_insert, password_hash, utc_now()],
                        )?;
                        Ok(())
                    })
                    .await;
                    (new_user_id, true)
                }
            }
        }
    };

    // Upsert OAuth account
    let access_token_hash =
        crate::auth::hash_oauth_secret(&token_response.access_token).unwrap_or_default();
    let refresh_token_hash = token_response
        .refresh_token
        .as_ref()
        .and_then(|rt| crate::auth::hash_oauth_secret(rt).ok())
        .unwrap_or_default();
    let token_expires_at = token_response.expires_in.map(|secs| {
        (Utc::now() + Duration::seconds(secs))
            .format("%Y-%m-%dT%H:%M:%SZ")
            .to_string()
    });

    let conn7 = match state.db_pool.get() {
        Ok(c) => c,
        Err(_) => return Redirect::to("/?oauth_error=db_pool_error").into_response(),
    };
    let user_id_for_oauth = user_id.clone();
    let provider_id_for_oauth = provider_id.clone();
    let user_info_id_for_oauth = user_info.id.clone();
    let user_info_email_for_oauth = user_info.email.clone();
    let user_info_name_for_oauth = user_info.get_name();
    let user_info_avatar_for_oauth = user_info.get_avatar();
    let access_token_hash_for_oauth = access_token_hash.clone();
    let refresh_token_hash_for_oauth = refresh_token_hash.clone();
    let token_expires_at_for_oauth = token_expires_at.clone();
    let scope_for_oauth = token_response.scope.clone();
    let _ = tokio::task::spawn_blocking(move || -> WireResult<()> {
        conn7.execute(
            "INSERT INTO oauth_accounts (id, user_id, provider_id, provider_user_id, email, name, avatar_url, access_token_hash, refresh_token_hash, token_expires_at, scope, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(provider_id, provider_user_id) DO UPDATE SET
                email = excluded.email,
                name = excluded.name,
                avatar_url = excluded.avatar_url,
                access_token_hash = excluded.access_token_hash,
                refresh_token_hash = excluded.refresh_token_hash,
                token_expires_at = excluded.token_expires_at,
                scope = excluded.scope,
                updated_at = excluded.updated_at",
            rusqlite::params![
                crate::models::new_id(),
                user_id_for_oauth,
                provider_id_for_oauth,
                user_info_id_for_oauth,
                user_info_email_for_oauth,
                user_info_name_for_oauth,
                user_info_avatar_for_oauth,
                access_token_hash_for_oauth,
                refresh_token_hash_for_oauth,
                token_expires_at_for_oauth,
                scope_for_oauth,
                utc_now(),
                utc_now(),
            ],
        )?;
        Ok(())
    })
    .await;

    // Issue JWT session token
    let conn8 = match state.db_pool.get() {
        Ok(c) => c,
        Err(_) => return Redirect::to("/?oauth_error=db_pool_error").into_response(),
    };
    let user_id_for_user = user_id.clone();
    let user = tokio::task::spawn_blocking(move || -> WireResult<Option<User>> {
        let mut stmt = conn8.prepare("SELECT id, tenant_id, email, role, password_hash, api_key_prefix, api_key_hash, is_active, created_at FROM users WHERE id = ?")?;
        let mut rows = stmt.query_map([&user_id_for_user], |row| {
            Ok(User {
                id: row.get(0)?,
                tenant_id: row.get(1)?,
                email: row.get(2)?,
                role: row.get(3)?,
                password_hash: row.get(4)?,
                api_key_prefix: row.get(5)?,
                api_key_hash: row.get(6)?,
                is_active: row.get(7)?,
                created_at: row.get(8)?,
            })
        })?;
        Ok(rows.next().transpose()?)
    })
    .await
    .unwrap_or_else(|_| Ok(None));

    let user = match user {
        Ok(Some(u)) => u,
        _ => return Redirect::to("/?oauth_error=user_not_found").into_response(),
    };

    let auth = Auth::new(&state.config.jwt_secret);
    let token = auth
        .issue_token(&user.id, &user.tenant_id, &user.email, &user.role)
        .unwrap_or_default();

    // Redirect to frontend with token
    let redirect_url = state_record
        .redirect_after
        .unwrap_or_else(|| "/".to_string());
    let _separator = if redirect_url.contains('?') { "&" } else { "?" };
    let final_url = format!("{}?token={}", redirect_url, token);
    Redirect::to(&final_url).into_response()
}

/// Google PKCE token exchange endpoint (for frontend-initiated PKCE flow).
/// Frontend sends code + code_verifier, backend exchanges with Google using cached client_secret.
async fn google_token_exchange(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<GoogleTokenExchangeReq>,
) -> impl IntoResponse {
    let client_secret = match state.oauth_client_secrets.get("google") {
        Some(s) => s.clone(),
        None => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::InternalError,
                    message: "Google OAuth not configured (client_secret not loaded at startup)"
                        .into(),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response();
        }
    };

    let redirect_uri = payload.redirect_uri.unwrap_or_else(|| {
        format!(
            "{}/api/v1/auth/callback/google",
            state
                .config
                .allowed_origins
                .first()
                .unwrap_or(&"http://localhost:8080".to_string())
        )
    });

    let params = [
        ("code", payload.code.as_str()),
        (
            "client_id",
            state.config.google_client_id.as_deref().unwrap_or(""),
        ),
        ("client_secret", client_secret.as_str()),
        ("redirect_uri", redirect_uri.as_str()),
        ("grant_type", "authorization_code"),
        ("code_verifier", payload.code_verifier.as_str()),
    ];

    let client = reqwest::Client::new();
    let res = match client
        .post("https://oauth2.googleapis.com/token")
        .form(&params)
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::UpstreamError,
                    message: format!("Token exchange request failed: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response();
        }
    };

    let status = res.status();
    let body: serde_json::Value = match res.json().await {
        Ok(b) => b,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::UpstreamError,
                    message: format!("Failed to parse token response: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response();
        }
    };

    if !status.is_success() {
        let err_msg = body
            .get("error_description")
            .and_then(|v| v.as_str())
            .unwrap_or("Token exchange failed")
            .to_string();
        return Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::UpstreamError,
                message: err_msg,
                details: Some(serde_json::json!(body.to_string())),
            },
            crate::models::new_id(),
        ))
        .into_response();
    }

    Json(ApiEnvelope::ok(body, crate::models::new_id())).into_response()
}

/// Google token refresh endpoint.
async fn google_token_refresh(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<GoogleTokenRefreshReq>,
) -> impl IntoResponse {
    let client_secret = match state.oauth_client_secrets.get("google") {
        Some(s) => s.clone(),
        None => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::InternalError,
                    message: "Google OAuth not configured".into(),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response();
        }
    };

    let params = [
        (
            "client_id",
            state.config.google_client_id.as_deref().unwrap_or(""),
        ),
        ("client_secret", client_secret.as_str()),
        ("refresh_token", payload.refresh_token.as_str()),
        ("grant_type", "refresh_token"),
    ];

    let client = reqwest::Client::new();
    let res = match client
        .post("https://oauth2.googleapis.com/token")
        .form(&params)
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::UpstreamError,
                    message: format!("Token refresh request failed: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response();
        }
    };

    let status = res.status();
    let body: serde_json::Value = match res.json().await {
        Ok(b) => b,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::UpstreamError,
                    message: format!("Failed to parse token response: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response();
        }
    };

    if !status.is_success() {
        let err_msg = body
            .get("error_description")
            .and_then(|v| v.as_str())
            .unwrap_or("Token refresh failed")
            .to_string();
        return Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::UpstreamError,
                message: err_msg,
                details: Some(serde_json::json!(body.to_string())),
            },
            crate::models::new_id(),
        ))
        .into_response();
    }

    Json(ApiEnvelope::ok(body, crate::models::new_id())).into_response()
}

#[derive(Debug, Deserialize)]
struct GoogleTokenExchangeReq {
    code: String,
    code_verifier: String,
    redirect_uri: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GoogleTokenRefreshReq {
    refresh_token: String,
}

// Add google_client_id to AppConfig for use in token exchange
// (This is a temporary workaround; ideally it would be in the config struct)
// We'll read it from env directly in the handler

async fn create_api_key() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!({}),
        crate::models::new_id(),
    ))
}
async fn list_api_keys() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!([]),
        crate::models::new_id(),
    ))
}
async fn delete_api_key() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!({}),
        crate::models::new_id(),
    ))
}

async fn update_workspace_scope() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!({}),
        crate::models::new_id(),
    ))
}

async fn create_agent_run() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!({}),
        crate::models::new_id(),
    ))
}
async fn list_agent_runs() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!([]),
        crate::models::new_id(),
    ))
}
async fn get_agent_run() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!({}),
        crate::models::new_id(),
    ))
}
async fn cancel_agent_run() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!({}),
        crate::models::new_id(),
    ))
}
async fn stream_agent_run() -> impl IntoResponse {
    // SSE stream (spec #108): returns a single completed event placeholder.
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!({ "stream": "sse endpoint; connect via /api/v1/agents/runs/:id/stream" }),
        crate::models::new_id(),
    ))
}

async fn create_scan() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!({}),
        crate::models::new_id(),
    ))
}
async fn list_scans() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!([]),
        crate::models::new_id(),
    ))
}
async fn get_scan() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!({}),
        crate::models::new_id(),
    ))
}
async fn list_findings() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!([]),
        crate::models::new_id(),
    ))
}
async fn update_finding() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!({}),
        crate::models::new_id(),
    ))
}
async fn get_scan_report() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!({}),
        crate::models::new_id(),
    ))
}

async fn billing_plans() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!([]),
        crate::models::new_id(),
    ))
}
async fn billing_checkout() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!({}),
        crate::models::new_id(),
    ))
}
async fn billing_portal() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!({}),
        crate::models::new_id(),
    ))
}
async fn stripe_webhook() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!({ "received": true }),
        crate::models::new_id(),
    ))
}

async fn create_webhook() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!({}),
        crate::models::new_id(),
    ))
}
async fn list_webhooks() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!([]),
        crate::models::new_id(),
    ))
}
async fn list_audit_logs() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!([]),
        crate::models::new_id(),
    ))
}
async fn admin_overview() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!({}),
        crate::models::new_id(),
    ))
}
async fn export_tenant() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!({}),
        crate::models::new_id(),
    ))
}
async fn public_security_grader() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!({}),
        crate::models::new_id(),
    ))
}

/// Get available LLM models by provider (for service health checks)
async fn llm_models_by_provider(
    State(state): State<Arc<AppState>>,
    Query(params): Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let provider = params.get("provider").map(|s| s.as_str()).unwrap_or("");
    let config = &state.config;

    let models = match provider {
        "openrouter" if config.openrouter_api_key.is_some() => {
            vec![
                "openrouter/auto",
                "openrouter/anthropic/claude-3.5-sonnet",
                "openrouter/google/gemini-pro-1.5",
                "openrouter/deepseek/deepseek-coder",
                "openrouter/meta-llama/llama-3.1-405b",
            ]
        }
        "nim" if config.nvidia_nim_api_key.is_some() => {
            vec![
                "nim/nvidia/nemotron-3-ultra",
                "nim/nvidia/llama-3.1-nemotron-70b",
                "nim/meta/llama-3.1-405b-instruct",
            ]
        }
        "gemini" if config.gemini_api_key.is_some() => {
            vec!["gemini-1.5-pro", "gemini-1.5-flash", "gemini-1.0-pro"]
        }
        "vertex_ai" if config.vertex_ai_project_id.is_some() => {
            vec![
                "gemini-1.5-pro-001",
                "gemini-1.5-flash-001",
                "claude-3-5-sonnet@20240620",
            ]
        }
        "deepseek" if config.deepseek_api_key.is_some() => {
            vec!["deepseek-chat", "deepseek-coder"]
        }
        "anthropic" if config.anthropic_api_key.is_some() => {
            vec![
                "claude-3-5-sonnet-20241022",
                "claude-3-5-haiku-20241022",
                "claude-3-opus-20240229",
            ]
        }
        "openai" if config.openai_api_key.is_some() => {
            vec![
                "gpt-4o",
                "gpt-4o-mini",
                "gpt-4-turbo",
                "o1-preview",
                "o1-mini",
            ]
        }
        "xai" if config.xai_api_key.is_some() => {
            vec!["grok-2", "grok-2-mini", "grok-1"]
        }
        "zai" if config.zai_api_key.is_some() => {
            vec!["glm-4", "glm-4-air", "glm-4-flash"]
        }
        "local" => {
            vec![
                "ollama/llama3.1",
                "ollama/codellama",
                "ollama/mistral",
                "lmstudio/local-model",
            ]
        }
        "custom" if config.custom_api_url.is_some() => {
            vec!["custom/model"]
        }
        _ => vec![],
    };

    Json(ApiEnvelope::ok(
        serde_json::json!({ "provider": provider, "models": models }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn changelog() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(
        serde_json::json!([]),
        crate::models::new_id(),
    ))
}

// ----- Kali / offensive tool handlers -----

#[derive(Debug, Deserialize)]
pub struct KaliInstallReq {
    pub tool: String,
}

#[derive(Debug, Deserialize)]
pub struct KaliSyncReq {
    pub force: Option<bool>,
}

async fn kali_sync(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(_payload): Json<KaliSyncReq>,
) -> impl IntoResponse {
    let repo = crate::repository::Repository::new(&state.config.db_path);
    let manager = crate::kali::KaliManager::new(repo);
    match manager.load_catalog() {
        Ok(catalog) => {
            let total: usize = catalog.0.values().map(|v| v.len()).sum();
            match manager.sync_catalog(&catalog) {
                Ok(count) => Json(ApiEnvelope::ok(
                    serde_json::json!({ "synced": count, "total_in_catalog": total }),
                    crate::models::new_id(),
                ))
                .into_response(),
                Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
                    crate::error::ApiErrorBody {
                        code: crate::error::ErrorCode::InternalError,
                        message: e.to_string(),
                        details: None,
                    },
                    crate::models::new_id(),
                ))
                .into_response(),
            }
        }
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::InternalError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn kali_install(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<KaliInstallReq>,
) -> impl IntoResponse {
    let repo = crate::repository::Repository::new(&state.config.db_path);
    let manager = crate::kali::KaliManager::new(repo);
    match manager.install_tool(&payload.tool) {
        Ok(install) => Json(ApiEnvelope::ok(install, crate::models::new_id())).into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::InternalError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

// ----- ARTEX proxy handlers -----

async fn artex_skills(
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/skills").await
}

async fn artex_status(
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/health").await
}

async fn artex_intercept(
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/intercept/status").await
}

async fn artex_traffic(
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/traffic/status").await
}

#[derive(Debug, Deserialize)]
struct ArtexLoadSkillReq {
    pub skill: String,
}

async fn artex_load_skill(
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<ArtexLoadSkillReq>,
) -> impl IntoResponse {
    let artex_path = std::env::var("ARTEX_PATH").unwrap_or_else(|_| "./artex".to_string());
    let hermes_home = std::env::var("HERMES_HOME").unwrap_or_else(|_| {
        dirs::home_dir()
            .map(|p| p.join(".hermes"))
            .unwrap_or_default()
            .to_string_lossy()
            .to_string()
    });

    let src_path = std::path::Path::new(&artex_path)
        .join("skills")
        .join(&payload.skill);
    let dst_path = std::path::Path::new(&hermes_home)
        .join("skills")
        .join(&payload.skill);

    if !src_path.exists() {
        return Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: format!("Skill not found: {}", payload.skill),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response();
    }

    if dst_path.exists() {
        let _ = std::fs::remove_dir_all(&dst_path);
    }

    match std::fs::create_dir_all(&dst_path) {
        Ok(_) => {
            // Copy skill directory recursively
            if let Err(e) = copy_dir_all(&src_path, &dst_path) {
                return Json(ApiEnvelope::<serde_json::Value>::err(
                    crate::error::ApiErrorBody {
                        code: crate::error::ErrorCode::InternalError,
                        message: e.to_string(),
                        details: None,
                    },
                    crate::models::new_id(),
                ))
                .into_response();
            }
            Json(ApiEnvelope::ok(serde_json::json!({ "success": true, "message": format!("Loaded ARTEX skill: {}", payload.skill) }), crate::models::new_id())).into_response()
        }
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::InternalError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

#[derive(Debug, Deserialize)]
struct ArtexRunSkillReq {
    pub skill: String,
    pub args: Option<String>,
}

async fn artex_run_skill(
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<ArtexRunSkillReq>,
) -> impl IntoResponse {
    let mut args = vec![
        "hermes".to_string(),
        "skill".to_string(),
        "run".to_string(),
        payload.skill,
    ];
    if let Some(skill_args) = payload.args {
        args.extend(skill_args.split_whitespace().map(|s| s.to_string()));
    }

    let output = (|| -> crate::error::WireResult<(Option<i32>, String)> {
        let child = std::process::Command::new(&args[0])
            .args(&args[1..])
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .map_err(|e| crate::error::WireError::External(format!("spawn {}: {e}", args[0])))?;
        let result = child
            .wait_with_output()
            .map_err(|e| crate::error::WireError::External(format!("wait {}: {e}", args[0])))?;
        let code = result.status.code();
        let combined = format!(
            "{}{}",
            String::from_utf8_lossy(&result.stdout),
            String::from_utf8_lossy(&result.stderr)
        );
        Ok((code, combined))
    })();

    match output {
        Ok((exit_code, combined)) => Json(ApiEnvelope::ok(serde_json::json!({ "success": exit_code == Some(0), "output": combined, "exit_code": exit_code }), crate::models::new_id())).into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(crate::error::ApiErrorBody { code: crate::error::ErrorCode::InternalError, message: e.to_string(), details: None }, crate::models::new_id())).into_response(),
    }
}

async fn proxy_artex(path: &str) -> impl IntoResponse {
    let artex_addr =
        std::env::var("ARTEX_ADDR").unwrap_or_else(|_| "http://127.0.0.1:8787".to_string());
    let url = format!("{}{}", artex_addr.trim_end_matches('/'), path);

    let client = reqwest::Client::new();
    match client
        .get(&url)
        .timeout(std::time::Duration::from_secs(10))
        .send()
        .await
    {
        Ok(resp) => {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            if status.is_success() {
                match serde_json::from_str::<serde_json::Value>(&body) {
                    Ok(json) => {
                        Json(ApiEnvelope::ok(json, crate::models::new_id())).into_response()
                    }
                    Err(_) => Json(ApiEnvelope::ok(
                        serde_json::json!({ "raw": body }),
                        crate::models::new_id(),
                    ))
                    .into_response(),
                }
            } else {
                Json(ApiEnvelope::<serde_json::Value>::err(
                    crate::error::ApiErrorBody {
                        code: crate::error::ErrorCode::UpstreamError,
                        message: format!("ARTEX returned {}", status),
                        details: Some(serde_json::json!(body)),
                    },
                    crate::models::new_id(),
                ))
                .into_response()
            }
        }
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::UpstreamError,
                message: format!("ARTEX unreachable: {}", e),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn proxy_artex_post(path: &str, body: serde_json::Value) -> impl IntoResponse {
    let artex_addr =
        std::env::var("ARTEX_ADDR").unwrap_or_else(|_| "http://127.0.0.1:8787".to_string());
    let url = format!("{}{}", artex_addr.trim_end_matches('/'), path);

    let client = reqwest::Client::new();
    match client
        .post(&url)
        .json(&body)
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await
    {
        Ok(resp) => {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            if status.is_success() {
                match serde_json::from_str::<serde_json::Value>(&body) {
                    Ok(json) => {
                        Json(ApiEnvelope::ok(json, crate::models::new_id())).into_response()
                    }
                    Err(_) => Json(ApiEnvelope::ok(
                        serde_json::json!({ "raw": body }),
                        crate::models::new_id(),
                    ))
                    .into_response(),
                }
            } else {
                Json(ApiEnvelope::<serde_json::Value>::err(
                    crate::error::ApiErrorBody {
                        code: crate::error::ErrorCode::UpstreamError,
                        message: format!("ARTEX returned {}", status),
                        details: Some(serde_json::json!(body)),
                    },
                    crate::models::new_id(),
                ))
                .into_response()
            }
        }
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::UpstreamError,
                message: format!("ARTEX unreachable: {}", e),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn proxy_artex_patch(path: &str, body: serde_json::Value) -> impl IntoResponse {
    let artex_addr =
        std::env::var("ARTEX_ADDR").unwrap_or_else(|_| "http://127.0.0.1:8787".to_string());
    let url = format!("{}{}", artex_addr.trim_end_matches('/'), path);

    let client = reqwest::Client::new();
    match client
        .patch(&url)
        .json(&body)
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await
    {
        Ok(resp) => {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            if status.is_success() {
                match serde_json::from_str::<serde_json::Value>(&body) {
                    Ok(json) => {
                        Json(ApiEnvelope::ok(json, crate::models::new_id())).into_response()
                    }
                    Err(_) => Json(ApiEnvelope::ok(
                        serde_json::json!({ "raw": body }),
                        crate::models::new_id(),
                    ))
                    .into_response(),
                }
            } else {
                Json(ApiEnvelope::<serde_json::Value>::err(
                    crate::error::ApiErrorBody {
                        code: crate::error::ErrorCode::UpstreamError,
                        message: format!("ARTEX returned {}", status),
                        details: Some(serde_json::json!(body)),
                    },
                    crate::models::new_id(),
                ))
                .into_response()
            }
        }
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::UpstreamError,
                message: format!("ARTEX unreachable: {}", e),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn proxy_artex_delete(path: &str) -> impl IntoResponse {
    let artex_addr =
        std::env::var("ARTEX_ADDR").unwrap_or_else(|_| "http://127.0.0.1:8787".to_string());
    let url = format!("{}{}", artex_addr.trim_end_matches('/'), path);

    let client = reqwest::Client::new();
    match client
        .delete(&url)
        .timeout(std::time::Duration::from_secs(10))
        .send()
        .await
    {
        Ok(resp) => {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            if status.is_success() {
                match serde_json::from_str::<serde_json::Value>(&body) {
                    Ok(json) => {
                        Json(ApiEnvelope::ok(json, crate::models::new_id())).into_response()
                    }
                    Err(_) => Json(ApiEnvelope::ok(
                        serde_json::json!({ "raw": body }),
                        crate::models::new_id(),
                    ))
                    .into_response(),
                }
            } else {
                Json(ApiEnvelope::<serde_json::Value>::err(
                    crate::error::ApiErrorBody {
                        code: crate::error::ErrorCode::UpstreamError,
                        message: format!("ARTEX returned {}", status),
                        details: Some(serde_json::json!(body)),
                    },
                    crate::models::new_id(),
                ))
                .into_response()
            }
        }
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::UpstreamError,
                message: format!("ARTEX unreachable: {}", e),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn proxy_artex_put(path: &str, body: serde_json::Value) -> impl IntoResponse {
    let artex_addr =
        std::env::var("ARTEX_ADDR").unwrap_or_else(|_| "http://127.0.0.1:8787".to_string());
    let url = format!("{}{}", artex_addr.trim_end_matches('/'), path);

    let client = reqwest::Client::new();
    match client
        .put(&url)
        .json(&body)
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await
    {
        Ok(resp) => {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            if status.is_success() {
                match serde_json::from_str::<serde_json::Value>(&body) {
                    Ok(json) => {
                        Json(ApiEnvelope::ok(json, crate::models::new_id())).into_response()
                    }
                    Err(_) => Json(ApiEnvelope::ok(
                        serde_json::json!({ "raw": body }),
                        crate::models::new_id(),
                    ))
                    .into_response(),
                }
            } else {
                Json(ApiEnvelope::<serde_json::Value>::err(
                    crate::error::ApiErrorBody {
                        code: crate::error::ErrorCode::UpstreamError,
                        message: format!("ARTEX returned {}", status),
                        details: Some(serde_json::json!(body)),
                    },
                    crate::models::new_id(),
                ))
                .into_response()
            }
        }
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::UpstreamError,
                message: format!("ARTEX unreachable: {}", e),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

// ============================================================
// ARTEX Proxy Handlers (all endpoints)
// ============================================================

async fn artex_health(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/health").await
}
async fn artex_ready(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/ready").await
}
async fn artex_stats(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/stats").await
}
async fn artex_logs(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/logs").await
}
async fn artex_logs_history(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/logs/history").await
}
async fn artex_logs_stream(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/logs/stream").await
}

async fn artex_list_tasks(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/tasks").await
}
async fn artex_create_task(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post("/api/tasks", payload).await
}
async fn artex_get_task(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    proxy_artex(&format!("/api/tasks/{}", id)).await
}
async fn artex_task_outcome(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    proxy_artex(&format!("/api/tasks/{}/outcome", id)).await
}
async fn artex_task_lessons(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    proxy_artex(&format!("/api/tasks/{}/lessons", id)).await
}
async fn artex_extract_lessons(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(&format!("/api/tasks/{}/lessons/extract", id), payload).await
}

async fn artex_list_intercept_rules(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    proxy_artex(&format!("/api/tasks/{}/intercept-rules", id)).await
}
async fn artex_create_intercept_rule(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(&format!("/api/tasks/{}/intercept-rules", id), payload).await
}
async fn artex_update_intercept_rule(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path((id, rid)): Path<(String, String)>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_put(
        &format!("/api/tasks/{}/intercept-rules/{}", id, rid),
        payload,
    )
    .await
}
async fn artex_delete_intercept_rule(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path((id, rid)): Path<(String, String)>,
) -> impl IntoResponse {
    proxy_artex_delete(&format!("/api/tasks/{}/intercept-rules/{}", id, rid)).await
}
async fn artex_toggle_intercept_rule(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path((id, rid)): Path<(String, String)>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(
        &format!("/api/tasks/{}/intercept-rules/{}/toggle", id, rid),
        payload,
    )
    .await
}

async fn artex_list_target_pins(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    proxy_artex(&format!("/api/tasks/{}/target-pins", id)).await
}
async fn artex_revoke_target_pin(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path((id, pid)): Path<(String, String)>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(
        &format!("/api/tasks/{}/target-pins/{}/revoke", id, pid),
        payload,
    )
    .await
}

async fn artex_list_credentials(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    proxy_artex(&format!("/api/tasks/{}/credentials", id)).await
}
async fn artex_add_credential(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(&format!("/api/tasks/{}/credentials", id), payload).await
}
async fn artex_delete_credential(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path((id, cid)): Path<(String, String)>,
) -> impl IntoResponse {
    proxy_artex_delete(&format!("/api/tasks/{}/credentials/{}", id, cid)).await
}

async fn artex_archive_task(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(&format!("/api/tasks/{}/archive", id), payload).await
}

async fn artex_task_coverage(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    proxy_artex(&format!("/api/tasks/{}/coverage", id)).await
}
async fn artex_task_coverage_graph(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    proxy_artex(&format!("/api/tasks/{}/coverage-graph", id)).await
}

async fn artex_task_asset_refs(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    proxy_artex(&format!("/api/tasks/{}/asset-refs", id)).await
}
async fn artex_attach_assets(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(&format!("/api/tasks/{}/assets", id), payload).await
}
async fn artex_detach_asset(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path((id, asset_id)): Path<(String, String)>,
) -> impl IntoResponse {
    proxy_artex_delete(&format!("/api/tasks/{}/assets/{}", id, asset_id)).await
}

async fn artex_task_intent_assets(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    proxy_artex(&format!("/api/tasks/{}/intent-assets", id)).await
}

async fn artex_task_scope_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    proxy_artex(&format!("/api/tasks/{}/scope", id)).await
}
async fn artex_task_scope_add(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(&format!("/api/tasks/{}/scope", id), payload).await
}
async fn artex_task_scope_delete(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path((id, sid)): Path<(String, String)>,
) -> impl IntoResponse {
    proxy_artex_delete(&format!("/api/tasks/{}/scope/{}", id, sid)).await
}

async fn artex_list_goals(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    proxy_artex(&format!("/api/tasks/{}/goals", id)).await
}
async fn artex_add_goal(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(&format!("/api/tasks/{}/goals", id), payload).await
}
async fn artex_edit_goal(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path((id, gid)): Path<(String, String)>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_patch(&format!("/api/tasks/{}/goals/{}", id, gid), payload).await
}
async fn artex_delete_goal(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path((id, gid)): Path<(String, String)>,
) -> impl IntoResponse {
    proxy_artex_delete(&format!("/api/tasks/{}/goals/{}", id, gid)).await
}

async fn artex_list_constraints(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    proxy_artex(&format!("/api/tasks/{}/constraints", id)).await
}
async fn artex_add_constraint(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(&format!("/api/tasks/{}/constraints", id), payload).await
}
async fn artex_edit_constraint(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path((id, cid)): Path<(String, String)>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_patch(&format!("/api/tasks/{}/constraints/{}", id, cid), payload).await
}
async fn artex_delete_constraint(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path((id, cid)): Path<(String, String)>,
) -> impl IntoResponse {
    proxy_artex_delete(&format!("/api/tasks/{}/constraints/{}", id, cid)).await
}

async fn artex_control_task(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(&format!("/api/tasks/{}/control", id), payload).await
}
async fn artex_retarget_task(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(&format!("/api/tasks/{}/retarget", id), payload).await
}
async fn artex_extend_task(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(&format!("/api/tasks/{}/extend", id), payload).await
}

async fn artex_update_task_llm(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_put(&format!("/api/tasks/{}/llm", id), payload).await
}
async fn artex_task_llm_resolution(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    proxy_artex(&format!("/api/tasks/{}/llm/resolution", id)).await
}

async fn artex_control_intent(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path((id, iid)): Path<(String, String)>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(
        &format!("/api/tasks/{}/intents/{}/control", id, iid),
        payload,
    )
    .await
}
async fn artex_send_worker_message(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path((id, iid)): Path<(String, String)>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(
        &format!("/api/tasks/{}/intents/{}/messages", id, iid),
        payload,
    )
    .await
}
async fn artex_rerun_intent(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path((id, iid)): Path<(String, String)>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(&format!("/api/tasks/{}/intents/{}/rerun", id, iid), payload).await
}
async fn artex_rerun_blocked(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(&format!("/api/tasks/{}/intents/rerun-blocked", id), payload).await
}

async fn artex_list_categories(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/task-categories").await
}
async fn artex_create_category(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post("/api/task-categories", payload).await
}
async fn artex_rename_category(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_patch(&format!("/api/task-categories/{}", id), payload).await
}
async fn artex_delete_category(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    proxy_artex_delete(&format!("/api/task-categories/{}", id)).await
}

async fn artex_list_templates(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/task-templates").await
}
async fn artex_create_template(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post("/api/task-templates", payload).await
}
async fn artex_update_template(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_patch(&format!("/api/task-templates/{}", id), payload).await
}
async fn artex_delete_template(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    proxy_artex_delete(&format!("/api/task-templates/{}", id)).await
}

async fn artex_batch_update_category(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post("/api/tasks/category/batch", payload).await
}
async fn artex_batch_control(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post("/api/tasks/control/batch", payload).await
}

async fn artex_list_archives(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/task-archives").await
}
async fn artex_get_archive(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    proxy_artex(&format!("/api/task-archives/{}", id)).await
}
async fn artex_restore_archive(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(&format!("/api/task-archives/{}/restore", id), payload).await
}
async fn artex_delete_archive(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    proxy_artex_delete(&format!("/api/task-archives/{}", id)).await
}

async fn artex_set_active(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post("/api/active", payload).await
}

async fn artex_get_llm(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/llm").await
}
async fn artex_set_llm(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post("/api/llm", payload).await
}
async fn artex_test_llm(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post("/api/llm/test", payload).await
}

async fn artex_list_assets(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/assets").await
}
async fn artex_insert_assets(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post("/api/assets", payload).await
}
async fn artex_delete_assets(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post("/api/assets", payload).await
} // DELETE with body
async fn artex_asset_counts(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/assets/counts").await
}

async fn artex_list_companies(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/companies").await
}
async fn artex_create_company(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post("/api/companies", payload).await
}

async fn artex_ws_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/workspace/list").await
}
async fn artex_ws_read(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let path = params
        .get("path")
        .map(|p| format!("/api/workspace/read?path={}", p))
        .unwrap_or_else(|| "/api/workspace/read".to_string());
    proxy_artex(&path).await
}
async fn artex_ws_write(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post("/api/workspace/write", payload).await
}
async fn artex_ws_mkdir(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post("/api/workspace/mkdir", payload).await
}
async fn artex_ws_delete(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post("/api/workspace/delete", payload).await
}
async fn artex_ws_download(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let path = params
        .get("path")
        .map(|p| format!("/api/workspace/download?path={}", p))
        .unwrap_or_else(|| "/api/workspace/download".to_string());
    proxy_artex(&path).await
}
async fn artex_ws_upload(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post("/api/workspace/upload", payload).await
}

async fn artex_auth_status(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/auth/status").await
}
async fn artex_auth_init(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post("/api/auth/init", payload).await
}
async fn artex_auth_login(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post("/api/auth/login", payload).await
}
async fn artex_auth_change_password(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post("/api/auth/change-password", payload).await
}

async fn artex_side_events(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(request_id): Path<String>,
) -> impl IntoResponse {
    proxy_artex(&format!("/api/side-questions/{}/events", request_id)).await
}
async fn artex_cancel_side_request(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(request_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(
        &format!("/api/side-questions/{}/cancel", request_id),
        payload,
    )
    .await
}

async fn artex_finding_traffic(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    proxy_artex(&format!("/api/findings/{}/traffic", id)).await
}
async fn artex_bind_finding_traffic(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_post(&format!("/api/findings/{}/traffic", id), payload).await
}
async fn artex_edit_finding_traffic(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path((id, binding_id)): Path<(String, String)>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    proxy_artex_patch(
        &format!("/api/findings/{}/traffic/{}", id, binding_id),
        payload,
    )
    .await
}
async fn artex_finding_traffic_body(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path((id, binding_id)): Path<(String, String)>,
) -> impl IntoResponse {
    proxy_artex(&format!("/api/findings/{}/traffic/{}/body", id, binding_id)).await
}

fn copy_dir_all(src: &std::path::Path, dst: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        if ty.is_dir() {
            copy_dir_all(&entry.path(), &dst.join(entry.file_name()))?;
        } else {
            std::fs::copy(entry.path(), dst.join(entry.file_name()))?;
        }
    }
    Ok(())
}

// ----- Embedded Repositories handlers -----

#[derive(Debug, Deserialize)]
struct AddEmbeddedRepoReq {
    name: String,
    url: String,
}

async fn list_embedded_repos(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let repos = &state.config.embedded_repos;
    let repo_list: Vec<serde_json::Value> = repos
        .iter()
        .map(|(name, url)| json!({ "name": name, "url": url }))
        .collect();
    Json(ApiEnvelope::ok(
        json!({ "repos": repo_list }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn add_embedded_repo(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<AddEmbeddedRepoReq>,
) -> impl IntoResponse {
    // In a real implementation, this would persist to config file or database
    // For now, return success but note it's not persisted
    Json(ApiEnvelope::ok(
        json!({
            "success": true,
            "message": "Repository added (requires config persistence to survive restart)",
            "repo": { "name": payload.name, "url": payload.url }
        }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn remove_embedded_repo(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(name): Path<String>,
) -> impl IntoResponse {
    // In a real implementation, this would persist to config file or database
    Json(ApiEnvelope::ok(
        json!({
            "success": true,
            "message": "Repository removed (requires config persistence to survive restart)",
            "name": name
        }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ----- Tor Network handlers -----

async fn tor_status(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    if !state.config.tor_enabled {
        return Json(ApiEnvelope::ok(json!({ "enabled": false, "message": "Tor not enabled (set WIREDESK_TOR_ENABLED=true)" }), crate::models::new_id())).into_response();
    }

    // Test Tor connection via SOCKS5
    let proxy = &state.config.tor_socks5_proxy;
    let builder = reqwest::Client::builder().timeout(std::time::Duration::from_secs(10));
    let client = match reqwest::Proxy::all(format!("socks5://{}", proxy)) {
        Ok(p) => builder.proxy(p).build(),
        Err(_) => builder.build(),
    };

    let (connected, ip, _circuit): (bool, String, Option<String>) = match client {
        Ok(c) => match c.get("https://check.torproject.org/api/ip").send().await {
            Ok(resp) => {
                if resp.status().is_success() {
                    let body: serde_json::Value = resp.json().await.unwrap_or_default();
                    let is_tor = body.get("IsTor").and_then(|v| v.as_bool()).unwrap_or(false);
                    let ip = body
                        .get("IP")
                        .and_then(|v| v.as_str())
                        .unwrap_or("unknown")
                        .to_string();
                    (is_tor, ip, None)
                } else {
                    (false, "unknown".to_string(), None)
                }
            }
            Err(_) => (false, "unreachable".to_string(), None),
        },
        Err(_) => (false, "client_error".to_string(), None),
    };

    Json(ApiEnvelope::ok(
        json!({
            "enabled": true,
            "connected": connected,
            "proxy": proxy,
            "exit_ip": ip,
            "control_port": state.config.tor_control_port,
            "onion_service_dir": state.config.tor_onion_service_dir,
            "circuit_timeout_ms": state.config.tor_circuit_timeout_ms,
            "new_circuit_period_secs": state.config.tor_new_circuit_period_secs,
            "enforce_onion_only": state.config.tor_enforce_onion_only,
            "use_bridges": state.config.tor_use_bridges,
            "client_only": state.config.tor_client_only,
        }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn tor_new_circuit(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    if !state.config.tor_enabled {
        return Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: "Tor not enabled".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response();
    }

    // Send NEWNYM signal via control port
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpStream;
    use std::time::Duration;

    let control_addr = format!("127.0.0.1:{}", state.config.tor_control_port);
    let mut stream =
        match TcpStream::connect_timeout(&control_addr.parse().unwrap(), Duration::from_secs(5)) {
            Ok(s) => s,
            Err(e) => {
                return Json(ApiEnvelope::<serde_json::Value>::err(
                    crate::error::ApiErrorBody {
                        code: crate::error::ErrorCode::UpstreamError,
                        message: format!("Control port connection failed: {}", e),
                        details: None,
                    },
                    crate::models::new_id(),
                ))
                .into_response()
            }
        };

    stream.set_read_timeout(Some(Duration::from_secs(5))).ok();
    stream.set_write_timeout(Some(Duration::from_secs(5))).ok();

    // Authenticate
    if let Some(password) = &state.config.tor_control_password {
        let auth_cmd = format!("AUTHENTICATE \"{}\"\r\n", password);
        stream.write_all(auth_cmd.as_bytes()).ok();
        let mut reader = BufReader::new(&stream);
        let mut line = String::new();
        reader.read_line(&mut line).ok();
        if !line.starts_with("250") {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::Unauthorized,
                    message: "Control port authentication failed".into(),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response();
        }
    } else {
        let auth_cmd = "AUTHENTICATE\r\n";
        stream.write_all(auth_cmd.as_bytes()).ok();
        let line = {
            let mut reader = BufReader::new(&stream);
            let mut line = String::new();
            reader.read_line(&mut line).ok();
            line
        };
        if !line.starts_with("250") {
            // Try cookie auth
            stream.write_all(b"AUTHENTICATE\r\n").ok();
            let line = {
                let mut reader = BufReader::new(&stream);
                let mut line = String::new();
                reader.read_line(&mut line).ok();
                line
            };
            if !line.starts_with("250") {
                return Json(ApiEnvelope::<serde_json::Value>::err(
                    crate::error::ApiErrorBody {
                        code: crate::error::ErrorCode::Unauthorized,
                        message: "Control port authentication failed".into(),
                        details: None,
                    },
                    crate::models::new_id(),
                ))
                .into_response();
            }
        }
    }

    // Send NEWNYM
    stream.write_all(b"SIGNAL NEWNYM\r\n").ok();
    let mut reader = BufReader::new(&stream);
    let mut line = String::new();
    reader.read_line(&mut line).ok();

    if line.starts_with("250") {
        Json(ApiEnvelope::ok(
            json!({ "success": true, "message": "New Tor circuit requested" }),
            crate::models::new_id(),
        ))
        .into_response()
    } else {
        Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::UpstreamError,
                message: format!("NEWNYM failed: {}", line),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response()
    }
}

async fn tor_current_circuit(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    if !state.config.tor_enabled {
        return Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: "Tor not enabled".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response();
    }

    // Get current circuit info via control port
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpStream;
    use std::time::Duration;

    let control_addr = format!("127.0.0.1:{}", state.config.tor_control_port);
    let mut stream =
        match TcpStream::connect_timeout(&control_addr.parse().unwrap(), Duration::from_secs(5)) {
            Ok(s) => s,
            Err(e) => {
                return Json(ApiEnvelope::<serde_json::Value>::err(
                    crate::error::ApiErrorBody {
                        code: crate::error::ErrorCode::UpstreamError,
                        message: format!("Control port connection failed: {}", e),
                        details: None,
                    },
                    crate::models::new_id(),
                ))
                .into_response()
            }
        };

    stream.set_read_timeout(Some(Duration::from_secs(5))).ok();
    stream.set_write_timeout(Some(Duration::from_secs(5))).ok();

    // Authenticate
    if let Some(password) = &state.config.tor_control_password {
        let auth_cmd = format!("AUTHENTICATE \"{}\"\r\n", password);
        stream.write_all(auth_cmd.as_bytes()).ok();
        let mut reader = BufReader::new(&stream);
        let mut line = String::new();
        reader.read_line(&mut line).ok();
        if !line.starts_with("250") {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::Unauthorized,
                    message: "Control port authentication failed".into(),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response();
        }
    } else {
        stream.write_all(b"AUTHENTICATE\r\n").ok();
        let mut reader = BufReader::new(&stream);
        let mut line = String::new();
        reader.read_line(&mut line).ok();
        if !line.starts_with("250") {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::Unauthorized,
                    message: "Control port authentication failed".into(),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response();
        }
    }

    // Get circuit info
    stream.write_all(b"GETINFO circuit-status\r\n").ok();
    let mut reader = BufReader::new(&stream);
    let mut circuits = Vec::new();
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).is_err() || line.trim() == "." || line.starts_with("250") {
            break;
        }
        if !line.trim().is_empty() {
            circuits.push(line.trim().to_string());
        }
    }

    Json(ApiEnvelope::ok(
        json!({ "circuits": circuits }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn tor_create_hidden_service(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    if !state.config.tor_enabled {
        return Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: "Tor not enabled".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response();
    }

    // This would use the control port to create an onion service
    // For now, return a placeholder response
    Json(ApiEnvelope::ok(
        json!({
            "success": true,
            "message": "Hidden service creation requires Tor control port with proper permissions",
            "requested_config": payload,
            "note": "Set WIREDESK_TOR_ONION_SERVICE_DIR and ensure Tor has write access"
        }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn tor_list_hidden_services(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    if !state.config.tor_enabled {
        return Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: "Tor not enabled".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response();
    }

    // List onion services from the service directory
    if let Some(dir) = &state.config.tor_onion_service_dir {
        let path = std::path::Path::new(dir);
        if path.exists() {
            let entries: Vec<_> = std::fs::read_dir(path)
                .map(|entries| {
                    entries
                        .filter_map(|e| e.ok())
                        .filter(|e| e.file_type().map(|ft| ft.is_dir()).unwrap_or(false))
                        .map(|e| e.file_name().to_string_lossy().to_string())
                        .collect()
                })
                .unwrap_or_default();
            Json(ApiEnvelope::ok(
                json!({ "hidden_services": entries }),
                crate::models::new_id(),
            ))
            .into_response()
        } else {
            Json(ApiEnvelope::ok(
                json!({ "hidden_services": [] }),
                crate::models::new_id(),
            ))
            .into_response()
        }
    } else {
        Json(ApiEnvelope::ok(
            json!({ "hidden_services": [], "message": "No onion service directory configured" }),
            crate::models::new_id(),
        ))
        .into_response()
    }
}

async fn tor_test_proxy(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    if !state.config.tor_enabled {
        return Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: "Tor not enabled".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response();
    }

    let proxy = &state.config.tor_socks5_proxy;
    let start = std::time::Instant::now();

    let builder = reqwest::Client::builder().timeout(std::time::Duration::from_secs(15));
    let client = match reqwest::Proxy::all(format!("socks5://{}", proxy)) {
        Ok(p) => builder.proxy(p).build(),
        Err(_) => builder.build(),
    };

    match client {
        Ok(c) => match c.get("https://httpbin.org/ip").send().await {
            Ok(resp) => {
                let elapsed = start.elapsed().as_millis();
                if resp.status().is_success() {
                    let body: serde_json::Value = resp.json().await.unwrap_or_default();
                    Json(ApiEnvelope::ok(json!({
                            "success": true,
                            "latency_ms": elapsed,
                            "exit_ip": body.get("origin").and_then(|v| v.as_str()).unwrap_or("unknown"),
                            "proxy": proxy
                        }), crate::models::new_id())).into_response()
                } else {
                    Json(ApiEnvelope::<serde_json::Value>::err(
                        crate::error::ApiErrorBody {
                            code: crate::error::ErrorCode::UpstreamError,
                            message: format!("HTTP {}", resp.status()),
                            details: None,
                        },
                        crate::models::new_id(),
                    ))
                    .into_response()
                }
            }
            Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::UpstreamError,
                    message: format!("Request failed: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response(),
        },
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::InternalError,
                message: format!("Client build failed: {}", e),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn tor_get_config(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    Json(ApiEnvelope::ok(
        json!({
            "enabled": state.config.tor_enabled,
            "socks5_proxy": state.config.tor_socks5_proxy,
            "control_port": state.config.tor_control_port,
            "has_control_password": state.config.tor_control_password.is_some(),
            "onion_service_dir": state.config.tor_onion_service_dir,
            "circuit_timeout_ms": state.config.tor_circuit_timeout_ms,
            "new_circuit_period_secs": state.config.tor_new_circuit_period_secs,
            "enforce_onion_only": state.config.tor_enforce_onion_only,
            "bridge_lines_count": state.config.tor_bridge_lines.len(),
            "entry_nodes": state.config.tor_entry_nodes,
            "exit_nodes": state.config.tor_exit_nodes,
            "exclude_nodes": state.config.tor_exclude_nodes,
            "strict_nodes": state.config.tor_strict_nodes,
            "use_bridges": state.config.tor_use_bridges,
            "client_only": state.config.tor_client_only,
            "avoid_disk_writes": state.config.tor_avoid_disk_writes,
            "safe_logging": state.config.tor_safe_logging,
        }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ----- Kali / offensive tool handlers -----

async fn kali_tools(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let repo = crate::repository::Repository::new(&state.config.db_path);
    let manager = crate::kali::KaliManager::new(repo);
    match manager.list_tools() {
        Ok(tools) => Json(ApiEnvelope::ok(tools, crate::models::new_id())).into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::InternalError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

// Handlers returning `Json(ApiEnvelope<...>)` default to 200 OK. For error
// status codes, return `(StatusCode, Json(ApiEnvelope<...>))` tuples instead.

// ============================================================
// Orchestration handlers
// ============================================================

async fn list_workflows(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let engine = crate::orchestration::OrchestrationEngine::new(&state.config);
    let workflows = engine.list_workflows().await;
    Json(ApiEnvelope::ok(
        json!({ "workflows": workflows }),
        crate::models::new_id(),
    ))
    .into_response()
}

#[derive(Debug, Deserialize)]
struct CreateWorkflowReq {
    name: String,
    description: Option<String>,
    nodes: Vec<serde_json::Value>,
    edges: Option<Vec<serde_json::Value>>,
}

async fn create_workflow(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<CreateWorkflowReq>,
) -> impl IntoResponse {
    if payload.name.is_empty() || payload.name.len() > 200 {
        return Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: "Invalid workflow name".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response();
    }

    let engine = crate::orchestration::OrchestrationEngine::new(&state.config);
    let workflow = crate::orchestration::OrchestrationWorkflow {
        id: crate::models::new_id(),
        name: payload.name,
        description: payload.description.unwrap_or_default(),
        nodes: payload
            .nodes
            .into_iter()
            .filter_map(|v| serde_json::from_value(v).ok())
            .collect(),
        edges: payload
            .edges
            .unwrap_or_default()
            .into_iter()
            .filter_map(|v| serde_json::from_value(v).ok())
            .collect(),
        version: 1,
        created_at: crate::models::utc_now(),
        updated_at: crate::models::utc_now(),
    };

    match engine.register_workflow(workflow).await {
        Ok(w) => Json(ApiEnvelope::ok(
            json!({ "workflow": w }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn get_workflow(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let engine = crate::orchestration::OrchestrationEngine::new(&state.config);
    match engine
        .list_workflows()
        .await
        .into_iter()
        .find(|w| w.id == id)
    {
        Some(w) => Json(ApiEnvelope::ok(
            json!({ "workflow": w }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Workflow not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn list_executions(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let engine = crate::orchestration::OrchestrationEngine::new(&state.config);
    let executions = engine.list_executions().await;
    Json(ApiEnvelope::ok(
        json!({ "executions": executions }),
        crate::models::new_id(),
    ))
    .into_response()
}

#[derive(Debug, Deserialize)]
struct StartExecutionReq {
    workflow_id: String,
    input: String,
}

async fn start_execution(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<StartExecutionReq>,
) -> impl IntoResponse {
    let engine = crate::orchestration::OrchestrationEngine::new(&state.config);
    match engine.execute(&payload.workflow_id, &payload.input).await {
        Ok(e) => Json(ApiEnvelope::ok(
            json!({ "execution": e }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn get_execution(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let engine = crate::orchestration::OrchestrationEngine::new(&state.config);
    match engine.get_execution(&id).await {
        Some(e) => Json(ApiEnvelope::ok(
            json!({ "execution": e }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Execution not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn approve_node(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path((execution_id, node_id)): Path<(String, String)>,
) -> impl IntoResponse {
    let engine = crate::orchestration::OrchestrationEngine::new(&state.config);
    match engine.approve_node(&execution_id, &node_id).await {
        Ok(()) => Json(ApiEnvelope::ok(
            json!({ "success": true }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn get_memory(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(agent_id): Path<String>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let engine = crate::orchestration::OrchestrationEngine::new(&state.config);
    let prefix = params.get("prefix").map(|s| s.as_str());
    let memories = engine.memory().retrieve(&agent_id, prefix).await;
    Json(ApiEnvelope::ok(
        json!({ "memories": memories }),
        crate::models::new_id(),
    ))
    .into_response()
}

#[derive(Debug, Deserialize)]
struct StoreMemoryReq {
    key: String,
    content: String,
    importance: Option<f32>,
}

async fn store_memory(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(agent_id): Path<String>,
    Json(payload): Json<StoreMemoryReq>,
) -> impl IntoResponse {
    let engine = crate::orchestration::OrchestrationEngine::new(&state.config);
    match engine
        .memory()
        .store(
            &agent_id,
            &payload.key,
            &payload.content,
            payload.importance.unwrap_or(0.5),
        )
        .await
    {
        Ok(m) => Json(ApiEnvelope::ok(
            json!({ "memory": m }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

// ============================================================
// Marketplace handlers
// ============================================================

async fn list_marketplace_agents(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let mp = crate::marketplace::AgentMarketplace::new(&state.config);
    let agents = mp.list().await;
    Json(ApiEnvelope::ok(
        json!({ "agents": agents }),
        crate::models::new_id(),
    ))
    .into_response()
}

#[derive(Debug, Deserialize)]
struct PublishAgentReq {
    name: String,
    description: String,
    author_id: String,
    author_name: String,
    category: String,
    tags: Vec<String>,
    system_prompt: String,
    tools: Option<Vec<String>>,
    price_tiers: Option<Vec<serde_json::Value>>,
}

async fn publish_agent(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<PublishAgentReq>,
) -> impl IntoResponse {
    let mp = crate::marketplace::AgentMarketplace::new(&state.config);
    let agent = crate::marketplace::MarketplaceAgent {
        id: String::new(),
        name: payload.name,
        description: payload.description,
        author_id: payload.author_id,
        author_name: payload.author_name,
        category: payload.category,
        tags: payload.tags,
        version: String::new(),
        system_prompt: payload.system_prompt,
        tools: payload.tools.unwrap_or_default(),
        model_config: HashMap::new(),
        price_tiers: payload
            .price_tiers
            .unwrap_or_default()
            .into_iter()
            .filter_map(|v| serde_json::from_value(v).ok())
            .collect(),
        forked_from: None,
        stars: 0,
        forks: 0,
        downloads: 0,
        rating: 0.0,
        is_verified: false,
        created_at: String::new(),
        updated_at: String::new(),
    };

    match mp.publish(agent).await {
        Ok(a) => Json(ApiEnvelope::ok(
            json!({ "agent": a }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn get_marketplace_agent(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mp = crate::marketplace::AgentMarketplace::new(&state.config);
    match mp.get(&id).await {
        Some(a) => Json(ApiEnvelope::ok(
            json!({ "agent": a }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Agent not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

#[derive(Debug, Deserialize)]
struct ForkAgentReq {
    forked_by: String,
    fork_name: String,
}

async fn fork_agent(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<ForkAgentReq>,
) -> impl IntoResponse {
    let mp = crate::marketplace::AgentMarketplace::new(&state.config);
    match mp.fork(&id, &payload.forked_by, &payload.fork_name).await {
        Ok(a) => Json(ApiEnvelope::ok(
            json!({ "agent": a }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

#[derive(Debug, Deserialize)]
struct PurchaseAgentReq {
    buyer_id: String,
    tier: String,
}

async fn purchase_agent(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<PurchaseAgentReq>,
) -> impl IntoResponse {
    let mp = crate::marketplace::AgentMarketplace::new(&state.config);
    match mp.purchase(&id, &payload.buyer_id, &payload.tier).await {
        Ok(p) => Json(ApiEnvelope::ok(
            json!({ "purchase": p }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn search_marketplace(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mp = crate::marketplace::AgentMarketplace::new(&state.config);
    let query = params.get("q").map(|s| s.as_str()).unwrap_or("");
    let category = params.get("category").map(|s| s.as_str());
    let agents = mp.search(query, category).await;
    Json(ApiEnvelope::ok(
        json!({ "agents": agents }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn marketplace_stats(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let mp = crate::marketplace::AgentMarketplace::new(&state.config);
    let stats = mp.stats().await;
    Json(ApiEnvelope::ok(
        json!({ "stats": stats }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Triage handlers
// ============================================================

async fn list_triaged_findings(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let triage = crate::triage::VulnerabilityTriage::new(&state.config);
    let findings = triage.list().await;
    Json(ApiEnvelope::ok(
        json!({ "findings": findings }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn triage_findings(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<Vec<serde_json::Value>>,
) -> impl IntoResponse {
    let triage = crate::triage::VulnerabilityTriage::new(&state.config);
    let findings: Vec<crate::triage::RawFinding> = payload
        .into_iter()
        .filter_map(|v| serde_json::from_value(v).ok())
        .collect();
    match triage.triage_batch(findings).await {
        Ok(f) => Json(ApiEnvelope::ok(
            json!({ "findings": f }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn get_triaged_finding(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let triage = crate::triage::VulnerabilityTriage::new(&state.config);
    match triage.get(&id).await {
        Some(f) => Json(ApiEnvelope::ok(
            json!({ "finding": f }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Finding not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn accept_finding(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let triage = crate::triage::VulnerabilityTriage::new(&state.config);
    match triage.accept(&id).await {
        Ok(()) => Json(ApiEnvelope::ok(
            json!({ "success": true }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn resolve_finding(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let triage = crate::triage::VulnerabilityTriage::new(&state.config);
    match triage.resolve(&id).await {
        Ok(()) => Json(ApiEnvelope::ok(
            json!({ "success": true }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn triage_summary(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let triage = crate::triage::VulnerabilityTriage::new(&state.config);
    let summary = triage.summary().await;
    Json(ApiEnvelope::ok(
        json!({ "summary": summary }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Billing handlers
// ============================================================

async fn get_subscription(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let billing = crate::billing_v2::BillingManager::new(&state.config);
    let user_id = params.get("user_id").map(|s| s.as_str()).unwrap_or("");
    match billing.get_subscription(user_id).await {
        Some(s) => Json(ApiEnvelope::ok(
            json!({ "subscription": s }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "No subscription found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

#[derive(Debug, Deserialize)]
struct CreateSubscriptionReq {
    user_id: String,
    tier: String,
    billing_cycle: Option<String>,
}

async fn create_subscription(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<CreateSubscriptionReq>,
) -> impl IntoResponse {
    let tier = match payload.tier.as_str() {
        "free" => crate::billing_v2::SubscriptionTier::Free,
        "pro" => crate::billing_v2::SubscriptionTier::Pro,
        "team" => crate::billing_v2::SubscriptionTier::Team,
        "enterprise" => crate::billing_v2::SubscriptionTier::Enterprise,
        _ => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::ValidationError,
                    message: "Invalid tier".into(),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response()
        }
    };
    let billing = crate::billing_v2::BillingManager::new(&state.config);
    let cycle = payload.billing_cycle.as_deref().unwrap_or("monthly");
    match billing
        .create_subscription(&payload.user_id, tier, cycle)
        .await
    {
        Ok(s) => Json(ApiEnvelope::ok(
            json!({ "subscription": s }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn check_quota(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let billing = crate::billing_v2::BillingManager::new(&state.config);
    let user_id = params.get("user_id").map(|s| s.as_str()).unwrap_or("");
    match billing.check_quota(user_id).await {
        Ok(q) => Json(ApiEnvelope::ok(
            json!({ "quota": q }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn list_credits(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let _billing = crate::billing_v2::BillingManager::new(&state.config);
    // Return empty list for now
    Json(ApiEnvelope::ok(
        json!({ "credits": [] }),
        crate::models::new_id(),
    ))
    .into_response()
}

#[derive(Debug, Deserialize)]
struct PurchaseCreditsReq {
    user_id: String,
    tokens: u64,
}

async fn purchase_credits(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<PurchaseCreditsReq>,
) -> impl IntoResponse {
    let billing = crate::billing_v2::BillingManager::new(&state.config);
    match billing
        .purchase_credits(&payload.user_id, payload.tokens)
        .await
    {
        Ok(c) => Json(ApiEnvelope::ok(
            json!({ "credit": c }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn list_usage(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let _billing = crate::billing_v2::BillingManager::new(&state.config);
    // Return empty list for now
    Json(ApiEnvelope::ok(
        json!({ "usage": [] }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn billing_summary(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let billing = crate::billing_v2::BillingManager::new(&state.config);
    let summary = billing.summary().await;
    Json(ApiEnvelope::ok(
        json!({ "summary": summary }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Enterprise SSO handlers
// ============================================================

async fn list_sso_providers(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let sso = crate::enterprise::SsoManager::new(&state.config);
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let providers = sso.list_providers(tenant_id).await;
    Json(ApiEnvelope::ok(
        json!({ "providers": providers }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn register_sso_provider(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let sso = crate::enterprise::SsoManager::new(&state.config);
    let provider: crate::enterprise::SsoProvider = match serde_json::from_value(payload) {
        Ok(p) => p,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::ValidationError,
                    message: format!("Invalid provider: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response()
        }
    };
    match sso.register_provider(provider).await {
        Ok(p) => Json(ApiEnvelope::ok(
            json!({ "provider": p }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn get_sso_provider(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let sso = crate::enterprise::SsoManager::new(&state.config);
    match sso.get_provider(&id).await {
        Some(p) => Json(ApiEnvelope::ok(
            json!({ "provider": p }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Provider not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn remove_sso_provider(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let sso = crate::enterprise::SsoManager::new(&state.config);
    let removed = sso.remove_provider(&id).await;
    Json(ApiEnvelope::ok(
        json!({ "removed": removed }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn build_sso_auth_url(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let sso = crate::enterprise::SsoManager::new(&state.config);
    let redirect_uri = params.get("redirect_uri").map(|s| s.as_str()).unwrap_or("");
    let state_param = params.get("state").map(|s| s.as_str()).unwrap_or("");
    match sso.get_provider(&id).await {
        Some(p) => match sso.build_oidc_auth_url(&p, redirect_uri, state_param) {
            Ok(url) => Json(ApiEnvelope::ok(
                json!({ "auth_url": url }),
                crate::models::new_id(),
            ))
            .into_response(),
            Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::ValidationError,
                    message: e.to_string(),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response(),
        },
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Provider not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

// ============================================================
// RBAC handlers
// ============================================================

async fn list_roles(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let rbac = crate::enterprise::RbacManager::new();
    let roles = rbac.list_roles().await;
    Json(ApiEnvelope::ok(
        json!({ "roles": roles }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn create_role(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let rbac = crate::enterprise::RbacManager::new();
    let name = payload["name"].as_str().unwrap_or("");
    let permissions: Vec<crate::enterprise::Permission> = payload["permissions"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| serde_json::from_value(v.clone()).ok())
                .collect()
        })
        .unwrap_or_default();
    match rbac.create_role(name, permissions).await {
        Ok(r) => Json(ApiEnvelope::ok(
            json!({ "role": r }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn assign_role(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let rbac = crate::enterprise::RbacManager::new();
    let user_id = payload["user_id"].as_str().unwrap_or("");
    let role_id = payload["role_id"].as_str().unwrap_or("");
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let assigned_by = payload["assigned_by"].as_str().unwrap_or("");
    match rbac
        .assign_role(user_id, role_id, tenant_id, assigned_by)
        .await
    {
        Ok(a) => Json(ApiEnvelope::ok(
            json!({ "assignment": a }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn get_user_permissions(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(user_id): Path<String>,
) -> impl IntoResponse {
    let rbac = crate::enterprise::RbacManager::new();
    let roles = rbac.get_user_roles(&user_id).await;
    Json(ApiEnvelope::ok(
        json!({ "roles": roles }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Audit log handlers
// ============================================================

async fn query_audit_logs(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let audit = crate::enterprise::AuditLogManager::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let action = params.get("action").map(|s| s.as_str());
    let limit = params
        .get("limit")
        .and_then(|s| s.parse().ok())
        .unwrap_or(100);
    let entries = audit.query(tenant_id, action, limit).await;
    Json(ApiEnvelope::ok(
        json!({ "entries": entries }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn list_siem_destinations(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    Json(ApiEnvelope::ok(
        json!({ "destinations": [] }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn add_siem_destination(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let audit = crate::enterprise::AuditLogManager::new();
    let dest: crate::enterprise::SiemDestination = match serde_json::from_value(payload) {
        Ok(d) => d,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::ValidationError,
                    message: format!("Invalid destination: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response()
        }
    };
    audit.add_siem_destination(dest).await;
    Json(ApiEnvelope::ok(
        json!({ "success": true }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Agent CI/CD handlers
// ============================================================

async fn list_pipelines(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let cicd = crate::agent_dev::AgentCiCd::new(&state.config);
    let pipelines = cicd.list_pipelines().await;
    Json(ApiEnvelope::ok(
        json!({ "pipelines": pipelines }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn create_pipeline(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let cicd = crate::agent_dev::AgentCiCd::new(&state.config);
    let agent_id = payload["agent_id"].as_str().unwrap_or("");
    let stage = match payload["stage"].as_str().unwrap_or("test") {
        "lint" => crate::agent_dev::PipelineStage::Lint,
        "evaluate" => crate::agent_dev::PipelineStage::Evaluate,
        "deploy" => crate::agent_dev::PipelineStage::Deploy,
        _ => crate::agent_dev::PipelineStage::Test,
    };
    let run = cicd.create_pipeline(agent_id, stage).await;
    Json(ApiEnvelope::ok(
        json!({ "pipeline": run }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn get_pipeline(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let cicd = crate::agent_dev::AgentCiCd::new(&state.config);
    match cicd.get_pipeline(&id).await {
        Some(p) => Json(ApiEnvelope::ok(
            json!({ "pipeline": p }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Pipeline not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn run_agent_tests(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let cicd = crate::agent_dev::AgentCiCd::new(&state.config);
    let agent_id = payload["agent_id"].as_str().unwrap_or("");
    let system_prompt = payload["system_prompt"].as_str().unwrap_or("");
    let test_cases: Vec<crate::agent_dev::AgentTestCase> = payload["test_cases"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| serde_json::from_value(v.clone()).ok())
                .collect()
        })
        .unwrap_or_default();
    match cicd.run_tests(agent_id, system_prompt, test_cases).await {
        Ok(r) => Json(ApiEnvelope::ok(
            json!({ "results": r }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn evaluate_agent(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let cicd = crate::agent_dev::AgentCiCd::new(&state.config);
    let agent_id = payload["agent_id"].as_str().unwrap_or("");
    let results: Vec<crate::agent_dev::AgentTestResult> = payload["results"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| serde_json::from_value(v.clone()).ok())
                .collect()
        })
        .unwrap_or_default();
    let eval = cicd.evaluate(agent_id, results).await;
    Json(ApiEnvelope::ok(
        json!({ "evaluation": eval }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Agent playground handlers
// ============================================================

async fn list_playground_sessions(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let pg = crate::agent_dev::AgentPlayground::new(&state.config);
    let sessions = pg.list_sessions().await;
    Json(ApiEnvelope::ok(
        json!({ "sessions": sessions }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn create_playground_session(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let pg = crate::agent_dev::AgentPlayground::new(&state.config);
    let system_prompt = payload["system_prompt"].as_str().unwrap_or("");
    let agent_id = payload["agent_id"].as_str();
    match pg.create_session(system_prompt, agent_id).await {
        Ok(s) => Json(ApiEnvelope::ok(
            json!({ "session": s }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn playground_chat(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let pg = crate::agent_dev::AgentPlayground::new(&state.config);
    let message = payload["message"].as_str().unwrap_or("");
    match pg.chat(&id, message).await {
        Ok((content, tokens, cost)) => Json(ApiEnvelope::ok(
            json!({ "content": content, "tokens": tokens, "cost_usd": cost }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

// ============================================================
// Agent templates handlers
// ============================================================

async fn list_templates(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let lib = crate::agent_dev::AgentTemplateLibrary::new();
    let category = params.get("category").map(|s| s.as_str());
    let templates = match category {
        Some(cat) => lib.list_by_category(cat).await,
        None => lib.list().await,
    };
    Json(ApiEnvelope::ok(
        json!({ "templates": templates }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn search_templates(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let lib = crate::agent_dev::AgentTemplateLibrary::new();
    let q = params.get("q").map(|s| s.as_str()).unwrap_or("");
    let templates = lib.search(q).await;
    Json(ApiEnvelope::ok(
        json!({ "templates": templates }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Cost optimizer handlers
// ============================================================

async fn list_cost_tiers(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let opt = crate::agent_dev::CostOptimizer::new(&state.config);
    Json(ApiEnvelope::ok(
        json!({ "tiers": opt.tiers() }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn select_cost_model(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let opt = crate::agent_dev::CostOptimizer::new(&state.config);
    let min_quality = params
        .get("min_quality")
        .and_then(|s| s.parse().ok())
        .unwrap_or(0.8);
    let context = params
        .get("context")
        .and_then(|s| s.parse().ok())
        .unwrap_or(4000);
    match opt.select_model(min_quality, context) {
        Some(tier) => Json(ApiEnvelope::ok(
            json!({ "model": tier }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "No model meets quality bar".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

// ============================================================
// Guardrails handlers
// ============================================================

async fn check_guardrails(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let engine = crate::guardrails::GuardrailEngine::new(&state.config);
    let content = payload["content"].as_str().unwrap_or("");
    let context = payload["context"].as_str();
    match engine.check(content, context).await {
        Ok(results) => Json(ApiEnvelope::ok(
            json!({ "results": results }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn list_guardrail_policies(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let engine = crate::guardrails::GuardrailEngine::new(&state.config);
    let policies = engine.list_policies().await;
    Json(ApiEnvelope::ok(
        json!({ "policies": policies }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn add_guardrail_policy(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let engine = crate::guardrails::GuardrailEngine::new(&state.config);
    let policy: crate::guardrails::GuardrailPolicy = match serde_json::from_value(payload) {
        Ok(p) => p,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::ValidationError,
                    message: format!("Invalid policy: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response()
        }
    };
    match engine.add_policy(policy).await {
        Ok(()) => Json(ApiEnvelope::ok(
            json!({ "success": true }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

// ============================================================
// Memory (vector DB) handlers
// ============================================================

async fn memory_store(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::memory::MemoryManager::new(&state.config);
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let agent_id = payload["agent_id"].as_str().unwrap_or("");
    let session_id = payload["session_id"].as_str();
    let content = payload["content"].as_str().unwrap_or("");
    let importance = payload["importance"].as_f64().unwrap_or(0.5) as f32;
    let metadata: HashMap<String, String> = payload["metadata"]
        .as_object()
        .map(|o| {
            o.iter()
                .map(|(k, v)| (k.clone(), v.as_str().unwrap_or("").to_string()))
                .collect()
        })
        .unwrap_or_default();
    // Use provided embedding or fall back to deterministic local embedding.
    let dim = std::env::var("WIREDESK_EMBEDDING_DIM")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(256);
    let embedding: Vec<f32> = payload["embedding"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_f64().map(|f| f as f32))
                .collect()
        })
        .unwrap_or_else(|| crate::memory::local_embed(content, dim));
    match mgr
        .store(
            tenant_id, agent_id, session_id, content, embedding, metadata, importance,
        )
        .await
    {
        Ok(r) => Json(ApiEnvelope::ok(
            json!({ "record": r }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn memory_search(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::memory::MemoryManager::new(&state.config);
    let agent_id = payload["agent_id"].as_str().unwrap_or("");
    let query = payload["query"].as_str().unwrap_or("");
    let limit = payload["limit"].as_u64().unwrap_or(20) as usize;
    let min_score = payload["min_score"].as_f64().unwrap_or(0.0) as f32;
    let dim = std::env::var("WIREDESK_EMBEDDING_DIM")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(256);
    let embedding: Vec<f32> = payload["embedding"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_f64().map(|f| f as f32))
                .collect()
        })
        .unwrap_or_else(|| crate::memory::local_embed(query, dim));
    let results = mgr.search(agent_id, &embedding, limit, min_score).await;
    Json(ApiEnvelope::ok(
        json!({ "results": results }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn memory_list(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::memory::MemoryManager::new(&state.config);
    let agent_id = params.get("agent_id").map(|s| s.as_str()).unwrap_or("");
    let limit = params
        .get("limit")
        .and_then(|s| s.parse().ok())
        .unwrap_or(50);
    let records = mgr.list(agent_id, limit).await;
    Json(ApiEnvelope::ok(
        json!({ "records": records }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn memory_get(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mgr = crate::memory::MemoryManager::new(&state.config);
    match mgr.get(&id).await {
        Some(r) => Json(ApiEnvelope::ok(
            json!({ "record": r }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Memory not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn memory_delete(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mgr = crate::memory::MemoryManager::new(&state.config);
    let removed = mgr.delete(&id).await;
    Json(ApiEnvelope::ok(
        json!({ "removed": removed }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn memory_usage(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::memory::MemoryManager::new(&state.config);
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let (bytes, count) = mgr.usage(tenant_id).await;
    Json(ApiEnvelope::ok(
        json!({ "bytes": bytes, "records": count }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Observability handlers
// ============================================================

async fn observability_summary(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::observability::ObservabilityManager::new(&state.config);
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let summary = mgr.summary(tenant_id).await;
    Json(ApiEnvelope::ok(
        json!({ "summary": summary }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn observability_record(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::observability::ObservabilityManager::new(&state.config);
    let metric: crate::observability::RunMetric = match serde_json::from_value(payload) {
        Ok(m) => m,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::ValidationError,
                    message: format!("Invalid metric: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response()
        }
    };
    match mgr.record(metric).await {
        Ok(()) => Json(ApiEnvelope::ok(
            json!({ "success": true }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn observability_anomalies(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::observability::ObservabilityManager::new(&state.config);
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let limit = params
        .get("limit")
        .and_then(|s| s.parse().ok())
        .unwrap_or(50);
    let anomalies = mgr.list_anomalies(tenant_id, limit).await;
    Json(ApiEnvelope::ok(
        json!({ "anomalies": anomalies }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn observability_export(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::observability::ObservabilityManager::new(&state.config);
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let metrics = mgr.export(tenant_id).await;
    Json(ApiEnvelope::ok(
        json!({ "metrics": metrics }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Agent versioning handlers
// ============================================================

async fn version_commit(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let vm = crate::versioning::VersionManager::new();
    let agent_id = payload["agent_id"].as_str().unwrap_or("");
    let system_prompt = payload["system_prompt"].as_str().unwrap_or("");
    let tools: Vec<String> = payload["tools"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    let model = payload["model"].as_str();
    let config_json = payload["config_json"].as_str().unwrap_or("{}");
    let message = payload["message"].as_str().unwrap_or("");
    let created_by = payload["created_by"].as_str().unwrap_or("");
    match vm
        .commit(
            agent_id,
            system_prompt,
            tools,
            model,
            config_json,
            message,
            created_by,
        )
        .await
    {
        Ok(v) => Json(ApiEnvelope::ok(
            json!({ "version": v }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn version_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let vm = crate::versioning::VersionManager::new();
    let agent_id = params.get("agent_id").map(|s| s.as_str()).unwrap_or("");
    let versions = vm.list(agent_id).await;
    Json(ApiEnvelope::ok(
        json!({ "versions": versions }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn version_current(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let vm = crate::versioning::VersionManager::new();
    let agent_id = params.get("agent_id").map(|s| s.as_str()).unwrap_or("");
    match vm.current(agent_id).await {
        Some(v) => Json(ApiEnvelope::ok(
            json!({ "version": v }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "No versions".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn version_rollback(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let vm = crate::versioning::VersionManager::new();
    let agent_id = payload["agent_id"].as_str().unwrap_or("");
    let target = payload["target_version"].as_u64().unwrap_or(1) as u32;
    let created_by = payload["created_by"].as_str().unwrap_or("");
    match vm.rollback(agent_id, target, created_by).await {
        Ok(v) => Json(ApiEnvelope::ok(
            json!({ "version": v }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn version_diff(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let vm = crate::versioning::VersionManager::new();
    let agent_id = params.get("agent_id").map(|s| s.as_str()).unwrap_or("");
    let from = params.get("from").and_then(|s| s.parse().ok()).unwrap_or(1);
    let to = params.get("to").and_then(|s| s.parse().ok()).unwrap_or(1);
    match vm.diff(agent_id, from, to).await {
        Ok(changed) => Json(ApiEnvelope::ok(
            json!({ "changed": changed }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

// ============================================================
// Integrations handlers
// ============================================================

async fn integrations_list(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::integrations::IntegrationManager::new(&state.config);
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let conns = mgr.list(tenant_id).await;
    Json(ApiEnvelope::ok(
        json!({ "connections": conns }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn integrations_connect(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::integrations::IntegrationManager::new(&state.config);
    let conn: crate::integrations::IntegrationConnection = match serde_json::from_value(payload) {
        Ok(c) => c,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::ValidationError,
                    message: format!("Invalid connection: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response()
        }
    };
    match mgr.connect(conn).await {
        Ok(c) => Json(ApiEnvelope::ok(
            json!({ "connection": c }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn integrations_get(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mgr = crate::integrations::IntegrationManager::new(&state.config);
    match mgr.get(&id).await {
        Some(c) => Json(ApiEnvelope::ok(
            json!({ "connection": c }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Connection not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn integrations_disconnect(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mgr = crate::integrations::IntegrationManager::new(&state.config);
    let removed = mgr.disconnect(&id).await;
    Json(ApiEnvelope::ok(
        json!({ "removed": removed }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn integrations_execute(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::integrations::IntegrationManager::new(&state.config);
    let action: crate::integrations::IntegrationAction = match serde_json::from_value(payload) {
        Ok(a) => a,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::ValidationError,
                    message: format!("Invalid action: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response()
        }
    };
    match mgr.execute(&id, action).await {
        Ok(r) => Json(ApiEnvelope::ok(
            json!({ "result": r }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn integrations_results(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::integrations::IntegrationManager::new(&state.config);
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let limit = params
        .get("limit")
        .and_then(|s| s.parse().ok())
        .unwrap_or(50);
    let results = mgr.results(tenant_id, limit).await;
    Json(ApiEnvelope::ok(
        json!({ "results": results }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// API gateway handlers
// ============================================================

async fn gateway_list_keys(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let gw = crate::api_gateway::ApiGateway::new(&state.config);
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let team_id = params.get("team_id").map(|s| s.as_str());
    let keys = gw.list(tenant_id, team_id).await;
    Json(ApiEnvelope::ok(
        json!({ "keys": keys }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn gateway_issue_key(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let gw = crate::api_gateway::ApiGateway::new(&state.config);
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let team_id = payload["team_id"].as_str().unwrap_or("");
    let name = payload["name"].as_str().unwrap_or("");
    let scopes: Vec<String> = payload["scopes"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    let quota = payload["quota"].as_u64().unwrap_or(0);
    let window = payload["window"].as_str().unwrap_or("month");
    match gw
        .issue(tenant_id, team_id, name, scopes, quota, window)
        .await
    {
        Ok(k) => Json(ApiEnvelope::ok(
            json!({ "key": k }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn gateway_revoke_key(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let gw = crate::api_gateway::ApiGateway::new(&state.config);
    let removed = gw.revoke(&id).await;
    Json(ApiEnvelope::ok(
        json!({ "removed": removed }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn gateway_reset_key(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let gw = crate::api_gateway::ApiGateway::new(&state.config);
    let reset = gw.reset_usage(&id).await;
    Json(ApiEnvelope::ok(
        json!({ "reset": reset }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Growth handlers
// ============================================================

async fn referral_create_code(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let rm = crate::growth::ReferralManager::new(&state.config);
    let user_id = payload["user_id"].as_str().unwrap_or("");
    match rm.create_code(user_id).await {
        Ok(c) => Json(ApiEnvelope::ok(
            json!({ "code": c }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn referral_stats(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let rm = crate::growth::ReferralManager::new(&state.config);
    let code = params.get("code").map(|s| s.as_str()).unwrap_or("");
    match rm.stats(code).await {
        Some(c) => Json(ApiEnvelope::ok(
            json!({ "stats": c }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Referral code not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn referral_convert(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let rm = crate::growth::ReferralManager::new(&state.config);
    let code = payload["referral_code"].as_str().unwrap_or("");
    let user_id = payload["referred_user_id"].as_str().unwrap_or("");
    let plan = payload["plan"].as_str().unwrap_or("free");
    let mrr = payload["mrr_usd"].as_f64().unwrap_or(0.0);
    match rm.record_conversion(code, user_id, plan, mrr).await {
        Ok(c) => Json(ApiEnvelope::ok(
            json!({ "conversion": c }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn usage_alerts_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::growth::UsageAlertManager::new();
    let user_id = params.get("user_id").map(|s| s.as_str()).unwrap_or("");
    let alerts = mgr.list(user_id).await;
    Json(ApiEnvelope::ok(
        json!({ "alerts": alerts }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn usage_alerts_evaluate(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::growth::UsageAlertManager::new();
    let user_id = payload["user_id"].as_str().unwrap_or("");
    let resource = payload["resource"].as_str().unwrap_or("tokens");
    let used = payload["used"].as_u64().unwrap_or(0);
    let quota = payload["quota"].as_u64().unwrap_or(0);
    let alert = mgr.evaluate(user_id, resource, used, quota).await;
    Json(ApiEnvelope::ok(
        json!({ "alert": alert }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn run_marketplace_listings(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let m = crate::growth::RunMarketplace::new();
    let listings = m.list().await;
    Json(ApiEnvelope::ok(
        json!({ "listings": listings }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn run_marketplace_create(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let m = crate::growth::RunMarketplace::new();
    let seller_id = payload["seller_id"].as_str().unwrap_or("");
    let agent_id = payload["agent_id"].as_str().unwrap_or("");
    let title = payload["title"].as_str().unwrap_or("");
    let description = payload["description"].as_str().unwrap_or("");
    let price = payload["price_per_run_usd"].as_f64().unwrap_or(0.0);
    match m
        .create_listing(seller_id, agent_id, title, description, price)
        .await
    {
        Ok(l) => Json(ApiEnvelope::ok(
            json!({ "listing": l }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn run_marketplace_purchase(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let m = crate::growth::RunMarketplace::new();
    let listing_id = payload["listing_id"].as_str().unwrap_or("");
    let buyer_id = payload["buyer_id"].as_str().unwrap_or("");
    match m.purchase(listing_id, buyer_id).await {
        Ok(p) => Json(ApiEnvelope::ok(
            json!({ "purchase": p }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn prepay_quote(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let monthly = params
        .get("monthly_price_usd")
        .and_then(|s| s.parse().ok())
        .unwrap_or(49.0);
    let quote = crate::growth::annual_prepay_quote(monthly);
    Json(ApiEnvelope::ok(
        json!({ "quote": quote }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Artifact & cache handlers
// ============================================================

async fn artifacts_list(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let store = crate::artifacts::ArtifactStore::new(&state.config);
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let limit = params
        .get("limit")
        .and_then(|s| s.parse().ok())
        .unwrap_or(50);
    let items = store.list(tenant_id, limit).await;
    Json(ApiEnvelope::ok(
        json!({ "artifacts": items }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn artifacts_put(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let store = crate::artifacts::ArtifactStore::new(&state.config);
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let agent_id = payload["agent_id"].as_str();
    let name = payload["name"].as_str().unwrap_or("");
    let content_type = payload["content_type"]
        .as_str()
        .unwrap_or("application/octet-stream");
    let content_b64 = payload["content_base64"].as_str().unwrap_or("");
    use base64::Engine;
    let bytes = match base64::engine::general_purpose::STANDARD.decode(content_b64.as_bytes()) {
        Ok(b) => b,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::ValidationError,
                    message: format!("Invalid base64: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response()
        }
    };
    match store
        .put(tenant_id, agent_id, name, content_type, &bytes)
        .await
    {
        Ok(a) => Json(ApiEnvelope::ok(
            json!({ "artifact": a }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn artifacts_get(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let store = crate::artifacts::ArtifactStore::new(&state.config);
    match store.get(&id).await {
        Some(a) => Json(ApiEnvelope::ok(
            json!({ "artifact": a }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Artifact not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn artifacts_delete(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let store = crate::artifacts::ArtifactStore::new(&state.config);
    let removed = store.delete(&id).await;
    Json(ApiEnvelope::ok(
        json!({ "removed": removed }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn cache_stats(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let cache = crate::artifacts::ResultCache::new();
    let (hits, tokens_saved, cost_saved) = cache.stats().await;
    Json(ApiEnvelope::ok(
        json!({ "hits": hits, "tokens_saved": tokens_saved, "cost_saved_usd": cost_saved }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Agent message bus handlers
// ============================================================

async fn bus_publish(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let bus = crate::agent_bus::AgentBus::new();
    let msg: crate::agent_bus::AgentMessage = match serde_json::from_value(payload) {
        Ok(m) => m,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::ValidationError,
                    message: format!("Invalid message: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response()
        }
    };
    match bus.publish(msg).await {
        Ok(m) => Json(ApiEnvelope::ok(
            json!({ "message": m }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn bus_inbox(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(agent_id): Path<String>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let bus = crate::agent_bus::AgentBus::new();
    let drain = params
        .get("drain")
        .map(|v| v == "true" || v == "1")
        .unwrap_or(false);
    let messages = bus.inbox(&agent_id, drain).await;
    Json(ApiEnvelope::ok(
        json!({ "messages": messages }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn bus_channels(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let bus = crate::agent_bus::AgentBus::new();
    let channels = bus.channels().await;
    Json(ApiEnvelope::ok(
        json!({ "channels": channels }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn bus_channel_messages(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(channel): Path<String>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let bus = crate::agent_bus::AgentBus::new();
    let since = params
        .get("since")
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let limit = params
        .get("limit")
        .and_then(|s| s.parse().ok())
        .unwrap_or(50);
    let messages = bus.channel_messages(&channel, since, limit).await;
    Json(ApiEnvelope::ok(
        json!({ "messages": messages }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn bus_subscribe(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let bus = crate::agent_bus::AgentBus::new();
    let agent_id = payload["agent_id"].as_str().unwrap_or("");
    let channel = payload["channel"].as_str().unwrap_or("");
    match bus.subscribe(agent_id, channel).await {
        Ok(s) => Json(ApiEnvelope::ok(
            json!({ "subscription": s }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn bus_subscriptions(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(agent_id): Path<String>,
) -> impl IntoResponse {
    let bus = crate::agent_bus::AgentBus::new();
    let subs = bus.subscriptions(&agent_id).await;
    Json(ApiEnvelope::ok(
        json!({ "subscriptions": subs }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Streaming trace handlers
// ============================================================

async fn streaming_start(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let tm = crate::streaming::TraceManager::new();
    let run_id = payload["run_id"].as_str().unwrap_or("");
    let agent_id = payload["agent_id"].as_str().unwrap_or("");
    match tm.start(run_id, agent_id).await {
        Ok(t) => Json(ApiEnvelope::ok(
            json!({ "trace": t }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn streaming_push(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(run_id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let tm = crate::streaming::TraceManager::new();
    let event_type = payload["event_type"].as_str().unwrap_or("thought");
    let agent_id = payload["agent_id"].as_str();
    let content = payload["content"].as_str().unwrap_or("");
    let tokens = payload["tokens"].as_u64().unwrap_or(0);
    let cost = payload["cost_usd"].as_f64().unwrap_or(0.0);
    match tm
        .push(&run_id, event_type, agent_id, content, tokens, cost)
        .await
    {
        Ok(e) => Json(ApiEnvelope::ok(
            json!({ "event": e }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn streaming_get(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(run_id): Path<String>,
) -> impl IntoResponse {
    let tm = crate::streaming::TraceManager::new();
    match tm.get(&run_id).await {
        Some(t) => Json(ApiEnvelope::ok(
            json!({ "trace": t }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Run not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn streaming_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let tm = crate::streaming::TraceManager::new();
    let runs = tm.list().await;
    Json(ApiEnvelope::ok(
        json!({ "runs": runs }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Approval workflow handlers
// ============================================================

async fn approvals_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::approvals::ApprovalManager::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let limit = params
        .get("limit")
        .and_then(|s| s.parse().ok())
        .unwrap_or(50);
    let reqs = mgr.list(tenant_id, limit).await;
    Json(ApiEnvelope::ok(
        json!({ "requests": reqs }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn approvals_pending(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::approvals::ApprovalManager::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let reqs = mgr.pending(tenant_id).await;
    Json(ApiEnvelope::ok(
        json!({ "requests": reqs }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn approvals_request(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::approvals::ApprovalManager::new();
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let agent_id = payload["agent_id"].as_str().unwrap_or("");
    let run_id = payload["run_id"].as_str();
    let action = payload["action"].as_str().unwrap_or("");
    let description = payload["description"].as_str().unwrap_or("");
    let risk = match payload["risk"].as_str().unwrap_or("high") {
        "low" => crate::approvals::RiskLevel::Low,
        "medium" => crate::approvals::RiskLevel::Medium,
        "critical" => crate::approvals::RiskLevel::Critical,
        _ => crate::approvals::RiskLevel::High,
    };
    let params: HashMap<String, String> = payload["params"]
        .as_object()
        .map(|o| {
            o.iter()
                .map(|(k, v)| (k.clone(), v.as_str().unwrap_or("").to_string()))
                .collect()
        })
        .unwrap_or_default();
    let requested_by = payload["requested_by"].as_str().unwrap_or("");
    match mgr
        .request(
            tenant_id,
            agent_id,
            run_id,
            action,
            description,
            risk,
            params,
            requested_by,
        )
        .await
    {
        Ok(r) => Json(ApiEnvelope::ok(
            json!({ "request": r }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn approvals_get(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mgr = crate::approvals::ApprovalManager::new();
    match mgr.get(&id).await {
        Some(r) => Json(ApiEnvelope::ok(
            json!({ "request": r }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Request not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn approvals_resolve(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::approvals::ApprovalManager::new();
    let approve = payload["approve"].as_bool().unwrap_or(false);
    let reviewer = payload["reviewer"].as_str().unwrap_or("");
    let note = payload["note"].as_str();
    match mgr.resolve(&id, approve, reviewer, note).await {
        Ok(r) => Json(ApiEnvelope::ok(
            json!({ "request": r }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

// ============================================================
// Fine-tuning handlers
// ============================================================

async fn finetune_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::finetune::FineTuneManager::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let jobs = mgr.list(tenant_id).await;
    Json(ApiEnvelope::ok(
        json!({ "jobs": jobs }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn finetune_create(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::finetune::FineTuneManager::new();
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let name = payload["name"].as_str().unwrap_or("");
    let base_model = payload["base_model"].as_str().unwrap_or("");
    let epochs = payload["epochs"].as_u64().unwrap_or(3) as u32;
    let lr = payload["learning_rate"].as_f64().unwrap_or(0.0);
    match mgr
        .create_job(tenant_id, name, base_model, epochs, lr)
        .await
    {
        Ok(j) => Json(ApiEnvelope::ok(
            json!({ "job": j }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn finetune_get(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mgr = crate::finetune::FineTuneManager::new();
    match mgr.get(&id).await {
        Some(j) => Json(ApiEnvelope::ok(
            json!({ "job": j }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Job not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn finetune_ingest(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::finetune::FineTuneManager::new();
    let example: crate::finetune::TrainingExample = match serde_json::from_value(payload) {
        Ok(e) => e,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::ValidationError,
                    message: format!("Invalid example: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response()
        }
    };
    match mgr.ingest_trace(example).await {
        Ok(()) => Json(ApiEnvelope::ok(
            json!({ "success": true, "count": mgr.trace_count().await }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn finetune_export(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let mgr = crate::finetune::FineTuneManager::new();
    let jsonl = mgr.export_jsonl().await;
    Json(ApiEnvelope::ok(
        json!({ "jsonl": jsonl }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Compliance handlers
// ============================================================

async fn compliance_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::compliance::ComplianceManager::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let reports = mgr.list(tenant_id).await;
    Json(ApiEnvelope::ok(
        json!({ "reports": reports }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn compliance_generate(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::compliance::ComplianceManager::new();
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let framework =
        match crate::compliance::Framework::from_str(payload["framework"].as_str().unwrap_or("")) {
            Some(f) => f,
            None => {
                return Json(ApiEnvelope::<serde_json::Value>::err(
                    crate::error::ApiErrorBody {
                        code: crate::error::ErrorCode::ValidationError,
                        message: "Unknown framework".into(),
                        details: None,
                    },
                    crate::models::new_id(),
                ))
                .into_response()
            }
        };
    let evidence: HashMap<String, Vec<String>> = payload["evidence"]
        .as_object()
        .map(|o| {
            o.iter()
                .map(|(k, v)| {
                    let ev = v
                        .as_array()
                        .map(|a| {
                            a.iter()
                                .filter_map(|x| x.as_str().map(String::from))
                                .collect()
                        })
                        .unwrap_or_default();
                    (k.clone(), ev)
                })
                .collect()
        })
        .unwrap_or_default();
    match mgr.generate(tenant_id, framework, evidence).await {
        Ok(r) => Json(ApiEnvelope::ok(json!({ "report": r, "markdown": crate::compliance::ComplianceManager::to_markdown(&r) }), crate::models::new_id())).into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(crate::error::ApiErrorBody { code: crate::error::ErrorCode::ValidationError, message: e.to_string(), details: None }, crate::models::new_id())).into_response(),
    }
}

async fn compliance_get(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mgr = crate::compliance::ComplianceManager::new();
    match mgr.get(&id).await {
        Some(r) => Json(ApiEnvelope::ok(json!({ "report": r, "markdown": crate::compliance::ComplianceManager::to_markdown(&r) }), crate::models::new_id())).into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(crate::error::ApiErrorBody { code: crate::error::ErrorCode::NotFound, message: "Report not found".into(), details: None }, crate::models::new_id())).into_response(),
    }
}

async fn compliance_frameworks(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let frameworks = [
        crate::compliance::Framework::Soc2Type2,
        crate::compliance::Framework::Iso27001,
        crate::compliance::Framework::PciDss,
        crate::compliance::Framework::Gdpr,
        crate::compliance::Framework::Ccpa,
        crate::compliance::Framework::AiSafety,
    ];
    let list: Vec<serde_json::Value> = frameworks
        .iter()
        .map(|f| json!({ "id": f.as_str(), "controls": f.controls() }))
        .collect();
    Json(ApiEnvelope::ok(
        json!({ "frameworks": list }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Threat intelligence & SBOM handlers
// ============================================================

async fn threat_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::threat_intel::ThreatIntelManager::new();
    let min = params.get("min_severity").map(|s| s.as_str());
    let indicators = mgr.list(min).await;
    Json(ApiEnvelope::ok(
        json!({ "indicators": indicators }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn threat_ingest(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::threat_intel::ThreatIntelManager::new();
    let ind: crate::threat_intel::ThreatIndicator = match serde_json::from_value(payload) {
        Ok(i) => i,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::ValidationError,
                    message: format!("Invalid indicator: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response()
        }
    };
    match mgr.ingest(ind).await {
        Ok(i) => Json(ApiEnvelope::ok(
            json!({ "indicator": i }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn threat_match(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::threat_intel::ThreatIntelManager::new();
    let assets: Vec<(String, String)> = payload["assets"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| {
                    let id = v["asset_id"].as_str()?;
                    let ty = v["asset_type"].as_str().unwrap_or("");
                    Some((id.to_string(), ty.to_string()))
                })
                .collect()
        })
        .unwrap_or_default();
    let matches = mgr.match_assets(assets).await;
    Json(ApiEnvelope::ok(
        json!({ "matches": matches }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn threat_matches(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let mgr = crate::threat_intel::ThreatIntelManager::new();
    let matches = mgr.matches().await;
    Json(ApiEnvelope::ok(
        json!({ "matches": matches }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn sbom_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let mgr = crate::threat_intel::SbomManager::new();
    let sboms = mgr.list().await;
    Json(ApiEnvelope::ok(
        json!({ "sboms": sboms }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn sbom_generate(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::threat_intel::SbomManager::new();
    let project = payload["project"].as_str().unwrap_or("");
    let components: Vec<crate::threat_intel::SbomComponent> = payload["components"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| serde_json::from_value(v.clone()).ok())
                .collect()
        })
        .unwrap_or_default();
    match mgr.generate(project, components).await {
        Ok(s) => Json(ApiEnvelope::ok(
            json!({ "sbom": s, "cyclonedx": crate::threat_intel::SbomManager::to_cyclonedx(&s) }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn sbom_get(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mgr = crate::threat_intel::SbomManager::new();
    match mgr.get(&id).await {
        Some(s) => Json(ApiEnvelope::ok(
            json!({ "sbom": s }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "SBOM not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

// ============================================================
// Cloud & container security handlers
// ============================================================

async fn cspm_evaluate(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::cloud_security::CspmManager::new();
    let provider = payload["provider"].as_str().unwrap_or("");
    let account = payload["account"].as_str().unwrap_or("");
    let resource_type = payload["resource_type"].as_str().unwrap_or("");
    let resource_id = payload["resource_id"].as_str().unwrap_or("");
    let config: HashMap<String, String> = payload["config"]
        .as_object()
        .map(|o| {
            o.iter()
                .map(|(k, v)| (k.clone(), v.as_str().unwrap_or("").to_string()))
                .collect()
        })
        .unwrap_or_default();
    let findings = mgr
        .evaluate(provider, account, resource_type, resource_id, &config)
        .await;
    Json(ApiEnvelope::ok(
        json!({ "findings": findings }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn cspm_findings(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::cloud_security::CspmManager::new();
    let account = params.get("account").map(|s| s.as_str()).unwrap_or("");
    let findings = mgr.findings(account).await;
    Json(ApiEnvelope::ok(
        json!({ "findings": findings }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn cspm_summary(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::cloud_security::CspmManager::new();
    let account = params.get("account").map(|s| s.as_str()).unwrap_or("");
    let (compliant, total, score) = mgr.summary(account).await;
    Json(ApiEnvelope::ok(
        json!({ "compliant": compliant, "total": total, "score": score }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn container_scan_image(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::cloud_security::ContainerSecurity::new();
    let image = payload["image"].as_str().unwrap_or("");
    let config: HashMap<String, String> = payload["config"]
        .as_object()
        .map(|o| {
            o.iter()
                .map(|(k, v)| (k.clone(), v.as_str().unwrap_or("").to_string()))
                .collect()
        })
        .unwrap_or_default();
    let findings = mgr.scan_image(image, &config).await;
    Json(ApiEnvelope::ok(
        json!({ "findings": findings }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn container_scan_k8s(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::cloud_security::ContainerSecurity::new();
    let manifest = payload["manifest"].as_str().unwrap_or("");
    let config: HashMap<String, String> = payload["config"]
        .as_object()
        .map(|o| {
            o.iter()
                .map(|(k, v)| (k.clone(), v.as_str().unwrap_or("").to_string()))
                .collect()
        })
        .unwrap_or_default();
    let findings = mgr.scan_k8s(manifest, &config).await;
    Json(ApiEnvelope::ok(
        json!({ "findings": findings }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Secrets detection handlers
// ============================================================

async fn secrets_scan(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::secrets::SecretsScanner::new();
    let repo = payload["repo"].as_str().unwrap_or("");
    let file = payload["file"].as_str().unwrap_or("");
    let content = payload["content"].as_str().unwrap_or("");
    let findings = mgr.scan(repo, file, content).await;
    Json(ApiEnvelope::ok(
        json!({ "findings": findings }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn secrets_findings(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::secrets::SecretsScanner::new();
    let status = params.get("status").map(|s| s.as_str());
    let findings = mgr.findings(status).await;
    Json(ApiEnvelope::ok(
        json!({ "findings": findings }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn secrets_rotate(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::secrets::SecretsScanner::new();
    let finding_id = payload["finding_id"].as_str().unwrap_or("");
    let requested_by = payload["requested_by"].as_str().unwrap_or("");
    match mgr.request_rotation(finding_id, requested_by).await {
        Ok(j) => Json(ApiEnvelope::ok(
            json!({ "rotation": j }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn secrets_rotations(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let mgr = crate::secrets::SecretsScanner::new();
    let rotations = mgr.rotations().await;
    Json(ApiEnvelope::ok(
        json!({ "rotations": rotations }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Incident response & purple team handlers
// ============================================================

async fn incidents_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::incident::IncidentManager::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let status = params.get("status").and_then(|s| match s.as_str() {
        "open" => Some(crate::incident::IncidentStatus::Open),
        "investigating" => Some(crate::incident::IncidentStatus::Investigating),
        "contained" => Some(crate::incident::IncidentStatus::Contained),
        "resolved" => Some(crate::incident::IncidentStatus::Resolved),
        "closed" => Some(crate::incident::IncidentStatus::Closed),
        _ => None,
    });
    let incidents = mgr.list(tenant_id, status).await;
    Json(ApiEnvelope::ok(
        json!({ "incidents": incidents }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn incidents_create(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::incident::IncidentManager::new();
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let title = payload["title"].as_str().unwrap_or("");
    let severity = match payload["severity"].as_str().unwrap_or("medium") {
        "low" => crate::incident::IncidentSeverity::Low,
        "high" => crate::incident::IncidentSeverity::High,
        "critical" => crate::incident::IncidentSeverity::Critical,
        _ => crate::incident::IncidentSeverity::Medium,
    };
    let description = payload["description"].as_str().unwrap_or("");
    let assets: Vec<String> = payload["affected_assets"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    let automated = payload["automated"].as_bool().unwrap_or(false);
    match mgr
        .create(tenant_id, title, severity, description, assets, automated)
        .await
    {
        Ok(i) => Json(ApiEnvelope::ok(
            json!({ "incident": i }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn incidents_get(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mgr = crate::incident::IncidentManager::new();
    match mgr.get(&id).await {
        Some(i) => Json(ApiEnvelope::ok(
            json!({ "incident": i }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Incident not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn incidents_transition(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::incident::IncidentManager::new();
    let status = match payload["status"].as_str().unwrap_or("") {
        "open" => crate::incident::IncidentStatus::Open,
        "investigating" => crate::incident::IncidentStatus::Investigating,
        "contained" => crate::incident::IncidentStatus::Contained,
        "resolved" => crate::incident::IncidentStatus::Resolved,
        "closed" => crate::incident::IncidentStatus::Closed,
        _ => crate::incident::IncidentStatus::Open,
    };
    let actor = payload["actor"].as_str().unwrap_or("user");
    let detail = payload["detail"].as_str().unwrap_or("");
    match mgr.transition(&id, status, actor, detail).await {
        Ok(i) => Json(ApiEnvelope::ok(
            json!({ "incident": i }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn incidents_auto_contain(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mgr = crate::incident::IncidentManager::new();
    match mgr.auto_contain(&id).await {
        Ok(i) => Json(ApiEnvelope::ok(
            json!({ "incident": i }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn purple_share(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::incident::PurpleTeam::new();
    let exercise_id = payload["exercise_id"].as_str().unwrap_or("");
    let side = if payload["side"].as_str().unwrap_or("red") == "blue" {
        crate::incident::TeamSide::Blue
    } else {
        crate::incident::TeamSide::Red
    };
    let author = payload["author"].as_str().unwrap_or("");
    let title = payload["title"].as_str().unwrap_or("");
    let detail = payload["detail"].as_str().unwrap_or("");
    let technique = payload["mitre_technique"].as_str();
    match mgr
        .share(exercise_id, side, author, title, detail, technique)
        .await
    {
        Ok(f) => Json(ApiEnvelope::ok(
            json!({ "finding": f }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn purple_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::incident::PurpleTeam::new();
    let exercise_id = params.get("exercise_id").map(|s| s.as_str()).unwrap_or("");
    let side = params.get("side").and_then(|s| {
        if s == "blue" {
            Some(crate::incident::TeamSide::Blue)
        } else if s == "red" {
            Some(crate::incident::TeamSide::Red)
        } else {
            None
        }
    });
    let findings = mgr.list(exercise_id, side).await;
    Json(ApiEnvelope::ok(
        json!({ "findings": findings }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn purple_ack(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mgr = crate::incident::PurpleTeam::new();
    match mgr.acknowledge(&id).await {
        Ok(f) => Json(ApiEnvelope::ok(
            json!({ "finding": f }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

// ============================================================
// Attack surface & continuous pentest handlers
// ============================================================

async fn asm_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::attack_surface::AsmManager::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let shadow_only = params
        .get("shadow_only")
        .map(|v| v == "true" || v == "1")
        .unwrap_or(false);
    let assets = mgr.list(tenant_id, shadow_only).await;
    Json(ApiEnvelope::ok(
        json!({ "assets": assets }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn asm_upsert(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::attack_surface::AsmManager::new();
    let asset: crate::attack_surface::ExternalAsset = match serde_json::from_value(payload) {
        Ok(a) => a,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::ValidationError,
                    message: format!("Invalid asset: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response()
        }
    };
    match mgr.upsert(asset).await {
        Ok(a) => Json(ApiEnvelope::ok(
            json!({ "asset": a }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn asm_summary(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::attack_surface::AsmManager::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let summary = mgr.summary(tenant_id).await;
    Json(ApiEnvelope::ok(
        json!({ "summary": summary }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn pentest_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::attack_surface::ContinuousPentest::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let runs = mgr.list(tenant_id).await;
    Json(ApiEnvelope::ok(
        json!({ "runs": runs }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn pentest_start(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::attack_surface::ContinuousPentest::new();
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let scope: Vec<String> = payload["target_scope"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    let schedule = payload["schedule"].as_str().unwrap_or("0 2 * * *");
    match mgr.start(tenant_id, scope, schedule).await {
        Ok(r) => Json(ApiEnvelope::ok(
            json!({ "run": r }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn pentest_get(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mgr = crate::attack_surface::ContinuousPentest::new();
    match mgr.get(&id).await {
        Some(r) => Json(ApiEnvelope::ok(
            json!({ "run": r }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Run not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn pentest_advance(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::attack_surface::ContinuousPentest::new();
    let findings = payload["findings"].as_u64().unwrap_or(0) as usize;
    match mgr.advance(&id, findings).await {
        Ok(r) => Json(ApiEnvelope::ok(
            json!({ "run": r }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn exploit_verify(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::attack_surface::ExploitVerifier::new();
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let cve = payload["cve"].as_str().unwrap_or("");
    let target = payload["target"].as_str().unwrap_or("");
    let indicators: HashMap<String, String> = payload["indicators"]
        .as_object()
        .map(|o| {
            o.iter()
                .map(|(k, v)| (k.clone(), v.as_str().unwrap_or("").to_string()))
                .collect()
        })
        .unwrap_or_default();
    match mgr.verify(tenant_id, cve, target, &indicators).await {
        Ok(v) => Json(ApiEnvelope::ok(
            json!({ "verification": v }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn exploit_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::attack_surface::ExploitVerifier::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let verifications = mgr.list(tenant_id).await;
    Json(ApiEnvelope::ok(
        json!({ "verifications": verifications }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Prompt lab handlers
// ============================================================

async fn prompt_revisions(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let lab = crate::prompt_lab::PromptLab::new();
    let prompt_id = params.get("prompt_id").map(|s| s.as_str()).unwrap_or("");
    let revisions = lab.revisions(prompt_id).await;
    Json(ApiEnvelope::ok(
        json!({ "revisions": revisions }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn prompt_commit(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let lab = crate::prompt_lab::PromptLab::new();
    let prompt_id = payload["prompt_id"].as_str().unwrap_or("");
    let template = payload["template"].as_str().unwrap_or("");
    let model = payload["model"].as_str();
    let note = payload["note"].as_str().unwrap_or("");
    match lab.commit(prompt_id, template, model, note).await {
        Ok(r) => Json(ApiEnvelope::ok(
            json!({ "revision": r }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn prompt_experiment(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let lab = crate::prompt_lab::PromptLab::new();
    let experiment_id = payload["experiment_id"].as_str().unwrap_or("");
    let revision_a = payload["revision_a"].as_str().unwrap_or("");
    let revision_b = payload["revision_b"].as_str().unwrap_or("");
    let split = payload["split"].as_f64().unwrap_or(0.5) as f32;
    match lab
        .create_experiment(experiment_id, revision_a, revision_b, split)
        .await
    {
        Ok(v) => Json(ApiEnvelope::ok(
            json!({ "variants": v }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn prompt_pick(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let lab = crate::prompt_lab::PromptLab::new();
    let experiment_id = params
        .get("experiment_id")
        .map(|s| s.as_str())
        .unwrap_or("");
    let roll = params
        .get("roll")
        .and_then(|s| s.parse().ok())
        .unwrap_or(0.5);
    match lab.pick(experiment_id, roll).await {
        Some(v) => Json(ApiEnvelope::ok(
            json!({ "variant": v }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "No variants".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn prompt_quality(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let lab = crate::prompt_lab::PromptLab::new();
    let variant_id = payload["variant_id"].as_str().unwrap_or("");
    let quality = payload["quality"].as_f64().unwrap_or(0.0) as f32;
    match lab.record_quality(variant_id, quality).await {
        Ok(()) => Json(ApiEnvelope::ok(
            json!({ "success": true }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn prompt_results(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let lab = crate::prompt_lab::PromptLab::new();
    let experiment_id = params
        .get("experiment_id")
        .map(|s| s.as_str())
        .unwrap_or("");
    let result = lab.results(experiment_id).await;
    Json(ApiEnvelope::ok(
        json!({ "result": result }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn prompt_validate(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let schema: crate::prompt_lab::JsonSchema =
        match serde_json::from_value(payload["schema"].clone()) {
            Ok(s) => s,
            Err(e) => {
                return Json(ApiEnvelope::<serde_json::Value>::err(
                    crate::error::ApiErrorBody {
                        code: crate::error::ErrorCode::ValidationError,
                        message: format!("Invalid schema: {}", e),
                        details: None,
                    },
                    crate::models::new_id(),
                ))
                .into_response()
            }
        };
    let value = &payload["value"];
    let errors = crate::prompt_lab::validate(&schema, value);
    Json(ApiEnvelope::ok(
        json!({ "valid": errors.is_empty(), "errors": errors }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn prompt_mock(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let provider = crate::prompt_lab::MockProvider::new();
    let input = payload["input"].as_str().unwrap_or("");
    let resp = provider.complete(input);
    Json(ApiEnvelope::ok(
        json!({ "response": resp }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Code generation handlers
// ============================================================

async fn codegen_index(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let engine = crate::codegen::CodeGenEngine::new(&state.config);
    let repo = payload["repo"].as_str().unwrap_or("");
    let files: Vec<crate::codegen::RepoFile> = payload["files"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| serde_json::from_value(v.clone()).ok())
                .collect()
        })
        .unwrap_or_default();
    match engine.index_repo(repo, files).await {
        Ok(c) => Json(ApiEnvelope::ok(
            json!({ "context": c }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn codegen_generate(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let engine = crate::codegen::CodeGenEngine::new(&state.config);
    let description = payload["description"].as_str().unwrap_or("");
    let language = payload["language"].as_str().unwrap_or("");
    let context_id = payload["context_id"].as_str();
    match engine.generate(description, language, context_id).await {
        Ok(r) => Json(ApiEnvelope::ok(
            json!({ "result": r }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn codegen_docs(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let engine = crate::codegen::CodeGenEngine::default();
    let repo = payload["repo"].as_str().unwrap_or("");
    let symbols: Vec<crate::codegen::DocEntry> = payload["symbols"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| serde_json::from_value(v.clone()).ok())
                .collect()
        })
        .unwrap_or_default();
    match engine.generate_docs(repo, symbols).await {
        Ok(d) => Json(ApiEnvelope::ok(
            json!({ "docs": d }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn codegen_contexts(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let engine = crate::codegen::CodeGenEngine::new(&state.config);
    let contexts = engine.list_contexts().await;
    Json(ApiEnvelope::ok(
        json!({ "contexts": contexts }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Profiling & debugging handlers
// ============================================================

async fn profiling_record(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let profiler = crate::profiling::Profiler::new();
    let sample: crate::profiling::ProfileSample = match serde_json::from_value(payload) {
        Ok(s) => s,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::ValidationError,
                    message: format!("Invalid sample: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response()
        }
    };
    match profiler.record(sample).await {
        Ok(()) => Json(ApiEnvelope::ok(
            json!({ "success": true }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn profiling_report(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let profiler = crate::profiling::Profiler::new();
    let run_id = params.get("run_id").map(|s| s.as_str()).unwrap_or("");
    let report = profiler.report(run_id).await;
    Json(ApiEnvelope::ok(
        json!({ "report": report }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn debug_breakpoints(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let dbg = crate::profiling::Debugger::new();
    let run_id = params.get("run_id").map(|s| s.as_str()).unwrap_or("");
    let bps = dbg.breakpoints(run_id).await;
    Json(ApiEnvelope::ok(
        json!({ "breakpoints": bps }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn debug_set_breakpoint(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let dbg = crate::profiling::Debugger::new();
    let run_id = payload["run_id"].as_str().unwrap_or("");
    let location = payload["location"].as_str().unwrap_or("");
    let condition = payload["condition"].as_str();
    match dbg.set_breakpoint(run_id, location, condition).await {
        Ok(b) => Json(ApiEnvelope::ok(
            json!({ "breakpoint": b }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn debug_capture(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let dbg = crate::profiling::Debugger::new();
    let breakpoint_id = payload["breakpoint_id"].as_str().unwrap_or("");
    let variables: HashMap<String, String> = payload["variables"]
        .as_object()
        .map(|o| {
            o.iter()
                .map(|(k, v)| (k.clone(), v.as_str().unwrap_or("").to_string()))
                .collect()
        })
        .unwrap_or_default();
    let call_stack: Vec<String> = payload["call_stack"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    match dbg.capture(breakpoint_id, variables, call_stack).await {
        Ok(s) => Json(ApiEnvelope::ok(
            json!({ "snapshot": s }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn debug_snapshots(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let dbg = crate::profiling::Debugger::new();
    let run_id = params.get("run_id").map(|s| s.as_str()).unwrap_or("");
    let snaps = dbg.snapshots(run_id).await;
    Json(ApiEnvelope::ok(
        json!({ "snapshots": snaps }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn deps_set_manifest(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let dm = crate::profiling::DependencyManager::new();
    let agent_id = payload["agent_id"].as_str().unwrap_or("");
    let deps: Vec<crate::profiling::Dependency> = payload["dependencies"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| serde_json::from_value(v.clone()).ok())
                .collect()
        })
        .unwrap_or_default();
    match dm.set_manifest(agent_id, deps).await {
        Ok(()) => Json(ApiEnvelope::ok(
            json!({ "success": true }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn deps_resolve(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let dm = crate::profiling::DependencyManager::new();
    let agent_id = params.get("agent_id").map(|s| s.as_str()).unwrap_or("");
    let res = dm.resolve(agent_id).await;
    let install = crate::profiling::DependencyManager::install_command(&res.resolved);
    Json(ApiEnvelope::ok(
        json!({ "resolution": res, "install_command": install }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Multimodal & workspace handlers
// ============================================================

async fn multimodal_process(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let proc = crate::multimodal::MultiModalProcessor::new();
    let parts: Vec<crate::multimodal::ContentPart> = payload["parts"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| serde_json::from_value(v.clone()).ok())
                .collect()
        })
        .unwrap_or_default();
    match proc.process(parts).await {
        Ok(r) => Json(ApiEnvelope::ok(
            json!({ "result": r }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn workspaces_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::multimodal::WorkspaceManager::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let workspaces = mgr.list(tenant_id).await;
    Json(ApiEnvelope::ok(
        json!({ "workspaces": workspaces }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn workspaces_create(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::multimodal::WorkspaceManager::new();
    let agent_id = payload["agent_id"].as_str().unwrap_or("");
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let cpu = payload["cpu_limit_pct"].as_u64().unwrap_or(50) as u32;
    let mem = payload["memory_limit_mb"].as_u64().unwrap_or(512);
    let disk = payload["disk_limit_mb"].as_u64().unwrap_or(1024);
    let policy = match payload["network_policy"].as_str().unwrap_or("deny_all") {
        "allow_all" => crate::multimodal::NetworkPolicy::AllowAll,
        "allow_listed" => crate::multimodal::NetworkPolicy::AllowListed,
        _ => crate::multimodal::NetworkPolicy::DenyAll,
    };
    match mgr
        .create(agent_id, tenant_id, cpu, mem, disk, policy)
        .await
    {
        Ok(w) => Json(ApiEnvelope::ok(
            json!({ "workspace": w }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn workspaces_get(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mgr = crate::multimodal::WorkspaceManager::new();
    match mgr.get(&id).await {
        Some(w) => Json(ApiEnvelope::ok(
            json!({ "workspace": w }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Workspace not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn workspaces_destroy(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mgr = crate::multimodal::WorkspaceManager::new();
    let removed = mgr.destroy(&id).await;
    Json(ApiEnvelope::ok(
        json!({ "removed": removed }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn workspaces_allow_host(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::multimodal::WorkspaceManager::new();
    let host = payload["host"].as_str().unwrap_or("");
    match mgr.allow_host(&id, host).await {
        Ok(w) => Json(ApiEnvelope::ok(
            json!({ "workspace": w }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn workspaces_host_allowed(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::multimodal::WorkspaceManager::new();
    let host = params.get("host").map(|s| s.as_str()).unwrap_or("");
    let allowed = mgr.is_host_allowed(&id, host).await;
    Json(ApiEnvelope::ok(
        json!({ "allowed": allowed }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Enterprise v2 handlers
// ============================================================

async fn residency_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let mgr = crate::enterprise_v2::ResidencyManager::new();
    let policies = mgr.list().await;
    Json(ApiEnvelope::ok(
        json!({ "policies": policies }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn residency_set(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::enterprise_v2::ResidencyManager::new();
    let policy: crate::enterprise_v2::ResidencyPolicy = match serde_json::from_value(payload) {
        Ok(p) => p,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::ValidationError,
                    message: format!("Invalid policy: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response()
        }
    };
    match mgr.set(policy).await {
        Ok(p) => Json(ApiEnvelope::ok(
            json!({ "policy": p }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn sla_get(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::enterprise_v2::SlaManager::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    match mgr.get(tenant_id).await {
        Some(a) => Json(ApiEnvelope::ok(
            json!({ "agreement": a }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "No SLA agreement".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn sla_create(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::enterprise_v2::SlaManager::new();
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let tier = match payload["tier"].as_str().unwrap_or("standard") {
        "premium" => crate::enterprise_v2::SlaTier::Premium,
        "mission_critical" => crate::enterprise_v2::SlaTier::MissionCritical,
        _ => crate::enterprise_v2::SlaTier::Standard,
    };
    let fee = payload["monthly_fee_usd"].as_f64().unwrap_or(0.0);
    match mgr.create(tenant_id, tier, fee).await {
        Ok(a) => Json(ApiEnvelope::ok(
            json!({ "agreement": a }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn dedicated_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::enterprise_v2::DedicatedInfra::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let runners = mgr.list(tenant_id).await;
    let slots = mgr.total_slots(tenant_id).await;
    Json(ApiEnvelope::ok(
        json!({ "runners": runners, "total_slots": slots }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn dedicated_provision(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::enterprise_v2::DedicatedInfra::new();
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let name = payload["name"].as_str().unwrap_or("");
    let region =
        crate::enterprise_v2::Region::from_str(payload["region"].as_str().unwrap_or("us-east-1"))
            .unwrap_or(crate::enterprise_v2::Region::UsEast);
    let instance_type = payload["instance_type"].as_str().unwrap_or("c5.xlarge");
    let slots = payload["agent_slots"].as_u64().unwrap_or(10) as u32;
    match mgr
        .provision(tenant_id, name, region, instance_type, slots)
        .await
    {
        Ok(r) => Json(ApiEnvelope::ok(
            json!({ "runner": r }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn custom_models_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::enterprise_v2::CustomModelManager::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let models = mgr.list(tenant_id).await;
    Json(ApiEnvelope::ok(
        json!({ "models": models }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn custom_model_deploy(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::enterprise_v2::CustomModelManager::new();
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let name = payload["name"].as_str().unwrap_or("");
    let base_model = payload["base_model"].as_str().unwrap_or("");
    let vpc_id = payload["vpc_id"].as_str();
    match mgr.deploy(tenant_id, name, base_model, vpc_id).await {
        Ok(m) => Json(ApiEnvelope::ok(
            json!({ "model": m }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn white_label_get(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::enterprise_v2::WhiteLabelManager::new();
    let partner_id = params.get("partner_id").map(|s| s.as_str()).unwrap_or("");
    match mgr.get(partner_id).await {
        Some(c) => Json(ApiEnvelope::ok(
            json!({ "config": c }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "No white-label config".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn white_label_configure(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::enterprise_v2::WhiteLabelManager::new();
    let cfg: crate::enterprise_v2::WhiteLabelConfig = match serde_json::from_value(payload) {
        Ok(c) => c,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::ValidationError,
                    message: format!("Invalid config: {}", e),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response()
        }
    };
    match mgr.configure(cfg).await {
        Ok(c) => Json(ApiEnvelope::ok(
            json!({ "config": c }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn procurement_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let lib = crate::enterprise_v2::ProcurementLibrary::new();
    let framework = params.get("framework").map(|s| s.as_str());
    let answers = lib.list(framework);
    Json(ApiEnvelope::ok(
        json!({ "answers": answers }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn contracts_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::enterprise_v2::ContractManager::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let contracts = mgr.list(tenant_id).await;
    Json(ApiEnvelope::ok(
        json!({ "contracts": contracts }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn contract_create(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::enterprise_v2::ContractManager::new();
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let contract_type = payload["type"].as_str().unwrap_or("annual_prepay");
    let total = payload["total_value_usd"].as_f64().unwrap_or(0.0);
    let terms = payload["payment_terms"].as_str().unwrap_or("net30");
    let po = payload["po_number"].as_str();
    match mgr.create(tenant_id, contract_type, total, terms, po).await {
        Ok(c) => Json(ApiEnvelope::ok(
            json!({ "contract": c }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn contract_activate(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mgr = crate::enterprise_v2::ContractManager::new();
    match mgr.activate(&id).await {
        Ok(c) => Json(ApiEnvelope::ok(
            json!({ "contract": c }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn health_get(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::enterprise_v2::CustomerSuccess::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    match mgr.get(tenant_id).await {
        Some(h) => Json(ApiEnvelope::ok(
            json!({ "health": h }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "No health score".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn health_compute(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::enterprise_v2::CustomerSuccess::new();
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let usage = payload["usage_score"].as_f64().unwrap_or(0.0) as f32;
    let engagement = payload["engagement_score"].as_f64().unwrap_or(0.0) as f32;
    let support = payload["support_score"].as_f64().unwrap_or(0.0) as f32;
    let h = mgr.compute(tenant_id, usage, engagement, support).await;
    Json(ApiEnvelope::ok(
        json!({ "health": h }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn partners_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let mgr = crate::enterprise_v2::PartnerProgram::new();
    let partners = mgr.list().await;
    Json(ApiEnvelope::ok(
        json!({ "partners": partners }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn partner_enroll(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::enterprise_v2::PartnerProgram::new();
    let name = payload["name"].as_str().unwrap_or("");
    let partner_type = payload["partner_type"].as_str().unwrap_or("reseller");
    let margin = payload["margin_pct"].as_f64().unwrap_or(20.0) as f32;
    match mgr.enroll(name, partner_type, margin).await {
        Ok(p) => Json(ApiEnvelope::ok(
            json!({ "partner": p }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn onboarding_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::enterprise_v2::OnboardingManager::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let engagements = mgr.list(tenant_id).await;
    Json(ApiEnvelope::ok(
        json!({ "engagements": engagements }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn onboarding_schedule(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::enterprise_v2::OnboardingManager::new();
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let engagement_type = payload["type"].as_str().unwrap_or("white_glove");
    let fee = payload["fee_usd"].as_f64().unwrap_or(0.0);
    match mgr.schedule(tenant_id, engagement_type, fee).await {
        Ok(e) => Json(ApiEnvelope::ok(
            json!({ "engagement": e }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

// ============================================================
// Infrastructure handlers
// ============================================================

async fn pools_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let mgr = crate::infra::AutoScaler::new();
    let pools = mgr.list().await;
    Json(ApiEnvelope::ok(
        json!({ "pools": pools }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn pool_register(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::infra::AutoScaler::new();
    let name = payload["name"].as_str().unwrap_or("");
    let min = payload["min_workers"].as_u64().unwrap_or(1) as u32;
    let max = payload["max_workers"].as_u64().unwrap_or(10) as u32;
    let target = payload["target_queue_per_worker"].as_u64().unwrap_or(5);
    match mgr.register(name, min, max, target).await {
        Ok(p) => Json(ApiEnvelope::ok(
            json!({ "pool": p }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn pool_scale(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::infra::AutoScaler::new();
    let pool_id = payload["pool_id"].as_str().unwrap_or("");
    let queue_depth = payload["queue_depth"].as_u64().unwrap_or(0);
    match mgr.scale(pool_id, queue_depth).await {
        Ok(p) => Json(ApiEnvelope::ok(
            json!({ "pool": p }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn regions_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let mgr = crate::infra::MultiRegion::new();
    let regions = mgr.list().await;
    Json(ApiEnvelope::ok(
        json!({ "regions": regions }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn region_register(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::infra::MultiRegion::new();
    let region = payload["region"].as_str().unwrap_or("");
    let status = mgr.register(region).await;
    Json(ApiEnvelope::ok(
        json!({ "region": status }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn region_update(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::infra::MultiRegion::new();
    let region = payload["region"].as_str().unwrap_or("");
    let healthy = payload["healthy"].as_bool().unwrap_or(true);
    let latency = payload["latency_ms"].as_u64().unwrap_or(0);
    let load = payload["load_pct"].as_f64().unwrap_or(0.0) as f32;
    match mgr.update(region, healthy, latency, load).await {
        Ok(r) => Json(ApiEnvelope::ok(
            json!({ "region": r }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn regions_rebalance(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let mgr = crate::infra::MultiRegion::new();
    let regions = mgr.rebalance().await;
    Json(ApiEnvelope::ok(
        json!({ "regions": regions }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn router_route(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let router = crate::infra::SmartRouter::new(&state.config);
    let min_quality = params
        .get("min_quality")
        .and_then(|s| s.parse().ok())
        .unwrap_or(0.8);
    match router.route(min_quality) {
        Some(c) => Json(ApiEnvelope::ok(
            json!({ "candidate": c }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "No candidate meets quality bar".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn queue_enqueue(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let q = crate::infra::PriorityQueue::new();
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let agent_id = payload["agent_id"].as_str().unwrap_or("");
    let priority = payload["priority"].as_u64().unwrap_or(1) as u8;
    let job_payload = payload["payload"].clone();
    match q.enqueue(tenant_id, agent_id, priority, job_payload).await {
        Ok(j) => Json(ApiEnvelope::ok(
            json!({ "job": j }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn queue_dequeue(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let q = crate::infra::PriorityQueue::new();
    match q.dequeue().await {
        Some(j) => Json(ApiEnvelope::ok(
            json!({ "job": j }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Queue empty".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn queue_depth(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let q = crate::infra::PriorityQueue::new();
    let depth = q.depth().await;
    Json(ApiEnvelope::ok(
        json!({ "depth": depth }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn dr_snapshots(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let dr = crate::infra::DisasterRecovery::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let snapshots = dr.list_snapshots(tenant_id).await;
    Json(ApiEnvelope::ok(
        json!({ "snapshots": snapshots }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn dr_snapshot(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let dr = crate::infra::DisasterRecovery::new();
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let kind = payload["kind"].as_str().unwrap_or("full");
    let size = payload["size_bytes"].as_u64().unwrap_or(0);
    let region = payload["region"].as_str().unwrap_or("us-east-1");
    match dr.snapshot(tenant_id, kind, size, region).await {
        Ok(s) => Json(ApiEnvelope::ok(
            json!({ "snapshot": s }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn dr_objectives(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let dr = crate::infra::DisasterRecovery::new();
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let rpo = payload["rpo_minutes"].as_u64().unwrap_or(60) as u32;
    let rto = payload["rto_minutes"].as_u64().unwrap_or(240) as u32;
    let cross = payload["cross_region_replication"]
        .as_bool()
        .unwrap_or(false);
    let rp = dr.set_objectives(tenant_id, rpo, rto, cross).await;
    Json(ApiEnvelope::ok(
        json!({ "objectives": rp }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn hpa_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let mgr = crate::infra::HpaManager::new();
    let configs = mgr.list().await;
    Json(ApiEnvelope::ok(
        json!({ "configs": configs }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn hpa_register(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::infra::HpaManager::new();
    let deployment = payload["deployment"].as_str().unwrap_or("");
    let min = payload["min_replicas"].as_u64().unwrap_or(1) as u32;
    let max = payload["max_replicas"].as_u64().unwrap_or(10) as u32;
    let target = payload["target_cpu_pct"].as_u64().unwrap_or(70) as u32;
    let scale_zero = payload["scale_to_zero"].as_bool().unwrap_or(false);
    match mgr.register(deployment, min, max, target, scale_zero).await {
        Ok(c) => Json(ApiEnvelope::ok(
            json!({ "config": c }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn hpa_compute(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::infra::HpaManager::new();
    let deployment = payload["deployment"].as_str().unwrap_or("");
    let cpu = payload["cpu_pct"].as_u64().unwrap_or(0) as u32;
    match mgr.compute(deployment, cpu).await {
        Ok(c) => Json(ApiEnvelope::ok(
            json!({ "config": c }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

// ============================================================
// Ecosystem handlers
// ============================================================

async fn ecosystem_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let e = crate::ecosystem::Ecosystem::new();
    let channels = e.list().await;
    Json(ApiEnvelope::ok(
        json!({ "channels": channels }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn ecosystem_get(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(channel): Path<String>,
) -> impl IntoResponse {
    let e = crate::ecosystem::Ecosystem::new();
    match e.get(&channel).await {
        Some(c) => Json(ApiEnvelope::ok(
            json!({ "channel": c }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Channel not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn ecosystem_publish(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(channel): Path<String>,
) -> impl IntoResponse {
    let e = crate::ecosystem::Ecosystem::new();
    match e.publish(&channel).await {
        Ok(c) => Json(ApiEnvelope::ok(
            json!({ "channel": c }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn ecosystem_terraform(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let e = crate::ecosystem::Ecosystem::new();
    let api_key = params
        .get("api_key")
        .map(|s| s.as_str())
        .unwrap_or("YOUR_API_KEY");
    let region = params
        .get("region")
        .map(|s| s.as_str())
        .unwrap_or("us-east-1");
    let snippet = e.terraform_snippet(api_key, region);
    Json(ApiEnvelope::ok(
        json!({ "snippet": snippet }),
        crate::models::new_id(),
    ))
    .into_response()
}

// ============================================================
// Red team & attack simulation handlers
// ============================================================

async fn redteam_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::redteam::RedTeamManager::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let exercises = mgr.list(tenant_id).await;
    Json(ApiEnvelope::ok(
        json!({ "exercises": exercises }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn redteam_start(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::redteam::RedTeamManager::new();
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let name = payload["name"].as_str().unwrap_or("");
    let scope: Vec<String> = payload["scope"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    match mgr.start(tenant_id, name, scope).await {
        Ok(e) => Json(ApiEnvelope::ok(
            json!({ "exercise": e }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn redteam_get(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mgr = crate::redteam::RedTeamManager::new();
    match mgr.get(&id).await {
        Some(e) => Json(ApiEnvelope::ok(
            json!({ "exercise": e }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Exercise not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn redteam_advance(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::redteam::RedTeamManager::new();
    let finding = payload["finding"].as_str().map(String::from);
    let technique = payload["technique"].as_str().map(String::from);
    match mgr.advance(&id, finding, technique).await {
        Ok(e) => Json(ApiEnvelope::ok(
            json!({ "exercise": e }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn waf_test(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::redteam::WafTester::new();
    let target = payload["target"].as_str().unwrap_or("");
    let attack_type = payload["attack_type"].as_str().unwrap_or("sqli");
    let count = payload["payload_count"].as_u64().unwrap_or(0) as u32;
    let blocked = payload["blocked_count"].as_u64().unwrap_or(0) as u32;
    match mgr.test(target, attack_type, count, blocked).await {
        Ok(r) => Json(ApiEnvelope::ok(
            json!({ "result": r }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn waf_results(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let mgr = crate::redteam::WafTester::new();
    let results = mgr.list().await;
    Json(ApiEnvelope::ok(
        json!({ "results": results }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn social_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::redteam::SocialEngagement::new();
    let tenant_id = params.get("tenant_id").map(|s| s.as_str()).unwrap_or("");
    let campaigns = mgr.list(tenant_id).await;
    Json(ApiEnvelope::ok(
        json!({ "campaigns": campaigns }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn social_create(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::redteam::SocialEngagement::new();
    let tenant_id = payload["tenant_id"].as_str().unwrap_or("");
    let name = payload["name"].as_str().unwrap_or("");
    let template = payload["template"].as_str().unwrap_or("");
    let target_count = payload["target_count"].as_u64().unwrap_or(0) as u32;
    match mgr.create(tenant_id, name, template, target_count).await {
        Ok(c) => Json(ApiEnvelope::ok(
            json!({ "campaign": c }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn social_record(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::redteam::SocialEngagement::new();
    let sent = payload["sent"].as_u64().unwrap_or(0) as u32;
    let clicks = payload["clicks"].as_u64().unwrap_or(0) as u32;
    let creds = payload["credentials"].as_u64().unwrap_or(0) as u32;
    match mgr.record(&id, sent, clicks, creds).await {
        Ok(c) => Json(ApiEnvelope::ok(
            json!({ "campaign": c }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

// ============================================================
// Dev mode handlers
// ============================================================

async fn deployments_list(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::devmode::DeploymentManager::new();
    let env = params.get("environment").map(|s| s.as_str());
    let deployments = mgr.list(env).await;
    Json(ApiEnvelope::ok(
        json!({ "deployments": deployments }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn deployment_deploy(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::devmode::DeploymentManager::new();
    let agent_id = payload["agent_id"].as_str().unwrap_or("");
    let template_id = payload["template_id"].as_str();
    let environment = payload["environment"].as_str().unwrap_or("dev");
    let deployed_by = payload["deployed_by"].as_str().unwrap_or("");
    match mgr
        .deploy(agent_id, template_id, environment, deployed_by)
        .await
    {
        Ok(d) => Json(ApiEnvelope::ok(
            json!({ "deployment": d }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn deployment_live(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::devmode::DeploymentManager::new();
    let endpoint = payload["endpoint"].as_str().unwrap_or("");
    match mgr.mark_live(&id, endpoint).await {
        Ok(d) => Json(ApiEnvelope::ok(
            json!({ "deployment": d }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn dev_sessions(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let mgr = crate::devmode::LocalDev::new();
    let sessions = mgr.list().await;
    Json(ApiEnvelope::ok(
        json!({ "sessions": sessions }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn dev_start(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::devmode::LocalDev::new();
    let agent_id = payload["agent_id"].as_str().unwrap_or("");
    let hot_reload = payload["hot_reload"].as_bool().unwrap_or(true);
    let mock_provider = payload["mock_provider"].as_bool().unwrap_or(false);
    match mgr.start(agent_id, hot_reload, mock_provider).await {
        Ok(s) => Json(ApiEnvelope::ok(
            json!({ "session": s }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn dev_stop(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mgr = crate::devmode::LocalDev::new();
    let stopped = mgr.stop(&id).await;
    Json(ApiEnvelope::ok(
        json!({ "stopped": stopped }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn analytics_track(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::devmode::Analytics::new();
    let agent_id = payload["agent_id"].as_str().unwrap_or("");
    let event_type = payload["event_type"].as_str().unwrap_or("");
    let properties: HashMap<String, String> = payload["properties"]
        .as_object()
        .map(|o| {
            o.iter()
                .map(|(k, v)| (k.clone(), v.as_str().unwrap_or("").to_string()))
                .collect()
        })
        .unwrap_or_default();
    let tokens = payload["tokens"].as_u64().unwrap_or(0);
    let cost = payload["cost_usd"].as_f64().unwrap_or(0.0);
    let latency = payload["latency_ms"].as_u64().unwrap_or(0);
    match mgr
        .track(agent_id, event_type, properties, tokens, cost, latency)
        .await
    {
        Ok(e) => Json(ApiEnvelope::ok(
            json!({ "event": e }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn analytics_summary(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::devmode::Analytics::new();
    let agent_id = params.get("agent_id").map(|s| s.as_str()).unwrap_or("");
    let summary = mgr.summary(agent_id).await;
    Json(ApiEnvelope::ok(
        json!({ "summary": summary }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn collab_open(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::devmode::CollabEditor::new();
    let agent_id = payload["agent_id"].as_str().unwrap_or("");
    let user_id = payload["user_id"].as_str().unwrap_or("");
    match mgr.open(agent_id, user_id).await {
        Ok(s) => Json(ApiEnvelope::ok(
            json!({ "session": s }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn collab_join(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::devmode::CollabEditor::new();
    let user_id = payload["user_id"].as_str().unwrap_or("");
    match mgr.join(&id, user_id).await {
        Ok(s) => Json(ApiEnvelope::ok(
            json!({ "session": s }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn collab_apply(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::devmode::CollabEditor::new();
    let author = payload["author"].as_str().unwrap_or("");
    let op_type = payload["op_type"].as_str().unwrap_or("insert");
    let position = payload["position"].as_u64().unwrap_or(0) as usize;
    let content = payload["content"].as_str().unwrap_or("");
    match mgr.apply(&id, author, op_type, position, content).await {
        Ok(op) => Json(ApiEnvelope::ok(
            json!({ "operation": op }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn collab_get(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mgr = crate::devmode::CollabEditor::new();
    match mgr.get(&id).await {
        Some(s) => Json(ApiEnvelope::ok(
            json!({ "session": s, "operations": mgr.ops(&id).await }),
            crate::models::new_id(),
        ))
        .into_response(),
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: "Session not found".into(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

// ============================================================
// Pricing & bug bounty handlers
// ============================================================

async fn pricing_quote(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let calc = crate::pricing::PricingCalculator::new();
    let input = crate::pricing::PricingInput {
        seats: payload["seats"].as_u64().unwrap_or(1) as u32,
        runs_per_month: payload["runs_per_month"].as_u64().unwrap_or(0),
        tokens_per_month: payload["tokens_per_month"].as_u64().unwrap_or(0),
        scans_per_month: payload["scans_per_month"].as_u64().unwrap_or(0),
        annual: payload["annual"].as_bool().unwrap_or(false),
    };
    let quote = calc.quote(&input);
    Json(ApiEnvelope::ok(
        json!({ "quote": quote }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn pricing_tiers(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let calc = crate::pricing::PricingCalculator::new();
    Json(ApiEnvelope::ok(
        json!({ "tiers": calc.tiers() }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn pricing_roi(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let input = crate::pricing::RoiInput {
        analyst_count: payload["analyst_count"].as_u64().unwrap_or(1) as u32,
        hourly_rate_usd: payload["hourly_rate_usd"].as_f64().unwrap_or(50.0),
        hours_saved_per_week: payload["hours_saved_per_week"].as_f64().unwrap_or(0.0),
        current_tooling_cost_usd: payload["current_tooling_cost_usd"].as_f64().unwrap_or(0.0),
    };
    let wire_desk_annual = payload["wire_desk_annual_usd"].as_f64().unwrap_or(12_000.0);
    let result = crate::pricing::compute_roi(&input, wire_desk_annual);
    Json(ApiEnvelope::ok(
        json!({ "roi": result }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn bounty_programs(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let mgr = crate::bugbounty::BountyManager::new();
    let programs = mgr.programs().await;
    Json(ApiEnvelope::ok(
        json!({ "programs": programs, "total_paid_usd": mgr.total_paid().await }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn bounty_create_program(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::bugbounty::BountyManager::new();
    let name = payload["name"].as_str().unwrap_or("");
    let is_public = payload["is_public"].as_bool().unwrap_or(true);
    let scope: Vec<String> = payload["scope"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    let max_payout = payload["max_payout_usd"].as_f64().unwrap_or(10_000.0);
    let platform = payload["platform"].as_str().unwrap_or("hackerone");
    match mgr
        .create_program(name, is_public, scope, max_payout, platform)
        .await
    {
        Ok(p) => Json(ApiEnvelope::ok(
            json!({ "program": p }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn bounty_submissions(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mgr = crate::bugbounty::BountyManager::new();
    let program_id = params.get("program_id").map(|s| s.as_str()).unwrap_or("");
    let submissions = mgr.submissions(program_id).await;
    Json(ApiEnvelope::ok(
        json!({ "submissions": submissions }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn bounty_submit(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::bugbounty::BountyManager::new();
    let program_id = payload["program_id"].as_str().unwrap_or("");
    let researcher = payload["researcher"].as_str().unwrap_or("");
    let title = payload["title"].as_str().unwrap_or("");
    let description = payload["description"].as_str().unwrap_or("");
    let severity = match payload["severity"].as_str().unwrap_or("low") {
        "medium" => crate::bugbounty::BountySeverity::Medium,
        "high" => crate::bugbounty::BountySeverity::High,
        "critical" => crate::bugbounty::BountySeverity::Critical,
        _ => crate::bugbounty::BountySeverity::Low,
    };
    match mgr
        .submit(program_id, researcher, title, description, severity)
        .await
    {
        Ok(s) => Json(ApiEnvelope::ok(
            json!({ "submission": s }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn bounty_triage(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::bugbounty::BountyManager::new();
    let status = payload["status"].as_str().unwrap_or("triaged");
    let cve = payload["cve"].as_str();
    match mgr.triage(&id, status, cve).await {
        Ok(s) => Json(ApiEnvelope::ok(
            json!({ "submission": s }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn bounty_pay(
    State(_state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mgr = crate::bugbounty::BountyManager::new();
    let amount = payload["amount_usd"].as_f64().unwrap_or(0.0);
    match mgr.pay(&id, amount).await {
        Ok(s) => Json(ApiEnvelope::ok(
            json!({ "submission": s }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

// ============================================================================
// Repo Catalog & Harness handlers
// ============================================================================

async fn repo_catalog_list(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let category = params.get("category").map(|s| s.as_str());
    let records = state.repo_harness.list(category).await;
    Json(ApiEnvelope::ok(
        json!({ "repos": records, "count": records.len() }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn repo_catalog_stats(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let all = state.repo_harness.list(None).await;
    let catalog = crate::repo_catalog::build_catalog();
    let stats = crate::repo_catalog::stats(&catalog);
    let by_state = {
        let mut m: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
        for r in &all {
            *m.entry(r.state.as_str()).or_insert(0) += 1;
        }
        m
    };
    Json(ApiEnvelope::ok(
        json!({
            "total": stats.total,
            "by_category": stats.by_category,
            "by_lang": stats.by_lang,
            "by_state": by_state,
            "base_dir": state.repo_harness.base_dir().display().to_string(),
            "max_concurrent": state.repo_harness.max_concurrent(),
        }),
        crate::models::new_id(),
    ))
    .into_response()
}

async fn repo_catalog_get(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    match state.repo_harness.get(&id).await {
        Some(rec) => {
            let scaffold = state.repo_harness.scaffold(&rec);
            Json(ApiEnvelope::ok(
                json!({ "repo": rec, "scaffold": scaffold }),
                crate::models::new_id(),
            ))
            .into_response()
        }
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: format!("repo '{}' not found", id),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn repo_enqueue(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    match state.repo_harness.enqueue(&id).await {
        Ok(rec) => Json(ApiEnvelope::ok(
            json!({ "repo": rec, "clone_command": state.repo_harness.clone_command(&rec) }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::ValidationError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn repo_scaffold(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    match state.repo_harness.get(&id).await {
        Some(rec) => {
            let scaffold = state.repo_harness.scaffold(&rec);
            let _ = state.repo_harness.mark_scaffolded(&id).await;
            Json(ApiEnvelope::ok(
                json!({ "scaffold": scaffold }),
                crate::models::new_id(),
            ))
            .into_response()
        }
        None => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::NotFound,
                message: format!("repo '{}' not found", id),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn repo_clone(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    match state.repo_harness.as_ref().clone(&id).await {
        Ok(rec) => Json(ApiEnvelope::ok(
            json!({ "repo": rec }),
            crate::models::new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: crate::error::ErrorCode::UpstreamError,
                message: e.to_string(),
                details: None,
            },
            crate::models::new_id(),
        ))
        .into_response(),
    }
}

async fn repo_clone_all(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Query(params): Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let execute = params
        .get("execute")
        .map(|v| v == "true" || v == "1")
        .unwrap_or(false);
    if execute {
        return match state.repo_harness.as_ref().clone_all().await {
            Ok(recs) => Json(ApiEnvelope::ok(
                json!({ "cloned": recs.len(), "repos": recs }),
                crate::models::new_id(),
            ))
            .into_response(),
            Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: crate::error::ErrorCode::UpstreamError,
                    message: e.to_string(),
                    details: None,
                },
                crate::models::new_id(),
            ))
            .into_response(),
        };
    }
    let cmds = crate::repo_harness::all_clone_commands(&state.repo_harness);
    Json(ApiEnvelope::ok(
        json!({ "count": cmds.len(), "commands": cmds }),
        crate::models::new_id(),
    ))
    .into_response()
}
