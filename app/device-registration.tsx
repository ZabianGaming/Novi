"use client";
import { useEffect } from "react";
import { measuredWebDevice } from "./client-device";

export function DeviceRegistration() {
  useEffect(() => {
    const controller = new AbortController();
    const register = async () => {
      try {
        await fetch("/api/v1/devices/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(measuredWebDevice()), signal: controller.signal });
      } catch { /* Optional device registration must not crash the app at startup. */ }
    };
    void register(); window.addEventListener("online", register);
    return () => { controller.abort(); window.removeEventListener("online", register); };
  }, []);
  return null;
}
