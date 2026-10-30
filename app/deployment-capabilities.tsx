"use client";
import "./browser-compat";
import { TvBrowserBridge } from "./tv-browser";
import { createContext, useContext, type ReactNode } from "react";
import type { deploymentCapabilities } from "../modules/deployment/capabilities";

type Capabilities = ReturnType<typeof deploymentCapabilities>;
const DeploymentCapabilities = createContext<Capabilities>({ mode: "local", localMedia: true, localMaintenance: true, taskMaintenance: true, noviDelivery: true });
export function DeploymentCapabilitiesProvider({ value, children }: { value: Capabilities; children: ReactNode }) {
  return <DeploymentCapabilities.Provider value={value}><TvBrowserBridge />{children}</DeploymentCapabilities.Provider>;
}
export function useDeploymentCapabilities() { return useContext(DeploymentCapabilities); }
