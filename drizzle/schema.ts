import { index, int, mysqlEnum, mysqlTable, text, timestamp, varchar } from "drizzle-orm/mysql-core";

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export const adminAccounts = mysqlTable("store_admin_accounts", {
  id: int("id").primaryKey(),
  username: varchar("username", { length: 40 }).notNull().unique(),
  passwordSalt: varchar("password_salt", { length: 32 }).notNull(),
  passwordHash: varchar("password_hash", { length: 128 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const adminSessions = mysqlTable("store_admin_sessions", {
  id: int("id").autoincrement().primaryKey(),
  adminId: int("admin_id").notNull(),
  tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const categories = mysqlTable("store_categories", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => [index("store_categories_name_idx").on(table.name)]);

export const products = mysqlTable("store_products", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  imageUrl: varchar("image_url", { length: 700 }).notNull(),
  categoryId: int("category_id"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => [index("store_products_category_idx").on(table.categoryId)]);

export const promotions = mysqlTable("store_promotions", {
  id: int("id").autoincrement().primaryKey(),
  text: text("text").notNull(),
  isVisible: int("is_visible").default(1).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const storeSettings = mysqlTable("store_settings", {
  id: int("id").primaryKey(),
  siteName: varchar("site_name", { length: 120 }).notNull(),
  logoUrl: varchar("logo_url", { length: 700 }).notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

export const orders = mysqlTable("store_orders", {
  id: int("id").autoincrement().primaryKey(),
  customerName: varchar("customer_name", { length: 120 }).notNull(),
  customerPhone: varchar("customer_phone", { length: 40 }).notNull(),
  deliveryAddress: text("delivery_address").notNull(),
  status: mysqlEnum("status", ["received", "in_transit", "delivered"]).default("received").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => [
  index("store_orders_created_idx").on(table.createdAt),
  index("store_orders_status_idx").on(table.status),
]);

export const orderItems = mysqlTable("store_order_items", {
  id: int("id").autoincrement().primaryKey(),
  orderId: int("order_id").notNull(),
  productId: int("product_id"),
  productName: varchar("product_name", { length: 120 }).notNull(),
  quantity: int("quantity").notNull(),
}, table => [index("store_order_items_order_idx").on(table.orderId)]);

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export type StoreOrderStatus = typeof orders.$inferSelect.status;
