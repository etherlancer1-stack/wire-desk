//! Custom pricing calculator & ROI calculator for prospects.
//!
//! Interactive, usage-based pricing estimation and an ROI calculator for the
//! sales funnel (roadmap task #85).

use crate::models::PlanTier;
use serde::{Deserialize, Serialize};

/// Pricing inputs from a prospect.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PricingInput {
    pub seats: u32,
    pub runs_per_month: u64,
    pub tokens_per_month: u64,
    pub scans_per_month: u64,
    pub annual: bool,
}

/// A pricing tier definition.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TierPrice {
    pub tier: String,
    pub base_monthly_usd: f64,
    pub included_runs: u64,
    pub included_tokens: u64,
    pub included_scans: u64,
    pub overage_run_usd: f64,
    pub overage_token_per_1k_usd: f64,
    pub overage_scan_usd: f64,
}

/// A computed quote.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Quote {
    pub tier: String,
    pub monthly_usd: f64,
    pub annual_usd: f64,
    pub overage_usd: f64,
    pub savings_usd: f64,
    pub breakdown: Vec<String>,
}

/// The pricing catalog.
pub struct PricingCalculator {
    tiers: Vec<TierPrice>,
}

impl PricingCalculator {
    pub fn new() -> Self {
        let tiers = vec![
            TierPrice {
                tier: "free".into(),
                base_monthly_usd: 0.0,
                included_runs: 100,
                included_tokens: 50_000,
                included_scans: 100,
                overage_run_usd: 0.0,
                overage_token_per_1k_usd: 0.0,
                overage_scan_usd: 0.0,
            },
            TierPrice {
                tier: "pro".into(),
                base_monthly_usd: 49.0,
                included_runs: 10_000,
                included_tokens: 1_500_000,
                included_scans: 200,
                overage_run_usd: 0.002,
                overage_token_per_1k_usd: 0.10,
                overage_scan_usd: 0.50,
            },
            TierPrice {
                tier: "team".into(),
                base_monthly_usd: 199.0,
                included_runs: 100_000,
                included_tokens: 7_500_000,
                included_scans: 1_000,
                overage_run_usd: 0.0015,
                overage_token_per_1k_usd: 0.08,
                overage_scan_usd: 0.40,
            },
            TierPrice {
                tier: "enterprise".into(),
                base_monthly_usd: 999.0,
                included_runs: 1_000_000,
                included_tokens: 50_000_000,
                included_scans: 10_000,
                overage_run_usd: 0.001,
                overage_token_per_1k_usd: 0.05,
                overage_scan_usd: 0.25,
            },
        ];
        Self { tiers }
    }

    /// Select the smallest tier that covers the input (or enterprise).
    pub fn recommend(&self, input: &PricingInput) -> &TierPrice {
        self.tiers
            .iter()
            .find(|t| {
                t.included_runs >= input.runs_per_month
                    && t.included_tokens >= input.tokens_per_month
                    && t.included_scans >= input.scans_per_month
            })
            .unwrap_or(self.tiers.last().unwrap())
    }

