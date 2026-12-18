"use client";

import { useState, useEffect, useCallback } from "react";
import { createBrowserClient } from "@supabase/ssr";
import { User as UserIcon, Loader2, Shield, Key, Mail, Lock, UserPlus, AlertCircle, CheckCircle2 } from "lucide-react";
import { api } from "@/lib/api";
import { useToast } from "@/components/ui/toaster";
import { StatusBar } from "@/components/StatusBar";
import { WorkspaceTabs } from "@/components/WorkspaceTabs";
import { CompanionWorkspace } from "@/components/CompanionWorkspace";
import { SafetyMapWorkspace } from "@/components/SafetyMap";
import { EvidenceVaultWorkspace } from "@/components/EvidenceVault";
import { ResponderWorkspace } from "@/components/ResponderWorkspace";
import type { WorkspaceId, User } from "@/types";

const supabase = createBrowserClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

export default function Home() {
  const { toast } = useToast();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [authMode, setAuthMode] = useState<"login" | "signup" | "profile">("login");
  const [formData, setFormData] = useState({
    email: "",
    password: "",
    full_name: "",
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceId>("companion");
  const [hasActiveIncident, setHasActiveIncident] = useState(false);
  const [incidentMode, setIncidentMode] = useState<"silent" | "alarm">("alarm");

  const loadUser = useCallback(async () => {
    try {
      const userData = await api.getCurrentUser();
      setUser(userData);
      if (!userData.profile_completed) {
        setAuthMode("profile");
      }
    } catch (error) {
      setUser(null);
      toast({
        title: "Unable to load account",
        description: (error as Error).message,
        variant: "error",
      });
    }
  }, [toast]);

  // Initialize auth
  useEffect(() => {
    const initAuth = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      api.setToken(session?.access_token ?? null);
      if (session?.user) {
        await loadUser();
      }
      setLoading(false);
    };
    void initAuth();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      api.setToken(session?.access_token ?? null);
      if (session?.user) {
        queueMicrotask(() => void loadUser());
      } else {
        setUser(null);
      }
      setLoading(false);
    });

    return () => subscription.unsubscribe();
  }, [loadUser]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      if (authMode === "login") {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: formData.email,
          password: formData.password,
        });
        if (error) throw error;
      } else if (authMode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email: formData.email,
          password: formData.password,
        });
        if (error) throw error;
        if (data.session) {
          api.setToken(data.session.access_token);
          await loadUser();
          setAuthMode("profile");
          toast({ title: "Account Created", description: "Please complete your profile", variant: "success" });
        } else {
          toast({
            title: "Check your email",
            description: "Confirm your email address, then sign in to continue.",
            variant: "success",
          });
          setAuthMode("login");
        }
      } else if (authMode === "profile") {
        const updatedUser = await api.completeProfile(formData.full_name);
        setUser(updatedUser);
        toast({ title: "Profile Complete", variant: "success" });
      }
    } catch (error) {
      toast({ title: "Error", description: (error as Error).message, variant: "error" });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    api.setToken(null);
    setUser(null);
    setAuthMode("login");
  };

  // Check for active incident periodically (fallback for non-hardware users)
  useEffect(() => {
    if (!user) return;
    const checkIncident = async () => {
      try {
        const incident = await api.getActiveIncident();
        setHasActiveIncident(!!incident);
        if (incident) setIncidentMode(incident.mode);
      } catch {
        // Ignore
      }
    };
    checkIncident();
    const interval = setInterval(checkIncident, 10000);
    return () => clearInterval(interval);
  }, [user]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-obsidian-DEFAULT">
        <div className="flex flex-col items-center gap-4">
          <Shield className="w-12 h-12 text-emerald-500 animate-pulse" />
          <Loader2 className="w-8 h-8 text-slate-400 animate-spin" />
          <p className="text-slate-400">Initializing VSafe...</p>
        </div>
      </div>
    );
  }

  // Auth Pages
  if (!user || !user.profile_completed) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-obsidian-DEFAULT p-4">
        <div className="w-full max-w-md card p-8">
          <div className="text-center mb-8">
            <Shield className="w-12 h-12 text-emerald-500 mx-auto mb-4" />
            <h1 className="text-2xl font-bold text-slate-100">VSafe</h1>
            <p className="text-slate-400 mt-1">Personal Safety Platform</p>
          </div>

          <form onSubmit={handleAuthSubmit} className="space-y-4">
            {authMode !== "profile" && (
              <div>
                <label className="label">Email</label>
                <input
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="input"
                  placeholder="you@example.com"
                  required
                  autoComplete="email"
                />
              </div>
            )}

            {authMode === "profile" && (
              <div>
                <label className="label">Full Name</label>
                <input
                  type="text"
                  value={formData.full_name}
                  onChange={(e) => setFormData({ ...formData, full_name: e.target.value })}
                  className="input"
                  placeholder="Your Name"
                  required
                  autoComplete="name"
                />
              </div>
            )}

            {(authMode === "login" || authMode === "signup") && (
              <div>
                <label className="label">Password</label>
                <input
                  type="password"
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  className="input"
                  placeholder="••••••••"
                  required
                  minLength={8}
                  autoComplete={authMode === "login" ? "current-password" : "new-password"}
                />
              </div>
            )}

            <button type="submit" className="btn-primary w-full" disabled={isSubmitting}>
              {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : authMode === "login" ? "Sign In" : authMode === "signup" ? "Create Account" : "Complete Profile"}
            </button>

            <p className="text-center text-sm text-slate-400">
              {authMode === "login" && (
                <>
                  Don&apos;t have an account?{" "}
                  <button type="button" onClick={() => { setAuthMode("signup"); setFormData({ email: "", password: "", full_name: "" }); }} className="text-emerald-400 hover:underline">
                    Sign Up
                  </button>
                </>
              )}
              {authMode === "signup" && (
                <>
                  Already have an account?{" "}
                  <button type="button" onClick={() => { setAuthMode("login"); setFormData({ email: "", password: "", full_name: "" }); }} className="text-emerald-400 hover:underline">
                    Sign In
                  </button>
                </>
              )}
            </p>
          </form>

          <div className="mt-6 p-4 rounded-lg bg-slate-900/50 border border-slate-800 text-sm text-slate-400">
            <p className="font-medium text-slate-300 mb-2">Account access</p>
            <p>Create an account or sign in with your registered email address.</p>
            <p className="mt-1">Responder access is provisioned by an administrator.</p>
          </div>
        </div>
      </div>
    );
  }

  // Main App Layout
  return (
    <div className="min-h-screen bg-obsidian-DEFAULT flex flex-col">
      <StatusBar />
      <WorkspaceTabs
        activeWorkspace={activeWorkspace}
        onChange={setActiveWorkspace}
        hasActiveIncident={hasActiveIncident}
        incidentMode={incidentMode}
      />
      <main className="flex-1 overflow-y-auto">
        <div className="animate-in">
          {activeWorkspace === "companion" && <CompanionWorkspace />}
          {activeWorkspace === "safety-map" && <SafetyMapWorkspace />}
          {activeWorkspace === "evidence" && <EvidenceVaultWorkspace />}
          {activeWorkspace === "responder" && <ResponderWorkspace />}
        </div>
      </main>
    </div>
  );
}