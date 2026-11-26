import {
  createHmac,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { pool } from "@workspace/db";

export type PortalRole = "employee" | "instructor" | "hr";

export interface PortalActor {
  id: number;
  name: string;
  companyEmail: string;
  employeeId: string;
  department: string;
  role: PortalRole;
}

const cookieName = "portal_session";
const sessionLifetimeMs = 7 * 24 * 60 * 60 * 1000;
const sessionSecret = process.env.SESSION_SECRET;
const actors = new WeakMap<Request, PortalActor>();

if (!sessionSecret) {
  throw new Error("SESSION_SECRET must be configured for portal sessions.");
}

function tokenDigest(token: string): string {
  return createHmac("sha256", sessionSecret!).update(token).digest("hex");
}

function derivePassword(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      64,
      { N: 16_384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, key) => {
        if (error) reject(error);
        else resolve(key);
      },
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derivePassword(password, salt);
  return `scrypt$16384$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string,
): Promise<boolean> {
  const [algorithm, workFactor, saltText, hashText] = storedHash.split("$");
  if (algorithm !== "scrypt" || workFactor !== "16384" || !saltText || !hashText) {
    return false;
  }

  const expected = Buffer.from(hashText, "base64url");
  const actual = await derivePassword(password, Buffer.from(saltText, "base64url"));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function createPortalSession(
  response: Response,
  userId: number,
): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + sessionLifetimeMs);
  await pool.query(
    `INSERT INTO portal_sessions (user_id, token_hash, expires_at)
     VALUES ($1, $2, $3)`,
    [userId, tokenDigest(token), expiresAt],
  );

  response.cookie(cookieName, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function deletePortalSession(request: Request): Promise<void> {
  const token = request.cookies?.[cookieName];
  if (typeof token === "string" && token.length > 0) {
    await pool.query("DELETE FROM portal_sessions WHERE token_hash = $1", [
      tokenDigest(token),
    ]);
  }
}

export function clearPortalSession(response: Response): void {
  response.clearCookie(cookieName, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
  });
}

export function getPortalActor(request: Request): PortalActor | undefined {
  return actors.get(request);
}

export async function requirePortalAuth(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  const token = request.cookies?.[cookieName];
  if (typeof token !== "string" || token.length === 0) {
    response.status(401).json({ error: "Sign in to continue." });
    return;
  }

  const { rows } = await pool.query<PortalActor>(
    `SELECT u.id, u.name, u.company_email AS "companyEmail",
            u.employee_id AS "employeeId", u.department, u.role
       FROM portal_sessions s
       JOIN portal_users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()
      LIMIT 1`,
    [tokenDigest(token)],
  );

  const actor = rows[0];
  if (!actor) {
    clearPortalSession(response);
    response.status(401).json({ error: "Your portal session has expired." });
    return;
  }

  actors.set(request, actor);
  next();
}

export function requirePortalRole(
  ...allowedRoles: PortalRole[]
): (request: Request, response: Response, next: NextFunction) => void {
  return (request, response, next) => {
    const actor = getPortalActor(request);
    if (!actor || !allowedRoles.includes(actor.role)) {
      response.status(403).json({ error: "You do not have access to this area." });
      return;
    }
    next();
  };
}
