import { describe, expect, test } from "bun:test";
import { createServer } from "node:net";
import { sendSmtp, type SmtpClientOptions } from "../smtp/client";
import {
  SmtpConnectionError,
  SmtpTransientError,
  SmtpUnknownOutcomeError,
} from "../smtp/errors";
import { deliverMail, isPublicAddress, type DeliveryDeps } from "./delivery";

const config = {
  instancesDomain: "instances.example.com",
  localSmtpPort: 2525,
  heloName: "instances.example.com",
};

const createDeps = (overrides: Partial<DeliveryDeps> = {}) => {
  const attempts: SmtpClientOptions[] = [];
  const deps: DeliveryDeps = {
    send: async (options, envelope) => {
      attempts.push(options);
      return { accepted: envelope.to, rejected: [] };
    },
    resolveMx: async () => [
      { exchange: "mx2.target.com", priority: 20 },
      { exchange: "mx1.target.com", priority: 10 },
    ],
    resolveAddresses: async (host) =>
      host === "mx1.target.com"
        ? ["10.0.0.5", "93.184.216.34"]
        : ["93.184.216.35"],
    ...overrides,
  };
  return { attempts, deps };
};

const envelope = (to: string[]) => ({
  from: "a@b.instances.example.com",
  to,
  data: "x",
});

describe("isPublicAddress", () => {
  test("rejects private, loopback and mapped addresses", () => {
    expect(isPublicAddress("93.184.216.34")).toBe(true);
    expect(isPublicAddress("2606:4700::1")).toBe(true);
    expect(isPublicAddress("2001:4860::8888")).toBe(true);
    for (const address of [
      "127.0.0.1",
      "10.1.1.1",
      "192.168.0.1",
      "169.254.169.254",
      "::1",
      "fd00::1",
      "::ffff:127.0.0.1",
      "::127.0.0.1",
      "64:ff9b::a00:1",
      "2002:a00:1::1",
      "192.0.2.1",
      "198.51.100.7",
      "203.0.113.9",
      "100::1",
      "2001::1",
      "2001:db8::1",
      "fec0::1",
      "not-an-ip",
    ]) {
      expect(isPublicAddress(address)).toBe(false);
    }
  });
});

