import { z } from "zod";

export const SourceAppSchema = z.enum(["chatgpt", "claude", "gemini", "other", "manual"]);
export type SourceApp = z.infer<typeof SourceAppSchema>;

export const DecisionStatusSchema = z.enum(["final", "tentative", "replaced"]);
export type DecisionStatus = z.infer<typeof DecisionStatusSchema>;

export const DecisionItemSchema = z.object({
  decision: z.string().trim().min(1).max(1000),
  rationale: z.string().trim().max(1500),
  status: DecisionStatusSchema,
  replacedBy: z.string().trim().max(1000).optional(),
});
export type DecisionItem = z.infer<typeof DecisionItemSchema>;

export const FailedAttemptSchema = z.object({
  attempt: z.string().trim().min(1).max(1000),
  outcome: z.string().trim().min(1).max(1500),
});
export type FailedAttempt = z.infer<typeof FailedAttemptSchema>;

export const KeySnippetSchema = z.object({
  label: z.string().trim().min(1).max(200),
  language: z.string().trim().max(50).optional(),
  content: z.string().min(1).max(15000),
});
export type KeySnippet = z.infer<typeof KeySnippetSchema>;

export const GeneratedBriefSchema = z.object({
  title: z.string().trim().min(1).max(160),
  goalAndStatus: z.string().trim().min(1).max(4000),
  decisions: z.array(DecisionItemSchema).max(50),
  triedAndFailed: z.array(FailedAttemptSchema).max(50),
  userPreferences: z.array(z.string().trim().min(1).max(500)).max(40),
  keySnippets: z.array(KeySnippetSchema).max(25),
  nextSteps: z.array(z.string().trim().min(1).max(500)).max(30),
  notCaptured: z.array(z.string().trim().min(1).max(500)).max(50),
});
export type GeneratedBrief = z.infer<typeof GeneratedBriefSchema>;

export const TranscriptTurnSchema = z.object({
  role: z.enum(["user", "assistant"]),
  text: z.string().min(1).max(100000),
});
export type TranscriptTurn = z.infer<typeof TranscriptTurnSchema>;

export const CreateBriefInputSchema = z.object({
  sourceApp: SourceAppSchema,
  sourceLabel: z.string().trim().max(60).optional(),
  sourceUrl: z.string().trim().max(2000).optional(),
  turns: z.array(TranscriptTurnSchema).min(1).max(500),
  uncapturableItems: z.array(z.string().trim().min(1).max(500)).max(50).optional(),
});
export type CreateBriefInput = z.infer<typeof CreateBriefInputSchema>;

export const UpdateBriefInputSchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    goalAndStatus: z.string().trim().min(1).max(4000).optional(),
    decisions: z.array(DecisionItemSchema).max(50).optional(),
    triedAndFailed: z.array(FailedAttemptSchema).max(50).optional(),
    userPreferences: z.array(z.string().trim().min(1).max(500)).max(40).optional(),
    keySnippets: z.array(KeySnippetSchema).max(25).optional(),
    nextSteps: z.array(z.string().trim().min(1).max(500)).max(30).optional(),
    notCaptured: z.array(z.string().trim().min(1).max(500)).max(50).optional(),
  })
  .refine((val) => Object.keys(val).length > 0, {
    message: "At least one editable field must be provided.",
  });
export type UpdateBriefInput = z.infer<typeof UpdateBriefInputSchema>;

export interface BriefDocument extends GeneratedBrief {
  id: string;
  uid: string;
  sourceApp: SourceApp;
  sourceLabel?: string;
  sourceUrl?: string;
  turnCount: number;
  approxCharCount: number;
  modelUsed: string;
  createdAt: string;
  updatedAt: string;
}

const SOURCE_LABELS: Record<SourceApp, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  gemini: "Gemini",
  other: "Other AI",
  manual: "Manual Paste",
};

export function getSourceDisplayLabel(sourceApp: SourceApp, sourceLabel?: string): string {
  const custom = sourceLabel?.trim();
  return custom ? custom : SOURCE_LABELS[sourceApp];
}

/**
 * Formats a structured brief into the handoff message pasted into the target AI composer.
 * Starts by asking the new AI to confirm in 2-3 lines what it understood.
 */
export function formatBriefForHandoff(brief: BriefDocument): string {
  const lines: string[] = [
    "Before we continue, please confirm in 2–3 lines what you understood from this handoff brief and flag anything that looks unclear or missing.",
    "",
    `# Relay Handoff Brief: ${brief.title}`,
    `_Source: ${getSourceDisplayLabel(brief.sourceApp, brief.sourceLabel)} (${brief.turnCount} turns)_`,
    "",
    "## 1. Goal & Current Status",
    brief.goalAndStatus,
    "",
    "## 2. Decisions Made",
  ];

  if (brief.decisions.length === 0) {
    lines.push("- None explicitly recorded in the captured chat.");
  } else {
    for (const d of brief.decisions) {
      const badge = d.status.toUpperCase();
      const replacedNote =
        d.status === "replaced" && d.replacedBy ? ` (Replaced by: ${d.replacedBy})` : "";
      lines.push(`- **[${badge}]** ${d.decision}${replacedNote} — _Why:_ ${d.rationale}`);
    }
  }

  lines.push("", "## 3. What Was Tried & Failed");
  if (brief.triedAndFailed.length === 0) {
    lines.push("- None recorded in the captured chat.");
  } else {
    for (const f of brief.triedAndFailed) {
      lines.push(`- **Tried:** ${f.attempt} — **Outcome:** ${f.outcome}`);
    }
  }

  lines.push("", "## 4. User Preferences & Constraints");
  if (brief.userPreferences.length === 0) {
    lines.push("- None explicitly stated.");
  } else {
    for (const p of brief.userPreferences) {
      lines.push(`- ${p}`);
    }
  }

  lines.push("", "## 5. Key Code or Text");
  if (brief.keySnippets.length === 0) {
    lines.push("- No key snippets captured.");
  } else {
    for (const s of brief.keySnippets) {
      const lang = s.language || "";
      lines.push(`### ${s.label}`, `\`\`\`${lang}`, s.content, "```");
    }
  }

  lines.push("", "## 6. Next Steps");
  if (brief.nextSteps.length === 0) {
    lines.push("- Confirm understanding and await user direction.");
  } else {
    for (const step of brief.nextSteps) {
      lines.push(`- ${step}`);
    }
  }

  lines.push("", "## 7. What Couldn't Be Captured");
  if (brief.notCaptured.length === 0) {
    lines.push("- Nothing missing reported.");
  } else {
    for (const item of brief.notCaptured) {
      lines.push(`- ${item}`);
    }
  }

  return lines.join("\n");
}
