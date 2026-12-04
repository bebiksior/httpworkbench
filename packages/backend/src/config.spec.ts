import { describe, expect, test } from "bun:test";
import {
  assertInstancesDomainLayout,
  parseInstancesDnsCnames,
  parseInstancesDomainAliases,
  parseSmtpRelayUrl,
  resolveMailRelay,
} from "./config";

describe("parseSmtpRelayUrl", () => {
  test("parses STARTTLS and implicit TLS relays", () => {
    expect(
      parseSmtpRelayUrl("smtp://user%40x.com:p%3Ass@smtp.example.com"),
    ).toEqual({
      name: "smtp.example.com",
      host: "smtp.example.com",
      port: 587,
      secure: false,
      auth: { user: "user@x.com", pass: "p:ss" },
    });
    expect(parseSmtpRelayUrl("smtps://relay.example.com:2465")).toEqual({
      name: "relay.example.com",
      host: "relay.example.com",
      port: 2465,
      secure: true,
      auth: undefined,
    });
  });

  test("ignores blank values and rejects other schemes", () => {
    expect(parseSmtpRelayUrl(" ")).toBeUndefined();
    expect(() => parseSmtpRelayUrl("https://smtp.example.com")).toThrow();
  });
});

describe("resolveMailRelay", () => {
  test("uses SMTP2GO over port 2525 with STARTTLS", () => {
    expect(
      resolveMailRelay({
        SMTP2GO_USERNAME: "user",
        SMTP2GO_PASSWORD: "secret",
      }),
    ).toEqual({
      name: "SMTP2GO",
      host: "mail.smtp2go.com",
      port: 2525,
      secure: false,
      auth: { user: "user", pass: "secret" },
    });
  });

  test("sends directly when no relay is configured", () => {
    expect(resolveMailRelay({})).toBeUndefined();
  });

  test("rejects partial or conflicting relay settings", () => {
    expect(() => resolveMailRelay({ SMTP2GO_USERNAME: "user" })).toThrow();
    expect(() =>
      resolveMailRelay({
        SMTP2GO_USERNAME: "user",
        SMTP2GO_PASSWORD: "secret",
        SMTP_RELAY_URL: "smtp://relay.example.com",
      }),
    ).toThrow();
  });
});

describe("assertInstancesDomainLayout", () => {
  test("accepts a separate instances domain served by the app's nameservers", () => {
    expect(() =>
      assertInstancesDomainLayout({
        domain: "httpworkbench.com",
        instancesDomain: "hwbin.com",
        aliases: [],
        instancesAcmeChallengeDomain:
          "_acme-challenge.instances-wildcard.httpworkbench.com",
        nameservers: ["ns1.httpworkbench.com", "ns2.httpworkbench.com"],
      }),
    ).not.toThrow();
  });

  test("rejects an app domain or nameserver inside the instances domain", () => {
    expect(() =>
      assertInstancesDomainLayout({
        domain: "app.hwbin.com",
        instancesDomain: "hwbin.com",
        aliases: [],
        instancesAcmeChallengeDomain:
          "_acme-challenge.instances-wildcard.httpworkbench.com",
        nameservers: undefined,
      }),
    ).toThrow("DOMAIN");
    expect(() =>
      assertInstancesDomainLayout({
        domain: "httpworkbench.com",
        instancesDomain: "hwbin.com",
        aliases: [],
        instancesAcmeChallengeDomain:
          "_acme-challenge.instances-wildcard.httpworkbench.com",
        nameservers: ["ns1.hwbin.com", "ns2.hwbin.com"],
      }),
    ).toThrow("ns1.hwbin.com");
    expect(() =>
      assertInstancesDomainLayout({
        domain: "httpworkbench.com",
        instancesDomain: "hwbin.com",
        aliases: [],
        instancesAcmeChallengeDomain:
          "_acme-challenge.instances-wildcard.hwbin.com",
        nameservers: undefined,
      }),
    ).toThrow("INSTANCES_ACME_CHALLENGE_DOMAIN");
  });
});

describe("parseInstancesDnsCnames", () => {
  test("parses name=target pairs inside the instances zone", () => {
    expect(
      parseInstancesDnsCnames(
        " em123.HWBIN.com=return.smtp2go.net. , s123._domainkey.hwbin.com=dkim.smtp2go.net,",
        ["hwbin.com"],
      ),
    ).toEqual(
      new Map([
        ["em123.hwbin.com", "return.smtp2go.net"],
        ["s123._domainkey.hwbin.com", "dkim.smtp2go.net"],
      ]),
    );
    expect(parseInstancesDnsCnames(undefined, ["hwbin.com"]).size).toBe(0);
  });

  test("rejects malformed entries and names outside the zone or at its apex", () => {
    expect(() =>
      parseInstancesDnsCnames("em123.hwbin.com", ["hwbin.com"]),
    ).toThrow("name=target");
    expect(() =>
      parseInstancesDnsCnames("em123.example.com=x.net", ["hwbin.com"]),
    ).toThrow("must be under");
    expect(() =>
      parseInstancesDnsCnames("hwbin.com=x.net", ["hwbin.com"]),
    ).toThrow("must be under");
  });
});

describe("instances domain aliases", () => {
  test("parses aliases without the primary domain or duplicates", () => {
    expect(
      parseInstancesDomainAliases(
        " Instances.HTTPWorkbench.com. ,hwbin.com,instances.httpworkbench.com,",
        "hwbin.com",
      ),
    ).toEqual(["instances.httpworkbench.com"]);
    expect(parseInstancesDomainAliases(undefined, "hwbin.com")).toEqual([]);
  });

  test("keeps the old instances subdomain valid next to a separate domain", () => {
    expect(() =>
      assertInstancesDomainLayout({
        domain: "httpworkbench.com",
        instancesDomain: "hwbin.com",
        aliases: ["instances.httpworkbench.com"],
        instancesAcmeChallengeDomain:
          "_acme-challenge.instances-wildcard.httpworkbench.com",
        nameservers: ["ns1.httpworkbench.com", "ns2.httpworkbench.com"],
      }),
    ).not.toThrow();
  });

  test("rejects aliases that cover the app or overlap another instances domain", () => {
    const layout = {
      domain: "httpworkbench.com",
      instancesDomain: "hwbin.com",
      instancesAcmeChallengeDomain:
        "_acme-challenge.instances-wildcard.httpworkbench.com",
      nameservers: undefined,
    };
    expect(() =>
      assertInstancesDomainLayout({
        ...layout,
        aliases: ["httpworkbench.com"],
      }),
    ).toThrow("DOMAIN");
    expect(() =>
      assertInstancesDomainLayout({ ...layout, aliases: ["old.hwbin.com"] }),
    ).toThrow("must not overlap");
  });

  test("allows extra CNAMEs under an alias", () => {
    expect(
      parseInstancesDnsCnames("em1.instances.httpworkbench.com=x.net", [
        "hwbin.com",
        "instances.httpworkbench.com",
      ]).get("em1.instances.httpworkbench.com"),
    ).toBe("x.net");
  });
});
