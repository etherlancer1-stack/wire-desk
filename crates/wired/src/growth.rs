//! Growth & monetization: referral program, usage alerts, run marketplace,
//! annual prepay discounts, and free-tier watermarking.
//!
//! These features drive viral growth and conversion (roadmap tasks #78-84).

use crate::config::AppConfig;
use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

// ============================================================
// Referral / Affiliate Program (task #79)
// ============================================================

/// A referral code owned by a user.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReferralCode {
    pub id: String,
    pub user_id: String,
    pub code: String,
    pub commission_pct: f64, // default 20%
    pub total_referred: u64,
    pub total_earned_usd: f64,
    pub created_at: String,
}

/// A referral conversion event.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReferralConversion {
    pub id: String,
    pub referral_code: String,
    pub referred_user_id: String,
    pub plan: String,
    pub mrr_usd: f64,
    pub commission_usd: f64,
    pub converted_at: String,
}

/// Referral program manager.
pub struct ReferralManager {
    codes: Arc<Mutex<HashMap<String, ReferralCode>>>,
    conversions: Arc<Mutex<Vec<ReferralConversion>>>,
    commission_pct: f64,
}

impl ReferralManager {
    pub fn new(config: &AppConfig) -> Self {
        let pct = std::env::var("WIREDESK_REFERRAL_COMMISSION_PCT")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(20.0);
        let _ = config;
        Self {
            codes: Arc::new(Mutex::new(HashMap::new())),
            conversions: Arc::new(Mutex::new(Vec::new())),
            commission_pct: pct,
        }
    }

    /// Create a referral code for a user.
    pub async fn create_code(&self, user_id: &str) -> WireResult<ReferralCode> {
        if user_id.is_empty() {
            return Err(WireError::Validation("user_id required".into()));
        }
        let code = format!(
            "WD{}",
            Uuid::new_v4().simple().to_string()[..10].to_uppercase()
        );
        let rc = ReferralCode {
            id: Uuid::new_v4().to_string(),
            user_id: user_id.to_string(),
            code,
            commission_pct: self.commission_pct,
            total_referred: 0,
            total_earned_usd: 0.0,
            created_at: utc_now(),
        };
        self.codes.lock().await.insert(rc.code.clone(), rc.clone());
        Ok(rc)
    }

    /// Record a conversion from a referral code.
    pub async fn record_conversion(
        &self,
        referral_code: &str,
        referred_user_id: &str,
        plan: &str,
        mrr_usd: f64,
    ) -> WireResult<ReferralConversion> {
        let mut codes = self.codes.lock().await;
        let rc = codes
            .get_mut(referral_code)
            .ok_or_else(|| WireError::NotFound("referral code not found".into()))?;

        let commission = mrr_usd * (rc.commission_pct / 100.0);
        rc.total_referred += 1;
        rc.total_earned_usd += commission;

        let conv = ReferralConversion {
            id: Uuid::new_v4().to_string(),
            referral_code: referral_code.to_string(),
            referred_user_id: referred_user_id.to_string(),
            plan: plan.to_string(),
            mrr_usd,
            commission_usd: commission,
            converted_at: utc_now(),
        };
        drop(codes);
        self.conversions.lock().await.push(conv.clone());
        Ok(conv)
    }

    /// Get a referral code's stats.
    pub async fn stats(&self, code: &str) -> Option<ReferralCode> {
        self.codes.lock().await.get(code).cloned()
    }
}

impl Default for ReferralManager {
    fn default() -> Self {
        Self::new(&crate::config::AppConfig::default())
    }
}

// ============================================================
// Usage Alerts & Upsell Prompts (task #84)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UsageAlert {
    pub id: String,
    pub user_id: String,
    pub resource: String, // "tokens" | "scans" | "runs"
    pub used: u64,
    pub quota: u64,
    pub pct: f64,
    pub severity: String, // "info" | "warning" | "critical"
    pub message: String,
    pub created_at: String,
}

