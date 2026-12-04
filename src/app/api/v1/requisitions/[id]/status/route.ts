import { NextResponse } from "next/server";
import { getRequestStatus } from "@/lib/services/request-status";
import { errorToResponse, getActor } from "@/lib/api/helpers";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await getActor(request);
    const { id } = await params;
    return NextResponse.json(await getRequestStatus(id));
  } catch (error) {
    return errorToResponse(error);
  }
}
