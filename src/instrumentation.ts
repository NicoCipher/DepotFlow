import type { Instrumentation } from "next";
import { serverMonitoringDsn } from "./lib/monitoring/environment.ts";

export const onRequestError: Instrumentation.onRequestError = async (error, _request, context) => {
  // Keep the Node SDK out of the Edge bundle. Next can fold this literal check.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (!serverMonitoringDsn(process.env)) return;
    // Do not pass the request object, headers, URL or routePath to the SDK.
    try {
      const { captureServerError } = await import("./lib/monitoring/server.ts");
      await captureServerError(error, context.routeType);
    } catch {
      // Never replace the original error with a telemetry failure.
    }
  }
};
