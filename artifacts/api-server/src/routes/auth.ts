import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import {
  LoginUserBody,
  LoginUserResponse,
  LogoutUserResponse,
  RegisterUserBody,
  RegisterUserResponse,
} from "@workspace/api-zod";
import {
  clearPortalSession,
  createPortalSession,
  deletePortalSession,
  getPortalActor,
  hashPassword,
  requirePortalAuth,
  verifyPassword,
} from "../lib/portal-auth";

const router: IRouter = Router();

router.post("/auth/register", async (request, response): Promise<void> => {
  const parsed = RegisterUserBody.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: parsed.error.message });
    return;
  }

  const input = parsed.data;
  const normalizedEmail = input.companyEmail.trim().toLowerCase();
  const normalizedEmployeeId = input.employeeId.trim();
  const passwordHash = await hashPassword(input.password);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [814_722_031]);
    const countResult = await client.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM portal_users",
    );
    const isFirstAccount = Number(countResult.rows[0]?.count ?? "0") === 0;
    const role = isFirstAccount ? "hr" : "employee";
    const insertResult = await client.query(
      `INSERT INTO portal_users
         (name, company_email, employee_id, department, password_hash, role)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, name, company_email AS "companyEmail",
                 employee_id AS "employeeId", department, role`,
      [
        input.name.trim(),
        normalizedEmail,
        normalizedEmployeeId,
        input.department.trim(),
        passwordHash,
        role,
      ],
    );
    await client.query("COMMIT");

    const user = insertResult.rows[0];
    await createPortalSession(response, user.id);
    response
      .status(201)
      .json(RegisterUserResponse.parse({ user }));
  } catch (error) {
    await client.query("ROLLBACK");
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String(error.code)
        : "";
    if (code === "23505") {
      response.status(409).json({
        error: "That company email or employee ID already has a portal account.",
      });
      return;
    }
    throw error;
  } finally {
    client.release();
  }
});

router.post("/auth/login", async (request, response): Promise<void> => {
  const parsed = LoginUserBody.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: parsed.error.message });
    return;
  }

  const { rows } = await pool.query<{
    id: number;
    name: string;
    companyEmail: string;
    employeeId: string;
    department: string;
    role: string;
    passwordHash: string;
  }>(
    `SELECT id, name, company_email AS "companyEmail",
            employee_id AS "employeeId", department, role,
            password_hash AS "passwordHash"
       FROM portal_users
      WHERE company_email = $1
      LIMIT 1`,
    [parsed.data.companyEmail.trim().toLowerCase()],
  );
  const account = rows[0];
  if (!account || !(await verifyPassword(parsed.data.password, account.passwordHash))) {
    response.status(401).json({ error: "Company email or password is incorrect." });
    return;
  }

  await createPortalSession(response, account.id);
  const { passwordHash: _passwordHash, ...user } = account;
  response.json(LoginUserResponse.parse({ user }));
});

router.post("/auth/logout", async (request, response): Promise<void> => {
  await deletePortalSession(request);
  clearPortalSession(response);
  response.json(LogoutUserResponse.parse({ ok: true }));
});

router.get(
  "/auth/me",
  requirePortalAuth,
  (request, response): void => {
    const user = getPortalActor(request);
    response.json({ user });
  },
);

export default router;
