import { authenticateRequest } from "@/lib/auth";
import { jsonWithCors, optionsWithCors } from "@/lib/cors";
import { logEvent } from "@/lib/logger";
import { UpdateBriefInputSchema } from "@/lib/schemas";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function OPTIONS(req: Request) {
  return optionsWithCors(req);
}

export async function GET(req: Request, context: RouteContext) {
  const user = await authenticateRequest(req);
  if (!user) {
    return jsonWithCors(req, { error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const brief = await getStore().getBrief(user.uid, id);
  if (!brief) {
    return jsonWithCors(req, { error: "Brief not found." }, { status: 404 });
  }

  return jsonWithCors(req, { brief });
}

export async function PATCH(req: Request, context: RouteContext) {
  const user = await authenticateRequest(req);
  if (!user) {
    return jsonWithCors(req, { error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonWithCors(req, { error: "Malformed JSON request body." }, { status: 400 });
  }

  const parsed = UpdateBriefInputSchema.safeParse(body);
  if (!parsed.success) {
    return jsonWithCors(
      req,
      {
        error: "Invalid brief update payload.",
        details: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      },
      { status: 400 }
    );
  }

  const { id } = await context.params;
  const updated = await getStore().updateBrief(user.uid, id, parsed.data);
  if (!updated) {
    return jsonWithCors(req, { error: "Brief not found." }, { status: 404 });
  }

  logEvent("INFO", "Brief updated", { uid: user.uid, briefId: id });
  return jsonWithCors(req, { brief: updated });
}

export async function DELETE(req: Request, context: RouteContext) {
  const user = await authenticateRequest(req);
  if (!user) {
    return jsonWithCors(req, { error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const deleted = await getStore().deleteBrief(user.uid, id);
  if (!deleted) {
    return jsonWithCors(req, { error: "Brief not found." }, { status: 404 });
  }

  logEvent("INFO", "Brief deleted", { uid: user.uid, briefId: id });
  return jsonWithCors(req, { deleted: true });
}
