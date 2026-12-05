<p align="center">
  <img width=50 src="./assets/logo.svg" alt="HTTP Workbench"><br>
  HTTP testing platform for security researchers<br><br>
  <img src="https://img.shields.io/github/license/bebiksior/httpworkbench?style=flat">
  <img src="https://img.shields.io/github/stars/bebiksior/httpworkbench?style=flat">
  <img src="https://img.shields.io/github/v/release/bebiksior/httpworkbench?style=flat">
</p>

---

HTTP Workbench is a platform for testing HTTP requests and temporarily hosting your PoC pages.

You can use HTTP Workbench by either self-hosting it on your own server or using the hosted version at [httpworkbench.com](https://httpworkbench.com/).

There's a guest mode so you don't even need to create an account to get started. The main goal is to keep this tool very simple and quick to use.

<p align="center">
  <img src="./assets/demo-home.png" alt="HTTP Workbench Home Page" height=650>
</p>

## Features

- HTTP, DNS, and SMTP interaction logging on dedicated instance hostnames
- Custom raw HTTP responses with tab autocompletion and a PoC Builder
- Temporary catch-all mailboxes for receiving and sending test emails
- Phone numbers and incoming SMS via your own Textverified account
- REST API and MCP server for scripting and AI clients

### Tab autocompletion

<img src="./assets/demo-autocomplete.gif" alt="TAB Autocomplete Demo">

### Proof of Concept Builder

<img src="./assets/demo-pocbuilder.gif" alt="POC Builder Demo">

## Self-Hosting

Run the interactive setup wizard to configure your domain, authentication, Cloudflare token, and DNS records:

```bash
git clone https://github.com/bebiksior/httpworkbench.git
cd httpworkbench
./scripts/setup.sh
```

See the [Self-Hosting Guide](docs/self-hosting.md) for prerequisites, delegated DNS and separate instances domains, domain aliases, SMTP and mailboxes, phones encryption keys, and database backups.

## API & MCP

Create a scoped API key under **Settings → API Keys**. The OpenAPI spec is served at `/api/openapi.json` and the MCP endpoint at `/mcp`.

See the [API & MCP Reference](docs/api.md) for scopes, curl examples, and MCP client configuration.

## Your Data

HTTP Workbench stores just the basics in a local SQLite database: your Google ID (not the email) or username and password hash for login, when you created your account, your PoC pages, mailboxes, webhooks, API keys, encrypted phone provider credentials if you add any, and the HTTP/DNS/SMTP interaction logs (including IPs, headers, DNS questions, and request details). This is all needed for the app to work properly.

Full transparency: I never tried to access any data of users on the hosted instance, though it technically is possible. I'm happy to hear suggestions to make this more secure, and if you want to be 100% sure I can't access your data you can self-host it - that's why it's open-source.

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request or an Issue.

Thanks a lot to [Sim4n6](https://github.com/Sim4n6) for multiple feature ideas!

## License

MIT License - see [LICENSE](LICENSE) for details
