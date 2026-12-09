import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import express, { type Request, type Response, type NextFunction } from "express";
import { and, asc, desc, eq, gt, inArray } from "drizzle-orm";
import { adminSessions, categories, orderItems, orders, products, promotions, storeSettings } from "../drizzle/schema";
import { getDb } from "./db";
import { storagePutPublic } from "./storage";

const router = express.Router();
const COOKIE_NAME = "souk_admin_sid";
const SESSION_AGE_SECONDS = 60 * 60 * 24 * 7;
const IMAGE_LIMIT = 5 * 1024 * 1024;
const DEFAULT_SETTINGS = { siteName: "ليمون واشتال", logoUrl: "/lime.png" };
const ORDER_STATUSES = ["received", "in_transit", "delivered"] as const;
const failedLogins = new Map<string, { count: number; firstAt: number }>();

function dbOrThrow() {
  return getDb().then(db => {
    if (!db) throw new Error("قاعدة البيانات غير متاحة حاليًا.");
    return db;
  });
}

function getCookie(req: Request, name: string) {
  const header = req.headers.cookie;
  if (!header) return "";
  for (const part of header.split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) {
      try { return decodeURIComponent(value.join("=")); } catch { return ""; }
    }
  }
  return "";
}

function setSessionCookie(res: Response, token: string) {
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=${SESSION_AGE_SECONDS}`);
}

function clearSessionCookie(res: Response) {
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0`);
}

function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function sameOriginRequest(req: Request) {
  if (req.get("sec-fetch-site") === "cross-site") return false;
  const origin = req.get("origin");
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host;
    const allowedHosts = [req.get("host"), req.get("x-forwarded-host")].filter(Boolean);
    return allowedHosts.includes(originHost);
  } catch {
    return false;
  }
}

function secretsConfigured() {
  return Boolean(process.env.STORE_ADMIN_USERNAME && process.env.STORE_ADMIN_PASSWORD);
}

function equalSecret(actual: string, expected: string) {
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

async function createSession(res: Response) {
  const db = await dbOrThrow();
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  await db.insert(adminSessions).values({
    adminId: 1,
    tokenHash: tokenHash(token),
    expiresAt: new Date(now.getTime() + SESSION_AGE_SECONDS * 1000),
    createdAt: now,
  });
  setSessionCookie(res, token);
}

async function currentAdmin(req: Request) {
  const token = getCookie(req, COOKIE_NAME);
  if (!token || token.length > 200) return false;
  const db = await dbOrThrow();
  const [session] = await db.select({ id: adminSessions.id }).from(adminSessions).where(and(
    eq(adminSessions.tokenHash, tokenHash(token)),
    gt(adminSessions.expiresAt, new Date()),
  )).limit(1);
  return Boolean(session);
}

const requireAdmin = async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!sameOriginRequest(req)) return res.status(403).json({ error: "الطلب غير مسموح." });
    if (!await currentAdmin(req)) return res.status(401).json({ error: "سجّلي الدخول للمتابعة." });
    next();
  } catch (error) {
    next(error);
  }
};

function loginLimited(req: Request) {
  const now = Date.now();
  const key = req.ip || "unknown";
  const attempt = failedLogins.get(key);
  if (!attempt || now - attempt.firstAt > 15 * 60 * 1000) {
    failedLogins.set(key, { count: 0, firstAt: now });
    return false;
  }
  return attempt.count >= 6;
}

function recordFailedLogin(req: Request) {
  const now = Date.now();
  const key = req.ip || "unknown";
  const attempt = failedLogins.get(key);
  if (!attempt || now - attempt.firstAt > 15 * 60 * 1000) failedLogins.set(key, { count: 1, firstAt: now });
  else attempt.count += 1;
}

