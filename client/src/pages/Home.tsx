import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Minus, Plus, ShoppingCart } from "lucide-react";

type Category = { id: number; name: string };
type Product = { id: number; name: string; imageUrl: string; categoryId: number | null };
type Promotion = { id: number; text: string; isVisible: number };
type StoreSettings = { siteName: string; logoUrl: string };
type Storefront = { products: Product[]; promotions: Promotion[]; categories: Category[]; settings: StoreSettings };
type AdminData = Storefront;
type OrderItem = { id: number; orderId: number; productName: string; quantity: number };
type OrderStatus = "received" | "in_transit" | "delivered";
type StoreOrder = {
  id: number;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  status: OrderStatus;
  createdAt: string;
  items: OrderItem[];
};

type AdminTab = "catalog" | "promotions" | "orders" | "settings";
const EMPTY_SETTINGS: StoreSettings = { siteName: "ليمون واشتال", logoUrl: "/lime.png" };
const STATUS_LABELS: Record<OrderStatus, string> = {
  received: "تم الاستلام",
  in_transit: "قيد التوصيل",
  delivered: "تم التوصيل",
};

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
  if (file.size > 5 * 1024 * 1024) return Promise.reject(new Error("يجب ألا يتجاوز حجم الصورة 5 ميغابايت."));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("تعذرت قراءة الصورة."));
    reader.onerror = () => reject(new Error("تعذرت قراءة الصورة."));
    reader.readAsDataURL(file);
  });
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

