//! Agent performance profiler, debugging tools, and dependency manager.
//!
//! - Profiler: identifies bottlenecks, slow tools, expensive calls.
//! - Debugging: breakpoints, step-through, variable inspection.
//! - Dependency manager: resolves agent dependencies like npm/pip.
//! (roadmap tasks #66, #72, #74)
#![allow(clippy::doc_lazy_continuation)]

use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

// ============================================================
// Performance Profiler (task #72)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProfileSample {
    pub run_id: String,
    pub span: String, // e.g. "llm:deepseek-chat", "tool:nmap"
    pub duration_ms: u64,
    pub tokens: u64,
    pub cost_usd: f64,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpanStat {
    pub span: String,
    pub count: u64,
    pub total_ms: u64,
    pub avg_ms: u64,
    pub max_ms: u64,
    pub total_cost_usd: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProfileReport {
    pub run_id: String,
    pub total_ms: u64,
    pub total_cost_usd: f64,
    pub spans: Vec<SpanStat>,
    pub bottlenecks: Vec<String>, // spans sorted by total time
}

pub struct Profiler {
    samples: Arc<Mutex<Vec<ProfileSample>>>,
}

impl Profiler {
    pub fn new() -> Self {
        Self {
            samples: Arc::new(Mutex::new(Vec::new())),
        }
    }

    pub async fn record(&self, sample: ProfileSample) -> WireResult<()> {
        if sample.run_id.is_empty() || sample.span.is_empty() {
            return Err(WireError::Validation("run_id and span required".into()));
        }
        self.samples.lock().await.push(sample);
        Ok(())
    }

    pub async fn report(&self, run_id: &str) -> ProfileReport {
        let samples = self.samples.lock().await;
        let run: Vec<&ProfileSample> = samples.iter().filter(|s| s.run_id == run_id).collect();
        let total_ms: u64 = run.iter().map(|s| s.duration_ms).sum();
        let total_cost: f64 = run.iter().map(|s| s.cost_usd).sum();

        let mut map: HashMap<String, (u64, u64, u64, f64)> = HashMap::new();
        for s in &run {
            let e = map.entry(s.span.clone()).or_insert((0, 0, 0, 0.0));
            e.0 += 1;
            e.1 += s.duration_ms;
            e.2 = e.2.max(s.duration_ms);
            e.3 += s.cost_usd;
        }
        let mut spans: Vec<SpanStat> = map
            .into_iter()
            .map(|(span, (count, total, max, cost))| SpanStat {
                span: span.clone(),
                count,
                total_ms: total,
                avg_ms: total.checked_div(count).unwrap_or(0),
                max_ms: max,
                total_cost_usd: cost,
            })
            .collect();
        spans.sort_by_key(|s| std::cmp::Reverse(s.total_ms));
        let bottlenecks: Vec<String> = spans.iter().take(3).map(|s| s.span.clone()).collect();

        ProfileReport {
            run_id: run_id.to_string(),
            total_ms,
            total_cost_usd: total_cost,
            spans,
            bottlenecks,
        }
    }
}

impl Default for Profiler {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Debugging (task #66)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Breakpoint {
    pub id: String,
    pub run_id: String,
    pub location: String, // file:line or span name
    pub condition: Option<String>,
    pub enabled: bool,
    pub hit_count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DebugSnapshot {
    pub breakpoint_id: String,
    pub variables: HashMap<String, String>,
    pub call_stack: Vec<String>,
    pub captured_at: String,
}

pub struct Debugger {
    breakpoints: Arc<Mutex<HashMap<String, Breakpoint>>>,
    snapshots: Arc<Mutex<Vec<DebugSnapshot>>>,
}

impl Debugger {
    pub fn new() -> Self {
        Self {
            breakpoints: Arc::new(Mutex::new(HashMap::new())),
            snapshots: Arc::new(Mutex::new(Vec::new())),
        }
    }

    pub async fn set_breakpoint(
        &self,
        run_id: &str,
        location: &str,
        condition: Option<&str>,
    ) -> WireResult<Breakpoint> {
        if run_id.is_empty() || location.is_empty() {
            return Err(WireError::Validation("run_id and location required".into()));
        }
        let bp = Breakpoint {
            id: Uuid::new_v4().to_string(),
            run_id: run_id.to_string(),
            location: location.to_string(),
            condition: condition.map(String::from),
            enabled: true,
            hit_count: 0,
        };
        self.breakpoints
            .lock()
            .await
            .insert(bp.id.clone(), bp.clone());
        Ok(bp)
    }

    /// Capture a snapshot when a breakpoint is hit.
    pub async fn capture(
        &self,
        breakpoint_id: &str,
        variables: HashMap<String, String>,
        call_stack: Vec<String>,
    ) -> WireResult<DebugSnapshot> {
        let mut bps = self.breakpoints.lock().await;
        let bp = bps
            .get_mut(breakpoint_id)
            .ok_or_else(|| WireError::NotFound("breakpoint not found".into()))?;
        bp.hit_count += 1;
        let snap = DebugSnapshot {
            breakpoint_id: breakpoint_id.to_string(),
            variables,
            call_stack,
            captured_at: utc_now(),
        };
        drop(bps);
        self.snapshots.lock().await.push(snap.clone());
        Ok(snap)
    }

    pub async fn snapshots(&self, run_id: &str) -> Vec<DebugSnapshot> {
        let bps = self.breakpoints.lock().await;
        let bp_ids: Vec<String> = bps
            .values()
            .filter(|b| b.run_id == run_id)
            .map(|b| b.id.clone())
            .collect();
        drop(bps);
        self.snapshots
            .lock()
            .await
            .iter()
            .filter(|s| bp_ids.contains(&s.breakpoint_id))
            .cloned()
            .collect()
    }

    pub async fn breakpoints(&self, run_id: &str) -> Vec<Breakpoint> {
        self.breakpoints
            .lock()
            .await
            .values()
            .filter(|b| b.run_id == run_id)
            .cloned()
            .collect()
    }
}

impl Default for Debugger {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Dependency Manager (task #74)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Dependency {
    pub name: String,
    pub version: String,
    pub ecosystem: String, // "npm" | "pypi" | "cargo" | "go"
    pub constraint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DependencyResolution {
    pub agent_id: String,
    pub resolved: Vec<Dependency>,
    pub conflicts: Vec<String>,
    pub ok: bool,
}

pub struct DependencyManager {
    manifests: Arc<Mutex<HashMap<String, Vec<Dependency>>>>,
}

impl DependencyManager {
    pub fn new() -> Self {
        Self {
            manifests: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub async fn set_manifest(&self, agent_id: &str, deps: Vec<Dependency>) -> WireResult<()> {
        if agent_id.is_empty() {
            return Err(WireError::Validation("agent_id required".into()));
        }
        self.manifests
            .lock()
            .await
            .insert(agent_id.to_string(), deps);
        Ok(())
    }

    /// Resolve dependencies, detecting version conflicts (same name, differing constraints).
    pub async fn resolve(&self, agent_id: &str) -> DependencyResolution {
        let manifests = self.manifests.lock().await;
        let deps = manifests.get(agent_id).cloned().unwrap_or_default();
        drop(manifests);

        let mut by_name: HashMap<String, Vec<String>> = HashMap::new();
        for d in &deps {
            by_name
                .entry(d.name.clone())
                .or_default()
                .push(d.constraint.clone());
        }
        let conflicts: Vec<String> = by_name
            .iter()
            .filter(|(_, constraints)| {
                let unique: Vec<&String> = constraints.iter().collect();
                unique.len() > 1
            })
            .map(|(name, constraints)| {
                format!("conflicting constraints for {}: {:?}", name, constraints)
            })
            .collect();

        DependencyResolution {
            agent_id: agent_id.to_string(),
            resolved: deps,
            ok: conflicts.is_empty(),
            conflicts,
        }
    }

    /// Install command for a resolved manifest (advisory; actual install is sandboxed).
    pub fn install_command(deps: &[Dependency]) -> String {
        let mut by_eco: HashMap<String, Vec<String>> = HashMap::new();
        for d in deps {
            by_eco
                .entry(d.ecosystem.clone())
                .or_default()
                .push(format!("{}@{}", d.name, d.version));
        }
        by_eco
            .into_iter()
            .map(|(eco, pkgs)| match eco.as_str() {
                "npm" => format!("npm install {}", pkgs.join(" ")),
                "pypi" => format!("pip install {}", pkgs.join(" ")),
                "cargo" => format!("cargo add {}", pkgs.join(" ")),
                "go" => format!("go get {}", pkgs.join(" ")),
                _ => format!("# unknown ecosystem: {}", eco),
            })
            .collect::<Vec<_>>()
            .join(" && ")
    }
}

impl Default for DependencyManager {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn profiler_finds_bottleneck() {
        let p = Profiler::new();
        p.record(ProfileSample {
            run_id: "r1".into(),
            span: "tool:nmap".into(),
            duration_ms: 5000,
            tokens: 0,
            cost_usd: 0.0,
            timestamp: utc_now(),
        })
        .await
        .unwrap();
        p.record(ProfileSample {
            run_id: "r1".into(),
            span: "llm".into(),
            duration_ms: 500,
            tokens: 100,
            cost_usd: 0.01,
            timestamp: utc_now(),
        })
        .await
        .unwrap();
        let report = p.report("r1").await;
        assert_eq!(report.bottlenecks[0], "tool:nmap");
        assert_eq!(report.total_ms, 5500);
    }

    #[tokio::test]
    async fn dependency_conflict() {
        let dm = DependencyManager::new();
        dm.set_manifest(
            "a1",
            vec![
                Dependency {
                    name: "left-pad".into(),
                    version: "1.0".into(),
                    ecosystem: "npm".into(),
                    constraint: "^1.0".into(),
                },
                Dependency {
                    name: "left-pad".into(),
                    version: "2.0".into(),
                    ecosystem: "npm".into(),
                    constraint: "^2.0".into(),
                },
            ],
        )
        .await
        .unwrap();
        let res = dm.resolve("a1").await;
        assert!(!res.ok);
        assert_eq!(res.conflicts.len(), 1);
    }
}