function sendServerError(res: Response, error: unknown) {
  console.error("[Storefront API]", error);
  const message = error instanceof Error ? error.message : "";
  const status = message.includes("قاعدة البيانات غير متاحة") || message.includes("Storage config missing") ? 503 : 500;
  res.status(status).json({ error: status === 503 ? "الخدمة غير متاحة حاليًا. أعيدي المحاولة لاحقًا." : "تعذّر إكمال الطلب." });
}

async function getSettings() {
  const db = await dbOrThrow();
  const [saved] = await db.select({ siteName: storeSettings.siteName, logoUrl: storeSettings.logoUrl })
    .from(storeSettings).where(eq(storeSettings.id, 1)).limit(1);
  return saved ?? DEFAULT_SETTINGS;
}

async function uploadImageDataUrl(image: unknown, keyPrefix: string) {
  if (typeof image !== "string") throw new Error("بيانات الصورة غير صالحة.");
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(image);
  if (!match) throw new Error("استخدمي صورة بصيغة JPG أو PNG أو WebP.");
  const mimeType = match[1];
  const buffer = Buffer.from(match[2], "base64");
  if (!buffer.length || buffer.length > IMAGE_LIMIT) throw new Error("يجب ألا يتجاوز حجم الصورة 5 ميغابايت.");
  const extension = mimeType === "image/jpeg" ? "jpg" : mimeType.split("/")[1];
  return storagePutPublic(`${keyPrefix}/${randomUUID()}.${extension}`, buffer, mimeType);
}

router.get("/storefront", async (_req, res) => {
  try {
    const db = await dbOrThrow();
    const [allProducts, visiblePromotions, allCategories, settings] = await Promise.all([
      db.select({ id: products.id, name: products.name, imageUrl: products.imageUrl, categoryId: products.categoryId })
        .from(products).orderBy(asc(products.id)),
      db.select({ id: promotions.id, text: promotions.text, isVisible: promotions.isVisible }).from(promotions)
        .where(eq(promotions.isVisible, 1)).orderBy(asc(promotions.id)),
      db.select({ id: categories.id, name: categories.name }).from(categories).orderBy(asc(categories.id)),
      getSettings(),
    ]);
    res.setHeader("Cache-Control", "no-store");
    res.json({ products: allProducts, promotions: visiblePromotions, categories: allCategories, settings });
  } catch (error) { sendServerError(res, error); }
});

router.post("/orders", async (req, res) => {
  try {
    if (!sameOriginRequest(req)) return res.status(403).json({ error: "الطلب غير مسموح." });
    const customerName = typeof req.body?.customerName === "string" ? req.body.customerName.trim() : "";
    const customerPhone = typeof req.body?.customerPhone === "string" ? req.body.customerPhone.trim() : "";
    const deliveryAddress = typeof req.body?.deliveryAddress === "string" ? req.body.deliveryAddress.trim() : "";
    const requestedItems = req.body?.items;
    if (!customerName || customerName.length > 120) return res.status(400).json({ error: "أدخلي اسمًا صحيحًا لا يتجاوز 120 حرفًا." });
    if (customerPhone.length < 5 || customerPhone.length > 40) return res.status(400).json({ error: "أدخلي رقم هاتف صحيحًا." });
    if (deliveryAddress.length < 5 || deliveryAddress.length > 500) return res.status(400).json({ error: "أدخلي عنوان توصيل واضحًا." });
    if (!Array.isArray(requestedItems) || requestedItems.length < 1 || requestedItems.length > 30) {
      return res.status(400).json({ error: "أضيفي منتجًا واحدًا على الأقل إلى السلة." });
    }
    const quantities = new Map<number, number>();
    for (const item of requestedItems) {
      const productId = Number(item?.productId);
      const quantity = Number(item?.quantity);
      if (!Number.isSafeInteger(productId) || productId < 1 || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99) {
        return res.status(400).json({ error: "بيانات المنتجات أو الكميات غير صالحة." });
      }
      const updatedQuantity = (quantities.get(productId) ?? 0) + quantity;
      if (updatedQuantity > 99) return res.status(400).json({ error: "الحد الأقصى لكمية المنتج الواحد هو 99." });
      quantities.set(productId, updatedQuantity);
    }
    const db = await dbOrThrow();
    const productIds = [...quantities.keys()];
    const availableProducts = await db.select({ id: products.id, name: products.name }).from(products)
      .where(inArray(products.id, productIds));
    if (availableProducts.length !== productIds.length) return res.status(400).json({ error: "أحد المنتجات لم يعد متاحًا. حدّثي الصفحة ثم حاولي مجددًا." });
    const productsById = new Map(availableProducts.map(product => [product.id, product]));
    await db.transaction(async tx => {
      const result = await tx.insert(orders).values({
        customerName,
        customerPhone,
        deliveryAddress,
        status: "received",
      });
      const orderId = Number(result[0].insertId);
      await tx.insert(orderItems).values(productIds.map(productId => ({
        orderId,
        productId,
        productName: productsById.get(productId)!.name,
        quantity: quantities.get(productId)!,
      })));
    });
    res.status(201).json({ ok: true });
  } catch (error) { sendServerError(res, error); }
});

