"use client";

import { useState, useEffect } from "react";
import { cn } from "@/lib/utils";
import {
  User,
  Wifi,
  WifiOff,
  Cpu,
  Menu,
  X,
  Shield,
  ShieldAlert,
  Bell,
  BellOff,
} from "lucide-react";
import { api } from "@/lib/api";
import { serialParser } from "@/lib/serialParser";
import { useOfflineQueue } from "@/hooks/useOfflineQueue";
import { HardwareDrawer } from "./HardwareDrawer";
import { supabase } from "@/lib/supabase";

export function StatusBar() {
  const [user, setUser] = useState<any>(null);
  const [hardwareDrawerOpen, setHardwareDrawerOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [hardwareConnected, setHardwareConnected] = useState(false);
  const { queueCount, isProcessing } = useOfflineQueue();

  // Check online status
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    setIsOnline(navigator.onLine);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  // Check hardware connection
  useEffect(() => {
    const checkHardware = () => {
      setHardwareConnected(serialParser.isConnected());
    };
    checkHardware();
    const interval = setInterval(checkHardware, 2000);
    return () => clearInterval(interval);
  }, []);

  // Load user from Supabase
  useEffect(() => {
    const getUser = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      setUser(user);
    };
    getUser();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      setUser(session?.user ?? null);
    });
    return () => subscription.unsubscribe();
  }, []);

  const userRole = (user as any)?.role || "user";

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    setUser(null);
  };

  return (
    <>
      <div className="fixed top-0 left-0 right-0 z-40 border-b border-slate-800 bg-obsidian-DEFAULT/95 backdrop-blur-sm">
        <div className="mx-auto max-w-7xl px-4">
          <div className="flex h-14 items-center justify-between">
            {/* Left: Brand & User */}
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2">
                <Shield className="w-5 h-5 text-emerald-500" />
                <span className="font-semibold text-slate-100">VSafe</span>
              </div>
              {user && (
                <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700">
                  <User className="w-4 h-4 text-slate-400" />
                  <span className="text-sm text-slate-300">{user.email}</span>
                  <span className={cn(
                    "badge",
                    userRole === "admin" ? "bg-crimson-500/20 text-crimson-400 border-crimson-500/30" : "bg-emerald-500/20 text-emerald-400 border-emerald-500/30"
                  )}>
                    {userRole}
                  </span>
                </div>
              )}
            </div>

            {/* Center: Network & Hardware Status */}
            <div className="flex items-center gap-3">
              {/* Network Status */}
              <div className={cn(
                "status-pill",
                isOnline ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30" : "bg-amber-500/10 text-amber-400 border-amber-500/30"
              )}>
                {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                <span>{isOnline ? "Online" : "Offline"}</span>
                {!isOnline && queueCount > 0 && (
                  <span className="badge bg-amber-500/20 text-amber-400 border-amber-500/30 ml-1">
                    {queueCount} queued
                  </span>
                )}
                {!isOnline && (
                  <button
                    onClick={() => window.location.reload()}
                    className="ml-2 text-xs text-amber-400 hover:text-amber-300 underline"
                  >
                    Sync Now
                  </button>
                )}
              </div>

              {/* Hardware Status */}
              <div className={cn(
                "status-pill",
                hardwareConnected
                  ? "bg-cyan-500/10 text-cyan-400 border-cyan-500/30"
                  : "bg-slate-500/10 text-slate-400 border-slate-500/30"
              )}>
                <Cpu className="w-3 h-3" />
                <span>{hardwareConnected ? "ESP32 Connected" : "No Hardware"}</span>
              </div>
            </div>

            {/* Right: Actions */}
            <div className="flex items-center gap-2">
              {user && (
                <button
                  onClick={() => setHardwareDrawerOpen(true)}
                  className="btn-ghost p-2 rounded-lg"
                  aria-label="Open Hardware Bridge"
                >
                  <Cpu className="w-5 h-5" />
                </button>
              )}
              {user && (
                <button
                  onClick={handleSignOut}
                  className="btn-outline px-3 py-1.5 text-xs"
                >
                  Sign Out
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Hardware Drawer */}
      <HardwareDrawer isOpen={hardwareDrawerOpen} onClose={() => setHardwareDrawerOpen(false)} />
    </>
  );
}