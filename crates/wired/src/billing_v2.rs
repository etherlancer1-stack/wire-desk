//! Usage-based billing and token credit system.
//!
//! Free (100 runs) → Pro ($49/mo, 10K runs) → Team ($199/mo, 100K runs) →
//! Enterprise (custom). Token credit marketplace with markup.

use crate::config::AppConfig;
use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

/// Subscription tier.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SubscriptionTier {
    Free,
    Pro,
    Team,
    Enterprise,
}

impl SubscriptionTier {
    pub fn name(&self) -> &'static str {
        match self {
            SubscriptionTier::Free => "free",
            SubscriptionTier::Pro => "pro",
            SubscriptionTier::Team => "team",
            SubscriptionTier::Enterprise => "enterprise",
        }
    }

    pub fn monthly_price(&self) -> f64 {
        match self {
            SubscriptionTier::Free => 0.0,
            SubscriptionTier::Pro => 49.0,
            SubscriptionTier::Team => 199.0,
            SubscriptionTier::Enterprise => 2000.0, // Starting price
        }
    }

    pub fn included_runs(&self) -> u64 {
        match self {
            SubscriptionTier::Free => 100,
            SubscriptionTier::Pro => 10_000,
            SubscriptionTier::Team => 100_000,
            SubscriptionTier::Enterprise => 1_000_000,
        }
    }

    pub fn included_tokens(&self) -> u64 {
        match self {
            SubscriptionTier::Free => 100_000,
            SubscriptionTier::Pro => 10_000_000,
            SubscriptionTier::Team => 100_000_000,
            SubscriptionTier::Enterprise => 1_000_000_000,
        }
    }
}

/// A user's subscription.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Subscription {
    pub id: String,
    pub user_id: String,
    pub tier: SubscriptionTier,
    pub status: String, // "active" | "cancelled" | "past_due"
    pub billing_cycle: String, // "monthly" | "annual"
    pub runs_used: u64,
    pub tokens_used: u64,
    pub runs_limit: u64,
    pub tokens_limit: u64,
    pub overage_rate_per_1k_runs: f64,
    pub overage_rate_per_1m_tokens: f64,
    pub current_period_start: String,
    pub current_period_end: String,
    pub created_at: String,
}

/// A token credit purchase.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TokenCredit {
    pub id: String,
    pub user_id: String,
    pub tokens: u64,
    pub amount_paid_usd: f64,
    pub tokens_remaining: u64,
    pub purchased_at: String,
    pub expires_at: Option<String>,
}

/// A usage record.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UsageRecord {
    pub id: String,
    pub user_id: String,
    pub resource_type: String, // "agent_run" | "scan" | "api_call" | "token"
    pub quantity: u64,
    pub cost_usd: f64,
    pub metadata: HashMap<String, String>,
    pub recorded_at: String,
}

/// Billing manager.
pub struct BillingManager {
    config: AppConfig,
    subscriptions: Arc<Mutex<HashMap<String, Subscription>>>,
    credits: Arc<Mutex<Vec<TokenCredit>>>,
    usage: Arc<Mutex<Vec<UsageRecord>>>,
}

impl BillingManager {
    pub fn new(config: &AppConfig) -> Self {
        Self {
            config: config.clone(),
            subscriptions: Arc::new(Mutex::new(HashMap::new())),
            credits: Arc::new(Mutex::new(Vec::new())),
            usage: Arc::new(Mutex::new(Vec::new())),
        }
    }

    /// Create a subscription for a user.
    pub async fn create_subscription(
        &self,
        user_id: &str,
        tier: SubscriptionTier,
        billing_cycle: &str,
    ) -> WireResult<Subscription> {
        if user_id.is_empty() {
            return Err(WireError::Validation("User ID required".into()));
        }
        if billing_cycle != "monthly" && billing_cycle != "annual" {
            return Err(WireError::Validation("Invalid billing cycle".into()));
        }

        let now = chrono::Utc::now();
        let period_end = if billing_cycle == "annual" {
            now + chrono::Duration::days(365)
        } else {
            now + chrono::Duration::days(30)
        };

        let sub = Subscription {
            id: Uuid::new_v4().to_string(),
            user_id: user_id.to_string(),
            tier,
            status: "active".to_string(),
            billing_cycle: billing_cycle.to_string(),
            runs_used: 0,
            tokens_used: 0,
            runs_limit: tier.included_runs(),
            tokens_limit: tier.included_tokens(),
            overage_rate_per_1k_runs: 5.0,
            overage_rate_per_1m_tokens: 2.0,
            current_period_start: now.to_rfc3339(),
            current_period_end: period_end.to_rfc3339(),
            created_at: utc_now(),
        };

        self.subscriptions.lock().await.insert(user_id.to_string(), sub.clone());
        Ok(sub)
    }

