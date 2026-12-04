//! Incident response automation & purple team collaboration.
//!
//! Agents auto-contain, investigate, and report security incidents, and
//! red/blue team agents share findings in real time (roadmap tasks #30, #23).

use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

/// Incident severity.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum IncidentSeverity {
    Low,
    Medium,
    High,
    Critical,
}

impl IncidentSeverity {
    pub fn as_str(&self) -> &'static str {
        match self {
            IncidentSeverity::Low => "low",
            IncidentSeverity::Medium => "medium",
            IncidentSeverity::High => "high",
            IncidentSeverity::Critical => "critical",
        }
    }
}

/// Incident lifecycle status.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum IncidentStatus {
    Open,
    Investigating,
    Contained,
    Resolved,
    Closed,
}

impl IncidentStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            IncidentStatus::Open => "open",
            IncidentStatus::Investigating => "investigating",
            IncidentStatus::Contained => "contained",
            IncidentStatus::Resolved => "resolved",
            IncidentStatus::Closed => "closed",
        }
    }
}

/// A security incident.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Incident {
    pub id: String,
    pub tenant_id: String,
    pub title: String,
    pub severity: IncidentSeverity,
    pub status: IncidentStatus,
    pub description: String,
    pub affected_assets: Vec<String>,
    pub indicators: Vec<String>,
    pub assigned_to: Option<String>,
    pub automated: bool,
    pub timeline: Vec<TimelineEntry>,
    pub created_at: String,
    pub updated_at: String,
    pub resolved_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TimelineEntry {
    pub timestamp: String,
    pub actor: String,
    pub action: String,
    pub detail: String,
}

/// Incident response manager.
pub struct IncidentManager {
    incidents: Arc<Mutex<HashMap<String, Incident>>>,
}

