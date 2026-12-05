import { isRegisteredDomain } from "./config";
import { getComposeCommand } from "./flow";
import { formatRecords } from "./verification";
import type { SetupConfig, SetupState } from "./types";

export const buildDnsRecordsInstructions = (config: SetupConfig): string => {
  const ns1 = config.dnsNameservers[0] ?? "ns1";
  const ns2 = config.dnsNameservers[1] ?? "ns2";
  const isSeparateDomain = isRegisteredDomain(config.instancesDomain);

  return [
    "Create these records in Cloudflare:",
    "",
    formatRecords([
      { type: "A", host: config.domain, value: config.serverIp },
      { type: "A", host: ns1, value: config.serverIp },
      { type: "A", host: ns2, value: config.serverIp },
      ...(isSeparateDomain
        ? []
        : [
            { type: "NS", host: config.instancesDomain, value: ns1 },
            { type: "NS", host: config.instancesDomain, value: ns2 },
          ]),
    ]),
    "",
    `${config.domain}: Proxied or DNS only`,
    `${ns1} and ${ns2}: DNS only`,
    ...(isSeparateDomain
      ? [
          "",
          `At the registrar of ${config.instancesDomain}:`,
          "- Turn off DNSSEC (remove its DS records) first; the app serves the zone unsigned.",
          `- Set its nameservers to ${ns1} and ${ns2}.`,
          `- If the registrar rejects them, first register ${ns1} and ${ns2} as nameserver hosts (glue records) with IP ${config.serverIp} at the registrar of ${config.domain}.`,
          `- Do not add ${config.instancesDomain} to Cloudflare; the app's DNS server answers the whole zone.`,
          "",
        ]
      : [`Do not create *.${config.instancesDomain}`]),
    `The app DNS server will answer _acme-challenge.${config.instancesDomain} as a CNAME to ${config.instancesAcmeChallengeDomain}.`,
    "Open public ports 53/tcp, 53/udp, 80, and 443 to this VPS.",
  ].join("\n");
};

export const buildStartServicesNote = (
  config: Pick<SetupConfig, "smtpEnabled">,
): string => {
  return [
    "Run this command to start the stack:",
    "",
    getComposeCommand(config),
    "",
    "Keep the DNS compose override in that command so the backend publishes 53/tcp and 53/udp.",
    ...(config.smtpEnabled
      ? [
          "Keep the SMTP compose override in that command so the backend publishes 25/tcp.",
        ]
      : []),
  ].join("\n");
};

export const buildDomainSetupInstructions = (): string => {
  return [
    "Use a domain that is managed in Cloudflare DNS.",
    "",
    "The wizard will set up:",
    "- yourdomain.com for the main app",
    "- instances.yourdomain.com for interaction hosts, or a separate domain you own",
    "- one wildcard certificate for the interaction hosts",
    "",
    "A separate domain keeps instance pages off your app's site, so they cannot set cookies on it or count as same-site requests.",
  ].join("\n");
};

export const buildCloudflareDomainActivationInstructions = (
  config: Pick<SetupConfig, "domain">,
): string => {
  return [
    "Add the domain to Cloudflare first:",
    "",
    "1. Open the Cloudflare dashboard.",
    `2. Click Add a domain and enter ${config.domain}.`,
    "3. Finish the add-domain flow.",
    "4. Copy the two nameservers Cloudflare gives you.",
    "5. Open your domain registrar.",
    "6. Replace the current nameservers with the two Cloudflare nameservers.",
    "7. Wait until Cloudflare shows the zone as Active.",
    "",
    "Then return here and continue.",
  ].join("\n");
};

export const buildServerIpInstructions = (
  state: SetupState | undefined,
): string | undefined => {
  if (state?.detectedServerIp === undefined || state.detectedServerIp === "") {
    return undefined;
  }

  return ["Detected public IPv4:", "", state.detectedServerIp].join("\n");
};

export const buildCloudflareTokenInstructions = (
  config: Pick<SetupConfig, "domain">,
): string => {
  return [
    "Create a Cloudflare API token:",
    "",
    "1. Open My Profile -> API Tokens.",
    "2. Click Create Token.",
    "3. Use the Edit zone DNS template.",
    `4. Scope it to ${config.domain}.`,
    "5. Copy the token.",
  ].join("\n");
};

export const buildInteractionDomainInstructions = (
  config: Pick<
    SetupConfig,
    "domain" | "instancesDomain" | "instancesAcmeChallengeDomain"
  >,
): string => {
  return [
    "Interaction zone:",
    "",
    config.instancesDomain,
    "",
    "Example hosts:",
    `- abc.${config.instancesDomain}`,
    `- anything.abc.${config.instancesDomain}`,
    "",
    "TLS:",
    `- One wildcard certificate covers *.${config.instancesDomain}`,
    `- ACME challenge alias: _acme-challenge.${config.instancesDomain} -> ${config.instancesAcmeChallengeDomain}`,
  ].join("\n");
};

export const buildNameserverInstructions = (
  config: Pick<SetupConfig, "dnsNameservers">,
): string => {
  return ["Nameservers:", "", config.dnsNameservers.join(", ")].join("\n");
};

export const buildGoogleOauthClientSetupInstructions = (
  config: Pick<SetupConfig, "frontendUrl">,
): string => {
  return [
    "Create a Google OAuth client:",
    "",
    "1. Open Google Cloud Console -> APIs & Services -> Credentials.",
    "2. Create an OAuth consent screen if Google asks you to.",
    "3. Create an OAuth 2.0 Client ID.",
    "4. Choose Web application.",
    "5. Add this redirect URI:",
    `${config.frontendUrl}/api/auth/google/callback`,
  ].join("\n");
};

export const buildOauthInstructions = (config: SetupConfig): string => {
  return [
    "Add this Google OAuth redirect URI:",
    "",
    `${config.frontendUrl}/api/auth/google/callback`,
  ].join("\n");
};

export const buildHttpVerificationInstructions = (
  config: SetupConfig,
): string => {
  return [
    "Check the main app:",
    "",
    `https://${config.domain}/api/health`,
    "",
    `Instance HTTPS will use the wildcard certificate for *.${config.instancesDomain}.`,
    "First startup provisions the main app certificate and the instances wildcard certificate.",
  ].join("\n");
};

export const buildDnsServiceInstructions = (config: SetupConfig): string => {
  return [
    "Check the DNS service:",
    "",
    `Zone: ${config.instancesDomain}`,
    `Nameservers: ${config.dnsNameservers.join(", ")}`,
    "",
    `dig demo.${config.instancesDomain} A`,
    `dig anything.demo.${config.instancesDomain} TXT`,
    `dig @${config.serverIp} _acme-challenge.${config.instancesDomain} CNAME`,
  ].join("\n");
};
