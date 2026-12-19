import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Firestore } from "@google-cloud/firestore";
import { getGcpProjectId, isDevMode } from "./config";
import type { BriefDocument, SourceApp, UpdateBriefInput } from "./schemas";

export interface ListBriefsOptions {
  q?: string;
  sourceApp?: SourceApp;
  limit?: number;
}

export interface BriefStore {
  listBriefs(uid: string, opts?: ListBriefsOptions): Promise<BriefDocument[]>;
  getBrief(uid: string, id: string): Promise<BriefDocument | null>;
  createBrief(uid: string, brief: BriefDocument): Promise<BriefDocument>;
  updateBrief(uid: string, id: string, patch: UpdateBriefInput): Promise<BriefDocument | null>;
  deleteBrief(uid: string, id: string): Promise<boolean>;
  getTokenVersion(uid: string): Promise<number>;
  bumpTokenVersion(uid: string): Promise<number>;
}

function matchesFilter(brief: BriefDocument, opts?: ListBriefsOptions): boolean {
  if (opts?.sourceApp && brief.sourceApp !== opts.sourceApp) {
    return false;
  }
  const query = opts?.q?.trim().toLowerCase();
  if (!query) return true;
  const haystack = [
    brief.title,
    brief.goalAndStatus,
    ...brief.decisions.map((d) => `${d.decision} ${d.rationale}`),
    ...brief.nextSteps,
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
}

/**
 * Production Google Cloud Firestore store (asia-south1).
 * Data is strictly partitioned under users/{uid}/briefs/{briefId}.
 */
export class FirestoreStore implements BriefStore {
  private db: Firestore;

  constructor(projectId: string = getGcpProjectId()) {
    this.db = new Firestore({ projectId });
  }

  private briefsCollection(uid: string) {
    return this.db.collection("users").doc(uid).collection("briefs");
  }

  async listBriefs(uid: string, opts?: ListBriefsOptions): Promise<BriefDocument[]> {
    const limit = Math.min(Math.max(opts?.limit ?? 50, 1), 50);
    const snapshot = await this.briefsCollection(uid)
      .orderBy("updatedAt", "desc")
      .limit(limit)
      .get();

    const items = snapshot.docs.map((doc) => doc.data() as BriefDocument);
    return items.filter((item) => matchesFilter(item, opts));
  }

  async getBrief(uid: string, id: string): Promise<BriefDocument | null> {
    const doc = await this.briefsCollection(uid).doc(id).get();
    if (!doc.exists) return null;
    const data = doc.data() as BriefDocument;
    return data.uid === uid ? data : null;
  }

  async createBrief(uid: string, brief: BriefDocument): Promise<BriefDocument> {
    const record: BriefDocument = { ...brief, uid };
    await this.briefsCollection(uid).doc(record.id).set(record);
    return record;
  }

  async updateBrief(
    uid: string,
    id: string,
    patch: UpdateBriefInput
  ): Promise<BriefDocument | null> {
    const ref = this.briefsCollection(uid).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return null;

    const existing = snap.data() as BriefDocument;
    if (existing.uid !== uid) return null;

    const updated: BriefDocument = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    await ref.set(updated);
    return updated;
  }

  async deleteBrief(uid: string, id: string): Promise<boolean> {
    const ref = this.briefsCollection(uid).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return false;
    const existing = snap.data() as BriefDocument;
    if (existing.uid !== uid) return false;
    await ref.delete();
    return true;
  }

  async getTokenVersion(uid: string): Promise<number> {
    const doc = await this.db.collection("users").doc(uid).get();
    if (!doc.exists) return 1;
    const version = doc.data()?.tokenVersion;
    return typeof version === "number" && version >= 1 ? version : 1;
  }

  async bumpTokenVersion(uid: string): Promise<number> {
    const ref = this.db.collection("users").doc(uid);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const current = snap.exists && typeof snap.data()?.tokenVersion === "number"
        ? (snap.data()?.tokenVersion as number)
        : 1;
      const next = current + 1;
      tx.set(ref, { tokenVersion: next, updatedAt: new Date().toISOString() }, { merge: true });
      return next;
    });
  }
}

