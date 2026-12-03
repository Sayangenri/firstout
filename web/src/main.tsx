import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider } from "wagmi";
import { wagmiConfig } from "./wagmi.ts";
import { Layout } from "./components/Layout.tsx";
import { Home } from "./pages/Home.tsx";
import { Position } from "./pages/Position.tsx";
import { Arm } from "./pages/Arm.tsx";
import { Demo } from "./pages/Demo.tsx";
import { Evidence } from "./pages/Evidence.tsx";
import { Analytics } from "./pages/Analytics.tsx";
import "./styles.css";

const queryClient = new QueryClient();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <Routes>
            <Route element={<Layout />}>
              <Route index element={<Home />} />
              <Route path="position" element={<Position />} />
              <Route path="arm" element={<Arm />} />
              <Route path="try" element={<Demo />} />
              <Route path="demo" element={<Navigate to="/try" replace />} />
              <Route path="evidence" element={<Evidence />} />
              <Route path="analytics" element={<Analytics />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </QueryClientProvider>
    </WagmiProvider>
  </StrictMode>,
);
