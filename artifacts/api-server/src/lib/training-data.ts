import { pool } from "@workspace/db";
import { ATTENDANCE_COMPLETION_THRESHOLD } from "./training-rules";
import {
  ListCoursesResponseItem,
  type Course,
} from "@workspace/api-zod";

type CourseRow = {
  id: number;
  name: string;
  description: string;
  deliveryMode: "in_person" | "virtual";
  roomName: string | null;
  roomCapacity: number | null;
  meetingLink: string | null;
  maxStudents: number;
  durationHours: number;
  instructor: string;
};

export async function getCourse(
  courseId: number,
  currentUserId: number,
): Promise<Course | null> {
  const { rows } = await pool.query<CourseRow>(
    `SELECT c.id, c.name, c.description,
            c.delivery_mode AS "deliveryMode",
            c.room_name AS "roomName",
            c.room_capacity AS "roomCapacity",
            c.meeting_link AS "meetingLink",
            c.max_students AS "maxStudents",
            c.duration_hours AS "durationHours",
            COALESCE(u.name, 'Training team') AS instructor
       FROM courses c
       LEFT JOIN portal_users u ON u.id = c.created_by_id
      WHERE c.id = $1
      LIMIT 1`,
    [courseId],
  );
  const row = rows[0];
  if (!row) return null;

  const [sessionResult, prerequisiteResult, countResult, enrollmentResult] =
    await Promise.all([
      pool.query(
        `SELECT id, starts_at AS "startsAt", ends_at AS "endsAt"
           FROM course_sessions
          WHERE course_id = $1
          ORDER BY starts_at`,
        [courseId],
      ),
      pool.query<{
        id: number;
        name: string;
        completed: boolean;
      }>(
        `SELECT prerequisite.id, prerequisite.name,
                COALESCE(attendance.present_count::float / NULLIF(total.session_count, 0) >= ${ATTENDANCE_COMPLETION_THRESHOLD}, false) AS completed
           FROM course_prerequisites relation
           JOIN courses prerequisite ON prerequisite.id = relation.prerequisite_course_id
           LEFT JOIN LATERAL (
             SELECT count(*)::int AS session_count
               FROM course_sessions
              WHERE course_id = prerequisite.id
           ) total ON true
           LEFT JOIN LATERAL (
             SELECT count(*) FILTER (WHERE mark.present)::int AS present_count
               FROM course_sessions session
               LEFT JOIN course_attendance mark
                 ON mark.session_id = session.id
                AND mark.employee_user_id = $2
              WHERE session.course_id = prerequisite.id
           ) attendance ON true
          WHERE relation.course_id = $1
          ORDER BY prerequisite.name`,
        [courseId, currentUserId],
      ),
      pool.query<{ status: string; count: number }>(
        `SELECT status, count(*)::int AS count
           FROM course_enrollments
          WHERE course_id = $1
          GROUP BY status`,
        [courseId],
      ),
      pool.query<{ status: string }>(
        `SELECT status
           FROM course_enrollments
          WHERE course_id = $1 AND employee_user_id = $2
          LIMIT 1`,
        [courseId, currentUserId],
      ),
    ]);

  const sessions = sessionResult.rows.map((session) => ({
    ...session,
    startsAt: new Date(session.startsAt).toISOString(),
    endsAt: new Date(session.endsAt).toISOString(),
  }));
  const prerequisites = prerequisiteResult.rows;
  const counts = new Map(
    countResult.rows.map((item) => [item.status, Number(item.count)]),
  );
  const enrolledCount = (counts.get("enrolled") ?? 0) + (counts.get("completed") ?? 0);
  const waitlistCount = counts.get("waitlisted") ?? 0;
  const enrollmentStatus = enrollmentResult.rows[0]?.status ?? null;

  return ListCoursesResponseItem.parse({
    ...row,
    sessions: sessions.map((session) => ({
      id: session.id,
      startsAt: session.startsAt,
      endsAt: session.endsAt,
    })),
    prerequisites,
    prerequisitesMet: prerequisites.every((item) => item.completed),
    enrolledCount,
    waitlistCount,
    openSeats: Math.max(0, row.maxStudents - enrolledCount),
    enrollmentStatus,
  });
}

export async function listCoursesFor(
  currentUserId: number,
  filters: {
    search?: string;
    deliveryMode?: string;
    department?: string;
  } = {},
): Promise<Course[]> {
  const search = filters.search?.trim();
  const department = filters.department?.trim();
  const values: unknown[] = [];
  const where: string[] = [];

  if (search) {
    values.push(`%${search}%`);
    where.push(`(c.name ILIKE $${values.length} OR c.description ILIKE $${values.length})`);
  }
  if (filters.deliveryMode) {
    values.push(filters.deliveryMode);
    where.push(`c.delivery_mode = $${values.length}`);
  }
  if (department) {
    values.push(`%${department}%`);
    where.push(`COALESCE(u.department, '') ILIKE $${values.length}`);
  }

  const { rows } = await pool.query<{ id: number }>(
    `SELECT c.id
       FROM courses c
       LEFT JOIN portal_users u ON u.id = c.created_by_id
       ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY c.created_at DESC, c.id DESC`,
    values,
  );
  const courses = await Promise.all(
    rows.map((item) => getCourse(item.id, currentUserId)),
  );
  return courses.filter((course): course is Course => course !== null);
}
