import net from "node:net"
import tls from "node:tls"
import type { AddressInfo } from "node:net"

export interface RunningServer {
  port: number
  close: () => Promise<void>
}

function track(server: net.Server): RunningServer {
  const sockets = new Set<net.Socket>()
  server.on("connection", (s) => {
    sockets.add(s)
    s.on("close", () => sockets.delete(s))
  })
  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise((resolve) => {
        for (const s of sockets) s.destroy()
        server.close(() => resolve())
      }),
  }
}

/** A real TLS server on 127.0.0.1 presenting the given certificate. */
export async function startTlsServer(cert: string, key: string, at: { host?: string; port?: number } = {}): Promise<RunningServer> {
  const server = tls.createServer({ cert, key }, (socket) => socket.end())
  server.on("tlsClientError", () => {})
  await new Promise<void>((r) => server.listen(at.port ?? 0, at.host ?? "127.0.0.1", r))
  return track(server)
}

/** Accepts TCP connections and never speaks — simulates a hung TLS handshake. */
export async function startBlackholeServer(): Promise<RunningServer> {
  const server = net.createServer(() => {})
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  return track(server)
}

/** A port with nothing listening (bind, read the port, close). */
export async function closedPort(): Promise<number> {
  const server = net.createServer()
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  const { port } = server.address() as AddressInfo
  await new Promise<void>((r) => server.close(() => r()))
  return port
}
