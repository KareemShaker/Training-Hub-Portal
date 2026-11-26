import {
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const portalUsersTable = pgTable(
  "portal_users",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    companyEmail: text("company_email").notNull(),
    employeeId: text("employee_id").notNull(),
    department: text("department").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: text("role").notNull().default("employee"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("portal_users_email_unique").on(table.companyEmail),
    uniqueIndex("portal_users_employee_id_unique").on(table.employeeId),
    index("portal_users_department_idx").on(table.department),
  ],
);

export const portalSessionsTable = pgTable(
  "portal_sessions",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => portalUsersTable.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("portal_sessions_token_hash_unique").on(table.tokenHash),
    index("portal_sessions_user_id_idx").on(table.userId),
    index("portal_sessions_expiry_idx").on(table.expiresAt),
  ],
);

export type PortalUser = typeof portalUsersTable.$inferSelect;
