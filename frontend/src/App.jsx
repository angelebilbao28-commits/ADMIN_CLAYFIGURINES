import { useCallback, useEffect, useMemo, useState } from "react";
import Shell from "./components/Layout";
import Customers from "./pages/Customers";
import Dashboard from "./pages/Dashboard";
import Inventory from "./pages/Inventory";
import Login from "./pages/Login";
import Logistics from "./pages/Logistics";
import Products from "./pages/Products";
import Reports from "./pages/Reports";
import ResetPassword from "./pages/ResetPassword";
import Sales from "./pages/Sales";
import Settings from "./pages/Settings";
import Staff from "./pages/Staff";
import Suppliers from "./pages/Suppliers";
import SuperAdmin from "./pages/SuperAdmin";
import SuperAdminLogin from "./pages/SuperAdminLogin";
import adminApi, { clearStoredSession, getStoredSession, saveStoredSession } from "./services/api";
import { setActiveCurrency } from "./utils/currency";
import superAdminApi, {
  clearSuperStoredSession,
  getSuperStoredSession,
  saveSuperStoredSession,
} from "./services/superAdminApi";

export default function App() {
  const initialIsSuperRoute = window.location.pathname.startsWith("/super-admin");
  const [view, setView] = useState(initialIsSuperRoute ? "super-admin-login" : "login");
  const [authChecking, setAuthChecking] = useState(true);
  const [manager, setManager] = useState(null);
  const [superAdmin, setSuperAdmin] = useState(null);
  const [organization, setOrganization] = useState(null);
  const [recoveryToken, setRecoveryToken] = useState("");
  const [recoveryError, setRecoveryError] = useState("");

  useEffect(() => {
    let active = true;
    const hash = window.location.hash || "";
    const hashParams = new URLSearchParams(hash.replace(/^#/, ""));
    const searchParams = new URLSearchParams(window.location.search || "");

    const hashAccessToken = hashParams.get("access_token") || "";
    const recoveryType = hashParams.get("type") || searchParams.get("type") || "";
    const authCode = searchParams.get("code") || "";
    const tokenHash = searchParams.get("token_hash") || "";
    const urlError =
      hashParams.get("error_description") ||
      searchParams.get("error_description") ||
      hashParams.get("error") ||
      searchParams.get("error") ||
      "";

    const isRecovery =
      window.location.pathname.endsWith("/reset-password") ||
      recoveryType === "recovery" ||
      Boolean(tokenHash && recoveryType === "recovery") ||
      (Boolean(urlError) && window.location.pathname.endsWith("/reset-password"));

    if (isRecovery) {
      if (urlError) {
        setRecoveryError(urlError.replace(/\+/g, " "));
        window.history.replaceState({}, "", "/reset-password");
        setView("reset-password");
        setAuthChecking(false);
        return () => {
          active = false;
        };
      }

      if (hashAccessToken) {
        setRecoveryToken(hashAccessToken);
        setRecoveryError("");
        window.history.replaceState({}, "", "/reset-password");
        setView("reset-password");
        setAuthChecking(false);
        return () => {
          active = false;
        };
      }

      if (tokenHash || authCode) {
        adminApi
          .verifyRecovery({
            ...(tokenHash ? { tokenHash, type: recoveryType || "recovery" } : {}),
            ...(authCode ? { code: authCode } : {}),
          })
          .then((data) => {
            if (!active) return;
            if (data?.accessToken) {
              setRecoveryToken(data.accessToken);
              setRecoveryError("");
            } else {
              setRecoveryError("This password reset link is invalid or has expired.");
            }
          })
          .catch((err) => {
            if (!active) return;
            setRecoveryError(err?.message || "This password reset link is invalid or has expired.");
          })
          .finally(() => {
            if (!active) return;
            window.history.replaceState({}, "", "/reset-password");
            setView("reset-password");
            setAuthChecking(false);
          });
        return () => {
          active = false;
        };
      }

      setRecoveryError("This password reset link is missing or has expired. Please request a new one.");
      setView("reset-password");
      setAuthChecking(false);
      return () => {
        active = false;
      };
    }

    if (window.location.pathname.startsWith("/super-admin")) {
      const superSession = getSuperStoredSession();
      if (!superSession?.accessToken) {
        setView("super-admin-login");
        setAuthChecking(false);
        return () => {
          active = false;
        };
      }
      superAdminApi
        .getMe()
        .then((data) => {
          if (!active) return;
          setSuperAdmin(data.superAdmin || null);
          setView("super-admin");
        })
        .catch(() => {
          clearSuperStoredSession();
          if (active) {
            setSuperAdmin(null);
            setView("super-admin-login");
          }
        })
        .finally(() => {
          if (active) setAuthChecking(false);
        });
      return () => {
        active = false;
      };
    }

    const session = getStoredSession();
    if (!session?.accessToken) {
      setAuthChecking(false);
      return () => {
        active = false;
      };
    }

    adminApi
      .getMe()
      .then((data) => {
        if (!active) return;
        setManager(data.manager || null);
        setOrganization(data.organization || null);
        setActiveCurrency(data.organization?.currency_code || "PHP");
        setView("dashboard");
        void adminApi.prefetchAll();
      })
      .catch(() => {
        clearStoredSession();
        if (active) {
          setManager(null);
          setView("login");
        }
      })
      .finally(() => {
        if (active) setAuthChecking(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (email, password) => {
    try {
      const data = await adminApi.login(email, password);
      if (data?.session?.accessToken) {
        saveStoredSession(data.session);
      }
      setManager(data.manager || null);
      setOrganization(data.organization || null);
      setActiveCurrency(data.organization?.currency_code || "PHP");
      setView("dashboard");
      void adminApi.prefetchAll();
      return null;
    } catch (err) {
      return err?.message || "Unable to sign in.";
    }
  }, []);

  const loginSuperAdmin = useCallback(async (email, password) => {
    try {
      const data = await superAdminApi.login(email, password);
      if (data?.session?.accessToken) {
        saveSuperStoredSession(data.session);
      }
      setSuperAdmin(data.superAdmin || null);
      setView("super-admin");
      return null;
    } catch (err) {
      return err?.message || "Unable to sign in.";
    }
  }, []);

  const logout = useCallback(() => {
    void adminApi.logout().catch(() => {});
    clearStoredSession();
    setManager(null);
    setView("login");
  }, []);

  const sessionTimeoutMinutes = Number(organization?.session_timeout_minutes ?? 30);

  useEffect(() => {
    if (!manager || !Number.isFinite(sessionTimeoutMinutes) || sessionTimeoutMinutes <= 0) {
      return undefined;
    }
    const timeoutMs = sessionTimeoutMinutes * 60 * 1000;
    let timerId = null;

    const resetTimer = () => {
      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        logout();
      }, timeoutMs);
    };

    const events = ["mousemove", "mousedown", "keydown", "scroll", "touchstart"];
    for (const evt of events) {
      window.addEventListener(evt, resetTimer, { passive: true });
    }
    resetTimer();

    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      for (const evt of events) {
        window.removeEventListener(evt, resetTimer);
      }
    };
  }, [manager, sessionTimeoutMinutes, logout]);

  const logoutSuperAdmin = useCallback(() => {
    void superAdminApi.logout().catch(() => {});
    clearSuperStoredSession();
    setSuperAdmin(null);
    setView("super-admin-login");
  }, []);

  const backToOrgLogin = useCallback(() => {
    window.history.pushState({}, "", "/");
    setView(manager ? "dashboard" : "login");
  }, [manager]);

  const currencyCode = organization?.currency_code || "PHP";
  setActiveCurrency(currencyCode);

  const content = useMemo(() => {
    if (view === "dashboard") {
      return <Dashboard key={`dash-${currencyCode}`} onNavigate={setView} onLowStock={() => setView("inventory")} />;
    }
    if (view === "products") return <Products key={`prod-${currencyCode}`} />;
    if (view === "customers") return <Customers key={`cust-${currencyCode}`} />;
    if (view === "sales") return <Sales key={`sales-${currencyCode}`} />;
    if (view === "logistics") return <Logistics key={`log-${currencyCode}`} />;
    if (view === "inventory") return <Inventory key={`inv-${currencyCode}`} />;
    if (view === "suppliers") return <Suppliers key={`sup-${currencyCode}`} />;
    if (view === "reports") return <Reports key={`rep-${currencyCode}`} />;
    if (view === "staff") return <Staff currentUserId={manager?.id} />;
    if (view === "settings") {
      return (
        <Settings
          onLogout={logout}
          onManagerUpdated={setManager}
          onOrganizationUpdated={(nextOrg) => {
            setOrganization(nextOrg);
            setActiveCurrency(nextOrg?.currency_code || "PHP");
          }}
        />
      );
    }
    return null;
  }, [view, manager?.id, logout, currencyCode]);

  if (authChecking) {
    return (
      <div className="login-page">
        <div className="login-card">
          <img src="/assets/32708.png" alt="MiniLikha" />
          <span className="login-brandline">CLAY FIGURINES</span>
          <div className="data-state">
            <b>Verifying session…</b>
            <span>Connecting to the MINILIKHA server.</span>
          </div>
        </div>
      </div>
    );
  }

  if (view === "super-admin-login") {
    return <SuperAdminLogin onLogin={loginSuperAdmin} onBackToOrgLogin={backToOrgLogin} />;
  }
  if (view === "super-admin") {
    return <SuperAdmin superAdmin={superAdmin} onLogout={logoutSuperAdmin} />;
  }
  if (view === "login") {
    return <Login onLogin={login} />;
  }
  if (view === "reset-password") {
    return (
      <ResetPassword
        recoveryToken={recoveryToken}
        recoveryError={recoveryError}
        onComplete={() => {
          setRecoveryToken("");
          setRecoveryError("");
          window.history.replaceState({}, "", "/");
          setView("login");
        }}
      />
    );
  }

  return (
    <Shell
      view={view}
      onNavigate={setView}
      onLogout={logout}
      manager={manager}
      organization={organization}
    >
      {content}
    </Shell>
  );
}
