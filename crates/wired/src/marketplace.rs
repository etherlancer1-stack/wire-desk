//! Agent marketplace — publish, fork, and monetize custom agents.
//!
//! Think "App Store for AI agents." Users can publish agents, fork others,
//! and monetize with a 20% platform take rate.

use crate::config::AppConfig;
use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

/// A published agent in the marketplace.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MarketplaceAgent {
    pub id: String,
    pub name: String,
    pub description: String,
    pub author_id: String,
    pub author_name: String,
    pub category: String,
    pub tags: Vec<String>,
    pub version: String,
    pub system_prompt: String,
    pub tools: Vec<String>,
    pub model_config: HashMap<String, String>,
    pub price_tiers: Vec<PriceTier>,
    pub forked_from: Option<String>,
    pub stars: u32,
    pub forks: u32,
    pub downloads: u64,
    pub rating: f32,
    pub is_verified: bool,
    pub created_at: String,
    pub updated_at: String,
}

/// Pricing tier for a marketplace agent.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PriceTier {
    pub name: String, // "free" | "pro" | "enterprise"
    pub price_usd: f64,
    pub billing_period: String, // "monthly" | "one-time" | "per-execution"
    pub features: Vec<String>,
    pub max_executions: Option<u64>,
}

/// A fork of a marketplace agent.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentFork {
    pub id: String,
    pub original_agent_id: String,
    pub forked_by: String,
    pub fork_name: String,
    pub modifications: String,
    pub created_at: String,
}

/// A purchase/subscription of a marketplace agent.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentPurchase {
    pub id: String,
    pub agent_id: String,
    pub buyer_id: String,
    pub tier: String,
    pub amount_usd: f64,
    pub platform_fee_usd: f64, // 20% take rate
    pub author_earnings_usd: f64,
    pub status: String, // "active" | "cancelled" | "expired"
    pub created_at: String,
    pub expires_at: Option<String>,
}

/// Marketplace manager.
pub struct AgentMarketplace {
    agents: Arc<Mutex<HashMap<String, MarketplaceAgent>>>,
    forks: Arc<Mutex<Vec<AgentFork>>>,
    purchases: Arc<Mutex<Vec<AgentPurchase>>>,
    #[allow(dead_code)]
    config: AppConfig,
}

impl AgentMarketplace {
    pub fn new(config: &AppConfig) -> Self {
        Self {
            agents: Arc::new(Mutex::new(HashMap::new())),
            forks: Arc::new(Mutex::new(Vec::new())),
            purchases: Arc::new(Mutex::new(Vec::new())),
            config: config.clone(),
        }
    }

    /// Publish a new agent to the marketplace.
    pub async fn publish(&self, mut agent: MarketplaceAgent) -> WireResult<MarketplaceAgent> {
        if agent.name.is_empty() || agent.name.len() > 200 {
            return Err(WireError::Validation(
                "Agent name must be 1-200 chars".into(),
            ));
        }
        if agent.description.len() > 5000 {
            return Err(WireError::Validation(
                "Description too long (>5000 chars)".into(),
            ));
        }
        if agent.system_prompt.len() > 100_000 {
            return Err(WireError::Validation(
                "System prompt too large (>100KB)".into(),
            ));
        }
        if agent.author_id.is_empty() {
            return Err(WireError::Validation("Author ID required".into()));
        }

        if agent.id.is_empty() {
            agent.id = Uuid::new_v4().to_string();
        }
        agent.version = "1.0.0".to_string();
        agent.stars = 0;
        agent.forks = 0;
        agent.downloads = 0;
        agent.rating = 0.0;
        agent.is_verified = false;
        agent.updated_at = utc_now();

        self.agents
            .lock()
            .await
            .insert(agent.id.clone(), agent.clone());
        Ok(agent)
    }

