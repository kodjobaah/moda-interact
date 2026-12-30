import {
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useRouteLoaderData,
} from "react-router";
import "./tailwind.css";
import { recoveryScrollKey } from "./routes/app/recoveries/recovery-list-state";

export default function App() {
  const appData = /** @type {{ documentLanguage?: string } | undefined} */ (
    useRouteLoaderData("routes/app/route")
  );

  return (
    <html lang={appData?.documentLanguage ?? "en"}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <link rel="preconnect" href="https://cdn.shopify.com/" />
        <link rel="icon" href="/favicon.ico" />
        <link
          rel="stylesheet"
          href="https://cdn.shopify.com/static/fonts/inter/v4/styles.css"
        />
        <Meta />
        <Links />
      </head>
      <body>
        <Outlet />
        <ScrollRestoration getKey={recoveryScrollKey} />
        <Scripts />
      </body>
    </html>
  );
}
