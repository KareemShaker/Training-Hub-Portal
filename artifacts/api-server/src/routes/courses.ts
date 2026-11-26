import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import {
  CreateCourseBody,
  CreateCourseResponse,
  GetCourseParams,
  GetCourseResponse,
  GetDashboardSummaryResponse,
  ListCoursesQueryParams,
  ListCoursesResponse,
  ListInstructorCoursesResponse,
  UpdateCourseBody,
  UpdateCourseParams,
  UpdateCourseResponse,
  type Course,
  type CourseInput,
} from "@workspace/api-zod";
import {
  getPortalActor,
  requirePortalAuth,
  requirePortalRole,
} from "../lib/portal-auth";
import { getCourse, listCoursesFor } from "../lib/training-data";

const router: IRouter = Router();

function parsePathId(value: string | string[] | undefined): number | null {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function validateSchedule(input: CourseInput): string | null {
  if (!Number.isFinite(input.durationHours) || input.durationHours <= 0) {
    return "Course duration must be greater than zero.";
  }
  if (!Number.isInteger(input.maxStudents) || input.maxStudents < 1) {
    return "Maximum student count must be at least one.";
  }
  if (input.deliveryMode === "in_person") {
    if (!input.roomName?.trim() || !input.roomCapacity || input.roomCapacity < 1) {
      return "In-person courses need a room name and physical room capacity.";
    }
  } else if (!input.meetingLink) {
    return "Virtual courses need a meeting link.";
  }
  if (input.sessions.length === 0) {
    return "Add at least one class session.";
  }
  const now = Date.now();
  for (const session of input.sessions) {
    const startsAt = new Date(session.startsAt).getTime();
    const endsAt = new Date(session.endsAt).getTime();
    if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || endsAt <= startsAt) {
      return "Every class session must have a valid end time after its start time.";
    }
    if (startsAt < now) {
      return "Class sessions must be scheduled in the future.";
    }
  }
  return null;
}

function normalizeCourseInput(input: CourseInput): CourseInput {
  return input.deliveryMode === "in_person"
    ? { ...input, roomName: input.roomName?.trim() ?? "", meetingLink: null }
    : { ...input, roomName: null, roomCapacity: null };
}

async function validatePrerequisites(
  courseId: number | null,
  prerequisiteIds: number[],
): Promise<string | null> {
  const uniqueIds = new Set(prerequisiteIds);
  if (uniqueIds.size !== prerequisiteIds.length) {
    return "Each prerequisite can only be added once.";
  }
  if (courseId !== null && uniqueIds.has(courseId)) {
    return "A course cannot be its own prerequisite.";
  }
  if (uniqueIds.size === 0) return null;

  const { rows } = await pool.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM courses WHERE id = ANY($1::int[])",
    [[...uniqueIds]],
  );
  if (Number(rows[0]?.count ?? 0) !== uniqueIds.size) {
    return "One or more prerequisite courses could not be found.";
  }
  return null;
}