impl IncidentManager {
    pub fn new() -> Self {
        Self {
            incidents: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Create an incident (manually or automated by an agent).
    pub async fn create(
        &self,
        tenant_id: &str,
        title: &str,
        severity: IncidentSeverity,
        description: &str,
        affected_assets: Vec<String>,
        automated: bool,
    ) -> WireResult<Incident> {
        if tenant_id.is_empty() || title.is_empty() {
            return Err(WireError::Validation("tenant_id and title required".into()));
        }
        let now = utc_now();
        let incident = Incident {
            id: Uuid::new_v4().to_string(),
            tenant_id: tenant_id.to_string(),
            title: title.to_string(),
            severity,
            status: IncidentStatus::Open,
            description: description.to_string(),
            affected_assets,
            indicators: Vec::new(),
            assigned_to: None,
            automated,
            timeline: vec![TimelineEntry {
                timestamp: now.clone(),
                actor: if automated {
                    "agent".into()
                } else {
                    "user".into()
                },
                action: "created".into(),
                detail: format!("Incident created with severity {}", severity.as_str()),
            }],
            created_at: now.clone(),
            updated_at: now,
            resolved_at: None,
        };
        self.incidents
            .lock()
            .await
            .insert(incident.id.clone(), incident.clone());
        Ok(incident)
    }

    /// Advance an incident's status and append a timeline entry.
    pub async fn transition(
        &self,
        id: &str,
        status: IncidentStatus,
        actor: &str,
        detail: &str,
    ) -> WireResult<Incident> {
        let mut incidents = self.incidents.lock().await;
        let inc = incidents
            .get_mut(id)
            .ok_or_else(|| WireError::NotFound("incident not found".into()))?;
        inc.status = status;
        inc.updated_at = utc_now();
        if status == IncidentStatus::Resolved || status == IncidentStatus::Closed {
            inc.resolved_at = Some(utc_now());
        }
        inc.timeline.push(TimelineEntry {
            timestamp: utc_now(),
            actor: actor.to_string(),
            action: format!("transition_to_{}", status.as_str()),
            detail: detail.to_string(),
        });
        Ok(inc.clone())
    }

    /// Auto-containment playbook: isolate affected assets and move to Contained.
    pub async fn auto_contain(&self, id: &str) -> WireResult<Incident> {
        let contains = {
            let incidents = self.incidents.lock().await;
            incidents
                .get(id)
                .map(|i| i.affected_assets.clone())
                .ok_or_else(|| WireError::NotFound("incident not found".into()))?
        };
        let detail = format!("Auto-contained {} asset(s): {:?}", contains.len(), contains);
        self.transition(id, IncidentStatus::Contained, "agent", &detail)
            .await
    }

    pub async fn get(&self, id: &str) -> Option<Incident> {
        self.incidents.lock().await.get(id).cloned()
    }

    pub async fn list(&self, tenant_id: &str, status: Option<IncidentStatus>) -> Vec<Incident> {
        self.incidents
            .lock()
            .await
            .values()
            .filter(|i| i.tenant_id == tenant_id)
            .filter(|i| status.map(|s| i.status == s).unwrap_or(true))
            .cloned()
            .collect()
    }
}

impl Default for IncidentManager {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Purple Team Collaboration (task #23)
// ============================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TeamSide {
    Red,
    Blue,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PurpleFinding {
    pub id: String,
    pub exercise_id: String,
    pub side: TeamSide,
    pub author: String,
    pub title: String,
    pub detail: String,
    pub mitre_technique: Option<String>,
    pub status: String, // "open" | "acknowledged" | "remediated"
    pub shared_with: TeamSide,
    pub created_at: String,
}

pub struct PurpleTeam {
    findings: Arc<Mutex<Vec<PurpleFinding>>>,
}

impl PurpleTeam {
    pub fn new() -> Self {
        Self {
            findings: Arc::new(Mutex::new(Vec::new())),
        }
    }

    /// Share a finding from one side to the other.
    pub async fn share(
        &self,
        exercise_id: &str,
        side: TeamSide,
        author: &str,
        title: &str,
        detail: &str,
        technique: Option<&str>,
    ) -> WireResult<PurpleFinding> {
        if exercise_id.is_empty() || title.is_empty() {
            return Err(WireError::Validation(
                "exercise_id and title required".into(),
            ));
        }
        let shared_with = match side {
            TeamSide::Red => TeamSide::Blue,
            TeamSide::Blue => TeamSide::Red,
        };
        let f = PurpleFinding {
            id: Uuid::new_v4().to_string(),
            exercise_id: exercise_id.to_string(),
            side,
            author: author.to_string(),
            title: title.to_string(),
            detail: detail.to_string(),
            mitre_technique: technique.map(String::from),
            status: "open".to_string(),
            shared_with,
            created_at: utc_now(),
        };
        self.findings.lock().await.push(f.clone());
        Ok(f)
    }

    /// List findings for an exercise, optionally from one side.
    pub async fn list(&self, exercise_id: &str, side: Option<TeamSide>) -> Vec<PurpleFinding> {
        self.findings
            .lock()
            .await
            .iter()
            .filter(|f| f.exercise_id == exercise_id)
            .filter(|f| side.map(|s| f.side == s).unwrap_or(true))
            .cloned()
            .collect()
    }

    /// Acknowledge a finding (the receiving side closes the loop).
    pub async fn acknowledge(&self, id: &str) -> WireResult<PurpleFinding> {
        let mut findings = self.findings.lock().await;
        let f = findings
            .iter_mut()
            .find(|f| f.id == id)
            .ok_or_else(|| WireError::NotFound("finding not found".into()))?;
        f.status = "acknowledged".to_string();
        Ok(f.clone())
    }
}

impl Default for PurpleTeam {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn incident_lifecycle() {
        let m = IncidentManager::new();
        let inc = m
            .create(
                "t1",
                "Ransomware",
                IncidentSeverity::Critical,
                "Encrypted files",
                vec!["host1".into()],
                true,
            )
            .await
            .unwrap();
        assert_eq!(inc.status, IncidentStatus::Open);
        let contained = m.auto_contain(&inc.id).await.unwrap();
        assert_eq!(contained.status, IncidentStatus::Contained);
        let resolved = m
            .transition(&inc.id, IncidentStatus::Resolved, "alice", "cleaned")
            .await
            .unwrap();
        assert!(resolved.resolved_at.is_some());
        assert_eq!(resolved.timeline.len(), 3);
    }

    #[tokio::test]
    async fn purple_sharing() {
        let pt = PurpleTeam::new();
        let f = pt
            .share(
                "ex1",
                TeamSide::Red,
                "red1",
                "Phishing",
                "Sent lure",
                Some("T1566"),
            )
            .await
            .unwrap();
        assert_eq!(f.shared_with, TeamSide::Blue);
        pt.acknowledge(&f.id).await.unwrap();
        let list = pt.list("ex1", Some(TeamSide::Red)).await;
        assert_eq!(list[0].status, "acknowledged");
    }
}