    /// Fork an existing agent.
    pub async fn fork(
        &self,
        original_id: &str,
        forked_by: &str,
        fork_name: &str,
    ) -> WireResult<MarketplaceAgent> {
        let original = self
            .agents
            .lock()
            .await
            .get(original_id)
            .cloned()
            .ok_or_else(|| WireError::Validation("Agent not found".into()))?;

        if forked_by.is_empty() || fork_name.is_empty() {
            return Err(WireError::Validation(
                "Forker and fork name required".into(),
            ));
        }

        let fork = MarketplaceAgent {
            id: Uuid::new_v4().to_string(),
            name: fork_name.to_string(),
            description: original.description.clone(),
            author_id: forked_by.to_string(),
            author_name: original.author_name.clone(),
            category: original.category.clone(),
            tags: original.tags.clone(),
            version: "1.0.0".to_string(),
            system_prompt: original.system_prompt.clone(),
            tools: original.tools.clone(),
            model_config: original.model_config.clone(),
            price_tiers: vec![PriceTier {
                name: "free".to_string(),
                price_usd: 0.0,
                billing_period: "one-time".to_string(),
                features: vec!["Personal use".to_string()],
                max_executions: Some(1000),
            }],
            forked_from: Some(original_id.to_string()),
            stars: 0,
            forks: 0,
            downloads: 0,
            rating: 0.0,
            is_verified: false,
            created_at: utc_now(),
            updated_at: utc_now(),
        };

        // Increment fork count
        if let Some(orig) = self.agents.lock().await.get_mut(original_id) {
            orig.forks += 1;
        }

        self.forks.lock().await.push(AgentFork {
            id: Uuid::new_v4().to_string(),
            original_agent_id: original_id.to_string(),
            forked_by: forked_by.to_string(),
            fork_name: fork_name.to_string(),
            modifications: "Forked from marketplace".to_string(),
            created_at: utc_now(),
        });

        self.agents
            .lock()
            .await
            .insert(fork.id.clone(), fork.clone());
        Ok(fork)
    }

    /// Purchase/subscribe to an agent.
    pub async fn purchase(
        &self,
        agent_id: &str,
        buyer_id: &str,
        tier_name: &str,
    ) -> WireResult<AgentPurchase> {
        let agent = self
            .agents
            .lock()
            .await
            .get(agent_id)
            .cloned()
            .ok_or_else(|| WireError::Validation("Agent not found".into()))?;

        let tier = agent
            .price_tiers
            .iter()
            .find(|t| t.name == tier_name)
            .ok_or_else(|| WireError::Validation("Invalid tier".into()))?;

        let platform_fee = tier.price_usd * 0.20; // 20% take rate
        let author_earnings = tier.price_usd - platform_fee;

        let purchase = AgentPurchase {
            id: Uuid::new_v4().to_string(),
            agent_id: agent_id.to_string(),
            buyer_id: buyer_id.to_string(),
            tier: tier_name.to_string(),
            amount_usd: tier.price_usd,
            platform_fee_usd: platform_fee,
            author_earnings_usd: author_earnings,
            status: "active".to_string(),
            created_at: utc_now(),
            expires_at: if tier.billing_period == "monthly" {
                Some((chrono::Utc::now() + chrono::Duration::days(30)).to_rfc3339())
            } else {
                None
            },
        };

        // Increment downloads
        if let Some(a) = self.agents.lock().await.get_mut(agent_id) {
            a.downloads += 1;
        }

        self.purchases.lock().await.push(purchase.clone());
        Ok(purchase)
    }

    /// Search marketplace agents.
    pub async fn search(&self, query: &str, category: Option<&str>) -> Vec<MarketplaceAgent> {
        let query_lower = query.to_lowercase();
        let agents = self.agents.lock().await;
        agents
            .values()
            .filter(|a| {
                let matches_query = query_lower.is_empty()
                    || a.name.to_lowercase().contains(&query_lower)
                    || a.description.to_lowercase().contains(&query_lower)
                    || a.tags
                        .iter()
                        .any(|t| t.to_lowercase().contains(&query_lower));
                let matches_category = category.map(|c| a.category == c).unwrap_or(true);
                matches_query && matches_category
            })
            .cloned()
            .collect()
    }

    /// Get an agent by ID.
    pub async fn get(&self, id: &str) -> Option<MarketplaceAgent> {
        self.agents.lock().await.get(id).cloned()
    }

    /// List all agents.
    pub async fn list(&self) -> Vec<MarketplaceAgent> {
        self.agents.lock().await.values().cloned().collect()
    }

    /// List purchases.
    pub async fn list_purchases(&self) -> Vec<AgentPurchase> {
        self.purchases.lock().await.clone()
    }

    /// Get marketplace stats.
    pub async fn stats(&self) -> MarketplaceStats {
        let agents = self.agents.lock().await;
        let purchases = self.purchases.lock().await;
        MarketplaceStats {
            total_agents: agents.len() as u64,
            total_downloads: agents.values().map(|a| a.downloads).sum(),
            total_forks: agents.values().map(|a| a.forks as u64).sum(),
            total_revenue_usd: purchases.iter().map(|p| p.amount_usd).sum(),
            platform_revenue_usd: purchases.iter().map(|p| p.platform_fee_usd).sum(),
            author_earnings_usd: purchases.iter().map(|p| p.author_earnings_usd).sum(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MarketplaceStats {
    pub total_agents: u64,
    pub total_downloads: u64,
    pub total_forks: u64,
    pub total_revenue_usd: f64,
    pub platform_revenue_usd: f64,
    pub author_earnings_usd: f64,
}

impl Default for AgentMarketplace {
    fn default() -> Self {
        Self::new(&crate::config::AppConfig::default())
    }
}
