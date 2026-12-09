import {
  useLoaderData,
  useNavigation,
  useRevalidator,
  useRouteError,
  type HeadersFunction,
} from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { loadRecoveryDetail } from "./loader.server";
import RecoveryDetail from "./RecoveryDetail";
export const loader = loadRecoveryDetail;
export default function RecoveryDetailRoute() {
  const data = useLoaderData<typeof loader>();
  const navigation = useNavigation(),
    revalidator = useRevalidator();
  return (
    <RecoveryDetail
      key={`${data.detail?.id ?? data.state}:${data.exportView ? "pdf" : "interactive"}`}
      data={data}
      busy={navigation.state !== "idle" || revalidator.state !== "idle"}
      onRefresh={() => revalidator.revalidate()}
    />
  );
}
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}
export const headers: HeadersFunction = (args) => {
  const headers = new Headers(boundary.headers(args));
  const cacheControl = args.loaderHeaders.get("Cache-Control");
  if (cacheControl) headers.set("Cache-Control", cacheControl);
  return headers;
};
