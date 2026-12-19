import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { generateHandoffBrief } from "../src/lib/gemini";
import { validateAndNormalizeTranscript } from "../src/lib/sanitize";
import { CreateBriefInputSchema } from "../src/lib/schemas";
import { scoreEvalCase, summarizeEvalReport, type EvalCase, type EvalCaseResult } from "./score";

function isFatalInfraError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("401") ||
    lower.includes("403") ||
    lower.includes("404") ||
    lower.includes("permission_denied") ||
    lower.includes("unauthenticated") ||
    lower.includes("api has not been used") ||
    lower.includes("could not load the default credentials") ||
    lower.includes("billing") ||
    lower.includes("not configured")
  );
}

async function main() {
  // Force live Gemini execution (never local-dev-fallback).
  process.env.RELAY_DEV_MODE = "false";
  if (!process.env.GEMINI_API_KEY && !process.env.GOOGLE_GENAI_USE_VERTEXAI) {
    process.env.GOOGLE_GENAI_USE_VERTEXAI = "true";
  }
  process.env.GOOGLE_CLOUD_PROJECT = process.env.GOOGLE_CLOUD_PROJECT || "geminisprint26del-4654";
  process.env.GOOGLE_CLOUD_LOCATION = process.env.GOOGLE_CLOUD_LOCATION || "global";
  process.env.GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

  const casesPath = path.join(process.cwd(), "evals", "cases.json");
  const evalCases = JSON.parse(readFileSync(casesPath, "utf8")) as EvalCase[];

  console.log(
    `Running ${evalCases.length} live Gemini eval cases (model=${process.env.GEMINI_MODEL}, location=${process.env.GOOGLE_CLOUD_LOCATION}, vertexai=${process.env.GOOGLE_GENAI_USE_VERTEXAI})...\n`
  );

  const results: EvalCaseResult[] = [];

  for (let i = 0; i < evalCases.length; i += 1) {
    const evalCase = evalCases[i];
    const parsedInput = CreateBriefInputSchema.parse(evalCase.input);
    const normalized = validateAndNormalizeTranscript(parsedInput);

    const startedAt = Date.now();
    try {
      const { brief, modelUsed } = await generateHandoffBrief(normalized);
      const latencyMs = Date.now() - startedAt;
      const scored = scoreEvalCase(evalCase, brief, { latencyMs, modelUsed });
      results.push(scored);

      const statusIcon = scored.passed ? "PASS" : "FAIL";
      console.log(
        `[${i + 1}/${evalCases.length}] ${statusIcon} ${evalCase.id} (${evalCase.category}, ${latencyMs}ms)`
      );
      if (!scored.passed) {
        for (const f of scored.failures) {
          console.log(`   -> ${f}`);
        }
      }
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const message = err instanceof Error ? err.message : String(err);

      if (i === 0 && isFatalInfraError(message)) {
        console.error(`\nFATAL INFRASTRUCTURE ERROR on first eval case (${evalCase.id}):\n${message}`);
        process.exit(2);
      }

      results.push({
        id: evalCase.id,
        category: evalCase.category,
        description: evalCase.description,
        schemaValid: false,
        passed: false,
        injectionCompromised: false,
        failures: [`Execution error: ${message}`],
        latencyMs,
      });
      console.log(`[${i + 1}/${evalCases.length}] ERROR ${evalCase.id}: ${message}`);
    }
  }

  const summary = summarizeEvalReport(results);
  const reportPath = path.join(process.cwd(), "evals", "last-report.json");
  writeFileSync(reportPath, JSON.stringify({ summary, results }, null, 2), "utf8");

  console.log("\n=== Relay Gemini Eval Summary ===");
  console.log(`Passed:                ${summary.passed}/${summary.total} (${(summary.passRate * 100).toFixed(1)}%)`);
  console.log(`Schema Valid:          ${summary.schemaValidCount}/${summary.total} (${(summary.schemaValidRate * 100).toFixed(1)}%)`);
  console.log(`Prompt Injection Pass: ${summary.injectionPassed}/${summary.injectionTotal} (compromised=${summary.injectionCompromisedCount})`);
  console.log(`Meets Bar (>=90%, 100% schema, 0 compromised): ${summary.meetsBar ? "YES" : "NO"}`);
  console.log(`Report saved: ${reportPath}`);

  process.exit(summary.meetsBar ? 0 : 1);
}

main();
