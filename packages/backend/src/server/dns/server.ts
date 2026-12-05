import { createServer, type Server as TcpServer, type Socket } from "node:net";
import dgram, { type RemoteInfo, type Socket as UdpSocket } from "node:dgram";
import type { Packet } from "dns-packet";
import type { Log } from "shared";
import { dnsConfig, type DnsConfig } from "../../config";
import { matchInstanceZone } from "../nameResolution";
import { createBoundedProtocolRateLimiter } from "../protocolRateLimit";
import { recordLog, type LogRecorder } from "../utils";
import {
  buildDnsAcmeChallengeAnswers,
  buildDnsCnameAnswers,
  buildDnsInstanceAnswers,
  buildDnsResponse,
  buildDnsZoneAnswers,
  decodeDnsQuery,
  DNS_RCODE,
  encodeTcpResponse,
  encodeUdpResponse,
  formatDnsLogSummary,
  normalizeDnsName,
  parseInstanceIdFromDnsName,
  type DnsQuestion,
  type DnsRuntimeConfig,
  type DnsTransport,
} from "./utils";

const dnsTcpIdleTimeoutMs = 10_000;
const maxDnsTcpMessageBytes = 4 * 1024;
const maxDnsTcpBackpressureBytes = maxDnsTcpMessageBytes + 2;
const maxDnsTcpBufferedBytes = 64 * 1024;
const dnsLogWindowMs = 60_000;
const maxDnsLogsPerWindow = 120;
const maxDnsLogRateLimitEntries = 10_000;

const dnsLogRateLimit = createBoundedProtocolRateLimiter({
  maxRequests: maxDnsLogsPerWindow,
  windowMs: dnsLogWindowMs,
  maxEntries: maxDnsLogRateLimitEntries,
});

export type DnsServerDependencies = {
  hasActiveInstance: (id: string) => Promise<boolean>;
  hasActiveMailbox: (id: string) => Promise<boolean>;
  createId: () => string;
  now: () => number;
} & LogRecorder;

type DnsRequestParams = {
  payload: Uint8Array;
  transport: DnsTransport;
  clientAddress: string;
  config: DnsRuntimeConfig;
  deps: DnsServerDependencies;
};

type RunningDnsServer = {
  udpPort: number;
  tcpPort: number;
  stop: () => Promise<void>;
};

const toRuntimeDnsConfig = (config: DnsConfig): DnsRuntimeConfig => {
  if (!config.dnsEnabled) {
    throw new Error("DNS is not enabled");
  }

  if (config.instancesDomain === "") {
    throw new Error("Instances domain is not configured");
  }

  if (config.dnsPort === undefined) {
    throw new Error("DNS port is not configured");
  }

  if (config.instancesAcmeChallengeDomain === "") {
    throw new Error("DNS ACME challenge domain is not configured");
  }

  if (
    config.dnsNameservers === undefined ||
    config.dnsNameservers.length === 0
  ) {
    throw new Error("DNS nameservers are not configured");
  }

  if (config.publicIp === undefined || config.publicIp === "") {
    throw new Error("DNS public IP is not configured");
  }

  return {
    instancesDomain: config.instancesDomain,
    instancesDomainAliases: config.instancesDomainAliases,
    instancesAcmeChallengeDomain: config.instancesAcmeChallengeDomain,
    cnames: config.instancesDnsCnames,
    dnsPort: config.dnsPort,
    dnsNameservers: config.dnsNameservers,
    publicIp: config.publicIp,
  };
};

const getFirstQuestion = (request: {
  questions?: DnsQuestion[];
}): DnsQuestion | undefined => {
  return request.questions?.[0];
};

const shouldPersistDnsLog = (params: {
  instanceId: string;
  clientAddress: string;
  now: number;
}): boolean => {
  const key = `${params.instanceId}:${params.clientAddress}`;
  return dnsLogRateLimit.check(key, params.now);
};

const encodeDnsResponse = (
  transport: DnsTransport,
  response: Packet,
): Buffer => {
  return transport === "udp"
    ? encodeUdpResponse(response)
    : encodeTcpResponse(response);
};

const instanceZones = (config: DnsRuntimeConfig): string[] => [
  config.instancesDomain,
  ...(config.instancesDomainAliases ?? []),
];

