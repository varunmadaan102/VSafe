"use client";

import { useState, useEffect } from "react";
import { cn, formatDuration } from "@/lib/utils";
import { MapPin, Clock, FastForward, X, CheckCircle, AlertTriangle } from "lucide-react";
import { api } from "@/lib/api";
import { useToast } from "@/components/ui/toaster";
import { enqueueOfflineItem } from "@/lib/offlineQueue";

interface ActiveJourney {
  id: string;
  destination_label: string;
  destination_latitude: number | null;
  destination_longitude: number | null;
  duration_seconds: number;
  started_at: string;
  expires_at: string;
  checked_in_at: string | null;
  escalated_at: string | null;
  is_active: boolean;
}

export function JourneyCheckIn() {
  const { toast } = useToast();
  const [activeJourney, setActiveJourney] = useState<ActiveJourney | null>(null);
  const [timeRemaining, setTimeRemaining] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [formData, setFormData] = useState({
    destination_label: "",
    duration_minutes: 15,
  });

  // Load active journey on mount
  const loadActiveJourney = async () => {
    try {
      const journeys = await api.listJourneyCheckIns();
      const active = journeys.find((j) => j.is_active);
      if (active) {
        setActiveJourney(active);
      }
    } catch {
      // Ignore
    }
  };

  // Countdown timer
  useEffect(() => {
    if (!activeJourney || !activeJourney.is_active) return;

    const updateTimer = () => {
      const now = new Date().getTime();
      const expires = new Date(activeJourney.expires_at).getTime();
      const remaining = Math.max(0, Math.floor((expires - now) / 1000));
      setTimeRemaining(remaining);

      if (remaining === 0 && !activeJourney.escalated_at) {
        toast({ title: "Check-in Overdue!", description: "Journey timer expired", variant: "error" });
      }
    };

    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [activeJourney, toast]);

  const startJourney = async () => {
    if (!formData.destination_label.trim()) return;
    
    setIsLoading(true);
    try {
      const durationSeconds = formData.duration_minutes * 60;
      const journey = await api.createJourneyCheckIn({
        destination_label: formData.destination_label,
        duration_seconds: durationSeconds,
      });
      setActiveJourney(journey);
      setFormData({ destination_label: "", duration_minutes: 15 });
      toast({ title: "Journey Started", description: `Check in within ${formData.duration_minutes} minutes`, variant: "success" });
    } catch (error) {
      // Queue offline
      await enqueueOfflineItem({
        type: "journey_checkin",
        payload: { destination_label: formData.destination_label, duration_seconds: formData.duration_minutes * 60 },
      });
      toast({ title: "Queued Offline", variant: "warning" });
    } finally {
      setIsLoading(false);
    }
  };

  const checkIn = async () => {
    if (!activeJourney) return;
    
    try {
      await api.checkIn(activeJourney.id);
      setActiveJourney({ ...activeJourney, checked_in_at: new Date().toISOString(), is_active: false });
      toast({ title: "Checked In Safely", variant: "success" });
    } catch (error) {
      toast({ title: "Check-in Failed", description: (error as Error).message, variant: "error" });
    }
  };

  const cancelJourney = async () => {
    if (!activeJourney) return;
    // In a real app, you'd call an API to cancel
    setActiveJourney(null);
    toast({ title: "Journey Cancelled", variant: "default" });
  };

  const demoFastForward = () => {
    if (!activeJourney) return;
    // Simulate time jumping forward by 10 seconds
    const newExpires = new Date(activeJourney.expires_at).getTime() - 10000;
    setActiveJourney({ ...activeJourney, expires_at: new Date(newExpires).toISOString() });
    toast({ title: "Demo: Fast-forwarded 10s", variant: "default" });
  };

  const isOverdue = timeRemaining <= 0 && activeJourney?.is_active && !activeJourney.escalated_at;
  const isWarning = timeRemaining > 0 && timeRemaining <= 60 && activeJourney?.is_active;

  return (
    <div className="card p-4 space-y-4">
      <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
        <MapPin className="w-5 h-5 text-cyan-500" />
        Journey Check-In
      </h3>

      {activeJourney && activeJourney.is_active ? (
        <div className="space-y-4">
          {/* Destination */}
          <div className="p-3 rounded-lg bg-slate-900/50 border border-slate-800">
            <div className="flex items-center gap-2 text-sm">
              <MapPin className="w-4 h-4 text-slate-400" />
              <span className="font-medium text-slate-200">{activeJourney.destination_label}</span>
            </div>
          </div>

          {/* Timer */}
          <div className={cn(
            "relative p-4 rounded-xl text-center border-2",
            isOverdue ? "bg-crimson-500/10 border-crimson-500/30" : isWarning ? "bg-amber-500/10 border-amber-500/30" : "bg-emerald-500/10 border-emerald-500/30"
          )}>
            <div className="flex items-center justify-center gap-2 mb-2">
              <Clock className={cn("w-5 h-5", isOverdue ? "text-crimson-400 animate-pulse" : isWarning ? "text-amber-400" : "text-emerald-400")} />
              <span className={cn("text-3xl font-mono font-bold", isOverdue ? "text-crimson-400" : isWarning ? "text-amber-400" : "text-emerald-400")}>
                {formatDuration(timeRemaining)}
              </span>
            </div>
            <p className="text-sm text-slate-400">
              {isOverdue ? "OVERDUE — Check in now!" : isWarning ? "Less than 1 minute remaining" : "Time until auto-escalation"}
            </p>
          </div>

          {/* Actions */}
          <div className="flex gap-2">
            <button onClick={checkIn} className="btn-primary flex-1" disabled={isOverdue}>
              <CheckCircle className="w-4 h-4" />
              Check In Safely
            </button>
            <button onClick={cancelJourney} className="btn-outline flex-1">
              <X className="w-4 h-4" />
              Cancel Journey
            </button>
          </div>

          {/* Demo Fast Forward */}
          <button onClick={demoFastForward} className="btn-ghost w-full text-xs text-slate-500 hover:text-slate-300">
            <FastForward className="w-4 h-4 mr-1" />
            Demo: Fast-Forward 10s
          </button>
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); startJourney(); }} className="space-y-4">
          <div>
            <label className="label">Destination Label</label>
            <input
              type="text"
              value={formData.destination_label}
              onChange={(e) => setFormData({ ...formData, destination_label: e.target.value })}
              placeholder="e.g., Walking to library, Jogging in park"
              className="input"
              required
            />
          </div>
          <div>
            <label className="label">Duration (minutes)</label>
            <select
              value={formData.duration_minutes}
              onChange={(e) => setFormData({ ...formData, duration_minutes: parseInt(e.target.value) })}
              className="input"
            >
              <option value={5}>5 minutes</option>
              <option value={10}>10 minutes</option>
              <option value={15}>15 minutes</option>
              <option value={30}>30 minutes</option>
              <option value={60}>1 hour</option>
            </select>
          </div>
          <button type="submit" className="btn-primary w-full" disabled={isLoading}>
            {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <>Start Journey Check-In</>}
          </button>
        </form>
      )}
    </div>
  );
}

// Need to import Loader2
import { Loader2 } from "lucide-react";