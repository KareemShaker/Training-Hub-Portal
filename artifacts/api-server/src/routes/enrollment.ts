import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import {
  EnrollInCourseParams,
  EnrollInCourseResponse,
  ListMyEnrollmentsResponse,
  WithdrawFromCourseParams,
  WithdrawFromCourseResponse,
} from "@workspace/api-zod";
import {
  getPortalActor,
  requirePortalAuth,
  requirePortalRole,
} from "../lib/portal-auth";
import { ATTENDANCE_COMPLETION_THRESHOLD } from "../lib/training-rules";

const router: IRouter = Router();

router.post(
  "/courses/:courseId/enroll",
  requirePortalAuth,
  requirePortalRole("employee"),
  async (request, response): Promise<void> => {
    const params = EnrollInCourseParams.safeParse(request.params);
    if (!params.success) {
      response.status(400).json({ error: params.error.message });
      return;
    }
    const actor = getPortalActor(request)!;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const courseResult = await client.query<{
        id: number;
        name: string;
        maxStudents: number;
      }>(
        `SELECT id, name, max_students AS "maxStudents"
           FROM courses WHERE id = $1 FOR UPDATE`,
        [params.data.courseId],
      );
      const course = courseResult.rows[0];
      if (!course) {
        await client.query("ROLLBACK");
        response.status(404).json({ error: "Course not found." });
        return;
      }

      const prerequisiteResult = await client.query<{ courseId: number }>(
        `SELECT relation.prerequisite_course_id AS "courseId"
           FROM course_prerequisites relation
          WHERE relation.course_id = $1`,
        [course.id],
      );
      if (prerequisiteResult.rows.length > 0) {
        const completedResult = await client.query<{ courseId: number }>(
          `SELECT session.course_id AS "courseId"
             FROM course_sessions session
             LEFT JOIN course_attendance attendance
               ON attendance.session_id = session.id
              AND attendance.employee_user_id = $1
            WHERE session.course_id = ANY($2::int[])
            GROUP BY session.course_id
           HAVING count(*) > 0
              AND count(*) FILTER (WHERE attendance.present)::float / count(*) >= ${ATTENDANCE_COMPLETION_THRESHOLD}`,
          [actor.id, prerequisiteResult.rows.map((row) => row.courseId)],
        );
        const completed = new Set(
          completedResult.rows.map((row) => Number(row.courseId)),
        );
        const unmet = prerequisiteResult.rows.some(
          (row) => !completed.has(Number(row.courseId)),
        );
        if (unmet) {
          await client.query("ROLLBACK");
          response.status(409).json({
            error: "Complete every prerequisite course before enrolling.",
          });
          return;
        }
      }

      const existing = await client.query(
        `SELECT id FROM course_enrollments
          WHERE course_id = $1 AND employee_user_id = $2`,
        [course.id, actor.id],
      );
      if (existing.rowCount) {
        await client.query("ROLLBACK");
        response.status(409).json({ error: "You already have a place in this course." });
        return;
      }

      const enrolledResult = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM course_enrollments
          WHERE course_id = $1 AND status IN ('enrolled', 'completed')`,
        [course.id],
      );
      const isFull = Number(enrolledResult.rows[0]?.count ?? 0) >= course.maxStudents;
      let waitlistPosition: number | null = null;
      if (isFull) {
        const positionResult = await client.query<{ nextPosition: number }>(
          `SELECT COALESCE(max(waitlist_position), 0)::int + 1 AS "nextPosition"
             FROM course_enrollments
            WHERE course_id = $1 AND status = 'waitlisted'`,
          [course.id],
        );
        waitlistPosition = Number(positionResult.rows[0]?.nextPosition ?? 1);
      }

      const status = isFull ? "waitlisted" : "enrolled";
      const inserted = await client.query<{
        id: number;
        createdAt: Date;
      }>(
        `INSERT INTO course_enrollments
           (course_id, employee_user_id, status, waitlist_position)
         VALUES ($1, $2, $3, $4)
         RETURNING id, created_at AS "createdAt"`,
        [course.id, actor.id, status, waitlistPosition],
      );
      const notification = isFull
        ? {
            title: "You’re on the waitlist",
            message: `You’ve been added to the waitlist for ${course.name}.`,
            kind: "waitlist_joined",
          }
        : {
            title: "Enrollment confirmed",
            message: `You’re enrolled in ${course.name}. Your scheduled sessions are ready to add to your calendar.`,
            kind: "enrollment_confirmed",
          };
      await client.query(
        `INSERT INTO portal_notifications (user_id, title, message, kind, simulated)
         VALUES ($1, $2, $3, $4, true)`,
        [actor.id, notification.title, notification.message, notification.kind],
      );
      await client.query("COMMIT");

      const sessionResult = await pool.query(
        `SELECT id, starts_at AS "startsAt", ends_at AS "endsAt"
           FROM course_sessions WHERE course_id = $1 ORDER BY starts_at`,
        [course.id],
      );
      response.status(201).json(
        EnrollInCourseResponse.parse({
          id: inserted.rows[0]!.id,
          courseId: course.id,
          courseName: course.name,
          status,
          createdAt: new Date(inserted.rows[0]!.createdAt).toISOString(),
          sessions: sessionResult.rows.map((session) => ({
            id: session.id,
            startsAt: new Date(session.startsAt).toISOString(),
            endsAt: new Date(session.endsAt).toISOString(),
          })),
          attendancePercent: 0,
          completed: false,
          notificationMode: "simulated_in_app",
        }),
      );
    } catch (error) {
      await client.query("ROLLBACK");
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? String(error.code)
          : "";
      if (code === "23505") {
        response.status(409).json({ error: "You already have a place in this course." });
        return;
      }
      throw error;
    } finally {
      client.release();
    }
  },
);

router.post(
  "/courses/:courseId/withdraw",
  requirePortalAuth,
  requirePortalRole("employee"),
  async (request, response): Promise<void> => {
    const params = WithdrawFromCourseParams.safeParse(request.params);
    if (!params.success) {
      response.status(400).json({ error: params.error.message });
      return;
    }
    const actor = getPortalActor(request)!;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const courseResult = await client.query<{ name: string }>(
        "SELECT name FROM courses WHERE id = $1 FOR UPDATE",
        [params.data.courseId],
      );
      const course = courseResult.rows[0];
      const enrollmentResult = await client.query<{ id: number; status: string }>(
        `SELECT id, status FROM course_enrollments
          WHERE course_id = $1 AND employee_user_id = $2 FOR UPDATE`,
        [params.data.courseId, actor.id],
      );
      const enrollment = enrollmentResult.rows[0];
      if (!course || !enrollment) {
        await client.query("ROLLBACK");
        response.status(404).json({ error: "Enrollment not found." });
        return;
      }
      if (enrollment.status === "completed") {
        await client.query("ROLLBACK");
        response.status(409).json({ error: "Completed courses cannot be withdrawn." });
        return;
      }
      await client.query(
        `DELETE FROM course_attendance
          WHERE employee_user_id = $1
            AND session_id IN (
              SELECT id FROM course_sessions WHERE course_id = $2
            )`,
        [actor.id, params.data.courseId],
      );
      await client.query("DELETE FROM course_enrollments WHERE id = $1", [
        enrollment.id,
      ]);

      if (enrollment.status === "enrolled") {
        const nextResult = await client.query<{
          id: number;
          employeeUserId: number;
        }>(
          `SELECT id, employee_user_id AS "employeeUserId"
             FROM course_enrollments
            WHERE course_id = $1 AND status = 'waitlisted'
            ORDER BY waitlist_position, created_at
            LIMIT 1
            FOR UPDATE`,
          [params.data.courseId],
        );
        const next = nextResult.rows[0];
        if (next) {
          await client.query(
            `UPDATE course_enrollments
                SET status = 'enrolled', waitlist_position = NULL
              WHERE id = $1`,
            [next.id],
          );
          await client.query(
            `INSERT INTO portal_notifications (user_id, title, message, kind, simulated)
             VALUES ($1, 'A course seat opened up', $2, 'waitlist_promoted', true)`,
            [
              next.employeeUserId,
              `A seat opened in ${course.name}; your enrollment is now confirmed.`,
            ],
          );
        }
      }
      await client.query("COMMIT");
      response.json(WithdrawFromCourseResponse.parse({ ok: true }));
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },
);

router.get(
  "/my/enrollments",
  requirePortalAuth,
  requirePortalRole("employee"),
  async (request, response): Promise<void> => {
    const actor = getPortalActor(request)!;
    const { rows } = await pool.query<{
      id: number;
      courseId: number;
      courseName: string;
      status: string;
      createdAt: Date;
    }>(
      `SELECT enrollment.id, enrollment.course_id AS "courseId",
              course.name AS "courseName", enrollment.status,
              enrollment.created_at AS "createdAt"
         FROM course_enrollments enrollment
         JOIN courses course ON course.id = enrollment.course_id
        WHERE enrollment.employee_user_id = $1
        ORDER BY enrollment.created_at DESC`,
      [actor.id],
    );

    const enrollments = await Promise.all(
      rows.map(async (enrollment) => {
        const [sessions, attendance] = await Promise.all([
          pool.query(
            `SELECT id, starts_at AS "startsAt", ends_at AS "endsAt"
               FROM course_sessions WHERE course_id = $1 ORDER BY starts_at`,
            [enrollment.courseId],
          ),
          pool.query<{ presentCount: number }>(
            `SELECT count(*) FILTER (WHERE mark.present)::int AS "presentCount"
               FROM course_sessions session
               LEFT JOIN course_attendance mark
                 ON mark.session_id = session.id
                AND mark.employee_user_id = $2
              WHERE session.course_id = $1`,
            [enrollment.courseId, actor.id],
          ),
        ]);
        const total = sessions.rowCount ?? 0;
        const present = Number(attendance.rows[0]?.presentCount ?? 0);
        const attendancePercent =
          total > 0 ? Math.round((present / total) * 100) : 0;
        const completed =
          enrollment.status !== "waitlisted" &&
          total > 0 &&
          present / total >= ATTENDANCE_COMPLETION_THRESHOLD;
        return {
          id: enrollment.id,
          courseId: enrollment.courseId,
          courseName: enrollment.courseName,
          status: completed ? "completed" : enrollment.status,
          createdAt: new Date(enrollment.createdAt).toISOString(),
          sessions: sessions.rows.map((session) => ({
            id: session.id,
            startsAt: new Date(session.startsAt).toISOString(),
            endsAt: new Date(session.endsAt).toISOString(),
          })),
          attendancePercent,
          completed,
          notificationMode: "simulated_in_app",
        };
      }),
    );
    response.json(ListMyEnrollmentsResponse.parse(enrollments));
  },
);

router.get(
  "/courses/:courseId/calendar.ics",
  requirePortalAuth,
  requirePortalRole("employee"),
  async (request, response): Promise<void> => {
    const parsed = EnrollInCourseParams.safeParse(request.params);
    if (!parsed.success) {
      response.status(400).json({ error: parsed.error.message });
      return;
    }
    const actor = getPortalActor(request)!;
    const { rows } = await pool.query<{ name: string; status: string }>(
      `SELECT course.name, enrollment.status
         FROM course_enrollments enrollment
         JOIN courses course ON course.id = enrollment.course_id
        WHERE enrollment.course_id = $1 AND enrollment.employee_user_id = $2
        LIMIT 1`,
      [parsed.data.courseId, actor.id],
    );
    const enrollment = rows[0];
    if (!enrollment || enrollment.status === "waitlisted") {
      response.status(403).json({ error: "Only confirmed course seats can be added to a calendar." });
      return;
    }
    const sessions = await pool.query<{
      id: number;
      startsAt: Date;
      endsAt: Date;
    }>(
      `SELECT id, starts_at AS "startsAt", ends_at AS "endsAt"
         FROM course_sessions WHERE course_id = $1 ORDER BY starts_at`,
      [parsed.data.courseId],
    );
    const escapeIcs = (value: string) =>
      value.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
    const icsDate = (value: Date) =>
      new Date(value)
        .toISOString()
        .replace(/[-:]/g, "")
        .replace(/\.\d{3}Z$/, "Z");
    const events = sessions.rows
      .map((session) =>
        [
          "BEGIN:VEVENT",
          `UID:training-${parsed.data.courseId}-${session.id}@portal`,
          `DTSTAMP:${icsDate(new Date())}`,
          `DTSTART:${icsDate(session.startsAt)}`,
          `DTEND:${icsDate(session.endsAt)}`,
          `SUMMARY:${escapeIcs(enrollment.name)}`,
          "END:VEVENT",
        ].join("\r\n"),
      )
      .join("\r\n");
    const filename = enrollment.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    response
      .type("text/calendar")
      .set("Content-Disposition", `attachment; filename="${filename || "course"}.ics"`)
      .send(
        `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Training Portal//EN\r\nCALSCALE:GREGORIAN\r\n${events}\r\nEND:VCALENDAR\r\n`,
      );
  },
);

export default router;
