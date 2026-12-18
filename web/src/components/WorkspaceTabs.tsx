"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import {
  Shield,
  MapPin,
  Database,
  Activity,
  ShieldAlert,
  Lightbulb,
  HardDrive,
  ClipboardList,
} from "lucide-react";

export type WorkspaceId = "companion" | "safety-map" | "evidence" | "responder";

interface WorkspaceTabsProps {
  activeWorkspace: WorkspaceId;
  onChange: (id: WorkspaceId) => void;
  hasActiveIncident: boolean;
  incidentMode?: "silent" | "alarm";
}

const workspaces: { id: WorkspaceId; label: string; icon: React.ComponentType<{ className?: string }>; badge?: React.ReactNode }[] = [
  { id: "companion", label: "Companion & SOS", icon: Shield, badge: null },
  { id: "safety-map", label: "Safety Map & Streetlights", icon: MapPin },
  { id: "evidence", label: "Evidence Vault", icon: Database },
  { id: "responder", label: "Responder, CCTV & Audit", icon: Activity },
];

export function WorkspaceTabs({ activeWorkspace, onChange, hasActiveIncident, incidentMode }: WorkspaceTabsProps) {
  return (
    <div className="border-b border-slate-800 bg-slate-950/50 backdrop-blur-sm">
      <nav className="mx-auto max-w-7xl px-4 overflow-x-auto" aria-label="Workspaces">
        <ul className="flex min-w-max gap-1 p-1" role="tablist">
          {workspaces.map(({ id, label, icon: Icon, badge }) => (
            <li key={id} role="presentation">
              <button
                role="tab"
                aria-selected={activeWorkspace === id}
                onClick={() => onChange(id)}
                className={cn(
                  "tab-btn relative flex items-center gap-2 whitespace-nowrap",
                  activeWorkspace === id && "data-[state=active]"
                )}
                data-state={activeWorkspace === id ? "active" : "inactive"}
              >
                <Icon className="w-4 h-4" />
                <span>{label}</span>
                {id === "companion" && hasActiveIncident && (
                  <span className={cn(
                    "badge px-1.5 py-0.5 ml-1",
                    incidentMode === "silent" ? "bg-amber-500/20 text-amber-400 border-amber-500/30" : "bg-crimson-500/20 text-crimson-400 border-crimson-500/30 animate-pulse"
                  )}>
                    {incidentMode?.toUpperCase()}
                  </span>
                )}
                {badge}
              </button>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}