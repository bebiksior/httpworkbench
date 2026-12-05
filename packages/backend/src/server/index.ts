import { Elysia } from "elysia";
import { INSTANCE_RAW_LIMIT_BYTES } from "shared";
import {
  addLogWithOutcome,
  flushPendingLogs,
  flushPendingWebhookNotifications,
  hasActiveInstance,
  hasActiveMailbox,
  queueLog,
} from "../storage";
import { dnsConfig, mailSendingConfig, smtpConfig } from "../config";
import {
  apiKeysRoutes,
  guestInstancesRoutes,
  instanceLogStreamRoutes,
  instanceLogsRoutes,
  instancesRoutes,
  mailboxesRoutes,
  oauthRoutes,
  phonesRoutes,
  userRoutes,
  webhooksRoutes,
} from "./api";
import { closeMcpHandler, handleMcpRequest } from "./mcp";
import {
  instanceMaintenanceIntervalMs,
  runInstanceMaintenance,
} from "./instances/maintenance";
import { openApiPlugin } from "./api/openapi";
import { createInstancesServer } from "./http/server";
import { broadcastLog } from "./instances/logStream";
import { createDnsServer } from "./dns";
import { createSmtpServer } from "./smtp";
import { storeInboundMail } from "./mailboxes";
import { version } from "../version";

// JSON.stringify can expand one string character to a six-byte escape. Leave
// additional room for the request envelope and bounded companion fields.
const maxRequestBodySize = INSTANCE_RAW_LIMIT_BYTES * 6 + 1024 * 1024;

export const buildApiServer = (port: number) => {
  return new Elysia()
    .onError({ as: "global" }, ({ code, error, set }) => {
      if (code === "VALIDATION") {
        set.status = 400;
        const where = (error as { type?: string }).type ?? "body";
        return { error: `Invalid ${where}` };
      }
      if (code === "PARSE") {
        set.status = 400;
        return { error: "Invalid JSON" };
      }
      if (code === "NOT_FOUND") {
        set.status = 404;
        return { error: "Not found" };
      }
      console.error(error);
      set.status = 500;
      return { error: "Internal server error" };
    })
    .onRequest(({ request }) => {
      if (new URL(request.url).pathname === "/mcp") {
        return handleMcpRequest(request);
      }
    })
    .use(openApiPlugin())
    .get("/api/health", () => ({ status: "ok" }), { detail: { hide: true } })
    .get("/api/version", () => ({ version }), { detail: { hide: true } })
    .use(oauthRoutes)
    .use(userRoutes)
    .use(instancesRoutes)
    .use(instanceLogsRoutes)
    .use(guestInstancesRoutes)
    .use(webhooksRoutes)
    .use(apiKeysRoutes)
    .use(mailboxesRoutes)
    .use(phonesRoutes)
    .use(instanceLogStreamRoutes)
    .listen({ port, maxRequestBodySize }, () => {
      console.log(`API server running on port ${port}`);
    });
};

export const initServer = async () => {
  const apiServer = buildApiServer(parseInt(Bun.env.API_PORT ?? "8081", 10));

  const instancesServer = createInstancesServer(
    parseInt(Bun.env.INSTANCES_PORT ?? "8082", 10),
  );
  const dnsServer = dnsConfig.dnsEnabled
    ? await createDnsServer({
        config: dnsConfig,
        deps: {
          hasActiveInstance: async (id) => hasActiveInstance(id),
          hasActiveMailbox: async (id) => hasActiveMailbox(id),
          addLog: queueLog,
          broadcastLog,
          createId: () => crypto.randomUUID(),
          now: () => Date.now(),
        },
      })
    : undefined;

  const smtpServer = smtpConfig.smtpEnabled
    ? await createSmtpServer({
        config: smtpConfig,
        deps: {
          findRecipient: async (id) =>
            hasActiveMailbox(id)
              ? "mailbox"
              : hasActiveInstance(id)
                ? "instance"
                : undefined,
          storeMailboxDelivery: storeInboundMail,
          addLog: addLogWithOutcome,
          broadcastLog,
          createId: () => crypto.randomUUID(),
          now: () => Date.now(),
        },
      })
    : undefined;

  if (smtpServer !== undefined && mailSendingConfig.enabled) {
    console.log(
      `Mail sending enabled via ${mailSendingConfig.relay?.name ?? "direct MX delivery"}`,
    );
  }

  const runCleanup = () => {
    try {
      runInstanceMaintenance(Date.now());
    } catch (error) {
      console.error("Failed to run instance maintenance", error);
    }
  };
  runCleanup();
  const cleanupInterval = setInterval(
    runCleanup,
    instanceMaintenanceIntervalMs,
  );

  const stopMaintenance = () => {
    clearInterval(cleanupInterval);
  };

  const drainBackgroundWork = async () => {
    flushPendingLogs();
    await closeMcpHandler();
    await flushPendingWebhookNotifications();
  };

  return {
    apiServer,
    instancesServer,
    dnsServer,
    smtpServer,
    stopMaintenance,
    drainBackgroundWork,
  };
};
