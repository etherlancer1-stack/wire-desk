/**
 * Hermes Agent Integration for Wire Desk
 * Bridges Wire Desk's chat interface with Hermes agent CLI
 */

const HERMES_INTEGRATION = {
  // State
  isAvailable: false,
  isRunning: false,
  currentSession: null,
  messageQueue: [],
  process: null,
  
  // Configuration
  config: {
    hermesPath: '/workspace/app/hermes-agent',
    activateScript: '/workspace/app/hermes-agent/activate',
    hermesHome: '/home/af7e243d70b1613d780683967f922c564c184de46ee2602f376510d67458f427/.hermes',
    env: {
      HERMES_HOME: '/home/af7e243d70b1613d780683967f922c564c184de46ee2602f376510d67458f427/.hermes',
      PATH: '/home/af7e243d70b1613d780683967f922c564c184de46ee2602f376510d67458f427/.local/bin:' + (process.env.PATH || '')
    }
  },

  // Initialize Hermes integration
  async init() {
    try {
      // Check if Hermes is installed
      const result = await this.runCommand('hermes --version');
      if (result.success) {
        this.isAvailable = true;
        console.log('[Hermes Integration] Hermes found:', result.output.trim());
        return true;
      }
    } catch (error) {
      console.warn('[Hermes Integration] Hermes not available:', error.message);
    }
    return false;
  },

  // Run a command in the Hermes environment
  async runCommand(command, options = {}) {
    return new Promise((resolve) => {
      const fullCommand = `source ${this.config.activateScript} && ${command}`;
      
      // Use child_process to run the command
      const { spawn } = require('child_process');
      
      const child = spawn('bash', ['-c', fullCommand], {
        env: { ...process.env, ...this.config.env },
        cwd: this.config.hermesPath,
        timeout: options.timeout || 30000
      });

      let stdout = '';
      let stderr = '';

      child.stdout.on('data', (data) => {
        stdout += data.toString();
      });

      child.stderr.on('data', (data) => {
        stderr += data.toString();
      });

      child.on('close', (code) => {
        resolve({
          success: code === 0,
          output: stdout,
          error: stderr,
          code
        });
      });

      child.on('error', (err) => {
        resolve({
          success: false,
          output: '',
          error: err.message,
          code: -1
        });
      });
    });
  },

  // Start a new Hermes chat session
  async startSession(options = {}) {
    if (this.isRunning) {
      await this.stopSession();
    }

    this.currentSession = {
      id: crypto.randomUUID(),
      started: new Date().toISOString(),
      model: options.model || 'auto',
      messages: []
    };

    this.isRunning = true;
    return this.currentSession;
  },

  // Send a message to Hermes and get response
  async sendMessage(message, options = {}) {
    if (!this.isAvailable) {
      throw new Error('Hermes is not available. Run setup first.');
    }

    // Build the hermes command
    let cmd = 'hermes';
    
    // Add model if specified
    if (options.model) {
      cmd += ` --model ${options.model}`;
    }

    // Add provider if specified
    if (options.provider) {
      cmd += ` --provider ${options.provider}`;
    }

    // Add reasoning mode
    if (options.reasoning === 'deep') {
      cmd += ' --think';
    }

    // For non-interactive use, we'll use a different approach
    // Hermes CLI doesn't have a direct "send message" API, so we'll need to use
    // the Python API or run it in a specific way
    
    // For now, let's use the run_agent.py approach for programmatic access
    const pythonScript = `
import asyncio
import sys
sys.path.insert(0, '${this.config.hermesPath}')
from run_agent import AIAgent
from hermes_constants import get_hermes_home
import os

os.environ['HERMES_HOME'] = '${this.config.hermesHome}'

async def main():
    agent = AIAgent()
    response = await agent.run('${message.replace(/'/g, "\\'")}')
    print(response)

asyncio.run(main())
`;

    return new Promise((resolve) => {
      const { spawn } = require('child_process');
      
      const child = spawn('bash', ['-c', `source ${this.config.activateScript} && python3 -c "${pythonScript.replace(/"/g, '\\"')}"`], {
        env: { ...process.env, ...this.config.env },
        cwd: this.config.hermesPath,
        timeout: options.timeout || 120000
      });

      let stdout = '';
      let stderr = '';

      child.stdout.on('data', (data) => {
        stdout += data.toString();
      });

      child.stderr.on('data', (data) => {
        stderr += data.toString();
      });

      child.on('close', (code) => {
        if (code === 0) {
          this.currentSession.messages.push({ role: 'user', content: message });
          this.currentSession.messages.push({ role: 'assistant', content: stdout.trim() });
          resolve({ success: true, response: stdout.trim() });
        } else {
          resolve({ success: false, error: stderr || 'Hermes execution failed', code });
        }
      });

      child.on('error', (err) => {
        resolve({ success: false, error: err.message, code: -1 });
      });
    });
  },

  // Stop the current session
  async stopSession() {
    this.isRunning = false;
    this.currentSession = null;
  },

  // Get Hermes status
  async getStatus() {
    const result = await this.runCommand('hermes status --full');
    return {
      available: this.isAvailable,
      running: this.isRunning,
      session: this.currentSession,
      details: result.success ? result.output : result.error
    };
  },

  // Get available models
  async getModels() {
    const result = await this.runCommand('hermes models list');
    return result.success ? result.output : '';
  },

  // Get available tools
  async getTools() {
    const result = await this.runCommand('hermes tools');
    return result.success ? result.output : '';
  },

  // Get skills
  async getSkills() {
    const result = await this.runCommand('hermes skills list');
    return result.success ? result.output : '';
  },

  // Install a skill
  async installSkill(skillName) {
    const result = await this.runCommand(`hermes skills install ${skillName}`);
    return result;
  },

  // Run a specific tool
  async runTool(toolName, args) {
    const result = await this.runCommand(`hermes tool ${toolName} ${args.join(' ')}`);
    return result;
  }
};

// Export for different module systems
if (typeof module !== 'undefined' && module.exports) {
  module.exports = HERMES_INTEGRATION;
} else if (typeof window !== 'undefined') {
  window.HERMES_INTEGRATION = HERMES_INTEGRATION;
}

// Also provide a simple async function interface for the browser
// This will be used via a backend proxy or direct WebSocket
async function hermesChat(message, options = {}) {
  // In browser context, this would call a backend API
  // For now, return a placeholder
  return {
    success: false,
    error: 'Hermes chat requires backend proxy. Use the Rust backend or Node.js bridge.'
  };
}

if (typeof window !== 'undefined') {
  window.hermesChat = hermesChat;
}