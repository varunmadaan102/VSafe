import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

export function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatDateTime(dateString: string): string {
  return new Date(dateString).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function formatRelativeTime(dateString: string): string {
  const date = new Date(dateString);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffSecs = Math.floor(diffMs / 1000);
  const diffMins = Math.floor(diffSecs / 60);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffSecs < 60) return "just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  return formatDateTime(dateString);
}

export function generateIdempotencyKey(): string {
  return crypto.randomUUID();
}

export function computeSha256(buffer: ArrayBuffer): Promise<string> {
  return crypto.subtle.digest("SHA-256", buffer).then((hash) => {
    const bytes = new Uint8Array(hash);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  });
}

export function computeSha256Async(blob: Blob): Promise<string> {
  return blob.arrayBuffer().then(computeSha256);
}

export function getProvenanceColor(provenance: string): string {
  switch (provenance) {
    case "officially_verified":
      return "text-emerald-500 border-emerald-500/30 bg-emerald-500/10";
    case "community_submitted":
      return "text-cyan-500 border-cyan-500/30 bg-cyan-500/10";
    case "outdated":
      return "text-slate-500 border-slate-500/30 bg-slate-500/10";
    case "unverified":
      return "text-amber-500 border-amber-500/30 bg-amber-500/10";
    default:
      return "text-slate-400 border-slate-400/30 bg-slate-400/10";
  }
}

export function getProvenanceLabel(provenance: string): string {
  switch (provenance) {
    case "officially_verified":
      return "Officially Verified";
    case "community_submitted":
      return "Community Report";
    case "outdated":
      return "Outdated";
    case "unverified":
      return "Unverified";
    default:
      return provenance;
  }
}

export function getIncidentStatusColor(status: string): string {
  switch (status) {
    case "active":
      return "text-crimson-500 bg-crimson-500/10 border-crimson-500/30";
    case "cancelled":
      return "text-amber-500 bg-amber-500/10 border-amber-500/30";
    case "resolved":
      return "text-emerald-500 bg-emerald-500/10 border-emerald-500/30";
    default:
      return "text-slate-400 bg-slate-400/10 border-slate-400/30";
  }
}

export function getNotificationStatusColor(status: string): string {
  switch (status) {
    case "submitted":
      return "text-cyan-500 bg-cyan-500/10 border-cyan-500/30";
    case "delivered":
      return "text-emerald-500 bg-emerald-500/10 border-emerald-500/30";
    case "acknowledged":
      return "text-emerald-600 bg-emerald-600/20 border-emerald-600/40";
    default:
      return "text-slate-400 bg-slate-400/10 border-slate-400/30";
  }
}

export function getConditionColor(condition: string): string {
  switch (condition) {
    case "working":
      return "text-emerald-500";
    case "flickering":
      return "text-amber-500";
    case "broken":
      return "text-crimson-500";
    case "dark_zone":
      return "text-slate-500";
    default:
      return "text-slate-400";
  }
}

export function getCctvRequestStatusColor(status: string): string {
  switch (status) {
    case "pending":
      return "text-amber-500 bg-amber-500/10 border-amber-500/30";
    case "approved":
      return "text-cyan-500 bg-cyan-500/10 border-cyan-500/30";
    case "denied":
      return "text-crimson-500 bg-crimson-500/10 border-crimson-500/30";
    case "uploaded":
      return "text-emerald-500 bg-emerald-500/10 border-emerald-500/30";
    default:
      return "text-slate-400 bg-slate-400/10 border-slate-400/30";
  }
}

export function debounce<T extends (...args: unknown[]) => unknown>(
  fn: T,
  delay: number
): (...args: Parameters<T>) => void {
  let timeoutId: ReturnType<typeof setTimeout>;
  return (...args: Parameters<T>) => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => fn(...args), delay);
  };
}

export function throttle<T extends (...args: unknown[]) => unknown>(
  fn: T,
  limit: number
): (...args: Parameters<T>) => void {
  let inThrottle = false;
  return (...args: Parameters<T>) => {
    if (!inThrottle) {
      fn(...args);
      inThrottle = true;
      setTimeout(() => (inThrottle = false), limit);
    }
  };
}