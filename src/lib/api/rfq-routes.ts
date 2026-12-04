import { NextResponse } from "next/server";
import { assertUuid } from "@/lib/services/reads";
import { errorToResponse, getActor, readJson } from "./helpers";

type Actor = Awaited<ReturnType<typeof getActor>>;
type Params = { params: Promise<{ id: string }> };

/** POST sub-action on one RFQ: authenticates, validates the id, runs the service and maps errors. */
export function rfqAction(
  run: (call: { id: string; actor: Actor; body: () => Promise<unknown> }) => Promise<unknown>,
  successStatus = 200,
) {
  return async function POST(request: Request, { params }: Params) {
    try {
      const actor = await getActor(request);
      const { id } = await params;
      assertUuid(id);
      const result = await run({ id, actor, body: () => readJson(request) });
      return NextResponse.json(result, { status: successStatus });
    } catch (error) {
      return errorToResponse(error);
    }
  };
}
