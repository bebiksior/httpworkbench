import type { Socket as UdpSocket } from "node:dgram";
import type { Server as TcpServer } from "node:net";

export const listenTcp = (server: TcpServer, port: number): Promise<void> =>
  new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
    server.listen(port, "0.0.0.0");
  });

export const closeSocketServer = (
  server: TcpServer | UdpSocket,
): Promise<void> =>
  new Promise((resolve, reject) => {
    server.close((error?: Error) => {
      if (error !== undefined) {
        reject(error);
        return;
      }
      resolve();
    });
  });

export const getBoundPort = (
  server: TcpServer | UdpSocket,
  protocol: string,
) => {
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error(`Failed to determine bound ${protocol} port`);
  }
  return address.port;
};
