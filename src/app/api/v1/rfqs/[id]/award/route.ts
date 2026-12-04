import { rfqAction } from "@/lib/api/rfq-routes";
import { awardRfq, parseAwardInput } from "@/lib/services/sourcing";

export const POST = rfqAction(async ({ id, actor, body }) => {
  const { quoteId, costCenterId } = parseAwardInput(await body());
  return awardRfq(id, quoteId, actor.id, costCenterId);
}, 201, true);