function saveInvoice(order: StoreOrder, settings: StoreSettings) {
  const logo = new URL(settings.logoUrl || "/lime.png", window.location.origin).href;
  const date = new Intl.DateTimeFormat("ar", { dateStyle: "long", timeStyle: "short" }).format(new Date(order.createdAt));
  const rows = order.items.map(item => `<tr><td>${escapeHtml(item.productName)}</td><td>${item.quantity}</td></tr>`).join("");
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>فاتورة الطلب ${order.id} - ${escapeHtml(settings.siteName)}</title><style>body{font-family:Tahoma,Arial,sans-serif;max-width:760px;margin:32px auto;padding:24px;color:#171914}header{display:flex;align-items:center;gap:14px;border-bottom:3px solid #497d15;padding-bottom:18px}header img{width:72px;height:72px;object-fit:contain}h1{font-size:24px;margin:0}h2{margin-top:28px;font-size:19px}.muted{color:#5e6558;line-height:1.8}.customer{border:1px solid #d9dfd2;border-radius:8px;padding:14px 18px;line-height:1.9}table{width:100%;border-collapse:collapse;margin-top:14px}th,td{text-align:right;border-bottom:1px solid #d9dfd2;padding:12px 8px}th{background:#f2f6ed}.actions{margin:24px 0}button{border:0;border-radius:5px;padding:11px 16px;background:#497d15;color:white;font:inherit;cursor:pointer}@media print{body{margin:0 auto;padding:10px}.actions{display:none}}</style></head><body><header><img src="${escapeHtml(logo)}" alt="شعار ${escapeHtml(settings.siteName)}"><div><h1>${escapeHtml(settings.siteName)}</h1><p class="muted">فاتورة طلب رقم ${order.id}</p></div></header><p class="muted">تاريخ الطلب: ${escapeHtml(date)}</p><h2>بيانات الزبون</h2><div class="customer"><div>الاسم: ${escapeHtml(order.customerName)}</div><div>رقم الهاتف: ${escapeHtml(order.customerPhone)}</div><div>عنوان التوصيل: ${escapeHtml(order.deliveryAddress)}</div><div>حالة الطلب: ${escapeHtml(STATUS_LABELS[order.status])}</div></div><h2>المنتجات والكميات</h2><table><thead><tr><th>المنتج</th><th>الكمية</th></tr></thead><tbody>${rows}</tbody></table><div class="actions"><button onclick="window.print()">طباعة الفاتورة</button></div></body></html>`;
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `invoice-order-${order.id}.html`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Home() {
  const [store, setStore] = useState<Storefront>({ products: [], promotions: [], categories: [], settings: EMPTY_SETTINGS });
  const [storeLoading, setStoreLoading] = useState(true);
  const [storeError, setStoreError] = useState("");
  const [adminMode, setAdminMode] = useState(false);
  const logoClickAt = useRef(0);
  const [adminReady, setAdminReady] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [adminData, setAdminData] = useState<AdminData>({ products: [], promotions: [], categories: [], settings: EMPTY_SETTINGS });
  const [orders, setOrders] = useState<StoreOrder[]>([]);
  const [hasMoreOrders, setHasMoreOrders] = useState(false);
  const [ordersOffset, setOrdersOffset] = useState(0);
  const [loadingOlderOrders, setLoadingOlderOrders] = useState(false);
  const [activeTab, setActiveTab] = useState<AdminTab>("catalog");
  const [authError, setAuthError] = useState("");
  const [working, setWorking] = useState(false);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");

  const [productName, setProductName] = useState("");
  const [productCategoryId, setProductCategoryId] = useState("");
  const [productImage, setProductImage] = useState<File | null>(null);
  const [editingProductId, setEditingProductId] = useState<number | null>(null);
  const [editingProductName, setEditingProductName] = useState("");
  const [editingProductCategoryId, setEditingProductCategoryId] = useState("");
  const [editingProductImage, setEditingProductImage] = useState<File | null>(null);

  const [categoryName, setCategoryName] = useState("");
  const [categoryDrafts, setCategoryDrafts] = useState<Record<number, string>>({});
  const [promotionText, setPromotionText] = useState("");
  const [editingPromotionId, setEditingPromotionId] = useState<number | null>(null);
  const [editingPromotionText, setEditingPromotionText] = useState("");
  const [settingsName, setSettingsName] = useState(EMPTY_SETTINGS.siteName);
  const [settingsLogo, setSettingsLogo] = useState<File | null>(null);

  const [cart, setCart] = useState<Record<number, number>>({});
  const [cartOpen, setCartOpen] = useState(false);
  const [orderError, setOrderError] = useState("");
  const [orderNotice, setOrderNotice] = useState("");

  async function loadStore() {
    setStoreError("");
    try {
      const data = await requestJson<Storefront>("/api/storefront");
      setStore(data);
    } catch (error) {
      setStoreError(error instanceof Error ? error.message : "تعذّر تحميل المنتجات.");
    } finally {
      setStoreLoading(false);
    }
  }

  async function loadAdminData() {
    const [data, orderData] = await Promise.all([
      requestJson<AdminData>("/api/admin/data"),
      requestJson<{ orders: StoreOrder[]; hasMore: boolean; nextOffset: number }>("/api/admin/orders?offset=0"),
    ]);
    setAdminData(data);
    setOrders(orderData.orders);
    setHasMoreOrders(orderData.hasMore);
    setOrdersOffset(orderData.nextOffset);
    setStore({ ...data, promotions: data.promotions.filter(item => item.isVisible) });
    setSettingsName(data.settings.siteName);
  }

  useEffect(() => {
    void loadStore();
    try {
      const saved = window.localStorage.getItem("lemon-cart-v1");
      if (saved) {
        const parsed = JSON.parse(saved) as Record<string, unknown>;
        const valid = Object.fromEntries(Object.entries(parsed).filter(([id, quantity]) => /^\d+$/.test(id) && Number.isInteger(quantity) && Number(quantity) > 0 && Number(quantity) <= 99).map(([id, quantity]) => [Number(id), Number(quantity)]));
        setCart(valid);
      }
    } catch { window.localStorage.removeItem("lemon-cart-v1"); }
  }, []);

  useEffect(() => {
    try { window.localStorage.setItem("lemon-cart-v1", JSON.stringify(cart)); } catch { /* Storage may be disabled by the browser. */ }
  }, [cart]);

  useEffect(() => {
    const siteName = store.settings.siteName || EMPTY_SETTINGS.siteName;
    document.title = siteName;
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (favicon) favicon.href = store.settings.logoUrl || EMPTY_SETTINGS.logoUrl;
  }, [store.settings]);

  const cartItems = useMemo(() => store.products.filter(item => cart[item.id]).map(item => ({ ...item, quantity: cart[item.id] })), [store.products, cart]);
  const cartCount = cartItems.reduce((sum, item) => sum + item.quantity, 0);

  async function openAdmin() {
    setAdminMode(true);
    setAdminReady(false);
    setAuthError("");
    setFormError("");
    try {
      const session = await requestJson<{ authenticated: boolean }>("/api/admin/session");
      setAuthenticated(session.authenticated);
      if (session.authenticated) await loadAdminData();
      else {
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
    if (adminMode) { closeAdmin(); return; }
    const now = Date.now();
    if (logoClickAt.current > 0 && now - logoClickAt.current <= 500) {
      logoClickAt.current = 0;
      void openAdmin();
    } else logoClickAt.current = now;
  }

  async function handleAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWorking(true);
    setAuthError("");
    const form = new FormData(event.currentTarget);
    try {
      await requestJson("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({ username: String(form.get("username") || ""), password: String(form.get("password") || "") }),
      });
      setAuthenticated(true);
      await loadAdminData();
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "تعذّر تسجيل الدخول.");
    } finally { setWorking(false); }
  }

  async function handleLogout() {
    await requestJson<{ ok: boolean }>("/api/admin/logout", { method: "POST", body: "{}" }).catch(() => undefined);
    setAuthenticated(false);
    setAdminMode(false);
    void loadStore();
  }

  async function runAdminAction(action: () => Promise<void>, successMessage: string) {
    setWorking(true);
    setFormError("");
    setNotice("");
    try {
      await action();
      await loadAdminData();
      setNotice(successMessage);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "تعذّر حفظ التغييرات.");
    } finally { setWorking(false); }
  }

  async function handleAddCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await runAdminAction(async () => {
      await requestJson("/api/admin/categories", { method: "POST", body: JSON.stringify({ name: categoryName }) });
      setCategoryName("");
    }, "تمت إضافة القسم.");
  }

  async function saveCategory(category: Category) {
    await runAdminAction(async () => {
      await requestJson(`/api/admin/categories/${category.id}`, { method: "PATCH", body: JSON.stringify({ name: categoryDrafts[category.id] ?? category.name }) });
    }, "تم تحديث القسم.");
  }

  async function removeCategory(category: Category) {
    await runAdminAction(async () => {
      await requestJson(`/api/admin/categories/${category.id}`, { method: "DELETE" });
    }, "تم حذف القسم.");
  }

  async function handleAddProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await runAdminAction(async () => {
      if (!productImage) throw new Error("اختاري صورة للمنتج.");
      const image = await toDataUrl(productImage);
      await requestJson<Product>("/api/admin/products", { method: "POST", body: JSON.stringify({ name: productName, categoryId: Number(productCategoryId), image }) });
      setProductName("");
      setProductImage(null);
      const input = document.getElementById("product-image") as HTMLInputElement | null;
      if (input) input.value = "";
    }, "تمت إضافة المنتج.");
  }

  function startProductEdit(product: Product) {
    setEditingProductId(product.id);
    setEditingProductName(product.name);
    setEditingProductCategoryId(product.categoryId ? String(product.categoryId) : "");
    setEditingProductImage(null);
    setFormError("");
  }

  async function saveProduct(event: FormEvent<HTMLFormElement>, productId: number) {
    event.preventDefault();
    await runAdminAction(async () => {
      const image = editingProductImage ? await toDataUrl(editingProductImage) : undefined;
      await requestJson(`/api/admin/products/${productId}`, {
        method: "PATCH",
        body: JSON.stringify({ name: editingProductName, categoryId: editingProductCategoryId ? Number(editingProductCategoryId) : null, image }),
      });
      setEditingProductId(null);
      setEditingProductImage(null);
    }, "تم تحديث المنتج.");
  }

  async function handleAddPromotion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await runAdminAction(async () => {
      await requestJson<Promotion>("/api/admin/promotions", { method: "POST", body: JSON.stringify({ text: promotionText }) });
      setPromotionText("");
    }, "تمت إضافة العرض.");
  }

  async function updatePromotion(promotion: Promotion, update: { isVisible?: boolean; text?: string }) {
    await runAdminAction(async () => {
      await requestJson(`/api/admin/promotions/${promotion.id}`, { method: "PATCH", body: JSON.stringify(update) });
      setEditingPromotionId(null);
    }, "تم تحديث العرض.");
  }

  async function updateOrderStatus(order: StoreOrder, status: OrderStatus) {
    setFormError("");
    setNotice("");
    try {
      await requestJson(`/api/admin/orders/${order.id}/status`, { method: "PATCH", body: JSON.stringify({ status }) });
      setOrders(current => current.map(item => item.id === order.id ? { ...item, status } : item));
      setNotice(`تم تحديث حالة الطلب رقم ${order.id}.`);
    } catch (error) { setFormError(error instanceof Error ? error.message : "تعذّر تحديث حالة الطلب."); }
  }

  async function loadOlderOrders() {
    setLoadingOlderOrders(true);
    setFormError("");
    try {
      const data = await requestJson<{ orders: StoreOrder[]; hasMore: boolean; nextOffset: number }>(`/api/admin/orders?offset=${ordersOffset}`);
      setOrders(current => [...current, ...data.orders]);
      setHasMoreOrders(data.hasMore);
      setOrdersOffset(data.nextOffset);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "تعذّر تحميل الطلبات الأقدم.");
    } finally { setLoadingOlderOrders(false); }
  }

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await runAdminAction(async () => {
      const logo = settingsLogo ? await toDataUrl(settingsLogo) : undefined;
      await requestJson<StoreSettings>("/api/admin/settings", { method: "POST", body: JSON.stringify({ siteName: settingsName, logo }) });
      setSettingsLogo(null);
      const input = document.getElementById("settings-logo") as HTMLInputElement | null;
      if (input) input.value = "";
    }, "تم حفظ إعدادات المتجر.");
  }

  function addToCart(productId: number) {
    setCart(current => ({ ...current, [productId]: Math.min(99, (current[productId] ?? 0) + 1) }));
    setOrderNotice("");
  }

  function changeQuantity(productId: number, difference: number) {
    setCart(current => {
      const nextQuantity = (current[productId] ?? 0) + difference;
      if (nextQuantity < 1) {
        const next = { ...current };
        delete next[productId];
        return next;
      }
      return { ...current, [productId]: Math.min(99, nextQuantity) };
    });
  }

  async function handleCheckout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWorking(true);
    setOrderError("");
    setOrderNotice("");
    const form = new FormData(event.currentTarget);
    try {
      await requestJson<{ ok: boolean }>("/api/orders", {
        method: "POST",
        body: JSON.stringify({
          customerName: String(form.get("customerName") || ""),
          customerPhone: String(form.get("customerPhone") || ""),
          deliveryAddress: String(form.get("deliveryAddress") || ""),
          items: cartItems.map(item => ({ productId: item.id, quantity: item.quantity })),
        }),
      });
      setCart({});
      setOrderNotice(`وصل طلبك إلى ${store.settings.siteName}. شكرًا لاختيارك لنا.`);
      event.currentTarget.reset();
    } catch (error) { setOrderError(error instanceof Error ? error.message : "تعذّر إرسال الطلب."); }
    finally { setWorking(false); }
  }

  const groupedProducts = store.categories.map(category => ({ category, products: store.products.filter(product => product.categoryId === category.id) })).filter(group => group.products.length > 0);
  const uncategorized = store.products.filter(product => !product.categoryId || !store.categories.some(category => category.id === product.categoryId));

  return (
    <div className="site-shell" dir="rtl">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-lockup">
            <button className="brand-logo-button" type="button" onClick={handleLogoClick} onKeyDown={event => {
              if (event.key === "Enter" || event.key === " ") { event.preventDefault(); adminMode ? closeAdmin() : void openAdmin(); }
            }} aria-label="انقري مرتين على الشعار لفتح لوحة الإدارة" title="انقري مرتين لفتح لوحة الإدارة">
              <img className="brand-logo" src={store.settings.logoUrl || EMPTY_SETTINGS.logoUrl} alt="" />
            </button>
            <span className="brand-name">{store.settings.siteName || EMPTY_SETTINGS.siteName}</span>
          </div>
          {!adminMode && (
            <button className="cart-nav-button" type="button" onClick={() => { setOrderError(""); setOrderNotice(""); setCartOpen(true); }} aria-label={`السلة، ${cartCount} منتج`}>
              <ShoppingCart aria-hidden="true" size={21} strokeWidth={2.3} />
              <span>السلة</span>
              <span className="cart-count">{cartCount}</span>
            </button>
          )}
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
            {storeLoading ? <div className="empty-state" role="status">جارٍ تحميل المنتجات…</div> : storeError ? <div className="empty-state" role="alert">{storeError}</div> : store.products.length === 0 ? <div className="empty-state">لا توجد منتجات بعد.</div> : (
              <div className="store-sections">
                {groupedProducts.map(({ category, products: categoryProducts }) => (
                  <section className="store-category" key={category.id} aria-labelledby={`category-${category.id}`}>
                    <h1 className="store-category-title" id={`category-${category.id}`}>{category.name}</h1>
                    <div className="product-grid">
                      {categoryProducts.map(product => <article className="product-card" key={product.id}>
                        <img className="product-image" src={product.imageUrl} alt={product.name} />
                        <h2 className="product-name">{product.name}</h2>
                        <button className="add-to-cart-button" type="button" onClick={() => addToCart(product.id)}><Plus size={17} aria-hidden="true" /> أضف للسلة{cart[product.id] ? ` · ${cart[product.id]}` : ""}</button>
                      </article>)}
                    </div>
                  </section>
                ))}
                {uncategorized.length > 0 && <section className="store-category" aria-label="منتجات أخرى">
                  <h1 className="store-category-title">منتجات أخرى</h1>
                  <div className="product-grid">{uncategorized.map(product => <article className="product-card" key={product.id}>
                    <img className="product-image" src={product.imageUrl} alt={product.name} />
                    <h2 className="product-name">{product.name}</h2>
                    <button className="add-to-cart-button" type="button" onClick={() => addToCart(product.id)}><Plus size={17} aria-hidden="true" /> أضف للسلة{cart[product.id] ? ` · ${cart[product.id]}` : ""}</button>
                  </article>)}</div>
                </section>}
              </div>
            )}
          </>
        ) : (
          <section className="admin-panel">
            {!adminReady ? <div className="empty-state" role="status">جارٍ فتح لوحة الإدارة…</div> : !authenticated ? (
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
                  <div><h1>لوحة الإدارة</h1><p className="dashboard-subtitle">إدارة أقسام المتجر والطلبات ومحتواه.</p></div>
                  <button className="quiet-button" type="button" onClick={handleLogout}>تسجيل الخروج</button>
                </div>
                <nav className="admin-tabs" aria-label="أقسام لوحة الإدارة">
                  <button className={activeTab === "catalog" ? "admin-tab is-active" : "admin-tab"} type="button" onClick={() => setActiveTab("catalog")}>الأقسام والمنتجات</button>
                  <button className={activeTab === "promotions" ? "admin-tab is-active" : "admin-tab"} type="button" onClick={() => setActiveTab("promotions")}>العروض</button>
                  <button className={activeTab === "orders" ? "admin-tab is-active" : "admin-tab"} type="button" onClick={() => setActiveTab("orders")}>الطلبات <span className="tab-count">{orders.length}</span></button>
                  <button className={activeTab === "settings" ? "admin-tab is-active" : "admin-tab"} type="button" onClick={() => setActiveTab("settings")}>إعدادات المتجر</button>
                </nav>

                {activeTab === "catalog" && <div className="dashboard-grid">
                  <section className="management-section">
                    <h2>الأقسام</h2>
                    <form className="form-stack compact-form" onSubmit={handleAddCategory}>
                      <label className="field-label" htmlFor="category-name">عنوان القسم</label>
                      <input className="text-input" id="category-name" value={categoryName} onChange={event => setCategoryName(event.target.value)} required maxLength={120} />
                      <button className="primary-button" type="submit" disabled={working}>{working ? "جارٍ الحفظ…" : "إضافة قسم"}</button>
                    </form>
                    {adminData.categories.length ? <ul className="category-list">{adminData.categories.map(category => <li key={category.id}>
                      <input className="text-input" aria-label={`اسم قسم ${category.name}`} value={categoryDrafts[category.id] ?? category.name} onChange={event => setCategoryDrafts(current => ({ ...current, [category.id]: event.target.value }))} maxLength={120} />
                      <div className="row-actions"><button className="quiet-button" type="button" disabled={working} onClick={() => void saveCategory(category)}>حفظ</button><button className="danger-button" type="button" disabled={working} onClick={() => void removeCategory(category)}>حذف</button></div>
                    </li>)}</ul> : <p className="field-hint">أضيفي قسمًا أولًا قبل إضافة المنتجات.</p>}
                  </section>

                  <section className="management-section">
                    <h2>إضافة منتج</h2>
                    <form className="form-stack" onSubmit={handleAddProduct}>
                      <label className="field-label" htmlFor="product-name">اسم المنتج</label>
                      <input className="text-input" id="product-name" value={productName} onChange={event => setProductName(event.target.value)} required maxLength={120} />
                      <label className="field-label" htmlFor="product-category">القسم</label>
                      <select className="text-input" id="product-category" value={productCategoryId} onChange={event => setProductCategoryId(event.target.value)} required>
                        <option value="">اختاري قسمًا</option>{adminData.categories.map(category => <option value={category.id} key={category.id}>{category.name}</option>)}
                      </select>
                      <label className="field-label" htmlFor="product-image">صورة المنتج</label>
                      <input className="file-input" id="product-image" type="file" accept="image/jpeg,image/png,image/webp" onChange={event => setProductImage(event.target.files?.[0] ?? null)} required />
                      <p className="field-hint">JPG أو PNG أو WebP، بحجم لا يتجاوز 5 ميغابايت.</p>
                      <button className="primary-button" type="submit" disabled={working || adminData.categories.length === 0}>{working ? "جارٍ الحفظ…" : "إضافة المنتج"}</button>
                    </form>
                    {adminData.products.length > 0 && <ul className="admin-product-list">{adminData.products.map(product => <li className="admin-product-item" key={product.id}>
                      <div className="product-row-summary"><img src={product.imageUrl} alt="" /><div className="product-row-text"><strong>{product.name}</strong><span>{adminData.categories.find(category => category.id === product.categoryId)?.name ?? "بلا قسم"}</span></div><button className="quiet-button" type="button" onClick={() => startProductEdit(product)}>تعديل</button></div>
                      {editingProductId === product.id && <form className="form-stack edit-form" onSubmit={event => void saveProduct(event, product.id)}>
                        <label className="field-label" htmlFor={`edit-product-name-${product.id}`}>اسم المنتج</label>
                        <input className="text-input" id={`edit-product-name-${product.id}`} value={editingProductName} onChange={event => setEditingProductName(event.target.value)} required maxLength={120} />
                        <label className="field-label" htmlFor={`edit-product-category-${product.id}`}>القسم</label>
                        <select className="text-input" id={`edit-product-category-${product.id}`} value={editingProductCategoryId} onChange={event => setEditingProductCategoryId(event.target.value)}>
                          <option value="">من دون قسم</option>{adminData.categories.map(category => <option value={category.id} key={category.id}>{category.name}</option>)}
                        </select>
                        <label className="field-label" htmlFor={`edit-product-image-${product.id}`}>استبدال الصورة (اختياري)</label>
                        <input className="file-input" id={`edit-product-image-${product.id}`} type="file" accept="image/jpeg,image/png,image/webp" onChange={event => setEditingProductImage(event.target.files?.[0] ?? null)} />
                        <div className="row-actions"><button className="primary-button" type="submit" disabled={working}>{working ? "جارٍ الحفظ…" : "حفظ المنتج"}</button><button className="quiet-button" type="button" onClick={() => setEditingProductId(null)}>إلغاء</button></div>
                      </form>}
                    </li>)}</ul>}
                  </section>
                </div>}

                {activeTab === "promotions" && <section className="management-section">
                  <h2>العروض النصية</h2>
                  <form className="form-stack" onSubmit={handleAddPromotion}>
                    <label className="field-label" htmlFor="promotion-text">نص العرض</label>
                    <textarea className="text-input text-area" id="promotion-text" value={promotionText} onChange={event => setPromotionText(event.target.value)} required maxLength={240} rows={3} />
                    <button className="primary-button" type="submit" disabled={working}>{working ? "جارٍ الحفظ…" : "إضافة عرض"}</button>
                  </form>
                  {adminData.promotions.length > 0 && <ul className="promotion-list">{adminData.promotions.map(item => <li key={item.id} className={!item.isVisible ? "is-hidden" : ""}>
                    {editingPromotionId === item.id ? <form className="promotion-edit" onSubmit={event => { event.preventDefault(); void updatePromotion(item, { text: editingPromotionText }); }}>
                      <textarea className="text-input text-area" aria-label="تعديل نص العرض" value={editingPromotionText} onChange={event => setEditingPromotionText(event.target.value)} required maxLength={240} />
                      <button className="quiet-button" type="submit" disabled={working}>حفظ</button><button className="quiet-button" type="button" onClick={() => setEditingPromotionId(null)}>إلغاء</button>
                    </form> : <><span>{item.text}</span><div className="row-actions"><button className="quiet-button" type="button" onClick={() => { setEditingPromotionId(item.id); setEditingPromotionText(item.text); }}>تعديل</button><button className="quiet-button" type="button" disabled={working} onClick={() => void updatePromotion(item, { isVisible: !item.isVisible })}>{item.isVisible ? "إخفاء" : "إظهار"}</button></div></>}
                  </li>)}</ul>}
                </section>}

                {activeTab === "orders" && <section className="management-section order-management">
                  <div className="section-heading-row"><div><h2>الطلبات</h2><p className="field-hint">تظهر تفاصيل الطلبات هنا للإدارة فقط.</p></div><button className="quiet-button" type="button" onClick={() => void loadAdminData()}>تحديث الطلبات</button></div>
                  {orders.length === 0 ? <div className="empty-state compact-empty">لا توجد طلبات بعد.</div> : <div className="orders-list">{orders.map(order => <article className="order-card" key={order.id}>
                    <div className="order-heading"><div><h3>طلب رقم {order.id}</h3><p className="field-hint">{new Intl.DateTimeFormat("ar", { dateStyle: "medium", timeStyle: "short" }).format(new Date(order.createdAt))}</p></div><span className={`status-badge status-${order.status}`}>{STATUS_LABELS[order.status]}</span></div>
                    <div className="order-customer"><p><strong>الزبون:</strong> {order.customerName}</p><p><strong>الهاتف:</strong> <a href={`tel:${encodeURIComponent(order.customerPhone)}`}>{order.customerPhone}</a></p><p><strong>عنوان التوصيل:</strong> {order.deliveryAddress}</p></div>
                    <h4>المنتجات</h4><ul className="order-items">{order.items.map(item => <li key={item.id}><span>{item.productName}</span><span>الكمية: {item.quantity}</span></li>)}</ul>
                    <div className="order-footer"><label className="order-status-control">حالة الطلب<select className="text-input" value={order.status} onChange={event => void updateOrderStatus(order, event.target.value as OrderStatus)}>
                      <option value="received">تم الاستلام</option><option value="in_transit">قيد التوصيل</option><option value="delivered">تم التوصيل</option>
                    </select></label><button className="primary-button invoice-button" type="button" onClick={() => saveInvoice(order, adminData.settings)}>تنزيل الفاتورة</button></div>
                  </article>)}{hasMoreOrders && <button className="quiet-button load-more-orders" type="button" onClick={() => void loadOlderOrders()} disabled={loadingOlderOrders}>{loadingOlderOrders ? "جارٍ تحميل الطلبات…" : "عرض طلبات أقدم"}</button>}</div>}
                </section>}

                {activeTab === "settings" && <section className="management-section settings-section">
                  <h2>هوية المتجر</h2>
                  <form className="form-stack" onSubmit={saveSettings}>
                    <label className="field-label" htmlFor="settings-name">اسم الموقع</label>
                    <input className="text-input" id="settings-name" value={settingsName} onChange={event => setSettingsName(event.target.value)} required maxLength={120} />
                    <label className="field-label" htmlFor="settings-logo">شعار الموقع</label>
                    <div className="logo-preview"><img src={adminData.settings.logoUrl} alt="الشعار الحالي" /><span>{settingsLogo?.name ?? "الشعار الحالي"}</span></div>
                    <input className="file-input" id="settings-logo" type="file" accept="image/jpeg,image/png,image/webp" onChange={event => setSettingsLogo(event.target.files?.[0] ?? null)} />
                    <p className="field-hint">اتركي الصورة فارغة للإبقاء على الشعار الحالي.</p>
                    <button className="primary-button" type="submit" disabled={working}>{working ? "جارٍ الحفظ…" : "حفظ إعدادات المتجر"}</button>
                  </form>
                </section>}

                {formError && <p className="form-message error" role="alert">{formError}</p>}
                {notice && <p className="form-message success" role="status">{notice}</p>}
              </div>
            )}
          </section>
        )}
      </main>

      {cartOpen && !adminMode && <div className="cart-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setCartOpen(false); }}>
        <section className="cart-dialog" role="dialog" aria-modal="true" aria-labelledby="cart-title">
          <div className="cart-dialog-heading"><div><h2 id="cart-title">سلة الطلب</h2><p className="field-hint">اختاري الكميات ثم أرسلي بيانات التوصيل.</p></div><button className="quiet-button" type="button" onClick={() => setCartOpen(false)}>إغلاق</button></div>
          {orderNotice ? <p className="form-message success order-confirmation" role="status">{orderNotice}</p> : cartItems.length === 0 ? <div className="empty-state compact-empty">السلة فارغة. أضيفي المنتجات التي تريدين طلبها.</div> : <>
            <ul className="cart-item-list">{cartItems.map(item => <li key={item.id}><img src={item.imageUrl} alt="" /><div className="cart-item-info"><strong>{item.name}</strong><span>الكمية: {item.quantity}</span></div><div className="quantity-controls">
              <button type="button" aria-label={`زيادة كمية ${item.name}`} onClick={() => changeQuantity(item.id, 1)}><Plus size={17} /></button>
              <span>{item.quantity}</span>
              <button type="button" aria-label={`تقليل كمية ${item.name}`} onClick={() => changeQuantity(item.id, -1)}><Minus size={17} /></button>
            </div></li>)}</ul>
            <form className="form-stack checkout-form" onSubmit={handleCheckout}>
              <h3>بيانات التوصيل</h3>
              <label className="field-label" htmlFor="customer-name">الاسم</label><input className="text-input" id="customer-name" name="customerName" autoComplete="name" required maxLength={120} />
              <label className="field-label" htmlFor="customer-phone">رقم الهاتف</label><input className="text-input" id="customer-phone" name="customerPhone" type="tel" autoComplete="tel" required minLength={5} maxLength={40} dir="auto" />
              <label className="field-label" htmlFor="delivery-address">عنوان التوصيل</label><textarea className="text-input text-area" id="delivery-address" name="deliveryAddress" autoComplete="street-address" required minLength={5} maxLength={500} rows={3} />
              {orderError && <p className="form-message error" role="alert">{orderError}</p>}
              <button className="primary-button" type="submit" disabled={working}>{working ? "جارٍ إرسال الطلب…" : "إرسال الطلب"}</button>
            </form>
          </>}
        </section>
      </div>}

      <footer className="site-footer"><span>{store.settings.siteName || EMPTY_SETTINGS.siteName}</span></footer>
    </div>
  );
}
