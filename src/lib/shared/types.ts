// Types shared by the server and the browser. Everything here is plain JSON.

export type ApprovalMode = "ask" | "controlled" | "full";

export type ModelProvider = "nebius" | "openai" | "anthropic" | "google" | "openrouter" | "groq" | "local" | "mock";

export type TaskComplexity = "fast" | "balanced" | "strong" | "code";

export interface ControlledLimits {
  maxToolCallsPerTurn: number;
  allowReadTools: boolean;
  allowMemoryWrites: boolean;
  allowWorkspaceWrites: boolean;
  allowExternalWrites: boolean;
}

export interface BotTools {
  /** Tavily search, extract and crawl + local web_fetch. */
  webSearch: boolean;
  /** Read and update the bot's MEMORY.md and shared memory. */
  memory: boolean;
  /** Let the model write one TypeScript function that calls several tools at once. */
  codeMode: boolean;
  /** A real browser (Playwright) the bot can drive. */
  browser: boolean;
  /** The bot may stop and ask you a question with a card in chat. */
  askUser: boolean;
  /** Analytical spreadsheet, GitHub inspection, and artifact/report generation tools. */
  workspaceTools?: boolean;
}

export interface Bot {
  id: string;
  name: string;
  /** Lowercase handle used for @mentions in rooms. */
  handle: string;
  title: string;
  description: string;
  instructions: string;
  emoji: string;
  color: string;
  model: string;
  provider?: ModelProvider;
  fallbackModel?: string;
  tools: BotTools;
  skills: string[];
  expectedOutput?: string;
  /** Connection ids this bot may use: `composio:<toolkit>`, `mcp:<serverId>`, or `builtin:<id>`. */
  connections: string[];
  approval: ApprovalMode;
  controlledLimits?: ControlledLimits;
  createdBy?: "seed" | "manual" | "factory";
  pinned: boolean;
  createdAt: string;
}

export type BotInput = Omit<Bot, "id" | "createdAt" | "handle" | "connections" | "skills"> & {
  handle?: string;
  connections?: string[];
  skills?: string[];
};

export type RoomResponder = "auto" | "lead" | "everyone" | "chief_of_staff";

export interface Room {
  id: string;
  name: string;
  topic: string;
  emoji: string;
  memberIds: string[];
  leadId: string | null;
  responder: RoomResponder;
  pinned: boolean;
  createdAt: string;
}

export type RoomInput = Omit<Room, "id" | "createdAt">;

/** `dm:<botId>` or `room:<roomId>`. */
export type ConversationId = string;

export interface Source {
  title: string;
  url: string;
}

export type ToolStatus = "running" | "awaiting-approval" | "done" | "error" | "denied";

export type Part =
  | { kind: "text"; text: string }
  | { kind: "reasoning"; text: string }
  | {
      kind: "tool";
      toolCallId: string;
      name: string;
      label: string;
      detail?: string;
      status: ToolStatus;
      preview?: string;
      sources?: Source[];
      mode?: "live" | "simulated";
    }
  | {
      kind: "question";
      toolCallId: string;
      question: string;
      options: { label: string; description?: string }[];
      answer?: string;
    };

export type MessageStatus = "streaming" | "done" | "error" | "stopped";

export interface RouteNote {
  by: "mention" | "jev" | "lead" | "everyone" | "handoff" | "chief_of_staff" | "scheduler";
  confidence?: number;
  planId?: string;
  taskId?: string;
}

export interface ChatMessage {
  id: string;
  conversationId: ConversationId;
  role: "user" | "bot" | "notice";
  botId?: string;
  createdAt: string;
  status: MessageStatus;
  parts: Part[];
  model?: string;
  provider?: string;
  usage?: { input: number; output: number; costUsd: number | null };
  route?: RouteNote;
  error?: string;
}

export interface ConversationSummary {
  id: ConversationId;
  lastMessage?: { text: string; createdAt: string; author: string };
  running: string[];
  unread: number;
}

