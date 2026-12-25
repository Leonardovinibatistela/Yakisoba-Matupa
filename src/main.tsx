import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { tornarPainelInstalavel } from "./painelInstalavel";
import PanelErrorBoundary from "./PanelErrorBoundary";

const AdminApp = lazy(() => import("./admin/AdminApp"));
const isAdminRoute = window.location.hash.startsWith("#admin");
// Só o painel pode ser instalado como aplicativo; o site do cliente segue como está.
if (isAdminRoute) tornarPainelInstalavel();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {isAdminRoute ? (
      <PanelErrorBoundary>
        <Suspense fallback={<div className="grid min-h-screen place-items-center bg-[#100d0c] text-white/60">Carregando…</div>}>
          <AdminApp />
        </Suspense>
      </PanelErrorBoundary>
    ) : (
      <App />
    )}
  </StrictMode>
);
