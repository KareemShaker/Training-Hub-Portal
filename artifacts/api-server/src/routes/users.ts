import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import {
  ListUsersResponse,
  UpdateUserRoleBody,
  UpdateUserRoleParams,
  UpdateUserRoleResponse,
} from "@workspace/api-zod";
import {
  getPortalActor,
  requirePortalAuth,
  requirePortalRole,
} from "../lib/portal-auth";

const router: IRouter = Router();

router.get(
  "/hr/users",
  requirePortalAuth,
  requirePortalRole("hr"),
  async (_request, response): Promise<void> => {
    const { rows } = await pool.query(
      `SELECT id, name, company_email AS "companyEmail",
              employee_id AS "employeeId", department, role
         FROM portal_users ORDER BY created_at DESC`,
    );
    response.json(ListUsersResponse.parse(rows));
  },
);

router.patch(
  "/hr/users/:userId/role",
  requirePortalAuth,
  requirePortalRole("hr"),
  async (request, response): Promise<void> => {
    const params = UpdateUserRoleParams.safeParse(request.params);
    const body = UpdateUserRoleBody.safeParse(request.body);
    if (!params.success) {
      response.status(400).json({ error: params.error.message });
      return;
    }
    if (!body.success) {
      response.status(400).json({ error: body.error.message });
      return;
    }

    const actor = getPortalActor(request)!;
    if (actor.id === params.data.userId && body.data.role !== "hr") {
      response.status(409).json({
        error: "Ask another HR administrator to change your own portal role.",
      });
      return;
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [814_722_031]);
      const targetResult = await client.query<{ role: string }>(
        "SELECT role FROM portal_users WHERE id = $1 FOR UPDATE",
        [params.data.userId],
      );
      const target = targetResult.rows[0];
      if (!target) {
        await client.query("ROLLBACK");
        response.status(404).json({ error: "Portal user not found." });
        return;
      }
      if (target.role === "hr" && body.data.role !== "hr") {
        const { rows } = await client.query<{ count: number }>(
          "SELECT count(*)::int AS count FROM portal_users WHERE role = 'hr'",
        );
        if (Number(rows[0]?.count ?? 0) <= 1) {
          await client.query("ROLLBACK");
          response.status(409).json({
            error: "The portal needs at least one HR administrator.",
          });
          return;
        }
      }
      const updated = await client.query(
        `UPDATE portal_users SET role = $1
          WHERE id = $2
          RETURNING id, name, company_email AS "companyEmail",
                    employee_id AS "employeeId", department, role`,
        [body.data.role, params.data.userId],
      );
      await client.query("COMMIT");
      response.json(UpdateUserRoleResponse.parse(updated.rows[0]));
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },
);

export default router;
