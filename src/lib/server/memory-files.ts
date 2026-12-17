// Multi-scope Markdown memory (Module E):
// - Individual agent memory: data/workspaces/<botId>/MEMORY.md
// - Shared room memory:      data/workspaces/rooms/<roomId>/MEMORY.md
// - Shared project memory:   data/workspaces/projects/<projectId>/MEMORY.md
// - User preferences:        data/workspaces/shared/PREFERENCES.md
// - Important decisions:     data/workspaces/shared/DECISIONS.md
// - Historical task context: data/workspaces/shared/TASK_CONTEXT.md
// Every write redacts secrets and records provenance (what, when, why, source).
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { MemoryDocument, MemoryProvenance, MemoryScope } from "@/lib/shared/types";
import { PROJECT_MEMORY_DIR, ROOM_MEMORY_DIR, SHARED_MEMORY_DIR, WORKSPACES_DIR } from "./config";
import { saveMemoryProvenance } from "./db";
import { publish } from "./bus";

/** How much of MEMORY.md goes into the prompt. Tuned for fast TTFT without losing accuracy. */
export const MEMORY_PROMPT_LIMIT = { lines: 80, bytes: 6 * 1024 };

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "") || "default";
}

export function workspaceDir(botId: string): string {
  const dir = join(WORKSPACES_DIR, safeId(botId));
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function memoryPath(botId: string): string {
  return join(workspaceDir(botId), "MEMORY.md");
}

export function resolveScopePath(scopeKey: string): { scope: MemoryScope; label: string; path: string } {
  if (scopeKey === "preferences") {
    return { scope: "preferences", label: "User Preferences", path: join(SHARED_MEMORY_DIR, "PREFERENCES.md") };
  }
  if (scopeKey === "decisions") {
    return { scope: "decisions", label: "Important Decisions", path: join(SHARED_MEMORY_DIR, "DECISIONS.md") };
  }
  if (scopeKey === "context") {
    return { scope: "context", label: "Historical Task Context", path: join(SHARED_MEMORY_DIR, "TASK_CONTEXT.md") };
  }
  if (scopeKey.startsWith("room:")) {
    const id = safeId(scopeKey.slice("room:".length));
    const dir = join(ROOM_MEMORY_DIR, id);
    mkdirSync(dir, { recursive: true });
    return { scope: "room", label: `Room Memory (${id})`, path: join(dir, "MEMORY.md") };
  }
  if (scopeKey.startsWith("project:")) {
    const id = safeId(scopeKey.slice("project:".length));
    const dir = join(PROJECT_MEMORY_DIR, id);
    mkdirSync(dir, { recursive: true });
    return { scope: "project", label: `Project Memory (${id})`, path: join(dir, "MEMORY.md") };
  }
  const botId = scopeKey.startsWith("agent:") ? scopeKey.slice("agent:".length) : scopeKey;
  return { scope: "agent", label: `Agent Memory (${botId})`, path: memoryPath(botId) };
}

const SECRET_PATTERNS: RegExp[] = [
  /\b(sk|pk|rk|tvly|ak|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{12,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*\S+/gi,
];

/** Bots sometimes "helpfully" remember a key they saw. They don't get to keep it. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (m) => `«redacted ${m.length} chars»`);
  }
  return out;
}

function writeAtomic(path: string, content: string): string {
  const clean = redactSecrets(content);
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, clean, { mode: 0o600 });
  renameSync(tmp, path);
  return clean;
}

export function ensureSharedMemoryFiles(): void {
  const defaults: Array<[string, string]> = [
    [
      "preferences",
      "# User Preferences\n\n- Lead with concise, evidence-backed executive summaries. _(seeded)_\n- Prefer actionable tables and clear owners for deliverables. _(seeded)_\n",
    ],
    ["decisions", "# Important Decisions\n\n"],
    ["context", "# Historical Task Context\n\n"],
    [
      "project:default",
      "# MeetUniversity Project Memory\n\n- Business: MeetUniversity (https://www.meetuniversity.com/)\n- Product lines: Aspirations (student career discovery and navigation), Study Abroad / University Applications, School Partnerships.\n",
    ],
  ];
  for (const [scopeKey, initial] of defaults) {
    const { path } = resolveScopePath(scopeKey);
    if (!existsSync(path)) writeAtomic(path, initial);
  }
}

export function readMemory(botId: string): string {
  const path = memoryPath(botId);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

export function writeMemory(botId: string, content: string, provenance?: { why: string; source: string; authorBotId?: string }): string {
  const path = memoryPath(botId);
  const clean = writeAtomic(path, content);
  if (provenance) {
    void recordProvenance({
      scopeKey: `agent:${botId}`,
      note: `Updated ${botId} MEMORY.md (${clean.split("\n").length} lines)`,
      why: provenance.why,
      source: provenance.source,
      authorBotId: provenance.authorBotId ?? botId,
    });
  }
  return clean;
}

export function readScopedMemory(scopeKey: string): MemoryDocument {
  ensureSharedMemoryFiles();
  const { scope, label, path } = resolveScopePath(scopeKey);
  const content = existsSync(path) ? readFileSync(path, "utf8") : "";
  const updatedAt = existsSync(path) ? statSync(path).mtime.toISOString() : new Date().toISOString();
  return { scopeKey, scope, label, path, content, updatedAt };
}

export function writeScopedMemory(
  scopeKey: string,
  content: string,
  provenance?: { why?: string; source?: string; authorBotId?: string },
): MemoryDocument {
  const { scope, label, path } = resolveScopePath(scopeKey);
  const clean = writeAtomic(path, content);
  void recordProvenance({
    scopeKey,
    note: `Saved ${label} (${clean.split("\n").length} lines)`,
    why: provenance?.why || "Memory file edited",
    source: provenance?.source || "user_edit",
    authorBotId: provenance?.authorBotId,
  });
  if (scope === "agent") {
    const botId = scopeKey.startsWith("agent:") ? scopeKey.slice("agent:".length) : scopeKey;
    publish({ type: "memory-changed", botId });
  } else {
    publish({ type: "shared-memory-changed", scopeKey });
  }
  return { scopeKey, scope, label, path, content: clean, updatedAt: new Date().toISOString() };
}

export async function recordProvenance(input: Omit<MemoryProvenance, "id" | "createdAt">): Promise<MemoryProvenance> {
  const entry: MemoryProvenance = {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    ...input,
  };
  await saveMemoryProvenance(entry).catch(() => {});
  return entry;
}

export function appendScopedMemory(
  scopeKey: string,
  note: string,
  options?: { section?: string; why?: string; source?: string; authorBotId?: string },
): string {
  ensureSharedMemoryFiles();
  const { path } = resolveScopePath(scopeKey);
  const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
  const whyTag = options?.why ? ` — _why: ${options.why}_` : "";
  const line = `- ${note.trim().replace(/\n+/g, " ")} _(${stamp})_${whyTag}`;
  let content = (existsSync(path) ? readFileSync(path, "utf8") : "").trimEnd();
  const section = options?.section;

  if (section) {
    const heading = `## ${section.trim()}`;
    const idx = content.split("\n").findIndex((l) => l.trim().toLowerCase() === heading.toLowerCase());
    if (idx >= 0) {
      const lines = content.split("\n");
      let end = idx + 1;
      while (end < lines.length && !lines[end].startsWith("## ")) end++;
      while (end > idx + 1 && lines[end - 1].trim() === "") end--;
      lines.splice(end, 0, line);
      content = lines.join("\n");
    } else {
      content = `${content}${content ? "\n\n" : ""}${heading}\n${line}`;
    }
  } else {
    const afterHeading = /(^|\n)#[^\n]*$/.test(content);
    content = `${content}${content ? (afterHeading ? "\n\n" : "\n") : ""}${line}`;
  }

  const saved = writeAtomic(path, `${content}\n`);
  void recordProvenance({
    scopeKey,
    note: note.trim().slice(0, 240),
    why: options?.why || "Persisted durable memory note",
    source: options?.source || "agent_tool",
    authorBotId: options?.authorBotId,
  });
  if (scopeKey.startsWith("agent:")) {
    publish({ type: "memory-changed", botId: scopeKey.slice("agent:".length) });
  } else {
    publish({ type: "shared-memory-changed", scopeKey });
  }
  return saved;
}

export function deleteWorkspace(botId: string): void {
  rmSync(workspaceDir(botId), { recursive: true, force: true });
}

/** The slice of MEMORY.md that loads into the prompt, and whether it was cut. */
export function memoryForPrompt(botId: string): { text: string; truncated: boolean } {
  const full = readMemory(botId);
  let text = full.split("\n").slice(0, MEMORY_PROMPT_LIMIT.lines).join("\n");
  if (Buffer.byteLength(text) > MEMORY_PROMPT_LIMIT.bytes) {
    text = Buffer.from(text).subarray(0, MEMORY_PROMPT_LIMIT.bytes).toString("utf8");
  }
  return { text: text.trim(), truncated: text.length < full.trimEnd().length };
}

/** Load shared preferences, project context, decisions, and optional room memory for prompt hydration. */
export function sharedMemoryForPrompt(roomId?: string): string {
  ensureSharedMemoryFiles();
  const blocks: string[] = [];
  const scopes: Array<[string, string]> = [
    ["preferences", "User Preferences (PREFERENCES.md)"],
    ["project:default", "Project Memory (MeetUniversity)"],
    ["decisions", "Important Decisions (DECISIONS.md)"],
  ];
  if (roomId) scopes.push([`room:${roomId}`, `Shared Room Memory (room:${roomId})`]);

  for (const [scopeKey, heading] of scopes) {
    const doc = readScopedMemory(scopeKey);
    const lines = doc.content.trim().split("\n").filter(Boolean);
    const trimmed = (lines.length > 20 ? [...lines.slice(0, 2), ...lines.slice(-18)] : lines).join("\n");
    if (trimmed) blocks.push(`### ${heading}\n${trimmed}`);
  }
  return blocks.join("\n\n");
}

export function listAllMemoryDocuments(botIds: string[], roomIds: string[]): MemoryDocument[] {
  ensureSharedMemoryFiles();
  const docs: MemoryDocument[] = [
    readScopedMemory("preferences"),
    readScopedMemory("decisions"),
    readScopedMemory("context"),
    readScopedMemory("project:default"),
  ];
  // Include any additional projects on disk
  if (existsSync(PROJECT_MEMORY_DIR)) {
    for (const name of readdirSync(PROJECT_MEMORY_DIR)) {
      if (name !== "default") docs.push(readScopedMemory(`project:${name}`));
    }
  }
  for (const rId of roomIds) docs.push(readScopedMemory(`room:${rId}`));
  for (const bId of botIds) docs.push(readScopedMemory(`agent:${bId}`));
  return docs;
}

export function appendMemory(botId: string, note: string, section?: string, why?: string): string {
  return appendScopedMemory(`agent:${botId}`, note, {
    section,
    why: why || "Saved by agent during conversation",
    source: "memory_add",
    authorBotId: botId,
  });
}

export function editMemory(botId: string, find: string, replace: string): { ok: boolean; reason?: string } {
  const content = readMemory(botId);
  const count = content.split(find).length - 1;
  if (!find || count === 0) return { ok: false, reason: "That exact text isn't in MEMORY.md. Read it again and copy the text exactly." };
  if (count > 1) return { ok: false, reason: `That text appears ${count} times. Include more surrounding words so it matches once.` };
  writeMemory(botId, content.replace(find, replace), {
    why: `Edited memory entry (${replace ? "updated" : "removed"})`,
    source: "memory_edit",
    authorBotId: botId,
  });
  return { ok: true };
}