router.get("/admin/status", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ configured: secretsConfigured() });
});

router.get("/admin/session", async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json({ authenticated: await currentAdmin(req) });
  } catch (error) { sendServerError(res, error); }
});

router.post("/admin/login", async (req, res) => {
  if (loginLimited(req)) return res.status(429).json({ error: "محاولات كثيرة. انتظري قليلًا ثم حاولي مجددًا." });
  try {
    if (!secretsConfigured()) return res.status(503).json({ error: "لم تُضبط بيانات دخول الإدارة بعد." });
    const username = typeof req.body?.username === "string" ? req.body.username.trim() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    const valid = equalSecret(username, process.env.STORE_ADMIN_USERNAME!.trim()) && equalSecret(password, process.env.STORE_ADMIN_PASSWORD!);
    if (!valid) {
      recordFailedLogin(req);
      return res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة." });
    }
    failedLogins.delete(req.ip || "unknown");
    await createSession(res);
    res.json({ ok: true });
  } catch (error) { sendServerError(res, error); }
});

router.post("/admin/logout", async (req, res) => {
  try {
    if (!sameOriginRequest(req)) return res.status(403).json({ error: "الطلب غير مسموح." });
    const token = getCookie(req, COOKIE_NAME);
    if (token) {
      const db = await dbOrThrow();
      await db.delete(adminSessions).where(eq(adminSessions.tokenHash, tokenHash(token)));
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  } catch (error) { sendServerError(res, error); }
});

router.get("/admin/data", requireAdmin, async (_req, res) => {
  try {
    const db = await dbOrThrow();
    const [allProducts, allPromotions, allCategories, settings] = await Promise.all([
      db.select({ id: products.id, name: products.name, imageUrl: products.imageUrl, categoryId: products.categoryId })
        .from(products).orderBy(asc(products.id)),
      db.select({ id: promotions.id, text: promotions.text, isVisible: promotions.isVisible }).from(promotions).orderBy(asc(promotions.id)),
      db.select({ id: categories.id, name: categories.name }).from(categories).orderBy(asc(categories.id)),
      getSettings(),
    ]);
    res.setHeader("Cache-Control", "no-store");
    res.json({ products: allProducts, promotions: allPromotions, categories: allCategories, settings });
  } catch (error) { sendServerError(res, error); }
});

router.get("/admin/orders", requireAdmin, async (_req, res) => {
  try {
    const db = await dbOrThrow();
    const requestedOffset = Number(_req.query.offset ?? 0);
    if (!Number.isSafeInteger(requestedOffset) || requestedOffset < 0) return res.status(400).json({ error: "رقم صفحة الطلبات غير صالح." });
    const pageSize = 50;
    const allOrders = await db.select({
      id: orders.id,
      customerName: orders.customerName,
      customerPhone: orders.customerPhone,
      deliveryAddress: orders.deliveryAddress,
      status: orders.status,
      createdAt: orders.createdAt,
    }).from(orders).orderBy(desc(orders.createdAt), desc(orders.id)).limit(pageSize + 1).offset(requestedOffset);
    if (!allOrders.length) {
      res.setHeader("Cache-Control", "no-store");
      return res.json({ orders: [], hasMore: false, nextOffset: requestedOffset });
    }
    const hasMore = allOrders.length > pageSize;
    const pageOrders = allOrders.slice(0, pageSize);
    const orderIds = pageOrders.map(order => order.id);
    const allItems = await db.select({
      id: orderItems.id,
      orderId: orderItems.orderId,
      productName: orderItems.productName,
      quantity: orderItems.quantity,
    }).from(orderItems).where(inArray(orderItems.orderId, orderIds)).orderBy(asc(orderItems.id));
    const itemsByOrder = new Map<number, typeof allItems>();
    for (const item of allItems) itemsByOrder.set(item.orderId, [...(itemsByOrder.get(item.orderId) ?? []), item]);
    res.setHeader("Cache-Control", "no-store");
    res.json({
      orders: pageOrders.map(order => ({ ...order, items: itemsByOrder.get(order.id) ?? [] })),
      hasMore,
      nextOffset: requestedOffset + pageOrders.length,
    });
  } catch (error) { sendServerError(res, error); }
});

router.post("/admin/categories", requireAdmin, async (req, res) => {
  try {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!name || name.length > 120) return res.status(400).json({ error: "أدخلي عنوانًا للقسم لا يتجاوز 120 حرفًا." });
    const db = await dbOrThrow();
    const existing = await db.select({ name: categories.name }).from(categories);
    if (existing.some(item => item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      return res.status(409).json({ error: "يوجد قسم بهذا الاسم بالفعل." });
    }
    const result = await db.insert(categories).values({ name });
    res.status(201).json({ id: Number(result[0].insertId), name });
  } catch (error) { sendServerError(res, error); }
});

router.patch("/admin/categories/:id", requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!Number.isSafeInteger(id) || id < 1 || !name || name.length > 120) return res.status(400).json({ error: "بيانات القسم غير صالحة." });
    const db = await dbOrThrow();
    await db.update(categories).set({ name }).where(eq(categories.id, id));
    res.json({ ok: true });
  } catch (error) { sendServerError(res, error); }
});