    /// Compute a full quote for the recommended tier.
    pub fn quote(&self, input: &PricingInput) -> Quote {
        let tier = self.recommend(input);
        let mut breakdown = Vec::new();
        breakdown.push(format!("Base: ${:.2}/mo", tier.base_monthly_usd));

        let run_over = input.runs_per_month.saturating_sub(tier.included_runs);
        let token_over = input.tokens_per_month.saturating_sub(tier.included_tokens);
        let scan_over = input.scans_per_month.saturating_sub(tier.included_scans);

        let run_cost = run_over as f64 * tier.overage_run_usd;
        let token_cost = (token_over as f64 / 1000.0) * tier.overage_token_per_1k_usd;
        let scan_cost = scan_over as f64 * tier.overage_scan_usd;
        let overage = run_cost + token_cost + scan_cost;

        if run_over > 0 {
            breakdown.push(format!(
                "Run overage: {} × ${:.4} = ${:.2}",
                run_over, tier.overage_run_usd, run_cost
            ));
        }
        if token_over > 0 {
            breakdown.push(format!(
                "Token overage: {}k × ${:.2} = ${:.2}",
                token_over / 1000,
                tier.overage_token_per_1k_usd,
                token_cost
            ));
        }
        if scan_over > 0 {
            breakdown.push(format!(
                "Scan overage: {} × ${:.2} = ${:.2}",
                scan_over, tier.overage_scan_usd, scan_cost
            ));
        }

        let monthly = tier.base_monthly_usd + overage;
        // Annual prepay: 2 months free.
        let annual = monthly * 10.0;
        let savings = monthly * 2.0;

        Quote {
            tier: tier.tier.clone(),
            monthly_usd: monthly,
            annual_usd: annual,
            overage_usd: overage,
            savings_usd: if input.annual { savings } else { 0.0 },
            breakdown,
        }
    }

    pub fn tiers(&self) -> &Vec<TierPrice> {
        &self.tiers
    }
}

impl Default for PricingCalculator {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// ROI Calculator (task #85)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoiInput {
    pub analyst_count: u32,
    pub hourly_rate_usd: f64,
    pub hours_saved_per_week: f64,
    pub current_tooling_cost_usd: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoiResult {
    pub annual_labor_savings_usd: f64,
    pub annual_net_savings_usd: f64,
    pub roi_multiple: f64,
    pub payback_weeks: f64,
}

/// Compute ROI from labor savings vs Wire Desk cost.
pub fn compute_roi(input: &RoiInput, wire_desk_annual_usd: f64) -> RoiResult {
    let weekly_savings =
        input.analyst_count as f64 * input.hours_saved_per_week * input.hourly_rate_usd;
    let annual_labor = weekly_savings * 52.0;
    let annual_net = annual_labor + input.current_tooling_cost_usd - wire_desk_annual_usd;
    let roi_multiple = if wire_desk_annual_usd > 0.0 {
        annual_net / wire_desk_annual_usd
    } else {
        0.0
    };
    let payback_weeks = if weekly_savings > 0.0 {
        wire_desk_annual_usd / weekly_savings
    } else {
        0.0
    };
    RoiResult {
        annual_labor_savings_usd: annual_labor,
        annual_net_savings_usd: annual_net,
        roi_multiple,
        payback_weeks,
    }
}

/// Map a plan tier to its display name.
pub fn tier_name(tier: PlanTier) -> &'static str {
    tier.as_str()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recommends_pro() {
        let c = PricingCalculator::new();
        let input = PricingInput {
            seats: 5,
            runs_per_month: 5_000,
            tokens_per_month: 500_000,
            scans_per_month: 100,
            annual: false,
        };
        let q = c.quote(&input);
        assert_eq!(q.tier, "pro");
        assert!((q.monthly_usd - 49.0).abs() < 1e-6);
    }

    #[test]
    fn overage_calculation() {
        let c = PricingCalculator::new();
        // Exceed even the enterprise tier so overage is actually charged.
        let input = PricingInput {
            seats: 5,
            runs_per_month: 2_000_000,
            tokens_per_month: 60_000_000,
            scans_per_month: 20_000,
            annual: false,
        };
        let q = c.quote(&input);
        assert_eq!(q.tier, "enterprise");
        assert!(q.overage_usd > 0.0);
    }

    #[test]
    fn roi_positive() {
        let input = RoiInput {
            analyst_count: 3,
            hourly_rate_usd: 50.0,
            hours_saved_per_week: 10.0,
            current_tooling_cost_usd: 5_000.0,
        };
        let r = compute_roi(&input, 12_000.0);
        assert!(r.annual_labor_savings_usd > 0.0);
        assert!(r.roi_multiple > 1.0);
    }
}