describe("deliverMail", () => {
  test("delivers local recipients through the built-in server", async () => {
    const { attempts, deps } = createDeps();
    const result = await deliverMail(
      config,
      envelope(["x@abc.instances.example.com"]),
      deps,
    );

    expect(result.accepted).toEqual(["x@abc.instances.example.com"]);
    expect(attempts).toMatchObject([
      { host: "127.0.0.1", port: 2525, tls: "none" },
    ]);
  });

  test("delivers recipients under an alias zone locally", async () => {
    const { attempts, deps } = createDeps();
    await deliverMail(
      {
        ...config,
        instancesDomain: "hwbin.com",
        instancesDomainAliases: ["instances.example.com"],
      },
      envelope(["x@abc.instances.example.com"]),
      deps,
    );

    expect(attempts).toMatchObject([{ host: "127.0.0.1", port: 2525 }]);
  });

  test("uses the preferred MX host and skips private addresses", async () => {
    const { attempts, deps } = createDeps();
    await deliverMail(config, envelope(["victim@target.com"]), deps);

    expect(attempts).toMatchObject([
      {
        host: "mx1.target.com",
        address: "93.184.216.34",
        port: 25,
        tls: "opportunistic",
      },
    ]);
  });

  test("falls back to the next MX host on connection errors", async () => {
    const { attempts, deps } = createDeps();
    deps.send = async (options, mail) => {
      attempts.push(options);
      if (options.host === "mx1.target.com") {
        throw new SmtpConnectionError("refused");
      }
      return { accepted: mail.to, rejected: [] };
    };

    const result = await deliverMail(
      config,
      envelope(["victim@target.com"]),
      deps,
    );

    expect(attempts.map(({ host }) => host)).toEqual([
      "mx1.target.com",
      "mx2.target.com",
    ]);
    expect(result.accepted).toEqual(["victim@target.com"]);
  });

  test("does not try the next MX host once the message may have been queued", async () => {
    const server = createServer((socket) => {
      let inData = false;
      socket.write("220 drop.test\r\n");
      socket.on("data", (chunk) => {
        const text = chunk.toString();
        if (inData) {
          if (text.endsWith("\r\n.\r\n")) {
            socket.destroy();
          }
        } else if (text.startsWith("RCPT TO:<gone@target.com>")) {
          socket.write("550 5.1.1 No such user\r\n");
        } else if (text.startsWith("DATA")) {
          inData = true;
          socket.write("354 Go ahead\r\n");
        } else {
          socket.write("250 OK\r\n");
        }
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    const port =
      typeof address === "object" && address !== null ? address.port : 0;
    const { attempts, deps } = createDeps();
    const errors: unknown[] = [];
    deps.send = async (options, mail) => {
      attempts.push(options);
      return sendSmtp({ ...options, address: "127.0.0.1", port }, mail).catch(
        (error: unknown) => {
          errors.push(error);
          throw error;
        },
      );
    };

    try {
      const result = await deliverMail(
        config,
        envelope(["victim@target.com", "gone@target.com"]),
        deps,
      );

      expect(attempts.map(({ host }) => host)).toEqual(["mx1.target.com"]);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toBeInstanceOf(SmtpUnknownOutcomeError);
      expect(result).toEqual({
        accepted: [],
        rejected: [
          { address: "gone@target.com", error: "550 5.1.1 No such user" },
          {
            address: "victim@target.com",
            error:
              "mx1.target.com: Connection closed after the message was sent; it may still be delivered",
          },
        ],
      });
    } finally {
      server.close();
    }
  });

  test("keeps relay rejections from before the data when the outcome is unknown", async () => {
    const { deps } = createDeps();
    deps.send = async () => {
      throw new SmtpUnknownOutcomeError(
        "Connection closed after the message was sent; it may still be delivered",
        [{ address: "gone@target.com", error: "550 No such user" }],
        ["victim@target.com"],
      );
    };

    const result = await deliverMail(
      {
        ...config,
        relay: {
          name: "Relay",
          host: "relay.example.com",
          port: 587,
          secure: false,
        },
      },
      envelope(["victim@target.com", "gone@target.com"]),
      deps,
    );

    expect(result).toEqual({
      accepted: [],
      rejected: [
        { address: "gone@target.com", error: "Relay: 550 No such user" },
        {
          address: "victim@target.com",
          error:
            "Relay: Connection closed after the message was sent; it may still be delivered",
        },
      ],
    });
  });

  test("rejects domains whose mail servers are all private", async () => {
    const { attempts, deps } = createDeps({
      resolveMx: async () => [{ exchange: "internal.target.com", priority: 1 }],
      resolveAddresses: async () => ["127.0.0.1"],
    });

    const result = await deliverMail(
      config,
      envelope(["victim@target.com"]),
      deps,
    );

    expect(attempts).toHaveLength(0);
    expect(result.rejected).toEqual([
      {
        address: "victim@target.com",
        error: "internal.target.com has no public address",
      },
    ]);
  });

  test("sends external recipients through the relay when configured", async () => {
    const { attempts, deps } = createDeps();
    await deliverMail(
      {
        ...config,
        relay: {
          name: "Relay",
          host: "smtp.relay.com",
          port: 587,
          secure: false,
          auth: { user: "u", pass: "p" },
        },
      },
      envelope(["a@one.com", "b@two.com"]),
      deps,
    );

    expect(attempts).toMatchObject([
      {
        host: "smtp.relay.com",
        port: 587,
        tls: "starttls",
        verifyCertificate: true,
      },
    ]);
  });

  test("names the relay in rejections", async () => {
    const { deps } = createDeps({
      send: async (_options, mail) => ({
        accepted: [],
        rejected: mail.to.map((address) => ({
          address,
          error: "550 sender not verified",
        })),
      }),
    });

    const result = await deliverMail(
      {
        ...config,
        relay: {
          name: "SMTP2GO",
          host: "mail.smtp2go.com",
          port: 2525,
          secure: false,
        },
      },
      envelope(["a@one.com"]),
      deps,
    );

    expect(result.rejected).toEqual([
      { address: "a@one.com", error: "SMTP2GO: 550 sender not verified" },
    ]);
  });

  test("tries every public address of an MX host before the next host", async () => {
    const { attempts, deps } = createDeps({
      resolveAddresses: async (host) =>
        host === "mx1.target.com"
          ? ["93.184.216.34", "10.0.0.5", "2606:4700::1"]
          : ["93.184.216.35"],
    });
    deps.send = async (options, mail) => {
      attempts.push(options);
      if (options.address !== "93.184.216.35") {
        throw new SmtpConnectionError("refused");
      }
      return { accepted: mail.to, rejected: [] };
    };

    const result = await deliverMail(
      config,
      envelope(["victim@target.com"]),
      deps,
    );

    expect(attempts.map(({ host, address }) => [host, address])).toEqual([
      ["mx1.target.com", "93.184.216.34"],
      ["mx1.target.com", "2606:4700::1"],
      ["mx2.target.com", "93.184.216.35"],
    ]);
    expect(result.accepted).toEqual(["victim@target.com"]);
  });

  test("caps the addresses tried for one MX host", async () => {
    const { attempts, deps } = createDeps({
      resolveMx: async () => [{ exchange: "mx.target.com", priority: 1 }],
      resolveAddresses: async () =>
        Array.from({ length: 10 }, (_, index) => `93.184.216.${index + 1}`),
    });
    deps.send = async (options) => {
      attempts.push(options);
      throw new SmtpConnectionError("refused");
    };

    const result = await deliverMail(
      config,
      envelope(["victim@target.com"]),
      deps,
    );

    expect(attempts).toHaveLength(3);
    expect(result.rejected).toEqual([
      { address: "victim@target.com", error: "mx.target.com: refused" },
    ]);
  });

  test("moves on to the next MX host after a transient SMTP rejection", async () => {
    const { attempts, deps } = createDeps();
    deps.send = async (options, mail) => {
      attempts.push(options);
      if (options.host === "mx1.target.com") {
        throw new SmtpTransientError("MAIL FROM failed: 421 Try later");
      }
      return { accepted: mail.to, rejected: [] };
    };

    const result = await deliverMail(
      config,
      envelope(["victim@target.com"]),
      deps,
    );

    expect(attempts.map(({ host }) => host)).toEqual([
      "mx1.target.com",
      "mx2.target.com",
    ]);
    expect(result.accepted).toEqual(["victim@target.com"]);
  });

  test("reports the last transient rejection when every host defers", async () => {
    const { attempts, deps } = createDeps();
    deps.send = async (options, mail) => {
      attempts.push(options);
      throw new SmtpTransientError("450 Greylisted", {
        accepted: [],
        rejected: mail.to.map((address) => ({
          address,
          error: "450 Greylisted",
        })),
      });
    };

    const result = await deliverMail(
      config,
      envelope(["victim@target.com"]),
      deps,
    );

    expect(attempts).toHaveLength(2);
    expect(result).toEqual({
      accepted: [],
      rejected: [
        {
          address: "victim@target.com",
          error: "mx2.target.com: 450 Greylisted",
        },
      ],
    });
  });

  test("does not try another host after a permanent rejection", async () => {
    const { attempts, deps } = createDeps();
    deps.send = async (options) => {
      attempts.push(options);
      throw new Error("MAIL FROM failed: 550 Go away");
    };

    const result = await deliverMail(
      config,
      envelope(["victim@target.com"]),
      deps,
    );

    expect(attempts).toHaveLength(1);
    expect(result.rejected).toEqual([
      { address: "victim@target.com", error: "MAIL FROM failed: 550 Go away" },
    ]);
  });

  test("keeps a transient relay rejection per recipient", async () => {
    const { deps } = createDeps({
      send: async (_options, mail) => {
        throw new SmtpTransientError("451 Try later", {
          accepted: [],
          rejected: mail.to.map((address) => ({
            address,
            error: "451 Try later",
          })),
        });
      },
    });

    const result = await deliverMail(
      {
        ...config,
        relay: {
          name: "Relay",
          host: "relay.example.com",
          port: 587,
          secure: false,
        },
      },
      envelope(["a@one.com"]),
      deps,
    );

    expect(result.rejected).toEqual([
      { address: "a@one.com", error: "Relay: 451 Try later" },
    ]);
  });

  const dnsError = (code: string) =>
    Object.assign(new Error(`queryMx ${code} target.com`), { code });

  test.each([
    ["ENOTFOUND", "Domain target.com not found"],
    [
      "ESERVFAIL",
      "Could not look up mail servers for target.com (ESERVFAIL), try again later",
    ],
    [
      "ETIMEOUT",
      "Could not look up mail servers for target.com (ETIMEOUT), try again later",
    ],
    [
      "ECONNREFUSED",
      "Could not look up mail servers for target.com (ECONNREFUSED), try again later",
    ],
  ])("reports a %s MX lookup failure", async (code, message) => {
    const { attempts, deps } = createDeps({
      resolveMx: async () => {
        throw dnsError(code);
      },
    });

    const result = await deliverMail(
      config,
      envelope(["victim@target.com"]),
      deps,
    );

    expect(attempts).toHaveLength(0);
    expect(result.rejected).toEqual([
      { address: "victim@target.com", error: message },
    ]);
  });

  test("falls back to the domain itself when it has no MX records", async () => {
    const { attempts, deps } = createDeps({
      resolveMx: async () => {
        throw dnsError("ENODATA");
      },
      resolveAddresses: async () => ["93.184.216.34"],
    });

    await deliverMail(config, envelope(["victim@target.com"]), deps);

    expect(attempts).toMatchObject([{ host: "target.com" }]);
  });

  test("retries only deferred recipients on the next MX host while preserving permanent rejections", async () => {
    const envelopes: { host: string; to: string[] }[] = [];
    const { deps } = createDeps({
      send: async (options, mail) => {
        envelopes.push({ host: options.host, to: mail.to });
        if (options.host === "mx1.target.com") {
          throw new SmtpTransientError("451 Queue full", {
            accepted: [],
            rejected: [
              { address: "gone@target.com", error: "550 5.1.1 No such user" },
            ],
            deferred: [
              { address: "ok@target.com", error: "451 4.3.0 Queue full" },
            ],
          });
        }
        return { accepted: mail.to, rejected: [] };
      },
    });

    const result = await deliverMail(
      config,
      envelope(["ok@target.com", "gone@target.com"]),
      deps,
    );

    expect(envelopes).toEqual([
      { host: "mx1.target.com", to: ["ok@target.com", "gone@target.com"] },
      { host: "mx2.target.com", to: ["ok@target.com"] },
    ]);
    expect(result).toEqual({
      accepted: ["ok@target.com"],
      rejected: [
        { address: "gone@target.com", error: "550 5.1.1 No such user" },
      ],
    });
  });

  test("reports temporary address lookup failures instead of claiming no public address", async () => {
    const { deps } = createDeps({
      resolveMx: async () => [{ exchange: "mx1.target.com", priority: 10 }],
      resolveAddresses: async () => {
        throw dnsError("ETIMEOUT");
      },
    });

    const result = await deliverMail(
      config,
      envelope(["victim@target.com"]),
      deps,
    );

    expect(result.rejected).toEqual([
      {
        address: "victim@target.com",
        error:
          "Could not look up addresses for mx1.target.com (ETIMEOUT), try again later",
      },
    ]);
  });
});