pub struct UsageAlertManager {
    alerts: Arc<Mutex<Vec<UsageAlert>>>,
}

impl UsageAlertManager {
    pub fn new() -> Self {
        Self {
            alerts: Arc::new(Mutex::new(Vec::new())),
        }
    }

    /// Evaluate usage against quota and emit an alert at 80% / 95% / 100%.
    pub async fn evaluate(
        &self,
        user_id: &str,
        resource: &str,
        used: u64,
        quota: u64,
    ) -> Option<UsageAlert> {
        if quota == 0 {
            return None; // unlimited
        }
        let pct = (used as f64 / quota as f64) * 100.0;
        let severity = if pct >= 100.0 {
            "critical"
        } else if pct >= 95.0 {
            "warning"
        } else if pct >= 80.0 {
            "info"
        } else {
            return None;
        };

        let message = match severity {
            "critical" => format!(
                "You've reached 100% of your {} quota. Upgrade to avoid interruption.",
                resource
            ),
            "warning" => format!(
                "You're at {:.0}% of your {} quota. Consider upgrading.",
                pct, resource
            ),
            _ => format!("You've used {:.0}% of your {} quota.", pct, resource),
        };

        let alert = UsageAlert {
            id: Uuid::new_v4().to_string(),
            user_id: user_id.to_string(),
            resource: resource.to_string(),
            used,
            quota,
            pct,
            severity: severity.to_string(),
            message,
            created_at: utc_now(),
        };
        self.alerts.lock().await.push(alert.clone());
        Some(alert)
    }

    pub async fn list(&self, user_id: &str) -> Vec<UsageAlert> {
        self.alerts
            .lock()
            .await
            .iter()
            .filter(|a| a.user_id == user_id)
            .cloned()
            .collect()
    }
}

