import { useEffect, useRef, useState, type FormEvent } from "react";

type Product = { id: number; name: string; imageUrl: string };
type Promotion = { id: number; text: string; isVisible: number };
type Storefront = { products: Product[]; promotions: Promotion[] };
type AdminData = Storefront;

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: "include",
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "تعذّر إكمال الطلب.");
  return result as T;
}

function toDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("تعذرت قراءة الصورة."));
    reader.onerror = () => reject(new Error("تعذرت قراءة الصورة."));
    reader.readAsDataURL(file);
  });
}

export default function Home() {
  const [store, setStore] = useState<Storefront>({ products: [], promotions: [] });
  const [storeLoading, setStoreLoading] = useState(true);
  const [storeError, setStoreError] = useState("");
  const [adminMode, setAdminMode] = useState(false);
  const logoClickAt = useRef(0);
  const [adminReady, setAdminReady] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [adminData, setAdminData] = useState<AdminData>({ products: [], promotions: [] });
  const [authError, setAuthError] = useState("");
  const [working, setWorking] = useState(false);
  const [productName, setProductName] = useState("");
  const [productImage, setProductImage] = useState<File | null>(null);
  const [promotionText, setPromotionText] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadStore() {
    setStoreError("");
    try {
      setStore(await requestJson<Storefront>("/api/storefront"));
    } catch (error) {
      setStoreError(error instanceof Error ? error.message : "تعذّر تحميل المنتجات.");
    } finally {
      setStoreLoading(false);
    }
  }

  async function loadAdminData() {
    const data = await requestJson<AdminData>("/api/admin/data");
    setAdminData(data);
    setStore({ products: data.products, promotions: data.promotions.filter(item => item.isVisible) });
  }

  useEffect(() => { void loadStore(); }, []);

  async function openAdmin() {
    setAdminMode(true);
    setAdminReady(false);
    setAuthError("");
    try {
      const session = await requestJson<{ authenticated: boolean }>("/api/admin/session");
      setAuthenticated(session.authenticated);
      if (session.authenticated) {
        await loadAdminData();
      } else {
        const status = await requestJson<{ configured: boolean }>("/api/admin/status");
        if (!status.configured) setAuthError("بيانات دخول الإدارة غير مضبوطة.");
      }
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "تعذّر فتح لوحة الإدارة.");
    } finally {
      setAdminReady(true);
    }
  }

  function closeAdmin() {
    setAdminMode(false);
    setAuthError("");
    setFormError("");
    void loadStore();
  }

  function handleLogoClick() {
    if (adminMode) {
      closeAdmin();
      return;
    }
    const now = Date.now();
    if (logoClickAt.current > 0 && now - logoClickAt.current <= 500) {
      logoClickAt.current = 0;
      void openAdmin();
    } else {
      logoClickAt.current = now;
    }
  }

  async function handleAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWorking(true);
    setAuthError("");
    const form = new FormData(event.currentTarget);
    const username = String(form.get("username") || "");
    const password = String(form.get("password") || "");
    try {
      await requestJson("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
      setAuthenticated(true);
      await loadAdminData();
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "تعذّر تسجيل الدخول.");
    } finally {
      setWorking(false);
    }
  }

  async function handleLogout() {
    await requestJson<{ ok: boolean }>("/api/admin/logout", { method: "POST", body: "{}" }).catch(() => undefined);
    setAuthenticated(false);
    setAdminMode(false);
    void loadStore();
  }

  async function handleAddProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWorking(true);
    setFormError("");
    setNotice("");
    try {
      if (!productImage) throw new Error("اختاري صورة للمنتج.");
      const image = await toDataUrl(productImage);
      await requestJson<Product>("/api/admin/products", {
        method: "POST",
        body: JSON.stringify({ name: productName, image }),
      });
      setProductName("");
      setProductImage(null);
      const input = document.getElementById("product-image") as HTMLInputElement | null;
      if (input) input.value = "";
      await loadAdminData();
      setNotice("تمت إضافة المنتج.");
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "تعذّرت إضافة المنتج.");
    } finally {
      setWorking(false);
    }
  }

  async function handleAddPromotion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWorking(true);
    setFormError("");
    setNotice("");
    try {
      await requestJson<Promotion>("/api/admin/promotions", {
        method: "POST",
        body: JSON.stringify({ text: promotionText }),
      });
      setPromotionText("");
      await loadAdminData();
      setNotice("تمت إضافة العرض.");
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "تعذّرت إضافة العرض.");
    } finally {
      setWorking(false);
    }
  }

  async function togglePromotion(promotion: Promotion) {
    setFormError("");
    setNotice("");
    try {
      await requestJson(`/api/admin/promotions/${promotion.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isVisible: !promotion.isVisible }),
      });
      await loadAdminData();
      setNotice(promotion.isVisible ? "تم إخفاء العرض." : "تم إظهار العرض.");
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "تعذّر تحديث العرض.");
    }
  }

  return (
    <div className="site-shell" dir="rtl">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-lockup">
            <button className="brand-logo-button" type="button" onClick={handleLogoClick} onKeyDown={event => {
              if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void openAdmin(); }
            }} aria-label="انقري مرتين على اللوجو لفتح لوحة الإدارة" title="انقري مرتين لفتح لوحة الإدارة">
              <img className="brand-logo" src="/lime.png" alt="" />
            </button>
            <span className="brand-name">ليمونه</span>
          </div>
        </div>
      </header>

      <main className="page-content">
        {!adminMode ? (
          <>
            {store.promotions.length > 0 && (
              <section className="promotion-strip" aria-label="العروض">
                {store.promotions.map(item => <p className="promotion-text" key={item.id}>{item.text}</p>)}
              </section>
            )}
            {storeLoading ? (
              <div className="empty-state" role="status">جارٍ تحميل المنتجات…</div>
            ) : storeError ? (
              <div className="empty-state" role="alert">{storeError}</div>
            ) : store.products.length === 0 ? (
              <div className="empty-state">لا توجد منتجات بعد.</div>
            ) : (
              <section className="product-grid" aria-label="المنتجات">
                {store.products.map(product => (
                  <article className="product-card" key={product.id}>
                    <img className="product-image" src={product.imageUrl} alt={product.name} />
                    <h2 className="product-name">{product.name}</h2>
                  </article>
                ))}
              </section>
            )}
          </>
        ) : (
          <section className="admin-panel">
            {!adminReady ? (
              <div className="empty-state" role="status">جارٍ فتح لوحة الإدارة…</div>
            ) : !authenticated ? (
              <div className="auth-card">
                <h1>دخول المدير</h1>
                <form className="form-stack" onSubmit={handleAuth}>
                  <label className="field-label" htmlFor="admin-username">اسم المستخدم</label>
                  <input className="text-input" id="admin-username" name="username" autoComplete="username" required minLength={3} maxLength={40} />
                  <label className="field-label" htmlFor="admin-password">كلمة المرور</label>
                  <input className="text-input" id="admin-password" name="password" type="password" autoComplete="current-password" required minLength={1} maxLength={128} />
                  {authError && <p className="form-message error" role="alert">{authError}</p>}
                  <button className="primary-button" type="submit" disabled={working}>{working ? "جارٍ التحقق…" : "دخول"}</button>
                </form>
              </div>
            ) : (
              <div className="dashboard">
                <div className="dashboard-heading">
                  <h1>إدارة المنتجات والعروض</h1>
                  <button className="quiet-button" type="button" onClick={handleLogout}>تسجيل الخروج</button>
                </div>
                <div className="dashboard-grid">
                  <section className="management-section">
                    <h2>إضافة منتج</h2>
                    <form className="form-stack" onSubmit={handleAddProduct}>
                      <label className="field-label" htmlFor="product-name">اسم المنتج</label>
                      <input className="text-input" id="product-name" value={productName} onChange={event => setProductName(event.target.value)} required maxLength={120} />
                      <label className="field-label" htmlFor="product-image">صورة المنتج</label>
                      <input className="file-input" id="product-image" type="file" accept="image/jpeg,image/png,image/webp" onChange={event => setProductImage(event.target.files?.[0] ?? null)} required />
                      <button className="primary-button" type="submit" disabled={working}>{working ? "جارٍ الحفظ…" : "إضافة المنتج"}</button>
                    </form>
                    {adminData.products.length > 0 && (
                      <ul className="admin-product-list">
                        {adminData.products.map(item => <li key={item.id}><img src={item.imageUrl} alt="" /><span>{item.name}</span></li>)}
                      </ul>
                    )}
                  </section>

                  <section className="management-section">
                    <h2>إضافة عرض نصي</h2>
                    <form className="form-stack" onSubmit={handleAddPromotion}>
                      <label className="field-label" htmlFor="promotion-text">نص العرض</label>
                      <textarea className="text-input text-area" id="promotion-text" value={promotionText} onChange={event => setPromotionText(event.target.value)} required maxLength={240} rows={3} />
                      <button className="primary-button" type="submit" disabled={working}>{working ? "جارٍ الحفظ…" : "إضافة العرض"}</button>
                    </form>
                    {adminData.promotions.length > 0 && (
                      <ul className="promotion-list">
                        {adminData.promotions.map(item => (
                          <li key={item.id} className={!item.isVisible ? "is-hidden" : ""}>
                            <span>{item.text}</span>
                            <button className="quiet-button" type="button" onClick={() => void togglePromotion(item)}>{item.isVisible ? "إخفاء" : "إظهار"}</button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </div>
                {formError && <p className="form-message error" role="alert">{formError}</p>}
                {notice && <p className="form-message success" role="status">{notice}</p>}
              </div>
            )}
          </section>
        )}
      </main>

      <footer className="site-footer"><span>ليمونه</span></footer>
    </div>
  );
}
