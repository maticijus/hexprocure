import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ApiError, type ApiClient, describeError } from "../api.js";
import { fail, idempotencyKey, json, ok, registerRead, registerWrite, requestId, uuid } from "./shared.js";

const REJECTION_STATUSES = new Set([400, 409, 422]);

const NEXT_ACTION_HINT: Record<string, string> = {
  SUBMIT: "A draft nobody has submitted. Confirm the details with the human, then call submit_requisition.",
  WAIT_FOR_APPROVAL: "Waiting on a human: the approver named in pendingApproval, or finance approving an invoice. Nothing for you to do except tell the human who is blocking.",
  PLACE_ORDER: "Approved, but no purchase order exists yet. A human with ordering rights has to order it.",
  RECEIVE_GOODS: "Ordered. Waiting for the goods or service acceptance to be recorded (record_receipt needs the receipts:write scope).",
  WAIT_FOR_INVOICE: "Everything is received. Waiting for the supplier's invoice.",
  RESOLVE_INVOICE_EXCEPTION: "An invoice failed matching. A human has to resolve it.",
  DONE: "Ordered, received and the invoice approved. Nothing left to do.",
  REJECTED: "A human rejected this requisition. Do not resubmit it; ask the human what to change.",
};

interface SubmitResponse {
  status?: string;
  autoApproved?: boolean;
  purchaseOrderId?: string;
  totalMinor?: number;
  steps?: number;
}

async function nextApprover(client: ApiClient, requisitionId: string) {
  try {
    const status = (await client.get(`/requisitions/${requisitionId}/status`)) as { pendingApproval?: unknown };
    return status.pendingApproval ?? null;
  } catch {
    return null;
  }
}

async function describeSubmitted(client: ApiClient, requisitionId: string, body: SubmitResponse, replayed: boolean) {
  const base = { requisition_id: requisitionId, replayed, total_minor: body.totalMinor };
  if (body.status === "ORDERED" && body.autoApproved) {
    return {
      ...base,
      outcome: "AUTO_APPROVED_AND_ORDERED",
      purchase_order_id: body.purchaseOrderId,
      message: `Approved automatically within this token's limits, with no human step. Purchase order ${body.purchaseOrderId} now exists. Next: goods receipt, then the supplier invoice.`,
    };
  }
  if (body.status === "SUBMITTED") {
    const approver = (await nextApprover(client, requisitionId)) as { approverRole?: string } | null;
    return {
      ...base,
      outcome: "WAITING_FOR_HUMAN_APPROVAL",
      approval_steps: body.steps,
      next_approver: approver,
      message: `Not approved yet and no purchase order exists. It was routed to human approval (${body.steps ?? "?"} step(s))${approver?.approverRole ? `; next approver role: ${approver.approverRole}` : ""}. This server cannot approve it. Tell the human, and check get_request_status later.`,
    };
  }
  return { ...base, outcome: "UNKNOWN", message: "The API accepted the submit but returned an unexpected status; check get_request_status.", response: body };
}

export function registerRequisitionTools(server: McpServer, client: ApiClient) {
  registerWrite(
    server,
    "submit_requisition",
    "Submit a DRAFT requisition. Exactly one of three things happens and the result says which: " +
      "(1) AUTO_APPROVED_AND_ORDERED: the total is inside this token's auto-approve limits and the budget allows it, so it is approved and a purchase order is created at once; " +
      "(2) WAITING_FOR_HUMAN_APPROVAL: it is routed to the human approvers, nothing is ordered yet; " +
      "(3) REJECTED: the app refused it (for example a budget or validation problem), with the reason. " +
      "The limits and rules are enforced by the app, not here. Only submit after the human agreed to the draft. This tool never approves, rejects or cancels anything and cannot override a limit.",
    { requisition_id: uuid, request_id: requestId },
    async (a) => {
      try {
        const res = await client.post(`/requisitions/${a.requisition_id}/submit`, undefined, { idempotencyKey: idempotencyKey(a.request_id) });
        return ok(await describeSubmitted(client, a.requisition_id, res.body as SubmitResponse, res.replayed));
      } catch (error) {
        if (error instanceof ApiError && REJECTION_STATUSES.has(error.status)) {
          const rejected = { outcome: "REJECTED", requisition_id: a.requisition_id, reason: { code: error.code, message: error.message, details: error.details }, message: describeError(error, { write: true }) };
          return { isError: true, content: [{ type: "text" as const, text: json(rejected) }] };
        }
        return fail(describeError(error, { write: true }));
      }
    },
  );

  registerRead(
    server,
    "get_request_status",
    "One answer to \"what is blocking this request\" for a requisition id: its status, the approver role that must act and since when, the budget state, the linked purchase order, receipts and invoices with their match status, and a next_action (SUBMIT, WAIT_FOR_APPROVAL, PLACE_ORDER, RECEIVE_GOODS, WAIT_FOR_INVOICE, RESOLVE_INVOICE_EXCEPTION, DONE, REJECTED). Read-only. Sections your token may not read (purchase order, receipts, invoices) come back as \"not_permitted\"; the budget is only a budgetBlocked true/false, never figures. next_action is still correct.",
    { requisition_id: uuid },
    async (a) => {
      const status = (await client.get(`/requisitions/${a.requisition_id}/status`)) as { nextAction?: string };
      return ok({ ...status, next_action: status.nextAction, next_action_hint: NEXT_ACTION_HINT[status.nextAction ?? ""] });
    },
  );
}

