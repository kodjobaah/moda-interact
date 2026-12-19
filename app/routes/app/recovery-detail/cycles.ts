import {
  data,
  type LoaderFunctionArgs,
  type HeadersFunction,
} from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { requireRecoveryHistory } from "../recoveries/access.server";
import { readEarlierCheckoutCycles } from "../../../services/recoveries/checkout-cycles.server";
import { InvalidRecoveryDetailQuery } from "../../../services/recoveries/detail-cursor.server";
import { recordRecoveryFailure } from "../../../services/recoveries/recovery-observability.server";

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const { shopId } = await requireRecoveryHistory(request, context);
  const recoveryId = params.recoveryId ?? "";
  const query = new URL(request.url).searchParams;
  const headers = { "Cache-Control": "private, no-store" };
  try {
    if (query.getAll("cursor").length > 1 || query.has("window"))
      throw new InvalidRecoveryDetailQuery();
    const page = await readEarlierCheckoutCycles({
      shopId,
      recoveryId,
      cursor: query.get("cursor") ?? undefined,
    });
    return page
      ? data({ state: "ready" as const, page }, { headers })
      : data(
          { state: "unavailable" as const, page: null },
          { status: 404, headers },
        );
  } catch (error) {
    if (error instanceof InvalidRecoveryDetailQuery)
      return data(
        { state: "invalid" as const, page: null },
        { status: 400, headers },
      );
    recordRecoveryFailure(
      "read_checkout_cycles",
      shopId,
      error,
      false,
      recoveryId,
    );
    return data(
      { state: "error" as const, page: null },
      { status: 503, headers },
    );
  }
}

export const headers: HeadersFunction = (args) => boundary.headers(args);
