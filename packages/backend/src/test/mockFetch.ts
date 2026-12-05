import { spyOn } from "bun:test";

type FetchRequest = (
  input: string | URL | Request,
  init?: globalThis.RequestInit,
) => Promise<Response>;

const http: { fetch: FetchRequest } = globalThis;

export const mockFetch = (implementation: FetchRequest) =>
  spyOn(http, "fetch").mockImplementation(implementation);
