import type {
  AppStatus,
  ApprovalRequest,
  AuditLogEntry,
  Bot,
  BotInput,
  ChatMessage,
  ComposioApp,
  ConnectionsState,
  ConversationId,
  ConversationSummary,
  IntegrationDescriptor,
  McpServer,
  MemoryDocument,
  MemoryProvenance,
  ModelOption,
  Room,
  RoomInput,
  ScheduledWorkflow,
  ScheduleRun,
  Skill,
  SkillInput,
  TaskPlan,
  UsageSummary,
} from "@/lib/shared/types";

async function call<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: init?.json !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

const conv = (id: ConversationId) => `/api/conversations/${encodeURIComponent(id)}`;

export interface Bootstrap {
  status: AppStatus;
  bots: Bot[];
  rooms: Room[];
  conversations: ConversationSummary[];
  models: ModelOption[];
  liveViews: Record<string, string>;
}

export const api = {
  bootstrap: () => call<Bootstrap>("/api/bootstrap"),
  models: (refresh = false) => call<{ models: ModelOption[] }>(`/api/models${refresh ? "?refresh=1" : ""}`),
  createBot: (input: BotInput) => call<{ bot: Bot }>("/api/bots", { method: "POST", json: input }),
  createBotFromPrompt: (prompt: string) => call<{ bot: Bot }>("/api/bots/factory", { method: "POST", json: { prompt } }),
  updateBot: (id: string, patch: Partial<BotInput>) => call<{ bot: Bot }>(`/api/bots/${id}`, { method: "PATCH", json: patch }),
  deleteBot: (id: string) => call(`/api/bots/${id}`, { method: "DELETE" }),
  getMemory: (id: string) => call<{ content: string; path: string; limit: { lines: number; bytes: number } }>(`/api/bots/${id}/memory`),
  saveMemory: (id: string, content: string) => call<{ content: string }>(`/api/bots/${id}/memory`, { method: "PUT", json: { content } }),
  listAllMemory: () => call<{ documents: MemoryDocument[]; provenance: MemoryProvenance[] }>("/api/memory"),
  saveScopedMemory: (scopeKey: string, content: string, why?: string) =>
    call<{ document: MemoryDocument }>("/api/memory", { method: "PUT", json: { scopeKey, content, why } }),
  createRoom: (input: RoomInput) => call<{ room: Room }>("/api/rooms", { method: "POST", json: input }),
  updateRoom: (id: string, patch: Partial<RoomInput>) => call<{ room: Room }>(`/api/rooms/${id}`, { method: "PATCH", json: patch }),
  deleteRoom: (id: string) => call(`/api/rooms/${id}`, { method: "DELETE" }),
  messages: (id: ConversationId) => call<{ messages: ChatMessage[]; running: string[] }>(`${conv(id)}/messages`),
  send: (id: ConversationId, text: string) => call<{ message: ChatMessage }>(`${conv(id)}/messages`, { method: "POST", json: { text } }),
  approve: (id: ConversationId, botId: string, toolCallId: string, approve: boolean) =>
    call(`${conv(id)}/approval`, { method: "POST", json: { botId, toolCallId, approve } }),
  answer: (id: ConversationId, botId: string, toolCallId: string, answer: string) =>
    call(`${conv(id)}/answer`, { method: "POST", json: { botId, toolCallId, answer } }),
  stop: (id: ConversationId) => call(`${conv(id)}/stop`, { method: "POST" }),
  clear: (id: ConversationId) => call(`${conv(id)}/clear`, { method: "POST" }),
  read: (id: ConversationId) => call(`${conv(id)}/read`, { method: "POST" }),
  connections: () => call<ConnectionsState>("/api/connections"),
  searchApps: (q: string) => call<{ apps: ComposioApp[] }>(`/api/connections/composio/search?q=${encodeURIComponent(q)}`),
  connectApp: (slug: string) => call<{ redirectUrl: string }>("/api/connections/composio/connect", { method: "POST", json: { slug } }),
  disconnectApp: (slug: string) => call("/api/connections/composio/disconnect", { method: "POST", json: { slug } }),
  connectionsChanged: () => call("/api/connections/changed", { method: "POST" }),
  addMcpServer: (input: { name: string; url: string; token?: string; headers?: Record<string, string> }) =>
    call<{ server: McpServer }>("/api/connections/mcp", { method: "POST", json: input }),
  removeMcpServer: (id: string) => call(`/api/connections/mcp/${id}`, { method: "DELETE" }),
  testMcpServer: (id: string) => call<{ tools: number }>(`/api/connections/mcp/${id}/test`, { method: "POST" }),
  // OpenCrewBot 2.0 APIs
  listTasks: () => call<{ plans: TaskPlan[] }>("/api/tasks"),
  runChiefGoal: (input: { goal: string; conversationId?: string; chiefBotId?: string; waitForCompletion?: boolean }) =>
    call<{ plan: TaskPlan }>("/api/tasks", { method: "POST", json: input }),
  taskAction: (planId: string, action: "cancel" | "resume" | "interrupt", instruction?: string) =>
    call<{ plan: TaskPlan }>(`/api/tasks/${planId}`, { method: "POST", json: { action, instruction } }),
  listSkills: () => call<{ skills: Skill[] }>("/api/skills"),
  saveSkill: (input: SkillInput) => call<{ skill: Skill }>("/api/skills", { method: "POST", json: input }),
  deleteSkill: (id: string) => call(`/api/skills?id=${encodeURIComponent(id)}`, { method: "DELETE" }),
  listApprovals: () => call<{ approvals: ApprovalRequest[]; auditLogs: AuditLogEntry[] }>("/api/approvals"),
  decideApproval: (approvalId: string, approve: boolean, reason?: string) =>
    call<{ approval: ApprovalRequest }>("/api/approvals", { method: "POST", json: { mode: "decide", approvalId, approve, reason } }),
  requestExternalAction: (input: {
    botId: string;
    provider: "github" | "slack" | "gmail" | "notion";
    action: string;
    target: string;
    payload?: Record<string, unknown>;
  }) => call<{ result: { executed: boolean; mode: string; status: string; summary: string; approvalId?: string } }>("/api/approvals", {
    method: "POST",
    json: { mode: "request", ...input },
  }),
  listSchedules: () => call<{ schedules: ScheduledWorkflow[]; runs: ScheduleRun[] }>("/api/schedules"),
  createSchedule: (input: { name: string; description: string; schedule: string; conversationId: string; prompt: string; assignedBotId?: string }) =>
    call<{ workflow: ScheduledWorkflow }>("/api/schedules", { method: "POST", json: { action: "create", ...input } }),
  runScheduleNow: (id: string) => call<{ run: ScheduleRun }>("/api/schedules", { method: "POST", json: { action: "run", id } }),
  toggleSchedule: (id: string, enabled: boolean) =>
    call<{ workflow: ScheduledWorkflow }>("/api/schedules", { method: "POST", json: { action: "toggle", id, enabled } }),
  deleteSchedule: (id: string) => call(`/api/schedules?id=${encodeURIComponent(id)}`, { method: "DELETE" }),
  listIntegrations: () => call<{ integrations: IntegrationDescriptor[]; artifacts: Array<{ name: string; bytes: number; updatedAt: string }> }>("/api/integrations"),
  readArtifact: (name: string) => call<{ name: string; content: string | null }>(`/api/integrations?artifact=${encodeURIComponent(name)}`),
  getUsage: () => call<UsageSummary>("/api/usage"),
};