async function saveCourse(
  input: CourseInput,
  instructorId: number,
  courseId: number | null = null,
  replaceSessions = true,
  replacePrerequisites = true,
): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let savedCourseId = courseId;
    if (savedCourseId === null) {
      const inserted = await client.query<{ id: number }>(
        `INSERT INTO courses
           (name, description, delivery_mode, room_name, room_capacity,
            meeting_link, max_students, duration_hours, created_by_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id`,
        [
          input.name.trim(),
          input.description.trim(),
          input.deliveryMode,
          input.roomName,
          input.roomCapacity,
          input.meetingLink,
          input.maxStudents,
          input.durationHours,
          instructorId,
        ],
      );
      savedCourseId = inserted.rows[0]!.id;
    } else {
      await client.query(
        `UPDATE courses
            SET name = $1, description = $2, delivery_mode = $3,
                room_name = $4, room_capacity = $5, meeting_link = $6,
                max_students = $7, duration_hours = $8
          WHERE id = $9`,
        [
          input.name.trim(),
          input.description.trim(),
          input.deliveryMode,
          input.roomName,
          input.roomCapacity,
          input.meetingLink,
          input.maxStudents,
          input.durationHours,
          savedCourseId,
        ],
      );
      if (replacePrerequisites) {
        await client.query(
          "DELETE FROM course_prerequisites WHERE course_id = $1",
          [savedCourseId],
        );
      }
      if (replaceSessions) {
        await client.query("DELETE FROM course_sessions WHERE course_id = $1", [
          savedCourseId,
        ]);
      }
    }

    if (courseId === null || replacePrerequisites) {
      for (const prerequisiteCourseId of input.prerequisiteCourseIds ?? []) {
        await client.query(
          `INSERT INTO course_prerequisites (course_id, prerequisite_course_id)
           VALUES ($1, $2)`,
          [savedCourseId, prerequisiteCourseId],
        );
      }
    }
    if (courseId === null || replaceSessions) {
      for (const session of input.sessions) {
        await client.query(
          `INSERT INTO course_sessions (course_id, starts_at, ends_at)
           VALUES ($1, $2, $3)`,
          [savedCourseId, session.startsAt, session.endsAt],
        );
      }
    }
    await client.query("COMMIT");
    return savedCourseId;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

router.get(
  "/courses",
  requirePortalAuth,
  requirePortalRole("employee"),
  async (request, response): Promise<void> => {
    const actor = getPortalActor(request)!;
    const parsed = ListCoursesQueryParams.safeParse(request.query);
    if (!parsed.success) {
      response.status(400).json({ error: parsed.error.message });
      return;
    }
    const filters = parsed.data;
    let courses = await listCoursesFor(actor.id, filters);
    if (filters.availability === "open") {
      courses = courses.filter(
        (course) => course.openSeats > 0 && course.enrollmentStatus === null,
      );
    } else if (filters.availability === "waitlist") {
      courses = courses.filter(
        (course) => course.openSeats === 0 && course.enrollmentStatus === null,
      );
    }
    response.json(ListCoursesResponse.parse(courses));
  },
);

router.post(
  "/courses",
  requirePortalAuth,
  requirePortalRole("instructor"),
  async (request, response): Promise<void> => {
    const actor = getPortalActor(request)!;
    const parsed = CreateCourseBody.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: parsed.error.message });
      return;
    }
    const input = normalizeCourseInput(parsed.data);
    const schedulingError = validateSchedule(input);
    if (schedulingError) {
      response.status(400).json({ error: schedulingError });
      return;
    }
    const prerequisiteError = await validatePrerequisites(
      null,
      input.prerequisiteCourseIds ?? [],
    );
    if (prerequisiteError) {
      response.status(400).json({ error: prerequisiteError });
      return;
    }

    const courseId = await saveCourse(input, actor.id);
    const course = await getCourse(courseId, actor.id);
    response.status(201).json(CreateCourseResponse.parse(course));
  },
);

router.get(
  "/courses/:courseId",
  requirePortalAuth,
  requirePortalRole("employee"),
  async (request, response): Promise<void> => {
    const parsed = GetCourseParams.safeParse(request.params);
    if (!parsed.success) {
      response.status(400).json({ error: parsed.error.message });
      return;
    }
    const actor = getPortalActor(request)!;
    const course = await getCourse(parsed.data.courseId, actor.id);
    if (!course) {
      response.status(404).json({ error: "Course not found." });
      return;
    }
    response.json(GetCourseResponse.parse(course));
  },
);