impl Default for UsageAlertManager {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Agent Run Marketplace (task #78)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunListing {
    pub id: String,
    pub seller_id: String,
    pub agent_id: String,
    pub title: String,
    pub description: String,
    pub price_per_run_usd: f64,
    pub total_sales: u64,
    pub rating: f32,
    pub is_active: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunPurchase {
    pub id: String,
    pub listing_id: String,
    pub buyer_id: String,
    pub price_usd: f64,
    pub platform_fee_usd: f64,
    pub seller_payout_usd: f64,
    pub purchased_at: String,
}

pub struct RunMarketplace {
    listings: Arc<Mutex<HashMap<String, RunListing>>>,
    purchases: Arc<Mutex<Vec<RunPurchase>>>,
    take_rate: f64, // platform cut, default 20%
}

impl RunMarketplace {
    pub fn new() -> Self {
        Self {
            listings: Arc::new(Mutex::new(HashMap::new())),
            purchases: Arc::new(Mutex::new(Vec::new())),
            take_rate: 0.20,
        }
    }

    pub async fn create_listing(
        &self,
        seller_id: &str,
        agent_id: &str,
        title: &str,
        description: &str,
        price_per_run_usd: f64,
    ) -> WireResult<RunListing> {
        if seller_id.is_empty() || agent_id.is_empty() {
            return Err(WireError::Validation(
                "seller_id and agent_id required".into(),
            ));
        }
        if price_per_run_usd <= 0.0 {
            return Err(WireError::Validation("price must be positive".into()));
        }
        let listing = RunListing {
            id: Uuid::new_v4().to_string(),
            seller_id: seller_id.to_string(),
            agent_id: agent_id.to_string(),
            title: title.to_string(),
            description: description.to_string(),
            price_per_run_usd,
            total_sales: 0,
            rating: 0.0,
            is_active: true,
            created_at: utc_now(),
        };
        self.listings
            .lock()
            .await
            .insert(listing.id.clone(), listing.clone());
        Ok(listing)
    }

    pub async fn purchase(&self, listing_id: &str, buyer_id: &str) -> WireResult<RunPurchase> {
        let mut listings = self.listings.lock().await;
        let listing = listings
            .get_mut(listing_id)
            .ok_or_else(|| WireError::NotFound("listing not found".into()))?;
        if !listing.is_active {
            return Err(WireError::Forbidden("listing is inactive".into()));
        }
        if listing.seller_id == buyer_id {
            return Err(WireError::Validation("cannot buy your own listing".into()));
        }

        let platform_fee = listing.price_per_run_usd * self.take_rate;
        let seller_payout = listing.price_per_run_usd - platform_fee;
        listing.total_sales += 1;

        let purchase = RunPurchase {
            id: Uuid::new_v4().to_string(),
            listing_id: listing_id.to_string(),
            buyer_id: buyer_id.to_string(),
            price_usd: listing.price_per_run_usd,
            platform_fee_usd: platform_fee,
            seller_payout_usd: seller_payout,
            purchased_at: utc_now(),
        };
        drop(listings);
        self.purchases.lock().await.push(purchase.clone());
        Ok(purchase)
    }

    pub async fn list(&self) -> Vec<RunListing> {
        self.listings
            .lock()
            .await
            .values()
            .filter(|l| l.is_active)
            .cloned()
            .collect()
    }
}

impl Default for RunMarketplace {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Annual Prepay Discount (task #80)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PrepayQuote {
    pub monthly_price_usd: f64,
    pub months: u32,
    pub discount_months: u32, // free months
    pub annual_total_usd: f64,
    pub savings_usd: f64,
    pub effective_monthly_usd: f64,
}

/// Compute an annual prepay quote (2 months free = 10 months billed).
pub fn annual_prepay_quote(monthly_price_usd: f64) -> PrepayQuote {
    let months = 12;
    let discount_months = 2;
    let billed = months - discount_months;
    let annual_total = monthly_price_usd * billed as f64;
    let savings = monthly_price_usd * discount_months as f64;
    PrepayQuote {
        monthly_price_usd,
        months,
        discount_months,
        annual_total_usd: annual_total,
        savings_usd: savings,
        effective_monthly_usd: annual_total / months as f64,
    }
}

// ============================================================
// Free-tier Watermark (task #81)
// ============================================================

/// Append a watermark to free-tier output.
pub fn apply_watermark(content: &str, plan: &str, brand: &str) -> String {
    if plan == "free" {
        format!("{}\n\n— Powered by {}", content, brand)
    } else {
        content.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn referral_commission() {
        let rm = ReferralManager::default();
        let code = rm.create_code("user1").await.unwrap();
        let conv = rm
            .record_conversion(&code.code, "user2", "pro", 49.0)
            .await
            .unwrap();
        assert!((conv.commission_usd - 9.8).abs() < 1e-6);
        let stats = rm.stats(&code.code).await.unwrap();
        assert_eq!(stats.total_referred, 1);
    }

    #[test]
    fn prepay_math() {
        let q = annual_prepay_quote(49.0);
        assert_eq!(q.discount_months, 2);
        assert!((q.annual_total_usd - 490.0).abs() < 1e-6);
        assert!((q.savings_usd - 98.0).abs() < 1e-6);
    }

    #[test]
    fn watermark_free_only() {
        assert!(apply_watermark("hi", "free", "Wire Desk").contains("Powered by"));
        assert_eq!(apply_watermark("hi", "pro", "Wire Desk"), "hi");
    }

    #[tokio::test]
    async fn run_marketplace_take_rate() {
        let m = RunMarketplace::default();
        let l = m
            .create_listing("seller", "agent", "Title", "Desc", 10.0)
            .await
            .unwrap();
        let p = m.purchase(&l.id, "buyer").await.unwrap();
        assert!((p.platform_fee_usd - 2.0).abs() < 1e-6);
        assert!((p.seller_payout_usd - 8.0).abs() < 1e-6);
    }
}