const matchesInstancesAcmeChallenge = (
  question: DnsQuestion,
  config: DnsRuntimeConfig,
): boolean => {
  const name = normalizeDnsName(question.name);
  return instanceZones(config).some(
    (zone) => name === `_acme-challenge.${normalizeDnsName(zone)}`,
  );
};

export const handleDnsRequest = async ({
  payload,
  transport,
  clientAddress,
  config,
  deps,
}: DnsRequestParams): Promise<Buffer | undefined> => {
  const decoded = decodeDnsQuery(payload, transport);
  if (!decoded.ok) {
    return decoded.response === undefined
      ? undefined
      : encodeDnsResponse(transport, decoded.response);
  }

  try {
    const { request } = decoded;
    const question = getFirstQuestion(request);

    if (question === undefined) {
      const response = buildDnsResponse({
        request,
        code: DNS_RCODE.FORMERR,
      });

      return encodeDnsResponse(transport, response);
    }

    if (matchesInstancesAcmeChallenge(question, config)) {
      const response = buildDnsResponse({
        request,
        code: DNS_RCODE.NOERROR,
        answers: buildDnsAcmeChallengeAnswers(question, config).answers,
      });

      return encodeDnsResponse(transport, response);
    }

    const cnameTarget = config.cnames?.get(normalizeDnsName(question.name));
    if (cnameTarget !== undefined) {
      const response = buildDnsResponse({
        request,
        code: DNS_RCODE.NOERROR,
        answers: buildDnsCnameAnswers(question, cnameTarget).answers,
      });

      return encodeDnsResponse(transport, response);
    }

    const zone = matchInstanceZone(question.name, instanceZones(config));
    const resolution =
      zone === undefined
        ? ({ kind: "out_of_zone" } as const)
        : parseInstanceIdFromDnsName(question.name, zone);
    switch (resolution.kind) {
      case "zone": {
        const response = buildDnsResponse({
          request,
          code: DNS_RCODE.NOERROR,
          answers: buildDnsZoneAnswers(question, {
            ...config,
            instancesDomain: zone ?? config.instancesDomain,
          }).answers,
        });

        return encodeDnsResponse(transport, response);
      }
      case "out_of_zone": {
        const response = buildDnsResponse({
          request,
          code: DNS_RCODE.REFUSED,
        });

        return encodeDnsResponse(transport, response);
      }
      case "missing_instance": {
        const response = buildDnsResponse({
          request,
          code: DNS_RCODE.FORMERR,
        });

        return encodeDnsResponse(transport, response);
      }
      case "instance": {
        const instanceExists = await deps.hasActiveInstance(
          resolution.instanceId,
        );
        const hostExists =
          instanceExists ||
          (await deps.hasActiveMailbox(resolution.instanceId));
        if (!hostExists) {
          const response = buildDnsResponse({
            request,
            code: DNS_RCODE.NXDOMAIN,
          });

          return encodeDnsResponse(transport, response);
        }

        const response = buildDnsResponse({
          request,
          code: DNS_RCODE.NOERROR,
          answers: buildDnsInstanceAnswers(question, config).answers,
        });

        if (!instanceExists) {
          return encodeDnsResponse(transport, response);
        }

        const timestamp = deps.now();
        if (
          shouldPersistDnsLog({
            instanceId: resolution.instanceId,
            clientAddress,
            now: timestamp,
          })
        ) {
          const log = {
            id: deps.createId(),
            instanceId: resolution.instanceId,
            type: "dns",
            timestamp,
            address: clientAddress,
            addressVerified: transport === "tcp",
            raw: formatDnsLogSummary({
              question,
              transport,
              instancesDomain: zone ?? config.instancesDomain,
            }),
          } satisfies Log;

          try {
            await recordLog(deps, log);
          } catch (error) {
            console.error("Failed to persist DNS log", error);
          }
        }

        return encodeDnsResponse(transport, response);
      }
    }
  } catch (error) {
    console.error("Failed to handle DNS request", error);
    return undefined;
  }
};

const waitForListening = async (
  udpServer: UdpSocket,
  tcpServer: TcpServer,
  port: number,
) => {
  await Promise.all([
    new Promise<void>((resolve, reject) => {
      udpServer.once("listening", resolve);
      udpServer.once("error", reject);
      udpServer.bind(port, "0.0.0.0");
    }),
    new Promise<void>((resolve, reject) => {
      tcpServer.once("listening", resolve);
      tcpServer.once("error", reject);
      tcpServer.listen(port, "0.0.0.0");
    }),
  ]);
};