interface LocalStoreData {
  briefsByUser: Record<string, BriefDocument[]>;
  tokenVersions: Record<string, number>;
}

/**
 * Local JSON file store for non-production development (RELAY_DEV_MODE=true).
 * Seeded with sample-data/sample-briefs.json on first run.
 */
export class LocalFileStore implements BriefStore {
  private readonly filePath: string;

  constructor(filePath: string = path.join(process.cwd(), "data", "local-store.json")) {
    this.filePath = filePath;
  }

  private load(): LocalStoreData {
    if (!existsSync(this.filePath)) {
      const initial = this.seedInitialData();
      this.save(initial);
      return initial;
    }
    const raw = readFileSync(this.filePath, "utf8");
    return JSON.parse(raw) as LocalStoreData;
  }

  private seedInitialData(): LocalStoreData {
    const samplePath = path.join(process.cwd(), "sample-data", "sample-briefs.json");
    let seededBriefs: BriefDocument[] = [];
    if (existsSync(samplePath)) {
      try {
        seededBriefs = JSON.parse(readFileSync(samplePath, "utf8")) as BriefDocument[];
      } catch {
        seededBriefs = [];
      }
    }
    return {
      briefsByUser: {
        "local-dev-user": seededBriefs,
      },
      tokenVersions: {
        "local-dev-user": 1,
      },
    };
  }

  private save(data: LocalStoreData): void {
    mkdirSync(path.dirname(this.filePath), { recursive: true });
    writeFileSync(this.filePath, JSON.stringify(data, null, 2), "utf8");
  }

  async listBriefs(uid: string, opts?: ListBriefsOptions): Promise<BriefDocument[]> {
    const data = this.load();
    const limit = Math.min(Math.max(opts?.limit ?? 50, 1), 50);
    const items = [...(data.briefsByUser[uid] ?? [])].sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
    return items.filter((b) => matchesFilter(b, opts)).slice(0, limit);
  }

  async getBrief(uid: string, id: string): Promise<BriefDocument | null> {
    const data = this.load();
    return (data.briefsByUser[uid] ?? []).find((b) => b.id === id) ?? null;
  }

  async createBrief(uid: string, brief: BriefDocument): Promise<BriefDocument> {
    const data = this.load();
    const list = data.briefsByUser[uid] ?? [];
    const record: BriefDocument = { ...brief, uid };
    list.unshift(record);
    data.briefsByUser[uid] = list;
    this.save(data);
    return record;
  }

  async updateBrief(
    uid: string,
    id: string,
    patch: UpdateBriefInput
  ): Promise<BriefDocument | null> {
    const data = this.load();
    const list = data.briefsByUser[uid] ?? [];
    const idx = list.findIndex((b) => b.id === id);
    if (idx === -1) return null;
    const updated: BriefDocument = {
      ...list[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    list[idx] = updated;
    data.briefsByUser[uid] = list;
    this.save(data);
    return updated;
  }

  async deleteBrief(uid: string, id: string): Promise<boolean> {
    const data = this.load();
    const list = data.briefsByUser[uid] ?? [];
    const next = list.filter((b) => b.id !== id);
    if (next.length === list.length) return false;
    data.briefsByUser[uid] = next;
    this.save(data);
    return true;
  }

  async getTokenVersion(uid: string): Promise<number> {
    const data = this.load();
    return data.tokenVersions[uid] ?? 1;
  }

  async bumpTokenVersion(uid: string): Promise<number> {
    const data = this.load();
    const next = (data.tokenVersions[uid] ?? 1) + 1;
    data.tokenVersions[uid] = next;
    this.save(data);
    return next;
  }
}

let cachedStore: BriefStore | null = null;

export function getStore(): BriefStore {
  if (cachedStore) return cachedStore;
  if (isDevMode() && process.env.RELAY_STORAGE_MODE !== "firestore") {
    cachedStore = new LocalFileStore();
  } else {
    cachedStore = new FirestoreStore();
  }
  return cachedStore;
}

export function resetStoreForTests(customStore?: BriefStore): void {
  cachedStore = customStore ?? null;
}