export interface ModelOption {
  id: string;
  label: string;
  provider: string;
  providerId?: ModelProvider;
  context: number;
  tools: boolean;
  reasoning: boolean;
  vision: boolean;
  inputPerM: number | null;
  outputPerM: number | null;
  live: boolean;
  isLocal?: boolean;
  tier?: TaskComplexity;
}

export interface AppStatus {
  mock: boolean;
  activeProviders: ModelProvider[];
  keys: {
    nebius: boolean;
    openai: boolean;
    anthropic: boolean;
    google: boolean;
    openrouter: boolean;
    groq: boolean;
    local: boolean;
    tavily: boolean;
    jev: boolean;
    browserbase: boolean;
    composio: boolean;
    github: boolean;
    slack: boolean;
    notion: boolean;
    gmail: boolean;
  };
  dataDir: string;
}

// ── Module E: Multi-Scope Persistent Memory ─────────────────────────────

export type MemoryScope = "agent" | "room" | "project" | "preferences" | "decisions" | "context";

export interface MemoryDocument {
  scopeKey: string;
  scope: MemoryScope;
  label: string;
  path: string;
  content: string;
  updatedAt: string;
}

export interface MemoryProvenance {
  id: string;
  scopeKey: string;
  note: string;
  why: string;
  source: string;
  authorBotId?: string;
  createdAt: string;
}

// ── Module F: Skills & Tools Ecosystem ──────────────────────────────────

export interface Skill {
  id: string;
  name: string;
  description: string;
  category: string;
  instructions: string;
  requiredTools: string[];
  outputTemplate: string;
  tags: string[];
  builtin: boolean;
  createdAt: string;
}

export type SkillInput = Omit<Skill, "id" | "builtin" | "createdAt"> & { id?: string };

// ── Module A, C, D: Chief of Staff, Collaboration & Execution Engine ────

export type TaskStatus =
  | "pending"
  | "ready"
  | "running"
  | "awaiting_approval"
  | "completed"
  | "failed"
  | "cancelled"
  | "retrying";

export interface CollaborationNote {
  id: string;
  fromBotId: string;
  fromBotName: string;
  toBotId?: string;
  toBotName?: string;
  kind: "delegate" | "question" | "research" | "challenge" | "verify" | "handoff" | "artifact";
  content: string;
  createdAt: string;
}

export interface TaskNode {
  id: string;
  planId: string;
  title: string;
  description: string;
  assignedBotId: string;
  assignedBotName: string;
  dependsOn: string[];
  parallelGroup: number;
  complexity: TaskComplexity;
  status: TaskStatus;
  attempts: number;
  maxRetries: number;
  timeoutMs: number;
  startedAt?: string;
  completedAt?: string;
  output?: string;
  error?: string;
  requiresApproval: boolean;
  approvalId?: string;
  skillsUsed: string[];
  modelUsed?: string;
  providerUsed?: string;
  tokensUsed?: number;
  costUsd?: number;
  artifacts?: string[];
  mode?: "live" | "simulated";
  notes: CollaborationNote[];
}

export interface TaskPlan {
  id: string;
  conversationId: ConversationId;
  title: string;
  goal: string;
  chiefBotId: string;
  status: "planning" | "running" | "awaiting_approval" | "paused" | "completed" | "failed" | "cancelled";
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  finalDeliverable?: string;
  interruptionNote?: string;
  recoverable?: boolean;
  totalTokens: number;
  totalCostUsd: number;
  handoffCount: number;
  maxHandoffs: number;
  tasks: TaskNode[];
}

// ── Module G: Approvals & Audit Logs ────────────────────────────────────

export type ApprovalStatus = "pending" | "approved" | "rejected" | "cancelled" | "auto_allowed";

