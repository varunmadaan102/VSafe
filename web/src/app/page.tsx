"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { User as UserIcon, Loader2, Shield, Key, Mail, Lock, UserPlus, AlertCircle, CheckCircle2 } from "lucide-react";
import { api } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/components/ui/toaster";
import { StatusBar } from "@/components/StatusBar";
import { WorkspaceTabs } from "@/components/WorkspaceTabs";
import { CompanionWorkspace } from "@/components/CompanionWorkspace";
import { SafetyMapWorkspace } from "@/components/SafetyMap";
import { EvidenceVaultWorkspace } from "@/components/EvidenceVault";
import { ResponderWorkspace } from "@/components/ResponderWorkspace";
import { VSafeSerialProvider } from "@/hooks";
import type { WorkspaceId, User } from "@/types";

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
  const [accountLoadError, setAccountLoadError] = useState<string | null>(null);
  const profileRequestId = useRef(0);
  const profileLoadRef = useRef<{ token: string; promise: Promise<boolean> } | null>(null);

  const loadUser = useCallback((accessToken: string | null): Promise<boolean> => {
    if (!accessToken) {
      profileRequestId.current += 1;
      profileLoadRef.current = null;
      api.setToken(null);
      setUser(null);
      setAccountLoadError(null);
      return Promise.resolve(true);
    }

    const activeRequest = profileLoadRef.current;
    if (activeRequest?.token === accessToken) {
      return activeRequest.promise;
    }

    const requestId = ++profileRequestId.current;
    api.setToken(accessToken);
    setAccountLoadError(null);
    const promise = (async () => {
      try {
        const userData = await api.getCurrentUser();
        if (requestId !== profileRequestId.current) return false;
        setUser(userData);
        if (!userData.profile_completed) {
          setAuthMode("profile");
        }
        return true;
      } catch (error) {
        if (requestId !== profileRequestId.current) return false;
        setUser(null);
        const message = error instanceof Error ? error.message : "The service could not be reached.";
        setAccountLoadError(message);
        toast({
          title: "Unable to load account",
          description: message,
          variant: "error",
        });
        return false;
      }
    })();
    const request = { token: accessToken, promise };
    profileLoadRef.current = request;
    void promise.finally(() => {
      if (profileLoadRef.current === request) {
        profileLoadRef.current = null;
      }
    });
    return promise;
  }, [toast]);

  // Initialize auth
  useEffect(() => {
    const initAuth = async () => {
      try {
        const { data: { session }, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (session?.user) {
          await loadUser(session.access_token);
        } else {
          await loadUser(null);
        }
      } catch (error) {
        toast({
          title: "Unable to restore session",
          description: error instanceof Error ? error.message : "The authentication service is unavailable.",
          variant: "error",
        });
      } finally {
        setLoading(false);
      }
    };
    void initAuth();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) {
        queueMicrotask(() => void loadUser(session.access_token));
      } else {
        void loadUser(null);
      }
      setLoading(false);
    });

    return () => subscription.unsubscribe();
  }, [loadUser, toast]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setAccountLoadError(null);
    try {
      if (authMode === "login") {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: formData.email,
          password: formData.password,
        });
        if (error) throw error;
        if (data.session) {
          await loadUser(data.session.access_token);
        }
      } else if (authMode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email: formData.email,
          password: formData.password,
        });
        if (error) throw error;
        if (data.session) {
          const accountLoaded = await loadUser(data.session.access_token);
          if (accountLoaded) {
            toast({ title: "Account Created", description: "Please complete your profile", variant: "success" });
          }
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
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      await loadUser(null);
      setAuthMode("login");
    } catch (error) {
      toast({
        title: "Unable to sign out",
        description: error instanceof Error ? error.message : "The authentication service is unavailable.",
        variant: "error",
      });
    }
  };

  const retryAccountLoad = async () => {
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      await loadUser(data.session?.access_token ?? null);
    } catch (error) {
      setAccountLoadError(
        error instanceof Error ? error.message : "The authentication service is unavailable."
      );
    }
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

          {accountLoadError && (
            <div
              role="alert"
              aria-live="assertive"
              className="mb-4 rounded-lg border border-red-800 bg-red-950/40 p-4 text-sm"
            >
              <p className="font-semibold text-red-100">
                You&apos;re signed in, but your VSafe profile did not load.
              </p>
              <p className="mt-1 break-words text-red-200">{accountLoadError}</p>
              <div className="mt-3 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => void retryAccountLoad()}
                  className="font-medium text-red-100 underline underline-offset-2 hover:text-white"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="font-medium text-red-100 underline underline-offset-2 hover:text-white"
                >
                  Sign out
                </button>
              </div>
            </div>
          )}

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
    <VSafeSerialProvider>
      <div className="min-h-screen bg-obsidian-DEFAULT flex flex-col">
        <StatusBar user={user} onSignOut={handleSignOut} />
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
    </VSafeSerialProvider>
  );
}