import { useCallback, useEffect, useState } from "react";
import { LayerProvider } from "@astryxdesign/core/Layer";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { Theme } from "@astryxdesign/core/theme";
import { ShortcutProvider } from "@/context/ShortcutContext";
import { vellumCobaltTheme } from "@/theme/vellum-cobalt";

import { api, isDemoFallbackActive, setUnauthorizedHandler } from "@/api/client";
import type { AuthUser, StoreProfile, SyncStatus } from "@/api/types";
import { AppFrame, type AppRoute } from "@/components/Layout/AppFrame";
import { BillingPage } from "@/pages/BillingPage";
import { CustomersPage } from "@/pages/CustomersPage";
import { DashboardPage } from "@/pages/DashboardPage";
import { InventoryPage } from "@/pages/InventoryPage";
import { LoginPage } from "@/pages/LoginPage";
import { NewPurchasePage } from "@/pages/NewPurchasePage";
import { ProductsPage } from "@/pages/ProductsPage";
import { PurchasesPage } from "@/pages/PurchasesPage";
import { ReportsPage } from "@/pages/ReportsPage";
import { SuppliersPage } from "@/pages/SuppliersPage";

export function App() {
  const [route, setRoute] = useState<AppRoute>("dashboard");
  const [lowStockCount, setLowStockCount] = useState(0);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [restockProductId, setRestockProductId] = useState<number | null>(null);

  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [store, setStore] = useState<StoreProfile | null>(null);
  const [demoLoginEnabled, setDemoLoginEnabled] = useState(true);
  const [dbProvider, setDbProvider] = useState<"turso" | "sqlite">("sqlite");
  const [backendOfflineDemo, setBackendOfflineDemo] = useState(false);

  const refreshGlobalStatus = useCallback(async () => {
    try {
      const [lowRes, syncRes] = await Promise.all([api.listLowStock(), api.getSyncStatus()]);
      setLowStockCount(lowRes.count);
      setSyncStatus(syncRes);
      setIsDemoMode(isDemoFallbackActive());
      if (syncRes.db_provider) setDbProvider(syncRes.db_provider);
    } catch {
      // Keep UI responsive while initial server boot or offline checks settle.
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    let active = true;
    void api
      .getAuthMe()
      .then((res) => {
        if (!active) return;
        setUser(res.user);
        setStore(res.store);
        setDemoLoginEnabled(res.demo_login_enabled);
        setDbProvider(res.db_provider);
        setBackendOfflineDemo(false);
      })
      .catch(() => {
        if (!active) return;
        // If no backend server is running at all, allow standalone demo preview mode.
        setBackendOfflineDemo(true);
        setIsDemoMode(true);
      })
      .finally(() => {
        if (active) setAuthReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (user || backendOfflineDemo) {
      void refreshGlobalStatus();
    }
  }, [user, backendOfflineDemo, refreshGlobalStatus]);

  const handleTriggerSync = async () => {
    const updated = await api.triggerSyncNow();
    setSyncStatus(updated);
    setIsDemoMode(isDemoFallbackActive());
  };

  const handleRestockProduct = (productId: number) => {
    if (user?.role === "CASHIER") {
      setRoute("inventory");
      return;
    }
    setRestockProductId(productId);
    setRoute("new-purchase");
  };

  const handleNavigate = (next: AppRoute) => {
    const isRestrictedForCashier =
      user?.role === "CASHIER" &&
      (next === "purchases" || next === "new-purchase" || next === "suppliers" || next === "reports");
    if (isRestrictedForCashier) {
      setRoute("dashboard");
      return;
    }
    if (next !== "new-purchase") setRestockProductId(null);
    setRoute(next);
  };

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    setUser(null);
    setRoute("dashboard");
  };

  return (
    <Theme theme={vellumCobaltTheme} mode="light">
      <LayerProvider>
        <ShortcutProvider>
          {!authReady ? (
            <div className="mx-auto max-w-[460px] px-4 py-24">
              <Skeleton height={240} />
            </div>
          ) : !user && !backendOfflineDemo ? (
            <LoginPage
              store={store}
              dbProvider={dbProvider}
              demoLoginEnabled={demoLoginEnabled}
              onAuthenticated={(nextUser, nextStore) => {
                setUser(nextUser);
                setStore(nextStore);
              }}
            />
          ) : (
            <AppFrame
              activeRoute={route}
              onNavigate={handleNavigate}
              lowStockCount={lowStockCount}
              syncStatus={syncStatus}
              isDemoMode={isDemoMode}
              onTriggerSync={handleTriggerSync}
              user={user}
              store={store}
              onStoreUpdated={setStore}
              onLogout={handleLogout}
            >
              {route === "dashboard" && (
                <DashboardPage
                  onNavigate={setRoute}
                  onRestockProduct={handleRestockProduct}
                />
              )}
              {route === "products" && (
                <ProductsPage
                  onDataChanged={refreshGlobalStatus}
                  onRestockProduct={handleRestockProduct}
                />
              )}
              {route === "inventory" && (
                <InventoryPage
                  onDataChanged={refreshGlobalStatus}
                  onRestockProduct={handleRestockProduct}
                />
              )}
              {route === "purchases" && (
                <PurchasesPage
                  onNewPurchase={() => {
                    setRestockProductId(null);
                    setRoute("new-purchase");
                  }}
                />
              )}
              {route === "new-purchase" && (
                <NewPurchasePage
                  preselectedProductId={restockProductId}
                  onCancel={() => {
                    setRestockProductId(null);
                    setRoute("purchases");
                  }}
                  onSaved={() => {
                    setRestockProductId(null);
                    void refreshGlobalStatus();
                    setRoute("purchases");
                  }}
                />
              )}
              {route === "suppliers" && <SuppliersPage />}
              {route === "reports" && <ReportsPage />}
              {route === "customers" && <CustomersPage />}
              {route === "billing" && (
                <BillingPage
                  onSaleCompleted={refreshGlobalStatus}
                  userRole={user?.role}
                  store={store}
                />
              )}
            </AppFrame>
          )}
        </ShortcutProvider>
      </LayerProvider>
    </Theme>
  );
}

export default App;
