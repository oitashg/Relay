/**
 * Cloud Logging-compatible structured JSON logger.
 * Never log raw chat transcripts, session tokens, or secrets.
 */

export type LogSeverity = "INFO" | "WARNING" | "ERROR";

export function logEvent(
  severity: LogSeverity,
  message: string,
  metadata: Record<string, unknown> = {}
): void {
  const entry = {
    severity,
    message,
    timestamp: new Date().toISOString(),
    ...metadata,
  };
  const serialized = JSON.stringify(entry);
  if (severity === "ERROR") {
    console.error(serialized);
  } else if (severity === "WARNING") {
    console.warn(serialized);
  } else {
    console.info(serialized);
  }
}
