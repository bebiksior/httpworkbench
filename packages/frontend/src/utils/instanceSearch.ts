import type { InstanceSummary } from "shared";
import { config } from "@/config";

type SearchableInstance = Pick<InstanceSummary, "id" | "label">;

// Turns a pasted URL, email address or host:port into a bare hostname.
const toHostname = (query: string) => {
  const authority =
    query.replace(/^[a-z][a-z\d+.-]*:\/\//, "").split(/[/?#]/, 1)[0] ?? "";
  return authority
    .slice(authority.lastIndexOf("@") + 1)
    .replace(/:\d*$/, "")
    .replace(/\.$/, "");
};

export const createInstanceMatcher = (query: string) => {
  const normalized = query.trim().toLowerCase();
  const hostname = toHostname(normalized);

  return (instance: SearchableInstance) => {
    if (normalized === "") {
      return true;
    }
    const host = config.getInstanceHost(instance.id).toLowerCase();
    return (
      host.includes(normalized) ||
      (instance.label ?? "").toLowerCase().includes(normalized) ||
      hostname === host ||
      hostname.endsWith(`.${host}`)
    );
  };
};
