import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import express, { type Request, type Response, type NextFunction } from "express";
import { and, asc, eq, gt } from "drizzle-orm";
import { adminSessions, products, promotions } from "../drizzle/schema";
import { getDb } from "./db";
import { storagePutPublic } from "./storage";

const router = express.Router();
const COOKIE_NAME = "souk_admin_sid";
const SESSION_AGE_SECONDS = 60 * 60 * 24 * 7;
const IMAGE_LIMIT = 5 * 1024 * 1024;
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

router.get("/storefront", async (_req, res) => {
  try {
    const db = await dbOrThrow();
    const [allProducts, visiblePromotions] = await Promise.all([
      db.select({ id: products.id, name: products.name, imageUrl: products.imageUrl }).from(products).orderBy(asc(products.id)),
      db.select({ id: promotions.id, text: promotions.text, isVisible: promotions.isVisible }).from(promotions)
        .where(eq(promotions.isVisible, 1)).orderBy(asc(promotions.id)),
    ]);
    res.setHeader("Cache-Control", "no-store");
    res.json({ products: allProducts, promotions: visiblePromotions });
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
    const [allProducts, allPromotions] = await Promise.all([
      db.select({ id: products.id, name: products.name, imageUrl: products.imageUrl }).from(products).orderBy(asc(products.id)),
      db.select({ id: promotions.id, text: promotions.text, isVisible: promotions.isVisible }).from(promotions).orderBy(asc(promotions.id)),
    ]);
    res.setHeader("Cache-Control", "no-store");
    res.json({ products: allProducts, promotions: allPromotions });
  } catch (error) { sendServerError(res, error); }
});

router.post("/admin/products", requireAdmin, async (req, res) => {
  try {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const image = typeof req.body?.image === "string" ? req.body.image : "";
    if (!name || name.length > 120) return res.status(400).json({ error: "أدخلي اسمًا للمنتج لا يتجاوز 120 حرفًا." });
    const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(image);
    if (!match) return res.status(400).json({ error: "استخدمي صورة بصيغة JPG أو PNG أو WebP." });
    const mimeType = match[1];
    const buffer = Buffer.from(match[2], "base64");
    if (!buffer.length || buffer.length > IMAGE_LIMIT) return res.status(413).json({ error: "يجب ألا يتجاوز حجم الصورة 5 ميغابايت." });
    const extension = mimeType === "image/jpeg" ? "jpg" : mimeType.split("/")[1];
    const imageAsset = await storagePutPublic(`product-images/${randomUUID()}.${extension}`, buffer, mimeType);
    const db = await dbOrThrow();
    const result = await db.insert(products).values({ name, imageUrl: imageAsset.url });
    const id = Number(result[0].insertId);
    res.status(201).json({ id, name, imageUrl: imageAsset.url });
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
    if (!Number.isSafeInteger(id) || id < 1 || typeof req.body?.isVisible !== "boolean") return res.status(400).json({ error: "بيانات العرض غير صالحة." });
    const db = await dbOrThrow();
    await db.update(promotions).set({ isVisible: req.body.isVisible ? 1 : 0 }).where(eq(promotions.id, id));
    res.json({ ok: true });
  } catch (error) { sendServerError(res, error); }
});

export default router;
