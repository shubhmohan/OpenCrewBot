// Group rooms (Module C): decide who answers, support Chief of Staff orchestration,
// parallel multi-responder execution, structured peer collaboration, shared room
// memory, and loop/cycle prevention.
import type { Bot, ChatMessage, Room, RouteNote } from "@/lib/shared/types";
import { listBots, listMessages } from "./db";
import { runChiefOfStaffGoal } from "./chief-of-staff";
import { pickResponders } from "./jev";
import { appendScopedMemory } from "./memory-files";
import { runTurn, stopEpochOf } from "./runtime";

/** How many bot-to-bot @mention hops one message can trigger, plus cycle cap. */
const MAX_HANDOFF_DEPTH = 3;
const MAX_ROOM_TURNS_PER_MESSAGE = 6;

export function roomConversationId(roomId: string) {
  return `room:${roomId}`;
}

export function messageText(message: ChatMessage): string {
  return message.parts
    .filter((p) => p.kind === "text")
    .map((p) => (p as { text: string }).text)
    .join("\n")
    .trim();
}

function mentionsIn(text: string, members: Bot[]): Bot[] {
  const handles = new Set([...text.matchAll(/@([a-z0-9_-]+)/gi)].map((m) => m[1].toLowerCase()));
  return members.filter((b) => handles.has(b.handle) || handles.has(b.name.toLowerCase()));
}

function authorName(message: ChatMessage, bots: Map<string, Bot>): string {
  if (message.role === "user") return "Person";
  return bots.get(message.botId ?? "")?.name ?? "A former member";
}

function catchUp(history: ChatMessage[], bot: Bot, bots: Map<string, Bot>): string[] {
  let start = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].botId === bot.id && history[i].role === "bot") {
      start = i + 1;
      break;
    }
  }
  return history
    .slice(start)
    .filter((m) => m.role !== "notice" && m.status !== "streaming")
    .slice(-30)
    .map((m) => `${authorName(m, bots)}: ${messageText(m) || "(no text)"}`);
}

function roomPrompt(room: Room, bot: Bot, members: Bot[], lines: string[], handoff: boolean): string {
  const roster = members
    .map((b) => `- ${b.name} (@${b.handle})${b.title ? `, ${b.title}` : ""}${b.id === bot.id ? " (you)" : ""}`)
    .join("\n");
  return [
    `[Group room "${room.name}"${room.topic ? `, topic: ${room.topic}` : ""}]`,
    `Members:\n${roster}`,
    `New in the room since your last message:\n${lines.join("\n") || "(nothing new)"}`,
    "---",
    handoff
      ? `A teammate @mentioned you to collaborate (research, challenge, verify, or draft). Do your part as ${bot.name}.`
      : `Reply to the latest message as ${bot.name}.`,
    "Add only your specialized contribution; don't repeat teammates. You may @mention a teammate to hand off, challenge, or request verification, or use memory_shared_write to save room findings.",
  ].join("\n\n");
}

function isComplexOrchestrationRequest(room: Room, text: string): boolean {
  if (room.responder === "chief_of_staff") return true;
  if (room.responder !== "auto") return false;
  if (/@(everyone|all)\b/i.test(text)) return false;
  const hasExplicitMention = /@[a-z0-9_-]+/i.test(text);
  if (hasExplicitMention && !/@atlas\b/i.test(text)) return false;
  return (
    text.length > 90 ||
    /\b(plan|orchestrate|research.*and|competitor|campaign|30-day|spreadsheet|sales.*bottleneck|inspect.*repo|development plan|create.*workflow|comprehensive|full report)\b/i.test(
      text,
    )
  );
}

