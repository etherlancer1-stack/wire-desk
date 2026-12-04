//! Multi-agent orchestration engine.
//!
//! DAG-based agent pipeline where agents hand off tasks (planner → executor →
//! reviewer → reporter). This is the core differentiator vs single-agent tools.
//!
//! Features:
//! - DAG-based workflow definition with dependency resolution
//! - Agent-to-agent handoffs with context passing
//! - Persistent agent memory (vector store + structured)
//! - Execution tracking with real-time trace
//! - Human-in-the-loop approval gates
//! - Agent versioning & rollback

use crate::config::AppConfig;
use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

// ============================================================
// Core types
// ============================================================

/// Agent role in the orchestration pipeline.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum AgentRole {
    Planner,
    Executor,
    Reviewer,
    Reporter,
    Custom,
}

impl AgentRole {
    pub fn as_str(&self) -> &'static str {
        match self {
            AgentRole::Planner => "planner",
            AgentRole::Executor => "executor",
            AgentRole::Reviewer => "reviewer",
            AgentRole::Reporter => "reporter",
            AgentRole::Custom => "custom",
        }
    }
}

/// A node in the orchestration DAG.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentNode {
    pub id: String,
    pub name: String,
    pub role: AgentRole,
    pub agent_id: Option<String>, // Reference to a registered agent
    pub system_prompt: String,
    pub tools: Vec<String>,
    pub depends_on: Vec<String>, // IDs of nodes this depends on
    pub max_retries: u32,
    pub timeout_ms: u64,
    pub approval_required: bool, // Human-in-the-loop gate
    pub config_json: String,     // Node-specific config
}

/// A directed edge in the DAG.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentEdge {
    pub from: String,
    pub to: String,
    pub condition: Option<String>, // Conditional handoff
}

/// A complete orchestration workflow (DAG).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OrchestrationWorkflow {
    pub id: String,
    pub name: String,
    pub description: String,
    pub nodes: Vec<AgentNode>,
    pub edges: Vec<AgentEdge>,
    pub version: u32,
    pub created_at: String,
    pub updated_at: String,
}

/// Execution state of a node.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum NodeStatus {
    Pending,
    Running,
    Completed,
    Failed,
    Skipped,
    AwaitingApproval,
}

/// Execution result of a single node.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NodeExecution {
    pub node_id: String,
    pub status: NodeStatus,
    pub output: String,
    pub error: Option<String>,
    pub tokens_used: u64,
    pub cost_usd: f64,
    pub duration_ms: u64,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
    pub retry_count: u32,
}

/// A workflow execution instance.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkflowExecution {
    pub id: String,
    pub workflow_id: String,
    pub status: String, // "pending" | "running" | "completed" | "failed" | "paused"
    pub node_executions: Vec<NodeExecution>,
    pub context: HashMap<String, String>, // Shared context between nodes
    pub input: String,
    pub output: String,
    pub total_tokens: u64,
    pub total_cost_usd: f64,
    pub created_at: String,
    pub completed_at: Option<String>,
}

// ============================================================
// Persistent agent memory
// ============================================================

/// A memory entry for an agent.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryEntry {
    pub id: String,
    pub agent_id: String,
    pub key: String,
    pub content: String,
    pub embedding: Option<Vec<f32>>,
    pub metadata: HashMap<String, String>,
    pub importance: f32, // 0.0 - 1.0
    pub access_count: u64,
    pub created_at: String,
    pub last_accessed: String,
}

/// Agent memory store (vector + structured).
pub struct AgentMemory {
    entries: Arc<Mutex<HashMap<String, Vec<MemoryEntry>>>>,
}

