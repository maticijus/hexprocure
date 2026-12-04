import { NextResponse } from "next/server";
import { isUuid } from "@/lib/ids";
import {
  activateContract,
  contractAlertDays,
  createContract,
  deleteContract,
  expiringContracts,
  getContract,
  listContracts,
  renewContract,
  terminateContract,
  updateContract,
} from "@/lib/services/contracts";
import {
  parseContractFilters,
  parseContractInput,
  parseExpiring,
  parseRenewInput,
  parseTerminateInput,
  type ContractInput,
} from "@/lib/services/contracts-input";
import { DomainError } from "@/lib/services/p2p/shared";
import { withIdempotency } from "./idempotency";
import { errorToResponse, getActor, readJson } from "./helpers";
import { requireRole } from "./master-data-routes";

type Params = { params: Promise<{ id: string }> };

/** Same split as suppliers: every authenticated role reads, ADMIN and FINANCE change. */
const WRITE_ROLES = ["ADMIN", "FINANCE"] as const;

async function contractId({ params }: Params): Promise<string> {
  const { id } = await params;
  if (!isUuid(id)) throw new DomainError("NOT_FOUND", "Contract not found");
  return id;
}

function guarded<A extends unknown[]>(handler: (...args: A) => Promise<Response>) {
  return async (...args: A) => {
    try {
      return await handler(...args);
    } catch (error) {
      return errorToResponse(error);
    }
  };
}

export const collection = {
  GET: guarded(async (request: Request) => {
    await getActor(request);
    const filters = parseContractFilters(new URL(request.url).searchParams);
    return NextResponse.json({ contracts: await listContracts(filters), limit: filters.limit, offset: filters.offset });
  }),
  POST: guarded(async (request: Request) => {
    const actor = await requireRole(request, WRITE_ROLES);
    return withIdempotency(request, actor, async () => {
      const input = parseContractInput(await readJson(request)) as ContractInput;
      return NextResponse.json(await createContract(input, actor.id), { status: 201 });
    });
  }),
};

export const expiring = {
  GET: guarded(async (request: Request) => {
    await getActor(request);
    const { days, limit, offset } = parseExpiring(new URL(request.url).searchParams, contractAlertDays());
    return NextResponse.json({ days, contracts: await expiringContracts(days, undefined, { limit, offset }), limit, offset });
  }),
};

export const item = {
  GET: guarded(async (request: Request, ctx: Params) => {
    await getActor(request);
    return NextResponse.json(await getContract(await contractId(ctx)));
  }),
  PATCH: guarded(async (request: Request, ctx: Params) => {
    const actor = await requireRole(request, WRITE_ROLES);
    const id = await contractId(ctx);
    const patch = parseContractInput(await readJson(request), true);
    return NextResponse.json(await updateContract(id, patch, actor.id));
  }),
  DELETE: guarded(async (request: Request, ctx: Params) => {
    const actor = await requireRole(request, WRITE_ROLES);
    await deleteContract(await contractId(ctx), actor.id);
    return NextResponse.json({ ok: true });
  }),
};

export const activate = {
  POST: guarded(async (request: Request, ctx: Params) => {
    const actor = await requireRole(request, WRITE_ROLES);
    return NextResponse.json(await activateContract(await contractId(ctx), actor.id));
  }),
};

export const renew = {
  POST: guarded(async (request: Request, ctx: Params) => {
    const actor = await requireRole(request, WRITE_ROLES);
    const id = await contractId(ctx);
    return NextResponse.json(await renewContract(id, parseRenewInput(await readJson(request)), actor.id));
  }),
};

export const terminate = {
  POST: guarded(async (request: Request, ctx: Params) => {
    const actor = await requireRole(request, WRITE_ROLES);
    const id = await contractId(ctx);
    return NextResponse.json(await terminateContract(id, parseTerminateInput(await readJson(request)), actor.id));
  }),
};
