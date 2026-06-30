/**
 * Monitoring boundary for Sentry, OpenTelemetry, and Statsig.
 *
 * The desktop prototype initializes only safe client-side hooks here; real DSN,
 * collector, and experiment keys should be supplied by the host environment.
 */

import { trace } from "@opentelemetry/api";
import * as Sentry from "@sentry/react";

/** Initializes optional observability SDKs without blocking renderer startup. */
export function initializeTelemetry() {
  Sentry.init({
    enabled: Boolean(import.meta.env.VITE_SENTRY_DSN),
    dsn: import.meta.env.VITE_SENTRY_DSN,
    tracesSampleRate: 0.1,
  });

  trace.getTracer("agnes-video-studio").startSpan("renderer_boot").end();

  void import("@statsig/js-client").catch(() => {
    // Statsig is optional until an environment-specific client key is provided.
  });
}