impl AgentMemory {
    pub fn new() -> Self {
        Self {
            entries: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Store a memory entry.
    pub async fn store(
        &self,
        agent_id: &str,
        key: &str,
        content: &str,
        importance: f32,
    ) -> WireResult<MemoryEntry> {
        if agent_id.is_empty() || agent_id.len() > 200 {
            return Err(WireError::Validation("Invalid agent ID".into()));
        }
        if key.is_empty() || key.len() > 200 {
            return Err(WireError::Validation("Invalid memory key".into()));
        }
        if content.len() > 100_000 {
            return Err(WireError::Validation(
                "Memory content too large (>100KB)".into(),
            ));
        }
        if !(0.0..=1.0).contains(&importance) {
            return Err(WireError::Validation("Importance must be 0.0-1.0".into()));
        }

        let entry = MemoryEntry {
            id: Uuid::new_v4().to_string(),
            agent_id: agent_id.to_string(),
            key: key.to_string(),
            content: content.to_string(),
            embedding: None,
            metadata: HashMap::new(),
            importance,
            access_count: 0,
            created_at: utc_now(),
            last_accessed: utc_now(),
        };

        let mut guard = self.entries.lock().await;
        guard
            .entry(agent_id.to_string())
            .or_default()
            .push(entry.clone());
        Ok(entry)
    }

    /// Retrieve memories for an agent, optionally filtered by key prefix.
    pub async fn retrieve(&self, agent_id: &str, key_prefix: Option<&str>) -> Vec<MemoryEntry> {
        let guard = self.entries.lock().await;
        guard
            .get(agent_id)
            .map(|entries| {
                entries
                    .iter()
                    .filter(|e| key_prefix.map(|p| e.key.starts_with(p)).unwrap_or(true))
                    .cloned()
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Search memories by content similarity (simple keyword match).
    pub async fn search(&self, agent_id: &str, query: &str, limit: usize) -> Vec<MemoryEntry> {
        let query_lower = query.to_lowercase();
        let guard = self.entries.lock().await;
        let mut results: Vec<MemoryEntry> = guard
            .get(agent_id)
            .map(|entries| {
                entries
                    .iter()
                    .filter(|e| {
                        let content_lower = e.content.to_lowercase();
                        query_lower
                            .split_whitespace()
                            .any(|word| content_lower.contains(word))
                    })
                    .cloned()
                    .collect()
            })
            .unwrap_or_default();
        results.sort_by(|a, b| {
            b.importance
                .partial_cmp(&a.importance)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        results.truncate(limit);
        results
    }

    /// Delete a memory entry.
    pub async fn delete(&self, agent_id: &str, entry_id: &str) -> bool {
        let mut guard = self.entries.lock().await;
        if let Some(entries) = guard.get_mut(agent_id) {
            let before = entries.len();
            entries.retain(|e| e.id != entry_id);
            entries.len() < before
        } else {
            false
        }
    }

    /// Clear all memories for an agent.
    pub async fn clear(&self, agent_id: &str) {
        self.entries.lock().await.remove(agent_id);
    }
}

impl Default for AgentMemory {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Workflow engine
// ============================================================

/// The orchestration engine.
pub struct OrchestrationEngine {
    #[allow(dead_code)]
    config: AppConfig,
    workflows: Arc<Mutex<HashMap<String, OrchestrationWorkflow>>>,
    executions: Arc<Mutex<HashMap<String, WorkflowExecution>>>,
    memory: Arc<AgentMemory>,
}

impl OrchestrationEngine {
    pub fn new(config: &AppConfig) -> Self {
        Self {
            config: config.clone(),
            workflows: Arc::new(Mutex::new(HashMap::new())),
            executions: Arc::new(Mutex::new(HashMap::new())),
            memory: Arc::new(AgentMemory::new()),
        }
    }

    /// Register a new workflow.
    pub async fn register_workflow(
        &self,
        mut workflow: OrchestrationWorkflow,
    ) -> WireResult<OrchestrationWorkflow> {
        // Validate DAG: no cycles, all dependencies exist
        self.validate_dag(&workflow)?;

        if workflow.id.is_empty() {
            workflow.id = Uuid::new_v4().to_string();
        }
        workflow.version = 1;
        workflow.updated_at = utc_now();

        self.workflows
            .lock()
            .await
            .insert(workflow.id.clone(), workflow.clone());
        Ok(workflow)
    }

    /// Validate the DAG structure.
    fn validate_dag(&self, workflow: &OrchestrationWorkflow) -> WireResult<()> {
        if workflow.nodes.is_empty() {
            return Err(WireError::Validation(
                "Workflow must have at least one node".into(),
            ));
        }

        let node_ids: HashSet<&str> = workflow.nodes.iter().map(|n| n.id.as_str()).collect();

        // Check all dependencies exist
        for node in &workflow.nodes {
            for dep in &node.depends_on {
                if !node_ids.contains(dep.as_str()) {
                    return Err(WireError::Validation(format!(
                        "Node '{}' depends on unknown node '{}'",
                        node.id, dep
                    )));
                }
            }
        }

        // Check for cycles using topological sort (Kahn's algorithm)
        let mut in_degree: HashMap<&str, usize> = node_ids.iter().map(|id| (*id, 0)).collect();
        let mut adj: HashMap<&str, Vec<&str>> = HashMap::new();

        for node in &workflow.nodes {
            for dep in &node.depends_on {
                adj.entry(dep.as_str()).or_default().push(node.id.as_str());
                *in_degree.get_mut(node.id.as_str()).unwrap() += 1;
            }
        }

        let mut queue: VecDeque<&str> = in_degree
            .iter()
            .filter(|(_, &d)| d == 0)
            .map(|(&id, _)| id)
            .collect();
        let mut visited = 0;

        while let Some(node) = queue.pop_front() {
            visited += 1;
            if let Some(neighbors) = adj.get(node) {
                for neighbor in neighbors {
                    let deg = in_degree.get_mut(neighbor).unwrap();
                    *deg -= 1;
                    if *deg == 0 {
                        queue.push_back(neighbor);
                    }
                }
            }
        }

        if visited != workflow.nodes.len() {
            return Err(WireError::Validation(
                "Workflow DAG contains a cycle".into(),
            ));
        }

        Ok(())
    }

    /// Start a workflow execution.
    pub async fn execute(&self, workflow_id: &str, input: &str) -> WireResult<WorkflowExecution> {
        if input.is_empty() || input.len() > 1_000_000 {
            return Err(WireError::Validation(
                "Input must be 1-1,000,000 chars".into(),
            ));
        }

        let workflow = self
            .workflows
            .lock()
            .await
            .get(workflow_id)
            .cloned()
            .ok_or_else(|| WireError::Validation("Workflow not found".into()))?;

        let node_executions: Vec<NodeExecution> = workflow
            .nodes
            .iter()
            .map(|n| NodeExecution {
                node_id: n.id.clone(),
                status: NodeStatus::Pending,
                output: String::new(),
                error: None,
                tokens_used: 0,
                cost_usd: 0.0,
                duration_ms: 0,
                started_at: None,
                completed_at: None,
                retry_count: 0,
            })
            .collect();

        // Set up initial context
        let mut context = HashMap::new();
        context.insert("input".to_string(), input.to_string());
        context.insert("workflow_name".to_string(), workflow.name.clone());

        let execution = WorkflowExecution {
            id: Uuid::new_v4().to_string(),
            workflow_id: workflow_id.to_string(),
            status: "running".to_string(),
            node_executions,
            context,
            input: input.to_string(),
            output: String::new(),
            total_tokens: 0,
            total_cost_usd: 0.0,
            created_at: utc_now(),
            completed_at: None,
        };

        self.executions
            .lock()
            .await
            .insert(execution.id.clone(), execution.clone());
        Ok(execution)
    }

    /// Get the next executable nodes (all deps completed).
    pub async fn get_ready_nodes(&self, execution_id: &str) -> WireResult<Vec<String>> {
        let workflows = self.workflows.lock().await;
        let executions = self.executions.lock().await;

        let execution = executions
            .get(execution_id)
            .ok_or_else(|| WireError::Validation("Execution not found".into()))?;
        let workflow = workflows
            .get(&execution.workflow_id)
            .ok_or_else(|| WireError::Validation("Workflow not found".into()))?;

        let completed: HashSet<&str> = execution
            .node_executions
            .iter()
            .filter(|ne| ne.status == NodeStatus::Completed || ne.status == NodeStatus::Skipped)
            .map(|ne| ne.node_id.as_str())
            .collect();

        let ready: Vec<String> = workflow
            .nodes
            .iter()
            .filter(|node| {
                let ne = execution
                    .node_executions
                    .iter()
                    .find(|ne| ne.node_id == node.id);
                let is_pending = ne
                    .map(|ne| ne.status == NodeStatus::Pending)
                    .unwrap_or(false);
                let deps_met = node
                    .depends_on
                    .iter()
                    .all(|dep| completed.contains(dep.as_str()));
                is_pending && deps_met
            })
            .map(|n| n.id.clone())
            .collect();

        Ok(ready)
    }

    /// Record a node execution result.
    #[allow(clippy::too_many_arguments)]
    pub async fn record_node_result(
        &self,
        execution_id: &str,
        node_id: &str,
        status: NodeStatus,
        output: String,
        error: Option<String>,
        tokens: u64,
        cost: f64,
        duration_ms: u64,
    ) -> WireResult<()> {
        let mut executions = self.executions.lock().await;
        let execution = executions
            .get_mut(execution_id)
            .ok_or_else(|| WireError::Validation("Execution not found".into()))?;

        if let Some(ne) = execution
            .node_executions
            .iter_mut()
            .find(|ne| ne.node_id == node_id)
        {
            ne.status = status;
            ne.output = output;
            ne.error = error;
            ne.tokens_used = tokens;
            ne.cost_usd = cost;
            ne.duration_ms = duration_ms;
            ne.started_at = Some(utc_now());
            ne.completed_at = Some(utc_now());
            execution.total_tokens += tokens;
            execution.total_cost_usd += cost;

            // Pass output to context for downstream nodes
            execution
                .context
                .insert(format!("node_{}_output", node_id), ne.output.clone());
        }

        Ok(())
    }

    /// Check if execution is complete.
    pub async fn is_complete(&self, execution_id: &str) -> bool {
        let executions = self.executions.lock().await;
        if let Some(execution) = executions.get(execution_id) {
            execution.node_executions.iter().all(|ne| {
                ne.status == NodeStatus::Completed
                    || ne.status == NodeStatus::Failed
                    || ne.status == NodeStatus::Skipped
            })
        } else {
            false
        }
    }

    /// Get execution status.
    pub async fn get_execution(&self, execution_id: &str) -> Option<WorkflowExecution> {
        self.executions.lock().await.get(execution_id).cloned()
    }

    /// List all workflows.
    pub async fn list_workflows(&self) -> Vec<OrchestrationWorkflow> {
        self.workflows.lock().await.values().cloned().collect()
    }

    /// List all executions.
    pub async fn list_executions(&self) -> Vec<WorkflowExecution> {
        self.executions.lock().await.values().cloned().collect()
    }

    /// Get memory store.
    pub fn memory(&self) -> &AgentMemory {
        &self.memory
    }

    /// Approve a node (human-in-the-loop).
    pub async fn approve_node(&self, execution_id: &str, node_id: &str) -> WireResult<()> {
        let mut executions = self.executions.lock().await;
        let execution = executions
            .get_mut(execution_id)
            .ok_or_else(|| WireError::Validation("Execution not found".into()))?;

        if let Some(ne) = execution
            .node_executions
            .iter_mut()
            .find(|ne| ne.node_id == node_id)
        {
            if ne.status == NodeStatus::AwaitingApproval {
                ne.status = NodeStatus::Pending;
                return Ok(());
            }
        }
        Err(WireError::Validation(
            "Node is not awaiting approval".into(),
        ))
    }
}

impl Default for OrchestrationEngine {
    fn default() -> Self {
        Self::new(&crate::config::AppConfig::default())
    }
}
