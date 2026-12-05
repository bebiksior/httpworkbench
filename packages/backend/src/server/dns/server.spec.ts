import { createConnection } from "node:net";
import dgram from "node:dgram";
import * as dnsPacket from "dns-packet";
import type { Packet } from "dns-packet";
import { describe, expect, spyOn, test } from "bun:test";
import type { DnsConfig } from "../../config";
import {
  createDnsServer,
  handleDnsRequest,
  type DnsServerDependencies,
} from "./server";

const createBaseDeps = () => ({
  hasActiveMailbox: async (id: string) => id === "mailbox",
  broadcastLog: () => {},
  createId: () => "log-id",
  now: () => 123,
});

const createTestDnsConfig = (): DnsConfig => ({
  dnsEnabled: true,
  instancesDomain: "instances.example.com",
  instancesAcmeChallengeDomain:
    "_acme-challenge.instances-wildcard.example.com",
  dnsPort: 0,
  dnsNameservers: ["ns1.example.com", "ns2.example.com"],
  publicIp: "203.0.113.10",
});

const createRuntimeDnsConfig = () => ({
  instancesDomain: "instances.example.com",
  instancesAcmeChallengeDomain:
    "_acme-challenge.instances-wildcard.example.com",
  dnsPort: 53,
  dnsNameservers: ["ns1.example.com", "ns2.example.com"],
  publicIp: "203.0.113.10",
});

const createDnsHeader = (params: {
  id: number;
  flags?: number;
  questions?: number;
  answers?: number;
}): Buffer => {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(params.id, 0);
  header.writeUInt16BE(params.flags ?? 0, 2);
  header.writeUInt16BE(params.questions ?? 0, 4);
  header.writeUInt16BE(params.answers ?? 0, 6);
  return header;
};

const sendUdpQuery = async (port: number, packet: Packet) => {
  const socket = dgram.createSocket("udp4");

  try {
    const payload = dnsPacket.encode(packet);
    const response = await new Promise<Buffer>((resolve, reject) => {
      socket.once("message", (message) => resolve(message));
      socket.once("error", reject);
      socket.send(payload, port, "127.0.0.1", (error) => {
        if (error !== undefined && error !== null) {
          reject(error);
        }
      });
    });

    return response;
  } finally {
    socket.close();
  }
};

const sendTcpQuery = async (port: number, packet: Packet) => {
  const payload = dnsPacket.streamEncode(packet);

  return await new Promise<Buffer>((resolve, reject) => {
    const socket = createConnection({ port, host: "127.0.0.1" });

    socket.once("error", reject);
    socket.once("connect", () => {
      socket.write(payload);
    });
    socket.once("data", (chunk) => {
      resolve(Buffer.from(chunk));
      socket.end();
    });
  });
};

const sendTcpQueries = async (port: number, packets: Packet[]) => {
  const payload = Buffer.concat(
    packets.map((packet) => dnsPacket.streamEncode(packet)),
  );

  return await new Promise<Buffer[]>((resolve, reject) => {
    const socket = createConnection({ port, host: "127.0.0.1" });
    const responses: Buffer[] = [];

    socket.once("error", reject);
    socket.once("connect", () => {
      socket.write(payload);
    });
    socket.on("data", (chunk) => {
      let pending = Buffer.from(chunk);

      while (pending.length >= 2) {
        const length = pending.readUInt16BE(0);
        if (pending.length < length + 2) {
          break;
        }

        responses.push(pending.subarray(0, length + 2));
        pending = pending.subarray(length + 2);
      }

      if (responses.length === packets.length) {
        socket.end();
        resolve(responses);
      }
    });
  });
};