router.delete("/admin/categories/:id", requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: "معرّف القسم غير صالح." });
    const db = await dbOrThrow();
    const [linkedProduct] = await db.select({ id: products.id }).from(products).where(eq(products.categoryId, id)).limit(1);
    if (linkedProduct) return res.status(409).json({ error: "انقلي منتجات هذا القسم إلى قسم آخر قبل حذفه." });
    await db.delete(categories).where(eq(categories.id, id));
    res.json({ ok: true });
  } catch (error) { sendServerError(res, error); }
});

router.post("/admin/products", requireAdmin, async (req, res) => {
  try {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const categoryId = Number(req.body?.categoryId);
    if (!name || name.length > 120) return res.status(400).json({ error: "أدخلي اسمًا للمنتج لا يتجاوز 120 حرفًا." });
    if (!Number.isSafeInteger(categoryId) || categoryId < 1) return res.status(400).json({ error: "اختاري قسمًا للمنتج." });
    const db = await dbOrThrow();
    const [category] = await db.select({ id: categories.id }).from(categories).where(eq(categories.id, categoryId)).limit(1);
    if (!category) return res.status(400).json({ error: "القسم المختار غير موجود." });
    let imageAsset;
    try { imageAsset = await uploadImageDataUrl(req.body?.image, "product-images"); }
    catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : "تعذّر قراءة صورة المنتج." }); }
    const result = await db.insert(products).values({ name, imageUrl: imageAsset.url, categoryId });
    res.status(201).json({ id: Number(result[0].insertId), name, imageUrl: imageAsset.url, categoryId });
  } catch (error) { sendServerError(res, error); }
});

