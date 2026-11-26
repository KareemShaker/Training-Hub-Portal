import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import { ListNotificationsResponse } from "@workspace/api-zod";
import {
  getPortalActor,
  requirePortalAuth,
} from "../lib/portal-auth";

const router: IRouter = Router();

router.get(
  "/notifications",
  requirePortalAuth,
  async (request, response): Promise<void> => {
    const actor = getPortalActor(request)!;
    const { rows } = await pool.query(
      `SELECT id, title, message, created_at AS "createdAt", kind, simulated
         FROM portal_notifications
        WHERE user_id = $1
        ORDER BY created_at DESC
        LIMIT 50`,
      [actor.id],
    );
    response.json(
      ListNotificationsResponse.parse(
        rows.map((row) => ({
          ...row,
          createdAt: new Date(row.createdAt).toISOString(),
        })),
      ),
    );
  },
);

export default router;
