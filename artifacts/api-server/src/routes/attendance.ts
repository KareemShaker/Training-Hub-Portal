import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import {
  GetHrAttendanceReportResponse,
  ListCourseAttendeesParams,
  ListCourseAttendeesResponse,
  MarkAttendanceBody,
  MarkAttendanceParams,
  MarkAttendanceResponse,
  GetHrAttendanceReportResponseItem,
} from "@workspace/api-zod";
import {
  getPortalActor,
  requirePortalAuth,
  requirePortalRole,
} from "../lib/portal-auth";
import { ATTENDANCE_COMPLETION_THRESHOLD } from "../lib/training-rules";

const router: IRouter = Router();

async function loadAttendees(courseId?: number) {
  const values = courseId === undefined ? [] : [courseId];
  const courseFilter = courseId === undefined ? "" : "AND course.id = $1";
  const { rows } = await pool.query<{
    employeeId: number;
    employeeName: string;
    companyEmail: string;
    department: string;
    courseId: number;
    courseName: string;
    enrollmentStatus: "enrolled" | "completed";
  }>(
    `SELECT employee.id AS "employeeId", employee.name AS "employeeName",
            employee.company_email AS "companyEmail",
            employee.department, course.id AS "courseId",
            course.name AS "courseName", enrollment.status AS "enrollmentStatus"
       FROM course_enrollments enrollment
       JOIN portal_users employee ON employee.id = enrollment.employee_user_id
       JOIN courses course ON course.id = enrollment.course_id
      WHERE enrollment.status IN ('enrolled', 'completed') ${courseFilter}
      ORDER BY course.name, employee.name`,
    values,
  );

  return Promise.all(
    rows.map(async (attendee) => {
      const attendanceResult = await pool.query<{
        sessionId: number;
        startsAt: Date;
        present: boolean | null;
      }>(
        `SELECT session.id AS "sessionId", session.starts_at AS "startsAt",
                mark.present
           FROM course_sessions session
           LEFT JOIN course_attendance mark
             ON mark.session_id = session.id
            AND mark.employee_user_id = $2
          WHERE session.course_id = $1
          ORDER BY session.starts_at`,
        [attendee.courseId, attendee.employeeId],
      );
      const attendance = attendanceResult.rows.map((record) => ({
        sessionId: record.sessionId,
        startsAt: new Date(record.startsAt).toISOString(),
        present: record.present ?? false,
      }));
      const presentCount = attendance.filter((record) => record.present).length;
      const attendancePercent =
        attendance.length > 0
          ? Math.round((presentCount / attendance.length) * 100)
          : 0;
      return GetHrAttendanceReportResponseItem.parse({
        ...attendee,
        attendancePercent,
        completed:
          attendance.length > 0 &&
          presentCount / attendance.length >= ATTENDANCE_COMPLETION_THRESHOLD,
        attendance,
      });
    }),
  );
}

router.get(
  "/courses/:courseId/attendees",
  requirePortalAuth,
  requirePortalRole("instructor", "hr"),
  async (request, response): Promise<void> => {
    const params = ListCourseAttendeesParams.safeParse(request.params);
    if (!params.success) {
      response.status(400).json({ error: params.error.message });
      return;
    }
    const actor = getPortalActor(request)!;
    const { rows } = await pool.query<{ createdById: number | null }>(
      "SELECT created_by_id AS \"createdById\" FROM courses WHERE id = $1",
      [params.data.courseId],
    );
    if (!rows[0]) {
      response.status(404).json({ error: "Course not found." });
      return;
    }
    if (actor.role !== "hr" && rows[0].createdById !== actor.id) {
      response.status(403).json({ error: "You can only view your own course rosters." });
      return;
    }
    const attendees = await loadAttendees(params.data.courseId);
    response.json(ListCourseAttendeesResponse.parse(attendees));
  },
);

router.put(
  "/sessions/:sessionId/attendance",
  requirePortalAuth,
  requirePortalRole("instructor", "hr"),
  async (request, response): Promise<void> => {
    const params = MarkAttendanceParams.safeParse(request.params);
    const body = MarkAttendanceBody.safeParse(request.body);
    if (!params.success) {
      response.status(400).json({ error: params.error.message });
      return;
    }
    if (!body.success) {
      response.status(400).json({ error: body.error.message });
      return;
    }

    const actor = getPortalActor(request)!;
    const sessionResult = await pool.query<{ courseId: number; createdById: number | null }>(
      `SELECT session.course_id AS "courseId", course.created_by_id AS "createdById"
         FROM course_sessions session
         JOIN courses course ON course.id = session.course_id
        WHERE session.id = $1`,
      [params.data.sessionId],
    );
    const session = sessionResult.rows[0];
    if (!session) {
      response.status(404).json({ error: "Course session not found." });
      return;
    }
    if (actor.role !== "hr" && session.createdById !== actor.id) {
      response.status(403).json({ error: "You can only mark attendance for your own courses." });
      return;
    }
    const enrollmentResult = await pool.query(
      `SELECT id FROM course_enrollments
        WHERE course_id = $1 AND employee_user_id = $2
          AND status IN ('enrolled', 'completed')`,
      [session.courseId, body.data.employeeId],
    );
    if (!enrollmentResult.rowCount) {
      response.status(409).json({
        error: "The employee must have a confirmed seat before attendance can be recorded.",
      });
      return;
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO course_attendance
           (session_id, employee_user_id, marked_by_id, present)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (session_id, employee_user_id)
         DO UPDATE SET present = EXCLUDED.present, marked_by_id = EXCLUDED.marked_by_id,
                       marked_at = now()`,
        [
          params.data.sessionId,
          body.data.employeeId,
          actor.id,
          body.data.present,
        ],
      );
      const progress = await client.query<{ total: number; attended: number }>(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE mark.present)::int AS attended
           FROM course_sessions session
           LEFT JOIN course_attendance mark
             ON mark.session_id = session.id
            AND mark.employee_user_id = $2
          WHERE session.course_id = $1`,
        [session.courseId, body.data.employeeId],
      );
      const total = Number(progress.rows[0]?.total ?? 0);
      const attended = Number(progress.rows[0]?.attended ?? 0);
      const status =
        total > 0 && attended / total >= ATTENDANCE_COMPLETION_THRESHOLD
          ? "completed"
          : "enrolled";
      await client.query(
        `UPDATE course_enrollments SET status = $1
          WHERE course_id = $2 AND employee_user_id = $3
            AND status IN ('enrolled', 'completed')`,
        [status, session.courseId, body.data.employeeId],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    response.json(MarkAttendanceResponse.parse({ ok: true }));
  },
);

router.get(
  "/hr/attendance",
  requirePortalAuth,
  requirePortalRole("hr"),
  async (_request, response): Promise<void> => {
    const attendees = await loadAttendees();
    response.json(GetHrAttendanceReportResponse.parse(attendees));
  },
);

export default router;