    /// Record usage.
    pub async fn record_usage(
        &self,
        user_id: &str,
        resource_type: &str,
        quantity: u64,
        cost_usd: f64,
    ) -> WireResult<UsageRecord> {
        if user_id.is_empty() {
            return Err(WireError::Validation("User ID required".into()));
        }
        if quantity == 0 {
            return Err(WireError::Validation("Quantity must be > 0".into()));
        }

        let record = UsageRecord {
            id: Uuid::new_v4().to_string(),
            user_id: user_id.to_string(),
            resource_type: resource_type.to_string(),
            quantity,
            cost_usd,
            metadata: HashMap::new(),
            recorded_at: utc_now(),
        };

        // Update subscription usage
        if let Some(sub) = self.subscriptions.lock().await.get_mut(user_id) {
            if resource_type == "agent_run" {
                sub.runs_used += quantity;
            } else if resource_type == "token" {
                sub.tokens_used += quantity;
            }
        }

        self.usage.lock().await.push(record.clone());
        Ok(record)
    }

    /// Check if user has remaining quota.
    pub async fn check_quota(&self, user_id: &str) -> WireResult<QuotaStatus> {
        let subs = self.subscriptions.lock().await;
        let sub = subs
            .get(user_id)
            .ok_or_else(|| WireError::Validation("No subscription found".into()))?;

        Ok(QuotaStatus {
            tier: sub.tier,
            runs_remaining: sub.runs_limit.saturating_sub(sub.runs_used),
            tokens_remaining: sub.tokens_limit.saturating_sub(sub.tokens_used),
            runs_used: sub.runs_used,
            runs_limit: sub.runs_limit,
            tokens_used: sub.tokens_used,
            tokens_limit: sub.tokens_limit,
            is_over_quota: sub.runs_used >= sub.runs_limit || sub.tokens_used >= sub.tokens_limit,
        })
    }

    /// Purchase token credits.
    pub async fn purchase_credits(
        &self,
        user_id: &str,
        tokens: u64,
    ) -> WireResult<TokenCredit> {
        if tokens == 0 || tokens > 1_000_000_000 {
            return Err(WireError::Validation("Invalid token amount".into()));
        }

        // $2 per 1M tokens
        let amount = (tokens as f64 / 1_000_000.0) * 2.0;

        let credit = TokenCredit {
            id: Uuid::new_v4().to_string(),
            user_id: user_id.to_string(),
            tokens,
            amount_paid_usd: amount,
            tokens_remaining: tokens,
            purchased_at: utc_now(),
            expires_at: Some((chrono::Utc::now() + chrono::Duration::days(90)).to_rfc3339()),
        };

        self.credits.lock().await.push(credit.clone());
        Ok(credit)
    }

    /// Get subscription.
    pub async fn get_subscription(&self, user_id: &str) -> Option<Subscription> {
        self.subscriptions.lock().await.get(user_id).cloned()
    }

    /// List all subscriptions.
    pub async fn list_subscriptions(&self) -> Vec<Subscription> {
        self.subscriptions.lock().await.values().cloned().collect()
    }

    /// Get billing summary.
    pub async fn summary(&self) -> BillingSummary {
        let subs = self.subscriptions.lock().await;
        let credits = self.credits.lock().await;
        let usage = self.usage.lock().await;

        let mrr: f64 = subs
            .values()
            .map(|s| {
                let monthly = if s.billing_cycle == "annual" {
                    s.tier.monthly_price()
                } else {
                    s.tier.monthly_price()
                };
                if s.status == "active" { monthly } else { 0.0 }
            })
            .sum();

        BillingSummary {
            total_subscriptions: subs.len() as u64,
            active_subscriptions: subs.values().filter(|s| s.status == "active").count() as u64,
            mrr_usd: mrr,
            total_credits_purchased: credits.len() as u64,
            total_credits_revenue: credits.iter().map(|c| c.amount_paid_usd).sum(),
            total_usage_records: usage.len() as u64,
            total_usage_cost: usage.iter().map(|u| u.cost_usd).sum(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuotaStatus {
    pub tier: SubscriptionTier,
    pub runs_remaining: u64,
    pub tokens_remaining: u64,
    pub runs_used: u64,
    pub runs_limit: u64,
    pub tokens_used: u64,
    pub tokens_limit: u64,
    pub is_over_quota: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BillingSummary {
    pub total_subscriptions: u64,
    pub active_subscriptions: u64,
    pub mrr_usd: f64,
    pub total_credits_purchased: u64,
    pub total_credits_revenue: f64,
    pub total_usage_records: u64,
    pub total_usage_cost: f64,
}

impl Default for BillingManager {
    fn default() -> Self {
        Self::new(&crate::config::AppConfig::default())
    }
}