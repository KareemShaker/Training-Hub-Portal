import {
  doublePrecision,
  index,
  integer,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { portalUsersTable } from "./portal-users";

export const coursesTable = pgTable(
  "courses",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    deliveryMode: text("delivery_mode").notNull(),
    roomName: text("room_name"),
    roomCapacity: integer("room_capacity"),
    meetingLink: text("meeting_link"),
    maxStudents: integer("max_students").notNull(),
    durationHours: doublePrecision("duration_hours").notNull(),
    createdById: integer("created_by_id").references(() => portalUsersTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("courses_created_by_idx").on(table.createdById),
    index("courses_delivery_mode_idx").on(table.deliveryMode),
  ],
);

export const courseSessionsTable = pgTable(
  "course_sessions",
  {
    id: serial("id").primaryKey(),
    courseId: integer("course_id")
      .notNull()
      .references(() => coursesTable.id, { onDelete: "cascade" }),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("course_sessions_course_id_idx").on(table.courseId)],
);

export const coursePrerequisitesTable = pgTable(
  "course_prerequisites",
  {
    courseId: integer("course_id")
      .notNull()
      .references(() => coursesTable.id, { onDelete: "cascade" }),
    prerequisiteCourseId: integer("prerequisite_course_id")
      .notNull()
      .references(() => coursesTable.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({
      columns: [table.courseId, table.prerequisiteCourseId],
      name: "course_prerequisites_pk",
    }),
    index("course_prerequisites_prerequisite_idx").on(
      table.prerequisiteCourseId,
    ),
  ],
);
