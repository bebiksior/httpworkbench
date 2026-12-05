# API & MCP

HTTP Workbench exposes a REST API and a Model Context Protocol (MCP) server for managing instances, mailboxes, phones, and interaction logs programmatically.

## Authentication

Create a scoped API key in the dashboard under **Settings → API Keys** and pass it as a Bearer token:

```bash
curl https://httpworkbench.com/api/instances \
  -H "Authorization: Bearer hwb_<id>_<secret>"
```

## Scopes

| Scope              | Grants                                                         |
| ------------------ | -------------------------------------------------------------- |
| `instances:read`   | List and read your instances                                   |
| `instances:write`  | Create, replace, rename, lock, publish, extend, and clear logs |
| `instances:delete` | Delete instances                                               |
| `logs:read`        | Read instance logs                                             |
| `logs:stream`      | Stream live logs over MCP and the WebSocket endpoint           |
| `mailboxes:read`   | List mailboxes and read their messages                         |
| `mailboxes:write`  | Create, update, lock, extend, and delete mailboxes/messages    |
| `mailboxes:send`   | Send email from a mailbox                                      |
| `phones:read`      | List phone numbers and read their SMS                          |
| `phones:write`     | Wake lines                                                     |

## REST API

The full OpenAPI specification is served at `/api/openapi.json`.

```bash
# Create an instance
curl -X POST https://httpworkbench.com/api/instances \
  -H "Authorization: Bearer hwb_<id>_<secret>" \
  -H "Content-Type: application/json" \
  -d '{"raw":"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n\r\nhello"}'

# Read its logs (paginate with nextCursor)
curl "https://httpworkbench.com/api/instances/<id>/logs?limit=50" \
  -H "Authorization: Bearer hwb_<id>_<secret>"
```

## MCP

Connect AI clients (Cursor, Claude, etc.) to the streamable HTTP MCP endpoint at `/mcp` using your API key. You can also copy a ready-to-use config from **Settings → MCP**.

```json
{
  "mcpServers": {
    "httpworkbench": {
      "type": "http",
      "url": "https://httpworkbench.com/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_HTTP_WORKBENCH_API_KEY"
      }
    }
  }
}
```
