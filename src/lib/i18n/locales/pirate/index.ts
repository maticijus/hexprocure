import { definePack } from "../../index";
import { admin } from "./admin";
import { agentTokens } from "./agent-tokens";
import { analytics } from "./analytics";
import { app } from "./app";
import { approvals } from "./approvals";
import { attachments } from "./attachments";
import { common } from "./common";
import { dashboard } from "./dashboard";
import { enums } from "./enums";
import { invoices } from "./invoices";
import { login } from "./login";
import { nav } from "./nav";
import { poDocument } from "./po-document";
import { purchaseOrders } from "./purchase-orders";
import { qbo } from "./qbo";
import { recurring } from "./recurring";
import { requisitions } from "./requisitions";
import { suppliers } from "./suppliers";

export const pirate = definePack("en-x-pirate", {
  ...admin,
  ...agentTokens,
  ...analytics,
  ...app,
  ...approvals,
  ...attachments,
  ...common,
  ...dashboard,
  ...enums,
  ...invoices,
  ...login,
  ...nav,
  ...poDocument,
  ...purchaseOrders,
  ...qbo,
  ...recurring,
  ...requisitions,
  ...suppliers,
});