async function decideResponders(room: Room, members: Bot[], text: string, history: ChatMessage[], bots: Map<string, Bot>) {
  const lead = members.find((b) => b.id === room.leadId) ?? members[0];
  if (/@(everyone|all)\b/i.test(text) || room.responder === "everyone") {
    return { bots: members, route: { by: "everyone" } as RouteNote, parallel: true };
  }
  const mentioned = mentionsIn(text, members);
  if (mentioned.length) return { bots: mentioned, route: { by: "mention" } as RouteNote, parallel: mentioned.length > 1 };
  if (room.responder === "auto") {
    const lines = history.slice(-9, -1).map((m) => `${authorName(m, bots)}: ${messageText(m).slice(0, 300)}`);
    const pick = await pickResponders(room, members, lines, text);
    if (pick) {
      const pickedBots = members.filter((b) => pick.botIds.includes(b.id));
      return {
        bots: pickedBots,
        route: { by: "jev", confidence: pick.confidence } as RouteNote,
        parallel: pickedBots.length > 1,
      };
    }
  }
  return { bots: lead ? [lead] : [], route: { by: "lead" } as RouteNote, parallel: false };
}

/** Handle a user's room message: Chief of Staff DAG orchestration OR parallel/sequential room turns with cycle guards. */
export async function runRoom(room: Room, userMessage: ChatMessage): Promise<void> {
  const allBots = await listBots();
  const bots = new Map(allBots.map((b) => [b.id, b]));
  const members = room.memberIds.map((id) => bots.get(id)).filter((b): b is Bot => Boolean(b));
  if (!members.length) return;

  const conversationId = roomConversationId(room.id);
  const text = messageText(userMessage);

  // Route complex multi-step requests through the Chief of Staff Execution Engine (Module A + D)
  if (isComplexOrchestrationRequest(room, text)) {
    const chief = members.find((b) => b.id === room.leadId) ?? members[0];
    await runChiefOfStaffGoal({
      conversationId,
      goal: text,
      chiefBotId: chief?.id,
      postToTranscript: true,
      waitForCompletion: true,
    });
    return;
  }

  const epoch = stopEpochOf(conversationId);
  const history = await listMessages(conversationId, 60);
  const { bots: responders, route, parallel } = await decideResponders(room, members, text, history, bots);

  // Run initial responders in parallel when multiple bots are addressed
  if (parallel && responders.length > 1) {
    const transcript = await listMessages(conversationId, 60);
    await Promise.all(
      responders.map((bot) =>
        stopEpochOf(conversationId) === epoch
          ? runTurn({
              bot,
              conversationId,
              content: roomPrompt(room, bot, members, catchUp(transcript, bot, bots), false),
              route,
            })
          : Promise.resolve(null),
      ),
    );
    appendScopedMemory(`room:${room.id}`, `Parallel collaboration (${responders.map((b) => b.name).join(", ")}) on: ${text.slice(0, 140)}`, {
      why: "Room collaboration summary",
      source: "room",
    });
    return;
  }

  const queue: Array<{ bot: Bot; route: RouteNote; depth: number; fromBotId?: string }> = responders.map((bot) => ({
    bot,
    route,
    depth: 0,
  }));
  const visitedEdges = new Set<string>();
  let totalTurns = 0;

  while (queue.length && stopEpochOf(conversationId) === epoch && totalTurns < MAX_ROOM_TURNS_PER_MESSAGE) {
    const { bot, route: note, depth } = queue.shift()!;
    totalTurns += 1;
    const transcript = await listMessages(conversationId, 60);
    const reply = await runTurn({
      bot,
      conversationId,
      content: roomPrompt(room, bot, members, catchUp(transcript, bot, bots), note.by === "handoff"),
      route: note,
    });
    if (!reply || reply.status !== "done" || depth >= MAX_HANDOFF_DEPTH) continue;
    for (const next of mentionsIn(messageText(reply), members)) {
      if (next.id === bot.id) continue;
      // Cycle guard: prevent A->B->A infinite delegation loops
      const reverseEdge = `${next.id}->${bot.id}`;
      const forwardEdge = `${bot.id}->${next.id}`;
      if (visitedEdges.has(forwardEdge) || visitedEdges.has(reverseEdge)) continue;
      if (queue.some((q) => q.bot.id === next.id)) continue;
      visitedEdges.add(forwardEdge);
      queue.push({ bot: next, route: { by: "handoff" }, depth: depth + 1, fromBotId: bot.id });
    }
  }
}