const sendTcpQueryInChunks = async (
  port: number,
  packet: Packet,
  splitAt: number,
) => {
  const payload = dnsPacket.streamEncode(packet);
  if (splitAt <= 0 || splitAt >= payload.length) {
    throw new Error("Expected splitAt to divide the TCP DNS frame");
  }

  return await new Promise<Buffer>((resolve, reject) => {
    const socket = createConnection({ port, host: "127.0.0.1" });
    let settled = false;
    let secondChunkSent = false;

    const timeout = setTimeout(() => {
      if (settled) {
        return;
      }

      settled = true;
      socket.destroy();
      reject(new Error("Timed out waiting for fragmented TCP DNS response"));
    }, 1000);

    const settle = (callback: () => void) => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timeout);
      callback();
    };

    socket.once("error", (error) => {
      settle(() => {
        reject(error);
      });
    });

    socket.once("connect", () => {
      socket.write(payload.subarray(0, splitAt));

      setTimeout(() => {
        if (settled) {
          return;
        }

        secondChunkSent = true;
        socket.write(payload.subarray(splitAt));
      }, 20);
    });

    socket.once("data", (chunk) => {
      settle(() => {
        if (!secondChunkSent) {
          socket.destroy();
          reject(new Error("Received TCP DNS response before full frame"));
          return;
        }

        resolve(Buffer.from(chunk));
        socket.end();
      });
    });
  });
};

