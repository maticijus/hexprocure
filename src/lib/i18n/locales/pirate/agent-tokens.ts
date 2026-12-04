import type { Messages } from "../../index";

export const agentTokens: Messages = {
  "agent_tokens.title": "Agent tokens",
  "agent_tokens.create_title": "Create an agent token",
  "agent_tokens.name": "Token name",
  "agent_tokens.label": "Agent name shown in the audit trail (the ship's log)",
  "agent_tokens.scopes": "Scopes (the agent can never do more than its owner's role allows, not even a clever parrot)",
  "agent_tokens.limits": "Auto-approve limits (leave blank so every order goes through normal approval)",
  "agent_tokens.per_order": "Per order",
  "agent_tokens.per_day": "Per 24 hours, all orders together",
  "agent_tokens.currency": "Currency",
  "agent_tokens.submit": "Create token",
  "agent_tokens.shown_once": "Copy this token now. It be shown once, then it sinks t' the deep.",
  "agent_tokens.col_agent": "Agent",
  "agent_tokens.col_scopes": "Scopes",
  "agent_tokens.col_auto_approve": "Auto-approve",
  "agent_tokens.off": "Off",
  "agent_tokens.limits_line": "{perOrder} per order, {perDay} per day",
  "agent_tokens.revoked": "Revoked, overboard",
  "agent_tokens.active": "Under sail",
};
