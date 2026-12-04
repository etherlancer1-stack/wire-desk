//! Wire Desk — Rust core crate.
//!
//! Autonomous multi-agent AI operations, defensive security auditing, and task
//! orchestration engine. Low-footprint, multi-tenant, SQLite-backed.

pub mod auth;
pub mod agent;
pub mod agent_bus;
pub mod agent_dev;
pub mod api_gateway;
pub mod approvals;
pub mod artifacts;
pub mod attack_surface;
pub mod billing;
pub mod billing_v2;
pub mod bla_shield;
pub mod cloud_security;
pub mod codegen;
pub mod compliance;
pub mod config;
pub mod db;
pub mod deepseek;
pub mod enterprise;
pub mod error;
pub mod finetune;
pub mod growth;
pub mod guardrails;
pub mod hermes;
pub mod hermes_routes;
pub mod incident;
pub mod integrations;
pub mod kali;
pub mod llm;
pub mod marketplace;
pub mod memory;
pub mod middleware;
pub mod models;
pub mod multimodal;
pub mod observability;
pub mod offensive_agent;
pub mod orchestration;
pub mod profiling;
pub mod prompt;
pub mod prompt_lab;
pub mod queue;
pub mod rate_limit;
pub mod report;
pub mod repository;
pub mod router;
pub mod secrets;
pub mod security;
pub mod server;
pub mod routes;
pub mod service_account;
pub mod streaming;
pub mod telemetry;
pub mod threat_intel;
pub mod tools;
pub mod triage;
pub mod versioning;
pub mod webhooks;
pub mod worker;

pub use config::AppConfig;
pub use error::{WireError, WireResult};
pub use models::*;
pub use report::*;
pub use service_account::{ServiceAccountAuth, ServiceAccountCredentials, TokenResponse, from_key_file, from_json, scopes};
