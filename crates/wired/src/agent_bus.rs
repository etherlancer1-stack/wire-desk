//! Agent-to-agent communication protocol (message bus).
//!
//! Standardized message envelope so agents from different frameworks
//! (LangChain, CrewAI, AutoGen, custom) can collaborate. Provides pub/sub
//! channels, point-to-point messaging, and a shared blackboard
//! (roadmap task #4).

use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

/// Message priority.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum MessagePriority {
    Low,
    Normal,
    High,
    Critical,
}

impl MessagePriority {
    pub fn rank(&self) -> u8 {
        match self {
            MessagePriority::Low => 0,
            MessagePriority::Normal => 1,
            MessagePriority::High => 2,
            MessagePriority::Critical => 3,
        }
    }
}

/// A standardized inter-agent message.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentMessage {
    pub id: String,
    pub from_agent: String,
    pub to_agent: Option<String>, // None => broadcast to channel
    pub channel: Option<String>,
    pub msg_type: String, // "task" | "result" | "query" | "handoff" | "event"
    pub payload: serde_json::Value,
    pub priority: MessagePriority,
    pub correlation_id: Option<String>, // links request/response
    pub created_at: String,
}

/// A subscription to a channel.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Subscription {
    pub id: String,
    pub agent_id: String,
    pub channel: String,
    pub created_at: String,
}

/// The agent message bus.
pub struct AgentBus {
    /// All messages by id.
    messages: Arc<Mutex<HashMap<String, AgentMessage>>>,
    /// channel -> message ids (ordered).
    channels: Arc<Mutex<HashMap<String, Vec<String>>>>,
    /// agent_id -> inbox message ids.
    inboxes: Arc<Mutex<HashMap<String, Vec<String>>>>,
    /// agent_id -> subscribed channels.
    subscriptions: Arc<Mutex<Vec<Subscription>>>,
    max_inbox: usize,
}

impl AgentBus {
    pub fn new() -> Self {
        let max_inbox = std::env::var("WIREDESK_BUS_MAX_INBOX")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(1000);
        Self {
            messages: Arc::new(Mutex::new(HashMap::new())),
            channels: Arc::new(Mutex::new(HashMap::new())),
            inboxes: Arc::new(Mutex::new(HashMap::new())),
            subscriptions: Arc::new(Mutex::new(Vec::new())),
            max_inbox,
        }
    }

    /// Publish a message (point-to-point or channel broadcast).
    pub async fn publish(&self, mut msg: AgentMessage) -> WireResult<AgentMessage> {
        if msg.from_agent.is_empty() {
            return Err(WireError::Validation("from_agent required".into()));
        }
        if msg.to_agent.is_none() && msg.channel.is_none() {
            return Err(WireError::Validation("to_agent or channel required".into()));
        }
        if msg.id.is_empty() {
            msg.id = Uuid::new_v4().to_string();
        }
        if msg.created_at.is_empty() {
            msg.created_at = utc_now();
        }

        // Deliver to recipient inbox.
        if let Some(to) = &msg.to_agent {
            let mut inboxes = self.inboxes.lock().await;
            let inbox = inboxes.entry(to.clone()).or_default();
            inbox.push(msg.id.clone());
            // Enforce inbox cap (drop oldest).
            if inbox.len() > self.max_inbox {
                let excess = inbox.len() - self.max_inbox;
                inbox.drain(0..excess);
            }
        }

        // Deliver to channel subscribers.
        if let Some(ch) = &msg.channel {
            let mut channels = self.channels.lock().await;
            channels.entry(ch.clone()).or_default().push(msg.id.clone());
        }

        self.messages
            .lock()
            .await
            .insert(msg.id.clone(), msg.clone());
        Ok(msg)
    }

    /// Subscribe an agent to a channel.
    pub async fn subscribe(&self, agent_id: &str, channel: &str) -> WireResult<Subscription> {
        if agent_id.is_empty() || channel.is_empty() {
            return Err(WireError::Validation(
                "agent_id and channel required".into(),
            ));
        }
        let sub = Subscription {
            id: Uuid::new_v4().to_string(),
            agent_id: agent_id.to_string(),
            channel: channel.to_string(),
            created_at: utc_now(),
        };
        self.subscriptions.lock().await.push(sub.clone());
        Ok(sub)
    }

    /// Read an agent's inbox (optionally drain).
    pub async fn inbox(&self, agent_id: &str, drain: bool) -> Vec<AgentMessage> {
        let ids = {
            let mut inboxes = self.inboxes.lock().await;
            match inboxes.get_mut(agent_id) {
                Some(list) if drain => std::mem::take(list),
                Some(list) => list.clone(),
                None => Vec::new(),
            }
        };
        let messages = self.messages.lock().await;
        ids.iter()
            .filter_map(|id| messages.get(id).cloned())
            .collect()
    }

    /// Read messages from a channel since a given index.
    pub async fn channel_messages(
        &self,
        channel: &str,
        since_index: usize,
        limit: usize,
    ) -> Vec<AgentMessage> {
        let ids = self
            .channels
            .lock()
            .await
            .get(channel)
            .cloned()
            .unwrap_or_default();
        let messages = self.messages.lock().await;
        ids.iter()
            .skip(since_index)
            .take(limit.clamp(1, 500))
            .filter_map(|id| messages.get(id).cloned())
            .collect()
    }

    /// Get a message by id.
    pub async fn get(&self, id: &str) -> Option<AgentMessage> {
        self.messages.lock().await.get(id).cloned()
    }

    /// List an agent's subscriptions.
    pub async fn subscriptions(&self, agent_id: &str) -> Vec<Subscription> {
        self.subscriptions
            .lock()
            .await
            .iter()
            .filter(|s| s.agent_id == agent_id)
            .cloned()
            .collect()
    }

    /// List all known channels with message counts.
    pub async fn channels(&self) -> Vec<(String, usize)> {
        self.channels
            .lock()
            .await
            .iter()
            .map(|(k, v)| (k.clone(), v.len()))
            .collect()
    }
}

impl Default for AgentBus {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn msg(from: &str, to: Option<&str>, channel: Option<&str>) -> AgentMessage {
        AgentMessage {
            id: String::new(),
            from_agent: from.to_string(),
            to_agent: to.map(String::from),
            channel: channel.map(String::from),
            msg_type: "task".to_string(),
            payload: serde_json::json!({}),
            priority: MessagePriority::Normal,
            correlation_id: None,
            created_at: String::new(),
        }
    }

    #[tokio::test]
    async fn point_to_point_delivery() {
        let bus = AgentBus::new();
        bus.publish(msg("a1", Some("a2"), None)).await.unwrap();
        let inbox = bus.inbox("a2", true).await;
        assert_eq!(inbox.len(), 1);
        assert_eq!(inbox[0].from_agent, "a1");
        // Drained.
        assert!(bus.inbox("a2", false).await.is_empty());
    }

    #[tokio::test]
    async fn channel_broadcast() {
        let bus = AgentBus::new();
        bus.subscribe("a2", "recon").await.unwrap();
        bus.subscribe("a3", "recon").await.unwrap();
        bus.publish(msg("a1", None, Some("recon"))).await.unwrap();
        let msgs = bus.channel_messages("recon", 0, 10).await;
        assert_eq!(msgs.len(), 1);
    }

    #[tokio::test]
    async fn requires_destination() {
        let bus = AgentBus::new();
        assert!(bus.publish(msg("a1", None, None)).await.is_err());
    }
}
