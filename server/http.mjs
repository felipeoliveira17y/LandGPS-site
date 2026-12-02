import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export class HttpError extends Error {
  constructor(status, publicMessage) {
    super(publicMessage);
    this.status = status;
  }
}

export const unavailable = () => new HttpError(503, "Serviço temporariamente indisponível. Tente novamente.");
export const unauthorized = () => new HttpError(401, "Entre na sua conta para continuar.");
export const invalidInput = () => new HttpError(400, "Confira os dados e tente novamente.");
export const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
export const jwt = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

function bytes(value, size) {
  const key = Buffer.from(value || "", "base64url");
  return key.length === size && key.toString("base64url") === value ? key : null;
}

export function config(env = process.env) {
  const local = env.LANDGPS_LOCAL === "1" && env.VERCEL !== "1";
  const canonicalHost = env.VERCEL_ENV === "production" ? env.VERCEL_PROJECT_PRODUCTION_URL : env.VERCEL_URL;
  const rawOrigin = env.APP_ORIGIN || (canonicalHost && `https://${canonicalHost}`);
  const origin = URL.parse(rawOrigin || "");
  const project = URL.parse(env.SUPABASE_URL || "");
  const key = bytes(env.SESSION_SECRET, 32);
  if (!origin || origin.origin !== rawOrigin ||
      !(origin.protocol === "https:" || (local && origin.protocol === "http:" && origin.hostname === "127.0.0.1")) ||
      !project || project.origin !== env.SUPABASE_URL || project.protocol !== "https:" ||
      project.port || !/^[a-z0-9]{20}\.supabase\.co$/.test(project.hostname) ||
      !/^sb_publishable_[A-Za-z0-9_-]{12,}$/.test(env.SUPABASE_PUBLISHABLE_KEY || "") || !key) {
    throw unavailable();
  }
  return { origin: origin.origin, project: project.origin, publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
    key, secure: origin.protocol === "https:" };
}

export function handler(route, methods, serve, { settings = config, fetcher = fetch } = {}) {
  return async request => {
    const headers = new Headers({
      "Cache-Control": "private, no-store",
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
    });
    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers });
    try {
      if (!methods.includes(request.method)) {
        headers.set("Allow", methods.join(", "));
        return reply(405, { error: "Método não permitido." });
      }
      const cfg = settings();
      const site = request.headers.get("sec-fetch-site");
      const origin = request.headers.get("origin");
      if ((site && site !== "same-origin" && site !== "none") ||
          (origin && origin !== cfg.origin) || (request.method !== "GET" && origin !== cfg.origin)) {
        return reply(403, { error: "Origem da requisição não permitida." });
      }
      return reply(200, await serve({ request, headers, cfg, fetcher }));
    } catch (error) {
      if (!(error instanceof HttpError) || error.status >= 500) {
        console.error(JSON.stringify({ event: "landgps_request_failed", route, status: 503 }));
      }
      const publicError = error instanceof HttpError ? error : unavailable();
      return reply(publicError.status, { error: publicError.message });
    }
  };
}

async function boundedText(stream, limit, oversized) {
  if (!stream) return "";
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        void reader.cancel().catch(() => {});
        throw oversized();
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size).toString("utf8");
}

export async function input(request, fields) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) {
    throw new HttpError(415, "Envie os dados em JSON.");
  }
  const oversized = () => new HttpError(413, "Requisição acima do tamanho permitido.");
  if (Number(request.headers.get("content-length")) > 4096) throw oversized();
  const body = await boundedText(request.body, 4096, oversized);
  let data;
  try { data = JSON.parse(body); } catch { throw invalidInput(); }
  if (!data || Array.isArray(data) || typeof data !== "object" ||
      Object.keys(data).length !== fields.length ||
      fields.some(field => !Object.hasOwn(data, field) || typeof data[field] !== "string")) {
    throw invalidInput();
  }
  return data;
}

export async function upstream(ctx, path, { token, method = "GET", body } = {}) {
  // Os chamadores escolhem rotas fixas e constroem filtros com URLSearchParams.
  const url = new URL(path, ctx.cfg.project);
  if (url.origin !== ctx.cfg.project) throw unavailable();
  const headers = new Headers({ apikey: ctx.cfg.publishableKey, Accept: "application/json" });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (body) headers.set("Content-Type", "application/json");
  const result = await ctx.fetcher(url, {
    headers, method, body: body ? JSON.stringify(body) : undefined,
    redirect: "error", signal: AbortSignal.timeout(4000),
  });
  if (!result.ok || result.status === 204) {
    if (result.body) void result.body.cancel().catch(() => {});
    return { status: result.status, data: null };
  }
  return { status: result.status, data: JSON.parse(await boundedText(result.body, 4_000_000, unavailable)) };
}

function cookieName(cfg, purpose) {
  return `${cfg.secure ? "__Host-" : ""}landgps-${purpose}`;
}

function setCookie(ctx, name, value, ttl) {
  ctx.headers.append("Set-Cookie", `${name}=${value}; Path=/; Max-Age=${ttl}; HttpOnly; SameSite=Strict${ctx.cfg.secure ? "; Secure" : ""}`);
}

export function seal(ctx, purpose, value, ttl) {
  const name = cookieName(ctx.cfg, purpose);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", ctx.cfg.key, iv);
  cipher.setAAD(Buffer.from(name));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify({ value, expires: Date.now() + ttl * 1000 }), "utf8"), cipher.final()]);
  const cookie = Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
  if (cookie.length > 3700) throw unavailable();
  setCookie(ctx, name, cookie, ttl);
}

export function clear(ctx, purpose) {
  setCookie(ctx, cookieName(ctx.cfg, purpose), "", 0);
}

export function unseal(ctx, purpose) {
  const name = cookieName(ctx.cfg, purpose);
  const matches = (ctx.request.headers.get("cookie") || "").split(/;\s*/).filter(part => part.startsWith(name + "="));
  if (matches.length !== 1) return null;
  const encoded = matches[0].slice(name.length + 1);
  if (!/^[A-Za-z0-9_-]{39,3700}$/.test(encoded)) return null;
  try {
    const buffer = Buffer.from(encoded, "base64url");
    if (buffer.toString("base64url") !== encoded) return null;
    const decipher = createDecipheriv("aes-256-gcm", ctx.cfg.key, buffer.subarray(0, 12));
    decipher.setAAD(Buffer.from(name));
    decipher.setAuthTag(buffer.subarray(12, 28));
    const decoded = JSON.parse(Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]));
    return typeof decoded.value === "string" && decoded.expires > Date.now() ? decoded.value : null;
  } catch {
    return null;
  }
}
