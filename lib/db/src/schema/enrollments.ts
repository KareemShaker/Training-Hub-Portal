import {
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { coursesTable, courseSessionsTable } from "./courses";
import { portalUsersTable } from "./portal-users";

export const enrollmentsTable = pgTable(
  "course_enrollments",
  {
    id: serial("id").primaryKey(),
    courseId: integer("course_id")
      .notNull()
      .references(() => coursesTable.id, { onDelete: "cascade" }),
    employeeUserId: integer("employee_user_id")
      .notNull()
      .references(() => portalUsersTable.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("enrolled"),
    waitlistPosition: integer("waitlist_position"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("course_enrollments_course_employee_unique").on(
      table.courseId,
      table.employeeUserId,
    ),
    index("course_enrollments_course_status_idx").on(
      table.courseId,
      table.status,
    ),
    index("course_enrollments_employee_idx").on(table.employeeUserId),
  ],
);

export const attendanceTable = pgTable(
  "course_attendance",
  {
    id: serial("id").primaryKey(),
    sessionId: integer("session_id")
      .notNull()
      .references(() => courseSessionsTable.id, { onDelete: "cascade" }),
    employeeUserId: integer("employee_user_id")
      .notNull()
      .references(() => portalUsersTable.id, { onDelete: "cascade" }),
    markedById: integer("marked_by_id")
      .notNull()
      .references(() => portalUsersTable.id, { onDelete: "restrict" }),
    present: boolean("present").notNull(),
    markedAt: timestamp("marked_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("course_attendance_session_employee_unique").on(
      table.sessionId,
      table.employeeUserId,
    ),
    index("course_attendance_employee_idx").on(table.employeeUserId),
  ],
);

export const notificationsTable = pgTable(
  "portal_notifications",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => portalUsersTable.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    message: text("message").notNull(),
    kind: text("kind").notNull(),
    simulated: boolean("simulated").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("portal_notifications_user_created_idx").on(
      table.userId,
      table.createdAt,
    ),
  ],
);
