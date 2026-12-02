import { createHash, randomBytes } from "node:crypto";
import {
  clear, handler, HttpError, input, invalidInput, jwt, seal, unauthorized, unavailable, unseal, upstream, uuid,
} from "./http.mjs";

const emailPattern = /^[^\s@\x00-\x1f]+@[^\s@\x00-\x1f]+\.[^\s@\x00-\x1f]+$/u;
const validEmail = value => value.length <= 254 && emailPattern.test(value);
const validPassword = value => value.length > 0 && Buffer.byteLength(value) <= 256 && !value.includes("\0");

function validToken(token) {
  return typeof token === "string" && token.length <= 2600 && jwt.test(token);
}

function storeToken(ctx, purpose, data, maxAge) {
  if (!validToken(data?.access_token) || !Number.isSafeInteger(data.expires_in) || data.expires_in <= 0) {
    throw unavailable();
  }
  seal(ctx, purpose, data.access_token, Math.min(maxAge, data.expires_in));
}

export async function requireUser(ctx) {
  const token = unseal(ctx, "session");
  if (!validToken(token)) throw unauthorized();
  const { data, status } = await upstream(ctx, "/auth/v1/user", { token });
  if (status === 401 || status === 403) throw unauthorized();
  if (typeof data?.id !== "string" || !uuid.test(data.id)) throw unavailable();
  return { token, id: data.id };
}

export function authThrottle(status, route) {
  if (status !== 429) return;
  console.info(JSON.stringify({ event: "landgps_auth_throttled", route }));
  throw new HttpError(429, "Muitas tentativas. Aguarde alguns minutos.");
}

export function makeSession(options) {
  return handler("session", ["GET", "POST", "DELETE"], async ctx => {
    const { request } = ctx;
    if (request.method === "GET") {
      await requireUser(ctx);
      return { signedIn: true };
    }
    if (request.method === "DELETE") {
      const token = unseal(ctx, "session");
      clear(ctx, "session");
      clear(ctx, "recovery");
      clear(ctx, "verifier");
      if (validToken(token)) {
        try {
          const { status } = await upstream(ctx, "/auth/v1/logout?scope=local", { method: "POST", token });
          if (status >= 500) throw unavailable();
        } catch {
          console.warn(JSON.stringify({ event: "landgps_logout_provider_unavailable", route: "session" }));
        }
      }
      return { signedIn: false };
    }
    const { email, password } = await input(request, ["email", "password"]);
    const address = email.trim();
    if (!validEmail(address) || !validPassword(password)) throw invalidInput();
    const { status, data } = await upstream(ctx, "/auth/v1/token?grant_type=password",
      { method: "POST", body: { email: address, password } });
    authThrottle(status, "login");
    if ([400, 401, 403, 422].includes(status)) {
      throw new HttpError(401, "Não foi possível entrar. Confira o e-mail e a senha.");
    }
    if (!data || typeof data.user?.id !== "string" || !uuid.test(data.user.id)) throw unavailable();
    storeToken(ctx, "session", data, 1800);
    clear(ctx, "recovery");
    clear(ctx, "verifier");
    return { signedIn: true };
  }, options);
}

export function makeRecovery(options) {
  return handler("recovery", ["POST"], async ctx => {
    const step = new URL(ctx.request.url).searchParams.get("step");
    if (step === "start") {
      const { email } = await input(ctx.request, ["email"]);
      const address = email.trim();
      if (!validEmail(address)) throw invalidInput();
      const verifier = randomBytes(48).toString("base64url");
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const redirect = new URLSearchParams({ redirect_to: ctx.cfg.origin + "/" });
      const { status } = await upstream(ctx, "/auth/v1/recover?" + redirect, {
        method: "POST", body: { email: address, code_challenge: challenge, code_challenge_method: "s256" },
      });
      if (status === 429) console.info(JSON.stringify({ event: "landgps_auth_throttled", route: "recovery" }));
      if (status >= 500) throw unavailable();
      clear(ctx, "recovery");
      seal(ctx, "verifier", verifier, 900);
      return { ok: true };
    }
    if (step === "exchange") {
      const { code } = await input(ctx.request, ["code"]);
      const verifier = unseal(ctx, "verifier");
      if (!uuid.test(code) || !verifier) throw invalidInput();
      const { status, data } = await upstream(ctx, "/auth/v1/token?grant_type=pkce", {
        method: "POST", body: { auth_code: code, code_verifier: verifier },
      });
      authThrottle(status, "recovery");
      if (status >= 500) throw unavailable();
      clear(ctx, "verifier");
      if (!data) throw invalidInput();
      storeToken(ctx, "recovery", data, 600);
      return { ok: true };
    }
    if (step === "finish") {
      const { password } = await input(ctx.request, ["password"]);
      if (!validPassword(password) || password.length < 10 ||
          !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) throw invalidInput();
      const token = unseal(ctx, "recovery");
      if (!validToken(token)) throw unauthorized();
      const { status } = await upstream(ctx, "/auth/v1/user", { token, method: "PUT", body: { password } });
      authThrottle(status, "recovery");
      if (status >= 500) throw unavailable();
      if (status >= 400) throw invalidInput();
      clear(ctx, "recovery");
      clear(ctx, "session");
      return { ok: true };
    }
    throw invalidInput();
  }, options);
}