router.patch(
  "/courses/:courseId",
  requirePortalAuth,
  requirePortalRole("instructor"),
  async (request, response): Promise<void> => {
    const params = UpdateCourseParams.safeParse(request.params);
    const patch = UpdateCourseBody.safeParse(request.body);
    if (!params.success) {
      response.status(400).json({ error: params.error.message });
      return;
    }
    if (!patch.success) {
      response.status(400).json({ error: patch.error.message });
      return;
    }

    const actor = getPortalActor(request)!;
    const { rows } = await pool.query<{
      id: number;
      createdById: number | null;
      name: string;
      description: string;
      deliveryMode: "in_person" | "virtual";
      roomName: string | null;
      roomCapacity: number | null;
      meetingLink: string | null;
      maxStudents: number;
      durationHours: number;
    }>(
      `SELECT id, created_by_id AS "createdById", name, description,
              delivery_mode AS "deliveryMode", room_name AS "roomName",
              room_capacity AS "roomCapacity", meeting_link AS "meetingLink",
              max_students AS "maxStudents", duration_hours AS "durationHours"
         FROM courses WHERE id = $1`,
      [params.data.courseId],
    );
    const existing = rows[0];
    if (!existing) {
      response.status(404).json({ error: "Course not found." });
      return;
    }
    if (actor.role !== "hr" && existing.createdById !== actor.id) {
      response.status(403).json({ error: "You can only update your own courses." });
      return;
    }

    const [sessionRows, prerequisiteRows, enrollmentCount, attendanceCount] = await Promise.all([
      pool.query(
        `SELECT starts_at AS "startsAt", ends_at AS "endsAt"
           FROM course_sessions WHERE course_id = $1 ORDER BY starts_at`,
        [existing.id],
      ),
      pool.query<{ prerequisiteCourseId: number }>(
        `SELECT prerequisite_course_id AS "prerequisiteCourseId"
           FROM course_prerequisites WHERE course_id = $1`,
        [existing.id],
      ),
      pool.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM course_enrollments
          WHERE course_id = $1 AND status <> 'waitlisted'`,
        [existing.id],
      ),
      pool.query<{ count: number }>(
        `SELECT count(*)::int AS count
           FROM course_attendance attendance
           JOIN course_sessions session ON session.id = attendance.session_id
          WHERE session.course_id = $1`,
        [existing.id],
      ),
    ]);

    const baseInput: CourseInput = {
      name: existing.name,
      description: existing.description,
      deliveryMode: existing.deliveryMode,
      roomName: existing.roomName,
      roomCapacity: existing.roomCapacity,
      meetingLink: existing.meetingLink,
      maxStudents: existing.maxStudents,
      durationHours: existing.durationHours,
      prerequisiteCourseIds: prerequisiteRows.rows.map(
        (item) => item.prerequisiteCourseId,
      ),
      sessions: sessionRows.rows.map((session) => ({
        startsAt: new Date(session.startsAt),
        endsAt: new Date(session.endsAt),
      })),
    };
    const mergedInput = normalizeCourseInput({ ...baseInput, ...patch.data });
    const schedulingError = validateSchedule(mergedInput);
    if (schedulingError) {
      response.status(400).json({ error: schedulingError });
      return;
    }
    const prerequisiteError = await validatePrerequisites(
      existing.id,
      mergedInput.prerequisiteCourseIds ?? [],
    );
    if (prerequisiteError) {
      response.status(400).json({ error: prerequisiteError });
      return;
    }
    if (
      (Number(enrollmentCount.rows[0]?.count ?? 0) > 0 ||
        Number(attendanceCount.rows[0]?.count ?? 0) > 0) &&
      patch.data.sessions !== undefined
    ) {
      response.status(409).json({
        error: "Scheduled sessions cannot be replaced after enrollment begins.",
      });
      return;
    }

    const savedId = await saveCourse(
      mergedInput,
      actor.id,
      existing.id,
      patch.data.sessions !== undefined,
      patch.data.prerequisiteCourseIds !== undefined,
    );
    const course = await getCourse(savedId, actor.id);
    response.json(UpdateCourseResponse.parse(course));
  },
);

router.get(
  "/instructor/courses",
  requirePortalAuth,
  requirePortalRole("instructor"),
  async (request, response): Promise<void> => {
    const actor = getPortalActor(request)!;
    const { rows } = await pool.query<{
      id: number;
      createdById: number | null;
    }>(
      `SELECT id, created_by_id AS "createdById"
         FROM courses
        ORDER BY created_at DESC, id DESC`,
    );
    const courses = await Promise.all(
      rows.map(async (row) => {
        const course = await getCourse(row.id, actor.id);
        return course ? { ...course, canManage: row.createdById === actor.id } : null;
      }),
    );
    response.json(
      ListInstructorCoursesResponse.parse(
        courses.filter((course) => course !== null),
      ),
    );
  },
);

router.get(
  "/dashboard",
  requirePortalAuth,
  requirePortalRole("employee"),
  async (request, response): Promise<void> => {
    const actor = getPortalActor(request)!;
    const courses = await listCoursesFor(actor.id);
    const notificationResult = await pool.query(
      `SELECT id, title, message, created_at AS "createdAt", kind, simulated
         FROM portal_notifications WHERE user_id = $1
        ORDER BY created_at DESC LIMIT 5`,
      [actor.id],
    );

    let enrollmentCount = 0;
    let waitlistCount = 0;
    let completionPercent = 0;
    if (actor.role === "employee") {
      const { rows } = await pool.query<{
        enrollmentCount: number;
        waitlistCount: number;
        completionCount: number;
      }>(
        `SELECT count(*) FILTER (WHERE status <> 'waitlisted')::int AS "enrollmentCount",
                count(*) FILTER (WHERE status = 'waitlisted')::int AS "waitlistCount",
                count(*) FILTER (WHERE status = 'completed')::int AS "completionCount"
           FROM course_enrollments WHERE employee_user_id = $1`,
        [actor.id],
      );
      enrollmentCount = Number(rows[0]?.enrollmentCount ?? 0);
      waitlistCount = Number(rows[0]?.waitlistCount ?? 0);
      completionPercent =
        enrollmentCount > 0
          ? Math.round((Number(rows[0]?.completionCount ?? 0) / enrollmentCount) * 100)
          : 0;
    } else {
      const { rows } = await pool.query<{
        courseCount: number;
        enrollmentCount: number;
        waitlistCount: number;
        completionCount: number;
      }>(
        `SELECT count(DISTINCT c.id)::int AS "courseCount",
                count(e.id) FILTER (WHERE e.status <> 'waitlisted')::int AS "enrollmentCount",
                count(e.id) FILTER (WHERE e.status = 'waitlisted')::int AS "waitlistCount",
                count(e.id) FILTER (WHERE e.status = 'completed')::int AS "completionCount"
           FROM courses c
           LEFT JOIN course_enrollments e ON e.course_id = c.id
          WHERE ($1::text = 'hr' OR c.created_by_id = $2)`,
        [actor.role, actor.id],
      );
      enrollmentCount = Number(rows[0]?.enrollmentCount ?? 0);
      waitlistCount = Number(rows[0]?.waitlistCount ?? 0);
      completionPercent =
        enrollmentCount > 0
          ? Math.round((Number(rows[0]?.completionCount ?? 0) / enrollmentCount) * 100)
          : 0;
    }

    let upcomingCourses = courses;
    if (actor.role === "instructor") {
      const { rows } = await pool.query<{ id: number }>(
        "SELECT id FROM courses WHERE created_by_id = $1 ORDER BY created_at DESC",
        [actor.id],
      );
      const ownIds = new Set(rows.map((row) => row.id));
      upcomingCourses = courses.filter((course) => ownIds.has(course.id));
    }

    const courseCount =
      actor.role === "employee"
        ? courses.length
        : actor.role === "hr"
          ? courses.length
          : upcomingCourses.length;
    const summary = {
      role: actor.role,
      courseCount,
      enrollmentCount,
      waitlistCount,
      completionPercent,
      upcomingCourses: upcomingCourses.slice(0, 4),
      recentNotifications: notificationResult.rows.map((notification) => ({
        ...notification,
        createdAt: new Date(notification.createdAt).toISOString(),
      })),
    };
    response.json(GetDashboardSummaryResponse.parse(summary));
  },
);

export default router;
