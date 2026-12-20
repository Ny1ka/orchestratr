import { join } from "node:path";
import { OctokitConnector } from "./github";
import { processInboxItem, protectLinkedProjects } from "./inbox";
import { Mirror } from "./mirror";
import { DEFAULT_QUEUE_SETTINGS, processMergeJob } from "./queue";
import { SupabaseWorkerStore } from "./store";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    process.stderr.write(`Missing ${name}. See apps/worker/.env.example.\n`);
    process.exit(1);
  }
  return value;
}

const store = new SupabaseWorkerStore(required("SUPABASE_URL"), required("SUPABASE_SECRET_KEY"));
const github = new OctokitConnector({ appId: required("GITHUB_APP_ID"), privateKey: required("GITHUB_APP_PRIVATE_KEY").replace(/\\n/g, "\n") });
const dataDir = process.env.WORKER_DATA_DIR ?? join(process.cwd(), ".worker-data");
const mirrors = new Map<string, Mirror>();
const log = (message: string): void => {
  process.stdout.write(`${new Date().toISOString()} ${message}\n`);
};
const deps = {
  store,
  github,
  mirror: (projectId: string) => {
    let mirror = mirrors.get(projectId);
    if (!mirror) mirrors.set(projectId, (mirror = new Mirror(join(dataDir, projectId))));
    return mirror;
  },
  settings: {
    ...DEFAULT_QUEUE_SETTINGS,
    settleSeconds: Number(process.env.CHECKS_SETTLE_SECONDS ?? DEFAULT_QUEUE_SETTINGS.settleSeconds),
  },
  now: () => new Date(),
  log,
};

const IDLE_MS = 2_000;
const PROTECTION_EVERY_MS = 60_000;
const JOB_LOCK_SECONDS = 300;
let stopping = false;
let lastProtection = 0;

async function tick(): Promise<boolean> {
  let busy = false;
  if (Date.now() - lastProtection > PROTECTION_EVERY_MS) {
    lastProtection = Date.now();
    await protectLinkedProjects(deps).catch((error: unknown) => log(`branch protection pass failed: ${(error as Error).message}`));
  }
  for (let item = await store.nextInboxItem(); item && !stopping; item = await store.nextInboxItem()) {
    busy = true;
    try {
      await processInboxItem(item, deps);
      await store.finishInboxItem(item.id, null);
    } catch (error) {
      log(`webhook ${item.id} (${item.event}) failed: ${(error as Error).message}`);
      await store.finishInboxItem(item.id, (error as Error).message.slice(0, 500));
    }
  }
  for (let job = await store.nextMergeJob(JOB_LOCK_SECONDS); job && !stopping; job = await store.nextMergeJob(JOB_LOCK_SECONDS)) {
    busy = true;
    try {
      await processMergeJob(job, deps);
    } catch (error) {
      // Leave the entry locked for a minute and try again; a GitHub or network hiccup shouldn't bounce anyone.
      log(`merge job ${job.id} (${job.claim.branch}) failed: ${(error as Error).message}`);
      await store.updateMergeJob(job.id, { locked_until: new Date(Date.now() + 60_000).toISOString() }).catch(() => undefined);
    }
  }
  return busy;
}

async function main(): Promise<void> {
  log(`Orchestratr worker started (data in ${dataDir})`);
  process.on("SIGINT", () => (stopping = true));
  process.on("SIGTERM", () => (stopping = true));
  while (!stopping) {
    const busy = await tick().catch((error: unknown) => {
      log(`tick failed: ${(error as Error).message}`);
      return false;
    });
    if (!busy) await new Promise((resolve) => setTimeout(resolve, IDLE_MS));
  }
  log("Orchestratr worker stopped");
}

void main();
