import {
  ApiError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from "./errors";

async function throwIfFailed(response: Response): Promise<void> {
  if (response.ok) return;

  const data = await response.json().catch(() => undefined);
  const message = typeof data?.error === "string" ? data.error : undefined;
  switch (response.status) {
    case 401:
      throw new UnauthorizedError(message);
    case 403:
      throw new ForbiddenError(message);
    case 404:
      throw new NotFoundError(message);
    default:
      throw new ApiError(
        message ?? `Request failed: ${response.statusText}`,
        response.status,
      );
  }
}

async function handleResponse<T>(response: Response): Promise<T> {
  await throwIfFailed(response);

  if (response.status === 204) {
    return undefined as T;
  }

  return response.json() as Promise<T>;
}

type RequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  headers?: HeadersInit;
};

const request = async <T>(url: string, options: RequestOptions) => {
  const hasBody = options.body !== undefined;
  const headers = new Headers(options.headers);
  if (hasBody) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(url, {
    method: options.method ?? "GET",
    headers,
    credentials: "include",
    body: hasBody ? JSON.stringify(options.body) : undefined,
  });
  return handleResponse<T>(response);
};

export const apiClient = {
  get: <T>(url: string, headers?: HeadersInit) => request<T>(url, { headers }),
  getText: async (url: string) => {
    const response = await fetch(url, { credentials: "include" });
    await throwIfFailed(response);
    return response.text();
  },
  post: <T>(url: string, body?: unknown) =>
    request<T>(url, { method: "POST", body }),
  patch: <T>(url: string, body: unknown, headers?: HeadersInit) =>
    request<T>(url, { method: "PATCH", body, headers }),
  put: <T>(url: string, body: unknown, headers?: HeadersInit) =>
    request<T>(url, { method: "PUT", body, headers }),
  delete: <T>(url: string, headers?: HeadersInit) =>
    request<T>(url, { method: "DELETE", headers }),
};
