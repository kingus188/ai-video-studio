/**
 * Browser entrypoint for the Agnes Vite renderer.
 *
 * React Router, TanStack Query, react-intl, and telemetry providers are wired
 * here so feature screens can stay focused on product behavior.
 */

import { QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import ReactDOM from "react-dom/client";
import { IntlProvider } from "react-intl";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { App } from "@/App";
import { messages } from "@/platform/i18n";
import { queryClient } from "@/platform/query-client";
import { initializeTelemetry } from "@/platform/telemetry";
import "@/styles.css";

initializeTelemetry();

const router = createBrowserRouter([
  {
    path: "/",
    element: <App />,
  },
]);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <IntlProvider locale="zh-CN" messages={messages}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </IntlProvider>
  </React.StrictMode>,
);
