import { createServer } from "node:http";
import { loadEnvFile } from "node:process";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import session from "../api/session.js";
import sync from "../api/sync.js";
import recovery from "../api/recovery.js";

try {
  loadEnvFile(".env.local");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
process.env.LANDGPS_LOCAL = "1";
process.env.APP_ORIGIN ||= "http://127.0.0.1:4173";
const origin = new URL(process.env.APP_ORIGIN);
if (origin.protocol !== "http:" || origin.hostname !== "127.0.0.1") {
  throw new Error("Use um APP_ORIGIN local em http://127.0.0.1.");
}
const { headers: [securityRule] } = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url)));
const routes = new Map([["/api/session", session], ["/api/sync", sync], ["/api/recovery", recovery]]);
const types = { html: "text/html; charset=utf-8", css: "text/css", js: "text/javascript", mjs: "text/javascript",
  png: "image/png", txt: "text/plain" };

createServer(async (incoming, outgoing) => {
  for (const { key, value } of securityRule.headers) {
    if (key !== "Strict-Transport-Security") outgoing.setHeader(key, value);
  }
  if (incoming.headers.host !== origin.host || !incoming.url?.startsWith("/") || incoming.url.startsWith("//")) {
    outgoing.writeHead(403).end();
    return;
  }
  const url = new URL(incoming.url, origin);
  if (url.origin !== origin.origin) {
    outgoing.writeHead(403).end();
    return;
  }
  try {
    const route = routes.get(url.pathname);
    if (route) {
      const body = ["GET", "HEAD"].includes(incoming.method) ? undefined : Readable.toWeb(incoming);
      const result = await route.fetch(new Request(url, {
        method: incoming.method, headers: incoming.headers, body, ...(body && { duplex: "half" }),
      }));
      for (const [key, value] of result.headers) {
        if (key !== "set-cookie") outgoing.setHeader(key, value);
      }
      const cookies = result.headers.getSetCookie();
      if (cookies.length) outgoing.setHeader("Set-Cookie", cookies);
      outgoing.writeHead(result.status).end(Buffer.from(await result.arrayBuffer()));
      return;
    }
    if (!["GET", "HEAD"].includes(incoming.method)) {
      outgoing.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const type = types[file.split(".").at(-1)];
    if (!type || !/^(?:images\/)?[\w.-]+$/.test(file)) {
      outgoing.writeHead(404).end();
      return;
    }
    const content = await readFile(new URL("../dist/" + file, import.meta.url));
    outgoing.writeHead(200, { "Content-Type": type }).end(incoming.method === "HEAD" ? undefined : content);
  } catch {
    outgoing.writeHead(404).end();
  }
}).listen(Number(origin.port || 80), "127.0.0.1", () => console.log(origin.origin));