router.patch("/admin/products/:id", requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const categoryId = req.body?.categoryId === null ? null : Number(req.body?.categoryId);
    if (!Number.isSafeInteger(id) || id < 1 || !name || name.length > 120) return res.status(400).json({ error: "بيانات المنتج غير صالحة." });
    if (categoryId !== null && (!Number.isSafeInteger(categoryId) || categoryId < 1)) return res.status(400).json({ error: "اختاري قسمًا صالحًا." });
    const db = await dbOrThrow();
    if (categoryId !== null) {
      const [category] = await db.select({ id: categories.id }).from(categories).where(eq(categories.id, categoryId)).limit(1);
      if (!category) return res.status(400).json({ error: "القسم المختار غير موجود." });
    }
    const updates: { name: string; categoryId: number | null; imageUrl?: string } = { name, categoryId };
    if (req.body?.image !== undefined && req.body.image !== null && req.body.image !== "") {
      try { updates.imageUrl = (await uploadImageDataUrl(req.body.image, "product-images")).url; }
      catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : "تعذّر قراءة صورة المنتج." }); }
    }
    await db.update(products).set(updates).where(eq(products.id, id));
    res.json({ ok: true });
  } catch (error) { sendServerError(res, error); }
});

router.post("/admin/settings", requireAdmin, async (req, res) => {
  try {
    const siteName = typeof req.body?.siteName === "string" ? req.body.siteName.trim() : "";
    if (!siteName || siteName.length > 120) return res.status(400).json({ error: "أدخلي اسمًا للموقع لا يتجاوز 120 حرفًا." });
    const db = await dbOrThrow();
    let logoUrl = (await getSettings()).logoUrl;
    if (req.body?.logo !== undefined && req.body.logo !== null && req.body.logo !== "") {
      try { logoUrl = (await uploadImageDataUrl(req.body.logo, "store-brand")).url; }
      catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : "تعذّر قراءة الشعار." }); }
    }
    await db.insert(storeSettings).values({ id: 1, siteName, logoUrl }).onDuplicateKeyUpdate({ set: { siteName, logoUrl } });
    res.json({ siteName, logoUrl });
  } catch (error) { sendServerError(res, error); }
});

router.post("/admin/promotions", requireAdmin, async (req, res) => {
  try {
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text || text.length > 240) return res.status(400).json({ error: "اكتبي نصًا للعرض لا يتجاوز 240 حرفًا." });
    const db = await dbOrThrow();
    const result = await db.insert(promotions).values({ text, isVisible: 1 });
    res.status(201).json({ id: Number(result[0].insertId), text, isVisible: 1 });
  } catch (error) { sendServerError(res, error); }
});

router.patch("/admin/promotions/:id", requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: "معرّف العرض غير صالح." });
    const updates: { isVisible?: number; text?: string } = {};
    if (typeof req.body?.isVisible === "boolean") updates.isVisible = req.body.isVisible ? 1 : 0;
    if (typeof req.body?.text === "string") {
      const text = req.body.text.trim();
      if (!text || text.length > 240) return res.status(400).json({ error: "اكتبي نصًا لا يتجاوز 240 حرفًا." });
      updates.text = text;
    }
    if (!Object.keys(updates).length) return res.status(400).json({ error: "لا توجد تغييرات للحفظ." });
    const db = await dbOrThrow();
    await db.update(promotions).set(updates).where(eq(promotions.id, id));
    res.json({ ok: true });
  } catch (error) { sendServerError(res, error); }
});

router.patch("/admin/orders/:id/status", requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const status = req.body?.status;
    if (!Number.isSafeInteger(id) || id < 1 || !ORDER_STATUSES.includes(status)) return res.status(400).json({ error: "حالة الطلب غير صالحة." });
    const db = await dbOrThrow();
    await db.update(orders).set({ status }).where(eq(orders.id, id));
    res.json({ ok: true });
  } catch (error) { sendServerError(res, error); }
});

export default router;