describe("createDnsServer", () => {
  test("creates a dns log for UDP queries to an existing instance", async () => {
    const logs: Array<{ instanceId: string; raw: string; address: string }> =
      [];
    const broadcasts: string[] = [];
    const server = await createDnsServer({
      config: createTestDnsConfig(),
      deps: {
        ...createBaseDeps(),
        hasActiveInstance: async (id) => id === "demo",
        addLog: async (log) => {
          logs.push(log);
          return log;
        },
        broadcastLog: (log) => {
          broadcasts.push(log.id);
        },
        createId: () => "log-1",
        now: () => 123,
      },
    });

    try {
      const response = await sendUdpQuery(server.udpPort, {
        type: "query",
        id: 1,
        questions: [
          {
            name: "foo.demo.instances.example.com",
            type: "A",
          },
        ],
      });

      const decoded = dnsPacket.decode(response);

      expect((decoded.flags ?? 0) & 0x000f).toBe(0);
      expect(decoded.answers).toEqual([
        {
          type: "A",
          name: "foo.demo.instances.example.com",
          ttl: 60,
          class: "IN",
          flush: false,
          data: "203.0.113.10",
        },
      ]);
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({
        instanceId: "demo",
        address: "127.0.0.1",
        addressVerified: false,
      });
      expect(logs[0]?.raw).toContain("QNAME: foo.demo.instances.example.com");
      expect(broadcasts).toEqual(["log-1"]);
    } finally {
      await server.stop();
    }
  });

  test("creates a dns log for TCP queries to an existing instance", async () => {
    const logs: string[] = [];
    const server = await createDnsServer({
      config: createTestDnsConfig(),
      deps: {
        ...createBaseDeps(),
        hasActiveInstance: async (id) => id === "demo",
        addLog: async (log) => {
          logs.push(log.raw);
          return log;
        },
      },
    });

    try {
      const response = await sendTcpQuery(server.tcpPort, {
        type: "query",
        id: 2,
        questions: [
          {
            name: "demo.instances.example.com",
            type: "AAAA",
          },
        ],
      });

      const decoded = dnsPacket.streamDecode(response);

      expect((decoded.flags ?? 0) & 0x000f).toBe(0);
      expect(logs).toHaveLength(1);
      expect(logs[0]).toContain("QTYPE: AAAA");
      expect(logs[0]).toContain("TRANSPORT: TCP");
    } finally {
      await server.stop();
    }
  });

  test("answers pipelined TCP queries whose combined size exceeds one frame limit", async () => {
    const server = await createDnsServer({
      config: createTestDnsConfig(),
      deps: {
        ...createBaseDeps(),
        hasActiveInstance: async (id) => id === "pipelined",
        addLog: async (log) => log,
      },
    });

    try {
      const packets = Array.from({ length: 120 }, (_, index) => ({
        type: "query" as const,
        id: 100 + index,
        questions: [
          {
            name: `q${index}.pipelined.instances.example.com`,
            type: "A" as const,
          },
        ],
      }));
      const payload = Buffer.concat(
        packets.map((packet) => dnsPacket.streamEncode(packet)),
      );
      expect(payload.length).toBeGreaterThan(4098);

      const responses = await new Promise<Buffer[]>((resolve, reject) => {
        const socket = createConnection({
          port: server.tcpPort,
          host: "127.0.0.1",
        });
        const decodedFrames: Buffer[] = [];
        let pending = Buffer.alloc(0);

        socket.once("error", reject);
        socket.once("connect", () => {
          socket.write(payload);
        });
        socket.on("data", (chunk) => {
          pending = Buffer.concat([pending, Buffer.from(chunk)]);
          while (pending.length >= 2) {
            const length = pending.readUInt16BE(0);
            if (pending.length < length + 2) {
              break;
            }
            decodedFrames.push(pending.subarray(0, length + 2));
            pending = pending.subarray(length + 2);
          }
          if (decodedFrames.length === packets.length) {
            socket.end();
            resolve(decodedFrames);
          }
        });
      });

      expect(responses).toHaveLength(packets.length);
      expect(dnsPacket.streamDecode(responses[0] ?? Buffer.alloc(0)).id).toBe(
        100,
      );
      expect(
        dnsPacket.streamDecode(responses.at(-1) ?? Buffer.alloc(0)).id,
      ).toBe(219);
    } finally {
      await server.stop();
    }
  });

  test("returns NXDOMAIN for unknown instances without creating a log", async () => {
    const logs: string[] = [];
    const server = await createDnsServer({
      config: createTestDnsConfig(),
      deps: {
        ...createBaseDeps(),
        hasActiveInstance: async () => false,
        addLog: async (log) => {
          logs.push(log.id);
          return log;
        },
      },
    });

    try {
      const response = await sendUdpQuery(server.udpPort, {
        type: "query",
        id: 3,
        questions: [
          {
            name: "missing.instances.example.com",
            type: "A",
          },
        ],
      });

      const decoded = dnsPacket.decode(response);

      expect((decoded.flags ?? 0) & 0x000f).toBe(3);
      expect(logs).toHaveLength(0);
    } finally {
      await server.stop();
    }
  });

  test("returns the delegated ACME challenge CNAME without creating a log", async () => {
    const logs: string[] = [];
    const server = await createDnsServer({
      config: createTestDnsConfig(),
      deps: {
        ...createBaseDeps(),
        hasActiveInstance: async () => true,
        addLog: async (log) => {
          logs.push(log.id);
          return log;
        },
      },
    });

    try {
      const response = await sendUdpQuery(server.udpPort, {
        type: "query",
        id: 31,
        questions: [
          {
            name: "_acme-challenge.instances.example.com",
            type: "TXT",
          },
        ],
      });

      const decoded = dnsPacket.decode(response);

      expect((decoded.flags ?? 0) & 0x000f).toBe(0);
      expect(decoded.answers).toEqual([
        {
          type: "CNAME",
          name: "_acme-challenge.instances.example.com",
          ttl: 60,
          class: "IN",
          flush: false,
          data: "_acme-challenge.instances-wildcard.example.com",
        },
      ]);
      expect(logs).toHaveLength(0);
    } finally {
      await server.stop();
    }
  });

  test("answers configured CNAMEs before treating the name as an instance", async () => {
    const logs: string[] = [];
    const server = await createDnsServer({
      config: {
        ...createTestDnsConfig(),
        instancesDnsCnames: new Map([
          ["s1._domainkey.instances.example.com", "dkim.smtp2go.net"],
        ]),
      },
      deps: {
        ...createBaseDeps(),
        hasActiveInstance: async () => true,
        addLog: async (log) => {
          logs.push(log.id);
          return log;
        },
      },
    });

    try {
      const response = await sendUdpQuery(server.udpPort, {
        type: "query",
        id: 32,
        questions: [
          { name: "S1._domainkey.instances.example.com", type: "TXT" },
        ],
      });

      expect(dnsPacket.decode(response).answers).toEqual([
        {
          type: "CNAME",
          name: "s1._domainkey.instances.example.com",
          ttl: 60,
          class: "IN",
          flush: false,
          data: "dkim.smtp2go.net",
        },
      ]);
      expect(logs).toHaveLength(0);
    } finally {
      await server.stop();
    }
  });

  test("returns REFUSED for out of zone queries", async () => {
    const server = await createDnsServer({
      config: createTestDnsConfig(),
      deps: {
        ...createBaseDeps(),
        hasActiveInstance: async () => true,
        addLog: async (log) => log,
      },
    });

    try {
      const response = await sendUdpQuery(server.udpPort, {
        type: "query",
        id: 4,
        questions: [
          {
            name: "demo.other.example.com",
            type: "A",
          },
        ],
      });

      const decoded = dnsPacket.decode(response);

      expect((decoded.flags ?? 0) & 0x000f).toBe(5);
    } finally {
      await server.stop();
    }
  });

  test("returns NS answers for the delegated zone apex", async () => {
    const server = await createDnsServer({
      config: createTestDnsConfig(),
      deps: {
        ...createBaseDeps(),
        hasActiveInstance: async () => false,
        addLog: async (log) => log,
      },
    });

    try {
      const response = await sendUdpQuery(server.udpPort, {
        type: "query",
        id: 5,
        questions: [
          {
            name: "instances.example.com",
            type: "NS",
          },
        ],
      });

      const decoded = dnsPacket.decode(response);

      expect(decoded.answers).toEqual([
        {
          type: "NS",
          name: "instances.example.com",
          ttl: 60,
          class: "IN",
          flush: false,
          data: "ns1.example.com",
        },
        {
          type: "NS",
          name: "instances.example.com",
          ttl: 60,
          class: "IN",
          flush: false,
          data: "ns2.example.com",
        },
      ]);
    } finally {
      await server.stop();
    }
  });

  test("handles multiple tcp queries over the same connection", async () => {
    const logs: string[] = [];
    const server = await createDnsServer({
      config: createTestDnsConfig(),
      deps: {
        ...createBaseDeps(),
        hasActiveInstance: async (id) => id === "demo",
        addLog: async (log) => {
          logs.push(log.raw);
          return log;
        },
      },
    });

    try {
      const responses = await sendTcpQueries(server.tcpPort, [
        {
          type: "query",
          id: 10,
          questions: [{ name: "demo.instances.example.com", type: "A" }],
        },
        {
          type: "query",
          id: 11,
          questions: [{ name: "demo.instances.example.com", type: "TXT" }],
        },
      ]);

      expect(responses).toHaveLength(2);
      const [firstResponse, secondResponse] = responses;

      expect(firstResponse).toBeDefined();
      expect(secondResponse).toBeDefined();

      if (firstResponse === undefined || secondResponse === undefined) {
        throw new Error("Expected two TCP DNS responses");
      }

      expect(dnsPacket.streamDecode(firstResponse).id).toBe(10);
      expect(dnsPacket.streamDecode(secondResponse).id).toBe(11);
      expect(logs).toHaveLength(2);
      expect(logs[1]).toContain("QTYPE: TXT");
    } finally {
      await server.stop();
    }
  });

  test("handles fragmented tcp queries without crashing", async () => {
    const logs: string[] = [];
    const server = await createDnsServer({
      config: createTestDnsConfig(),
      deps: {
        ...createBaseDeps(),
        hasActiveInstance: async (id) => id === "demo",
        addLog: async (log) => {
          logs.push(log.raw);
          return log;
        },
      },
    });

    try {
      const response = await sendTcpQueryInChunks(
        server.tcpPort,
        {
          type: "query",
          id: 12,
          questions: [{ name: "demo.instances.example.com", type: "A" }],
        },
        2,
      );

      expect(dnsPacket.streamDecode(response).id).toBe(12);
      expect(logs).toHaveLength(1);
      expect(logs[0]).toContain("TRANSPORT: TCP");
    } finally {
      await server.stop();
    }
  });

  test("stops answering pipelined tcp queries once the client disconnects", async () => {
    let lookups = 0;
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const server = await createDnsServer({
      config: createTestDnsConfig(),
      deps: {
        ...createBaseDeps(),
        hasActiveInstance: async (id) => {
          lookups += 1;
          await gate;
          return id === "demo";
        },
        addLog: async (log) => log,
      },
    });

    try {
      const payload = Buffer.concat(
        [20, 21, 22].map((id) =>
          dnsPacket.streamEncode({
            type: "query",
            id,
            questions: [{ name: "demo.instances.example.com", type: "A" }],
          }),
        ),
      );
      await new Promise<void>((resolve, reject) => {
        const socket = createConnection({
          port: server.tcpPort,
          host: "127.0.0.1",
        });
        socket.once("error", reject);
        socket.once("connect", () => {
          socket.write(payload, () => {
            socket.destroy();
            resolve();
          });
        });
      });
      await Bun.sleep(50);
      release();
      await Bun.sleep(50);

      expect(lookups).toBe(1);
    } finally {
      await server.stop();
    }
  });
});

