import { describe, expect, test } from "vitest";
import { config } from "@/config";
import { createInstanceMatcher, toBareHostname } from "./instanceSearch";

const instance = { id: "wpwt69a4", label: "acme ssrf" };
const other = { id: "hxje45tv", label: undefined };
const host = config.getInstanceHost(instance.id);

const matches = (query: string) => createInstanceMatcher(query)(instance);

describe("createInstanceMatcher", () => {
  test("matches everything for a blank query", () => {
    expect(matches("  ")).toBe(true);
  });

  test("matches part of the host or label, ignoring case", () => {
    expect(matches("WPWT")).toBe(true);
    expect(matches("ACME")).toBe(true);
    expect(matches(host)).toBe(true);
    expect(matches("globex")).toBe(false);
  });

  test("matches a nested hostname under the instance", () => {
    expect(matches(`probe-ssrf.${host}`)).toBe(true);
    expect(matches(`a.b.${host}.`)).toBe(true);
    expect(createInstanceMatcher(`probe.${host}`)(other)).toBe(false);
  });

  test("matches a pasted URL or email address", () => {
    expect(matches(`http://${host}/x?y=1`)).toBe(true);
    expect(matches(`https://probe.${host}:8443/callback#frag`)).toBe(true);
    expect(matches(`  HTTP://${host.toUpperCase()}/  `)).toBe(true);
    expect(matches(`admin@probe.${host}`)).toBe(true);
    expect(matches(`https://user:pass@${host}/`)).toBe(true);
  });

  test("does not match a host that only ends with the instance id", () => {
    expect(matches(`evil${host}`)).toBe(false);
    expect(matches(`http://${host}.evil.example/`)).toBe(false);
  });
});

describe("toBareHostname", () => {
  test("strips the scheme, path, credentials, port and trailing dot", () => {
    expect(toBareHostname("https://user:pw@a.example.com:8443/x?y#z")).toBe(
      "a.example.com",
    );
    expect(toBareHostname("admin@mail.example.com")).toBe("mail.example.com");
    expect(toBareHostname("example.com:80")).toBe("example.com");
    expect(toBareHostname("example.com.")).toBe("example.com");
    expect(toBareHostname("example.com")).toBe("example.com");
  });
});
