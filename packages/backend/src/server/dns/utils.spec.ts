import * as dnsPacket from "dns-packet";
import { describe, expect, test } from "bun:test";
import {
  buildDnsAcmeChallengeAnswers,
  buildDnsInstanceAnswers,
  buildDnsResponse,
  buildDnsZoneAnswers,
  DnsResponseCode,
} from "./utils";

describe("buildDnsZoneAnswers", () => {
  test("returns NS records for the delegated zone apex", () => {
    expect(
      buildDnsZoneAnswers(
        {
          name: "instances.example.com",
          type: "NS",
        },
        {
          instancesDomain: "instances.example.com",
          instancesAcmeChallengeDomain:
            "_acme-challenge.instances-wildcard.example.com",
          dnsPort: 53,
          dnsNameservers: ["ns1.example.com", "ns2.example.com"],
          publicIp: "203.0.113.10",
        },
      ).answers,
    ).toEqual([
      {
        type: "NS",
        name: "instances.example.com",
        ttl: 60,
        data: "ns1.example.com",
      },
      {
        type: "NS",
        name: "instances.example.com",
        ttl: 60,
        data: "ns2.example.com",
      },
    ]);
  });
});

describe("buildDnsZoneAnswers apex address", () => {
  test("points the zone apex at the server so it can redirect to the app", () => {
    expect(
      buildDnsZoneAnswers(
        { name: "hwbin.com", type: "A" },
        {
          instancesDomain: "hwbin.com",
          instancesAcmeChallengeDomain:
            "_acme-challenge.instances-wildcard.example.com",
          dnsPort: 53,
          dnsNameservers: ["ns1.example.com", "ns2.example.com"],
          publicIp: "203.0.113.10",
        },
      ).answers,
    ).toEqual([
      { type: "A", name: "hwbin.com", ttl: 60, data: "203.0.113.10" },
    ]);
  });
});

describe("buildDnsAcmeChallengeAnswers", () => {
  test("returns a CNAME answer for the delegated ACME challenge hostname", () => {
    expect(
      buildDnsAcmeChallengeAnswers(
        {
          name: "_acme-challenge.instances.example.com",
          type: "TXT",
        },
        {
          instancesDomain: "instances.example.com",
          instancesAcmeChallengeDomain:
            "_acme-challenge.instances-wildcard.example.com",
          dnsPort: 53,
          dnsNameservers: ["ns1.example.com", "ns2.example.com"],
          publicIp: "203.0.113.10",
        },
      ).answers,
    ).toEqual([
      {
        type: "CNAME",
        name: "_acme-challenge.instances.example.com",
        ttl: 60,
        data: "_acme-challenge.instances-wildcard.example.com",
      },
    ]);
  });
});

describe("buildDnsInstanceAnswers", () => {
  test("returns an A answer for a known instance hostname", () => {
    expect(
      buildDnsInstanceAnswers(
        {
          name: "demo.instances.example.com",
          type: "A",
        },
        {
          instancesDomain: "instances.example.com",
          instancesAcmeChallengeDomain:
            "_acme-challenge.instances-wildcard.example.com",
          dnsPort: 53,
          dnsNameservers: ["ns1.example.com", "ns2.example.com"],
          publicIp: "203.0.113.10",
        },
      ).answers,
    ).toEqual([
      {
        type: "A",
        name: "demo.instances.example.com",
        ttl: 60,
        data: "203.0.113.10",
      },
    ]);
  });

  test("returns a self-referential MX answer for a known instance hostname", () => {
    expect(
      buildDnsInstanceAnswers(
        {
          name: "demo.instances.example.com",
          type: "MX",
        },
        {
          instancesDomain: "instances.example.com",
          instancesAcmeChallengeDomain:
            "_acme-challenge.instances-wildcard.example.com",
          dnsPort: 53,
          dnsNameservers: ["ns1.example.com", "ns2.example.com"],
          publicIp: "203.0.113.10",
        },
      ).answers,
    ).toEqual([
      {
        type: "MX",
        name: "demo.instances.example.com",
        ttl: 60,
        data: {
          preference: 10,
          exchange: "demo.instances.example.com",
        },
      },
    ]);
  });
});

describe("buildDnsResponse", () => {
  test("encodes the authoritative response code", () => {
    const encoded = dnsPacket.encode(
      buildDnsResponse({
        request: {
          id: 7,
          questions: [
            {
              name: "demo.instances.example.com",
              type: "A",
            },
          ],
        },
        code: DnsResponseCode.NXDOMAIN,
      }),
    );

    const decoded = dnsPacket.decode(encoded);
    expect(decoded.type).toBe("response");
    expect((decoded.flags ?? 0) & dnsPacket.AUTHORITATIVE_ANSWER).toBeTruthy();
    expect((decoded.flags ?? 0) & 0x000f).toBe(DnsResponseCode.NXDOMAIN);
  });
});