describe("handleDnsRequest", () => {
  const deps: DnsServerDependencies = {
    ...createBaseDeps(),
    hasActiveInstance: async (id: string) => id === "demo",
    addLog: async (log) => log,
  };

  test("returns FORMERR when the packet has no questions", async () => {
    const response = await handleDnsRequest({
      payload: dnsPacket.encode({ type: "query", id: 21 }),
      transport: "udp",
      clientAddress: "127.0.0.1",
      config: createRuntimeDnsConfig(),
      deps,
    });

    expect(response).toBeDefined();

    if (response === undefined) {
      throw new Error("Expected a DNS response");
    }

    const decoded = dnsPacket.decode(response);
    expect((decoded.flags ?? 0) & 0x000f).toBe(1);
  });

  test("preserves the recursion desired flag in responses", async () => {
    const response = await handleDnsRequest({
      payload: dnsPacket.encode({
        type: "query",
        id: 22,
        flags: dnsPacket.RECURSION_DESIRED,
        questions: [{ name: "demo.instances.example.com", type: "A" }],
      }),
      transport: "udp",
      clientAddress: "127.0.0.1",
      config: createRuntimeDnsConfig(),
      deps,
    });

    expect(response).toBeDefined();

    if (response === undefined) {
      throw new Error("Expected a DNS response");
    }

    const decoded = dnsPacket.decode(response);
    expect((decoded.flags ?? 0) & dnsPacket.RECURSION_DESIRED).toBe(
      dnsPacket.RECURSION_DESIRED,
    );
  });

  test("returns an SOA answer for the delegated zone apex", async () => {
    const response = await handleDnsRequest({
      payload: dnsPacket.encode({
        type: "query",
        id: 23,
        questions: [{ name: "instances.example.com", type: "SOA" }],
      }),
      transport: "udp",
      clientAddress: "127.0.0.1",
      config: createRuntimeDnsConfig(),
      deps,
    });

    expect(response).toBeDefined();

    if (response === undefined) {
      throw new Error("Expected a DNS response");
    }

    const decoded = dnsPacket.decode(response);
    expect(decoded.answers).toEqual([
      {
        type: "SOA",
        name: "instances.example.com",
        ttl: 60,
        class: "IN",
        flush: false,
        data: {
          mname: "ns1.example.com",
          rname: "hostmaster.instances.example.com",
          serial: 1,
          refresh: 3600,
          retry: 600,
          expire: 86400,
          minimum: 60,
        },
      },
    ]);
  });

  test("answers and logs instances under an alias zone", async () => {
    const config = {
      ...createRuntimeDnsConfig(),
      instancesDomain: "hwbin.com",
      instancesDomainAliases: ["instances.example.com"],
    };
    const logs: Array<{ instanceId: string; raw: string }> = [];
    const query = async (name: string, type: "A" | "NS" | "TXT") => {
      const response = await handleDnsRequest({
        payload: dnsPacket.encode({
          type: "query",
          id: 41,
          questions: [{ name, type }],
        }),
        transport: "udp",
        clientAddress: "127.0.0.1",
        config,
        deps: {
          ...deps,
          hasActiveInstance: async (id) => id === "demo",
          addLog: async (log) => {
            logs.push(log);
            return log;
          },
        },
      });
      if (response === undefined) {
        throw new Error("Expected a DNS response");
      }
      return dnsPacket.decode(response);
    };

    expect((await query("x.demo.instances.example.com", "A")).answers).toEqual([
      {
        type: "A",
        name: "x.demo.instances.example.com",
        ttl: 60,
        class: "IN",
        flush: false,
        data: "203.0.113.10",
      },
    ]);
    expect(logs).toHaveLength(1);
    expect(logs[0]?.instanceId).toBe("demo");
    expect(logs[0]?.raw).toContain("ZONE: instances.example.com");

    expect((await query("instances.example.com", "NS")).answers).toMatchObject([
      { type: "NS", name: "instances.example.com", data: "ns1.example.com" },
      { type: "NS", name: "instances.example.com", data: "ns2.example.com" },
    ]);
    expect(
      (await query("_acme-challenge.instances.example.com", "TXT")).answers,
    ).toMatchObject([
      { type: "CNAME", data: "_acme-challenge.instances-wildcard.example.com" },
    ]);
    const outOfZone = await query("demo.unrelated.example.org", "A");
    expect((outOfZone.flags ?? 0) & 0x000f).toBe(5);
  });

  test("returns the delegated ACME challenge CNAME before instance parsing", async () => {
    const response = await handleDnsRequest({
      payload: dnsPacket.encode({
        type: "query",
        id: 25,
        questions: [
          { name: "_acme-challenge.instances.example.com", type: "CNAME" },
        ],
      }),
      transport: "udp",
      clientAddress: "127.0.0.1",
      config: createRuntimeDnsConfig(),
      deps: {
        ...deps,
        addLog: async (log) => {
          throw new Error(`Unexpected DNS log for ${log.instanceId}`);
        },
      },
    });

    expect(response).toBeDefined();

    if (response === undefined) {
      throw new Error("Expected a DNS response");
    }

    const decoded = dnsPacket.decode(response);
    expect(decoded.answers).toEqual([
      {
        type: "CNAME",
        name: "_acme-challenge.instances.example.com",
        ttl: 60,
        class: "IN",
        flush: false,
        data: "_acme-challenge.instances-wildcard.example.com",
      },
    ]);
  });

  test("returns undefined for dns packets that are too short to identify", async () => {
    const consoleError = spyOn(console, "error").mockImplementation(
      () => undefined,
    );

    const response = await handleDnsRequest({
      payload: new Uint8Array([1, 2, 3]),
      transport: "udp",
      clientAddress: "127.0.0.1",
      config: createRuntimeDnsConfig(),
      deps,
    });

    expect(response).toBeUndefined();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  test("returns FORMERR without logging for a malformed dns question name", async () => {
    const consoleError = spyOn(console, "error").mockImplementation(
      () => undefined,
    );
    const payload = Buffer.concat([
      createDnsHeader({
        id: 27,
        flags: dnsPacket.RECURSION_DESIRED,
        questions: 1,
      }),
      Buffer.from([63, 97]),
    ]);

    const response = await handleDnsRequest({
      payload,
      transport: "udp",
      clientAddress: "127.0.0.1",
      config: createRuntimeDnsConfig(),
      deps,
    });

    expect(response).toBeDefined();

    if (response === undefined) {
      throw new Error("Expected a DNS response");
    }

    const decoded = dnsPacket.decode(response);
    expect(decoded.id).toBe(27);
    expect((decoded.flags ?? 0) & 0x000f).toBe(1);
    expect((decoded.flags ?? 0) & dnsPacket.RECURSION_DESIRED).toBe(
      dnsPacket.RECURSION_DESIRED,
    );
    expect(decoded.questions).toEqual([]);
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  test("returns FORMERR without logging for a truncated dns question", async () => {
    const consoleError = spyOn(console, "error").mockImplementation(
      () => undefined,
    );
    const payload = Buffer.concat([
      createDnsHeader({ id: 28, questions: 1 }),
      Buffer.from([0]),
    ]);

    const response = await handleDnsRequest({
      payload,
      transport: "udp",
      clientAddress: "127.0.0.1",
      config: createRuntimeDnsConfig(),
      deps,
    });

    expect(response).toBeDefined();

    if (response === undefined) {
      throw new Error("Expected a DNS response");
    }

    const decoded = dnsPacket.decode(response);
    expect(decoded.id).toBe(28);
    expect((decoded.flags ?? 0) & 0x000f).toBe(1);
    expect(decoded.questions).toEqual([]);
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  test("returns FORMERR without logging for a malformed dns answer section", async () => {
    const consoleError = spyOn(console, "error").mockImplementation(
      () => undefined,
    );
    const payload = Buffer.concat([
      createDnsHeader({ id: 29, answers: 1 }),
      Buffer.from([0, 0, 99, 0, 1, 0, 0, 0, 60, 0]),
    ]);

    const response = await handleDnsRequest({
      payload,
      transport: "udp",
      clientAddress: "127.0.0.1",
      config: createRuntimeDnsConfig(),
      deps,
    });

    expect(response).toBeDefined();

    if (response === undefined) {
      throw new Error("Expected a DNS response");
    }

    const decoded = dnsPacket.decode(response);
    expect(decoded.id).toBe(29);
    expect((decoded.flags ?? 0) & 0x000f).toBe(1);
    expect(decoded.answers).toEqual([]);
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  test("answers mailbox hosts without creating a log", async () => {
    const logs: string[] = [];

    const response = await handleDnsRequest({
      payload: dnsPacket.encode({
        type: "query",
        id: 25,
        questions: [{ name: "mailbox.instances.example.com", type: "MX" }],
      }),
      transport: "udp",
      clientAddress: "127.0.0.1",
      config: createRuntimeDnsConfig(),
      deps: {
        ...deps,
        addLog: async (log) => {
          logs.push(log.id);
          return log;
        },
      },
    });

    const decoded = dnsPacket.decode(Buffer.from(response ?? []));
    expect((decoded.flags ?? 0) & 0x000f).toBe(0);
    expect(decoded.answers?.[0]?.type).toBe("MX");
    expect(logs).toHaveLength(0);
  });

  test("marks TCP source addresses as verified", async () => {
    let capturedAddressVerified: boolean | undefined;

    await handleDnsRequest({
      payload: dnsPacket.streamEncode({
        type: "query",
        id: 24,
        questions: [{ name: "demo.instances.example.com", type: "A" }],
      }),
      transport: "tcp",
      clientAddress: "127.0.0.1",
      config: createRuntimeDnsConfig(),
      deps: {
        ...deps,
        addLog: async (log) => {
          capturedAddressVerified = log.addressVerified;
          return log;
        },
      },
    });

    expect(capturedAddressVerified).toBe(true);
  });

  test("returns an answer even when dns log persistence fails", async () => {
    const response = await handleDnsRequest({
      payload: dnsPacket.encode({
        type: "query",
        id: 26,
        questions: [{ name: "demo.instances.example.com", type: "A" }],
      }),
      transport: "udp",
      clientAddress: "127.0.0.1",
      config: createRuntimeDnsConfig(),
      deps: {
        ...deps,
        addLog: async () => {
          throw new Error("disk full");
        },
      },
    });

    expect(response).toBeDefined();

    if (response === undefined) {
      throw new Error("Expected a DNS response");
    }

    const decoded = dnsPacket.decode(response);
    expect((decoded.flags ?? 0) & 0x000f).toBe(0);
    expect(decoded.answers).toEqual([
      {
        type: "A",
        name: "demo.instances.example.com",
        ttl: 60,
        class: "IN",
        flush: false,
        data: "203.0.113.10",
      },
    ]);
  });

  test("rate limits repeated dns logs per instance and client without dropping answers", async () => {
    const logs: string[] = [];
    let now = 1_000;

    let response: Buffer | undefined;
    for (let index = 0; index < 121; index += 1) {
      response = await handleDnsRequest({
        payload: dnsPacket.encode({
          type: "query",
          id: 30 + index,
          questions: [{ name: "rate.instances.example.com", type: "A" }],
        }),
        transport: "udp",
        clientAddress: "198.51.100.10",
        config: createRuntimeDnsConfig(),
        deps: {
          ...deps,
          now: () => now,
          hasActiveInstance: async (id: string) => id === "rate",
          addLog: async (log) => {
            logs.push(log.id);
            return log;
          },
          createId: () => `log-${logs.length + 1}`,
        },
      });
    }

    expect(logs).toHaveLength(120);
    expect(response).toBeDefined();

    if (response === undefined) {
      throw new Error("Expected a DNS response");
    }

    const decoded = dnsPacket.decode(response);
    expect((decoded.flags ?? 0) & 0x000f).toBe(0);
    expect(decoded.answers).toEqual([
      {
        type: "A",
        name: "rate.instances.example.com",
        ttl: 60,
        class: "IN",
        flush: false,
        data: "203.0.113.10",
      },
    ]);

    now += 60_001;

    await handleDnsRequest({
      payload: dnsPacket.encode({
        type: "query",
        id: 999,
        questions: [{ name: "rate.instances.example.com", type: "A" }],
      }),
      transport: "udp",
      clientAddress: "198.51.100.10",
      config: createRuntimeDnsConfig(),
      deps: {
        ...deps,
        now: () => now,
        hasActiveInstance: async (id: string) => id === "rate",
        addLog: async (log) => {
          logs.push(log.id);
          return log;
        },
        createId: () => `log-${logs.length + 1}`,
      },
    });

    expect(logs).toHaveLength(121);
  });
});
