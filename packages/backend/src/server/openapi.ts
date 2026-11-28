import { openapi } from "@elysiajs/openapi";

const apiVersion = "1.0.0";

const resolveServerUrl = (): string => {
  const frontendUrl = Bun.env.FRONTEND_URL;
  if (frontendUrl !== undefined && frontendUrl !== "") {
    return frontendUrl.replace(/\/+$/, "");
  }
  return `http://localhost:${Bun.env.API_PORT ?? "8081"}`;
};

const description = [
  "Programmatic access to HTTP Workbench instances, their recorded HTTP/DNS/SMTP interaction logs, temporary mailboxes, and SMS phone numbers.",
  "",
  "## Authentication",
  "",
  "All endpoints require a bearer API key, created in the dashboard under Settings → API Keys:",
  "",
  "```",
  "Authorization: Bearer hwb_<id>_<secret>",
  "```",
  "",
  "## Scopes",
  "",
  "A request needing a scope the key does not hold is rejected with `403`.",
  "",
  "| Scope | Grants |",
  "| --- | --- |",
  "| `instances:read` | List and read your instances |",
  "| `instances:write` | Create, replace, rename, lock, publish, extend, clear logs |",
  "| `instances:delete` | Delete instances |",
  "| `logs:read` | Read instance logs |",
  "| `logs:stream` | Stream live logs |",
  "| `mailboxes:read` | List mailboxes and read their messages |",
  "| `mailboxes:write` | Create, update, extend and delete mailboxes and messages |",
  "| `mailboxes:send` | Send email from a mailbox |",
  "| `phones:read` | List phone numbers and read their SMS |",
  "| `phones:write` | Update phone notes and wake lines |",
  "",
  "A key created without a scope list gets every scope this server offers. Signing in to the dashboard with a key requires all of them, so a key made before mail sending was turned on needs to be recreated for that.",
  "",
  "A key only acts on instances, mailboxes and phones owned by its user; others return `404`.",
].join("\n");

export const openApiPlugin = () =>
  openapi({
    provider: "scalar",
    path: "/docs",
    specPath: "/api/openapi.json",
    documentation: {
      info: {
        title: "HTTP Workbench API",
        version: apiVersion,
        description,
      },
      servers: [
        { url: resolveServerUrl(), description: "Configured deployment" },
      ],
      tags: [
        {
          name: "Instances",
          description: "Create and manage hosted HTTP response instances.",
        },
        {
          name: "Logs",
          description:
            "Read and clear recorded HTTP/DNS/SMTP interaction logs.",
        },
        {
          name: "Mailboxes",
          description: "Temporary mailboxes that receive and send email.",
        },
        {
          name: "Phones",
          description:
            "Phone numbers from the user's SMS provider, configured in Settings.",
        },
      ],
      components: {
        securitySchemes: {
          ApiKeyAuth: {
            type: "http",
            scheme: "bearer",
            bearerFormat: "hwb_<id>_<secret>",
            description:
              "HTTP Workbench API key, sent as `Authorization: Bearer hwb_<id>_<secret>`.",
          },
        },
      },
      security: [{ ApiKeyAuth: [] }],
    },
  });