export interface ApprovalRequest {
  id: string;
  planId?: string;
  taskId?: string;
  conversationId?: ConversationId;
  botId: string;
  botName: string;
  toolName: string;
  actionTitle: string;
  preview: string;
  payload: Record<string, unknown>;
  riskLevel: "low" | "medium" | "high";
  permissionMode: ApprovalMode;
  status: ApprovalStatus;
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
  reason?: string;
  executed: boolean;
  executionResult?: string;
}

export interface AuditLogEntry {
  id: string;
  createdAt: string;
  botId: string;
  botName: string;
  toolName: string;
  permissionMode: ApprovalMode;
  decision: "approved" | "rejected" | "auto_controlled" | "auto_full" | "blocked_limit" | "cancelled";
  actionPreview: string;
  executed: boolean;
  planId?: string;
  taskId?: string;
  details?: string;
}

// ── Module H: Integrations ──────────────────────────────────────────────

export interface IntegrationDescriptor {
  id: string;
  name: string;
  kind: "builtin" | "api" | "composio" | "mcp";
  category: string;
  mode: "live" | "simulated" | "unconfigured";
  description: string;
  capabilities: string[];
  envVar?: string;
}

// ── Module I: Scheduled AI Workflows ────────────────────────────────────

export interface ScheduledWorkflow {
  id: string;
  name: string;
  description: string;
  schedule: string; // e.g. "every 60m" or cron "0 9 * * 1"
  conversationId: ConversationId;
  prompt: string;
  assignedBotId?: string;
  enabled: boolean;
  lastRunAt?: string;
  nextRunAt?: string;
  lastStatus?: "completed" | "failed" | "running";
  lastError?: string;
  createdAt: string;
}

export interface ScheduleRun {
  id: string;
  scheduleId: string;
  scheduleName: string;
  status: "running" | "completed" | "failed";
  startedAt: string;
  completedAt?: string;
  planId?: string;
  summary?: string;
  error?: string;
}

// ── Module J: Usage & Cost Tracking ─────────────────────────────────────

export interface UsageRecord {
  id: string;
  createdAt: string;
  botId: string;
  botName: string;
  model: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  planId?: string;
  taskId?: string;
}

export interface UsageSummary {
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCostUsd: number;
  byProvider: Record<string, { tokens: number; costUsd: number; calls: number }>;
  byBot: Record<string, { botName: string; tokens: number; costUsd: number; calls: number }>;
  recent: UsageRecord[];
}

/** Events the server pushes to the browser over one SSE stream. */
export type ServerEvent =
  | { type: "message"; message: ChatMessage }
  | { type: "delta"; conversationId: ConversationId; messageId: string; partIndex: number; kind: "text" | "reasoning"; delta: string }
  | { type: "running"; conversationId: ConversationId; botIds: string[] }
  | { type: "bots-changed" }
  | { type: "rooms-changed" }
  | { type: "memory-changed"; botId: string }
  | { type: "shared-memory-changed"; scopeKey: string }
  /** A bot's Browserbase live view opened (url) or closed (null). */
  | { type: "browser-session"; botId: string; liveUrl: string | null }
  | { type: "connections-changed" }
  | { type: "tasks-changed"; planId?: string }
  | { type: "approvals-changed"; approvalId?: string }
  | { type: "schedules-changed"; scheduleId?: string }
  | { type: "skills-changed" };

/** An app from Composio's catalog, with this install's connection state. */
export interface ComposioApp {
  slug: string;
  name: string;
  logo?: string;
  connected: boolean;
}

/** A remote MCP server you added. The token never leaves the server. */
export interface McpServer {
  id: string;
  name: string;
  url: string;
  hasToken: boolean;
  headerNames: string[];
}

export interface ConnectionsState {
  composio: { enabled: boolean; apps: ComposioApp[]; error?: string };
  mcpServers: McpServer[];
}

/** Something a bot can be given access to. */
export interface ConnectionOption {
  id: string;
  name: string;
  kind: "composio" | "mcp";
  logo?: string;
}
