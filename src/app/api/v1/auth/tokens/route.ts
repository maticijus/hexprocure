import { NextResponse } from "next/server";
import { createApiToken, listApiTokens, type CreateApiTokenInput } from "@/lib/services/api-tokens";
import { isUuid } from "@/lib/ids";
import { errorToResponse, getActor, readJson } from "@/lib/api/helpers";

type TokenBody = Partial<Omit<CreateApiTokenInput, "userId">> & { ownerUserId?: string };

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    if (actor.role !== "ADMIN") {
      return NextResponse.json(
        { error: { code: "FORBIDDEN", message: "Requires ADMIN role" } },
        { status: 403 },
      );
    }
    return NextResponse.json({ tokens: await listApiTokens(actor.id) });
  } catch (error) {
    return errorToResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    if (actor.role !== "ADMIN") {
      return NextResponse.json(
        { error: { code: "FORBIDDEN", message: "Requires ADMIN role" } },
        { status: 403 },
      );
    }
    const body = await readJson<TokenBody>(request);
    if (!body.name?.trim()) {
      return NextResponse.json(
        { error: { code: "VALIDATION", message: "name is required" } },
        { status: 400 },
      );
    }
    const { ownerUserId, ...rest } = body;
    if (ownerUserId !== undefined && !isUuid(ownerUserId)) {
      return NextResponse.json(
        { error: { code: "VALIDATION", message: "ownerUserId must be a user id" } },
        { status: 400 },
      );
    }
    return NextResponse.json(
      await createApiToken({ ...rest, name: body.name, userId: ownerUserId ?? actor.id }),
      { status: 201 },
    );
  } catch (error) {
    return errorToResponse(error);
  }
}
