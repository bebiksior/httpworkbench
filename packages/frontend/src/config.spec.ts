import { expect, test } from "vitest";
import { buildConfig } from "./config";

test("maps frontend environment variables to deployment config and instance URLs", () => {
  const config = buildConfig(
    {
      VITE_AUTH_MODE: "password",
      VITE_IS_HOSTED: "true",
      VITE_ALLOW_GUEST: "true",
      VITE_DNS_ENABLED: "true",
      VITE_SMTP_ENABLED: "true",
      VITE_SMTP_SENDING_ENABLED: "true",
      VITE_DOMAIN: "example.com",
      VITE_INSTANCES_DOMAIN: "interact.example.net",
      VITE_MAX_INSTANCES_PER_OWNER: "25",
    },
    "test-version",
  );

  expect(config).toMatchObject({
    authMode: "password",
    isHosted: true,
    allowGuest: true,
    dnsEnabled: true,
    smtpEnabled: true,
    smtpSendingEnabled: true,
    domain: "example.com",
    instancesDomain: "interact.example.net",
    maxInstancesPerOwner: 25,
  });
  expect(config.getInstanceHost("demo")).toBe("demo.interact.example.net");
  expect(config.getInstanceUrl("demo")).toBe(
    "https://demo.interact.example.net",
  );
});