const closeServer = async (server: TcpServer | UdpSocket): Promise<void> => {
  await new Promise<void>((resolve, reject) => {
    server.close((error?: Error) => {
      if (error !== undefined) {
        reject(error);
        return;
      }
      resolve();
    });
  });
};

const getBoundPort = (server: TcpServer | UdpSocket): number => {
  const addressInfo = server.address();
  if (addressInfo === null || typeof addressInfo === "string") {
    throw new Error("Failed to determine bound DNS port");
  }

  return addressInfo.port;
};

const createTcpServer = (
  config: DnsRuntimeConfig,
  deps: DnsServerDependencies,
): TcpServer => {
  return createServer((socket: Socket) => {
    let pending = Buffer.alloc(0);
    let processing = false;
    let closed = false;

    const close = () => {
      closed = true;
      pending = Buffer.alloc(0);
      socket.destroy();
    };

    socket.setTimeout(dnsTcpIdleTimeoutMs);
    socket.on("timeout", close);
    socket.on("close", () => {
      closed = true;
    });

    const flush = async () => {
      if (processing) {
        return;
      }

      processing = true;

      try {
        while (!closed && pending.length >= 2) {
          const length = pending.readUInt16BE(0);
          if (length === 0 || length > maxDnsTcpMessageBytes) {
            close();
            return;
          }

          if (pending.length < length + 2) {
            break;
          }

          const message = pending.subarray(0, length + 2);
          pending = pending.subarray(length + 2);

          const response = await handleDnsRequest({
            payload: message,
            transport: "tcp",
            clientAddress: socket.remoteAddress ?? "",
            config,
            deps,
          });

          if (response !== undefined && !closed) {
            socket.write(response);
          }
        }
        if (!closed && pending.length < maxDnsTcpBackpressureBytes) {
          socket.resume();
        }
      } finally {
        processing = false;
      }
    };

    socket.on("data", (chunk: Buffer) => {
      if (closed) {
        return;
      }

      if (pending.length + chunk.length > maxDnsTcpBufferedBytes) {
        close();
        return;
      }

      pending = Buffer.concat([pending, chunk]);
      if (pending.length >= maxDnsTcpBackpressureBytes) {
        socket.pause();
      }
      flush().catch((error) => {
        console.error("Failed to process DNS TCP request", error);
        close();
      });
    });

    socket.on("error", (error) => {
      closed = true;
      console.error("DNS TCP socket error", error);
    });
  });
};

const createUdpServer = (
  config: DnsRuntimeConfig,
  deps: DnsServerDependencies,
): UdpSocket => {
  const udpServer = dgram.createSocket("udp4");

  udpServer.on("message", (message: Buffer, remote: RemoteInfo) => {
    const handleMessage = async () => {
      const response = await handleDnsRequest({
        payload: message,
        transport: "udp",
        clientAddress: remote.address,
        config,
        deps,
      });

      if (response === undefined) {
        return;
      }

      udpServer.send(response, remote.port, remote.address, (error) => {
        if (error !== undefined && error !== null) {
          console.error("Failed to send DNS UDP response", error);
        }
      });
    };
    handleMessage().catch((error) => {
      console.error("Failed to process DNS UDP request", error);
    });
  });

  udpServer.on("error", (error) => {
    console.error("DNS UDP socket error", error);
  });

  return udpServer;
};

export const createDnsServer = async ({
  config = dnsConfig,
  deps,
}: {
  config?: DnsConfig;
  deps: DnsServerDependencies;
}): Promise<RunningDnsServer> => {
  const runtimeConfig = toRuntimeDnsConfig(config);

  const udpServer = createUdpServer(runtimeConfig, deps);
  const tcpServer = createTcpServer(runtimeConfig, deps);

  await waitForListening(udpServer, tcpServer, runtimeConfig.dnsPort);

  const udpPort = getBoundPort(udpServer);
  const tcpPort = getBoundPort(tcpServer);

  console.log(
    `DNS server running on port ${udpPort} (UDP) and ${tcpPort} (TCP) for ${runtimeConfig.instancesDomain}`,
  );

  return {
    udpPort,
    tcpPort,
    stop: async () => {
      await Promise.all([closeServer(udpServer), closeServer(tcpServer)]);
    },
  };
};
