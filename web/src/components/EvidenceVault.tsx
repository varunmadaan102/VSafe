"use client";

import { useState, useEffect, useRef } from "react";
import { cn, formatBytes, formatDateTime, computeSha256Async } from "@/lib/utils";
import { FileAudio, Activity, Copy, Check, AlertTriangle, Download, Trash2, Mic, Upload, X, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import { supabase, uploadToStorage, getSignedDownloadUrl, STORAGE_BUCKETS } from "@/lib/supabase";
import { useToast } from "@/components/ui/toaster";
import { enqueueOfflineItem, enqueueAudioBlob, getPendingAudio } from "@/lib/offlineQueue";
import type { Evidence } from "@/types";

const SUPPORTED_AUDIO_TYPES = ["audio/wav", "audio/wave", "audio/x-wav", "audio/vnd.wave", "audio/webm", "audio/ogg", "audio/mp4"];
const AUDIO_EXTENSIONS: Record<string, string> = {
  "audio/wav": "wav",
  "audio/wave": "wav",
  "audio/x-wav": "wav",
  "audio/vnd.wave": "wav",
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
};

interface AudioPlayerProps {
  src: string;
  evidence: Evidence;
}

function AudioPlayer({ src, evidence }: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [waveformData, setWaveformData] = useState<number[]>([]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationRef = useRef<number>();

  // Generate waveform visualization
  useEffect(() => {
    const generateWaveform = async () => {
      try {
        const response = await fetch(src);
        const arrayBuffer = await response.arrayBuffer();
        const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
        const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
        
        const channelData = audioBuffer.getChannelData(0);
        const samples = 100;
        const blockSize = Math.floor(channelData.length / samples);
        const data: number[] = [];
        
        for (let i = 0; i < samples; i++) {
          let sum = 0;
          for (let j = 0; j < blockSize; j++) {
            sum += Math.abs(channelData[i * blockSize + j]);
          }
          data.push(sum / blockSize);
        }
        
        const max = Math.max(...data);
        setWaveformData(data.map((v) => max > 0 ? v / max : 0));
      } catch {
        setWaveformData(Array(100).fill(0.1));
      }
    };
    generateWaveform();
  }, [src]);

  // Draw waveform
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || waveformData.length === 0) return;
    
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.width = canvas.offsetWidth * dpr;
    const height = canvas.height = canvas.offsetHeight * dpr;
    ctx.scale(dpr, dpr);
    
    const barWidth = (canvas.offsetWidth / waveformData.length) * 1.5;
    
    const draw = () => {
      ctx.clearRect(0, 0, canvas.offsetWidth, canvas.offsetHeight);
      ctx.fillStyle = isPlaying ? "#10B981" : "#06B6D4";
      
      waveformData.forEach((value, i) => {
        const barHeight = value * canvas.offsetHeight * 0.8;
        const x = i * barWidth;
        const y = (canvas.offsetHeight - barHeight) / 2;
        ctx.fillRect(x, y, barWidth * 0.6, barHeight);
      });
    };
    
    draw();
  }, [waveformData, isPlaying]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
  }, [volume]);

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      void audioRef.current.play()
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false));
    }
  };

  const handleTimeUpdate = () => {
    if (audioRef.current) setCurrentTime(audioRef.current.currentTime);
  };

  const handleLoadedMetadata = () => {
    if (audioRef.current) setDuration(audioRef.current.duration);
  };

  const handleEnded = () => {
    setIsPlaying(false);
    setCurrentTime(0);
  };

  const handleSeek = (e: React.MouseEvent<HTMLDivElement | HTMLCanvasElement>) => {
    if (!audioRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const percent = (e.clientX - rect.left) / rect.width;
    audioRef.current.currentTime = percent * duration;
  };

  const formatTime = (time: number) => {
    const mins = Math.floor(time / 60);
    const secs = Math.floor(time % 60);
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  return (
    <div className="space-y-2">
      {/* Waveform */}
      <canvas
        ref={canvasRef}
        onClick={handleSeek}
        className="w-full h-20 bg-slate-900/50 rounded-lg cursor-pointer touch-none"
        style={{ height: "80px" }}
        aria-label="Audio waveform"
      />
      
      {/* Controls */}
      <div className="flex items-center gap-4">
        <button onClick={togglePlay} className="btn p-2 rounded-lg" aria-label={isPlaying ? "Pause" : "Play"}>
          {isPlaying ? (
            <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>
          ) : (
            <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
          )}
        </button>
        
        <div className="flex-1 h-2 bg-slate-800 rounded-full relative cursor-pointer" onClick={handleSeek}>
          <div 
            className="h-full bg-emerald-500 rounded-full transition-all duration-100"
            style={{ width: `${duration > 0 ? (currentTime / duration) * 100 : 0}%` }}
          />
        </div>
        
        <span className="text-xs text-slate-400 font-mono w-20 text-right">
          {formatTime(currentTime)} / {formatTime(duration)}
        </span>
        
        <div className="flex items-center gap-2">
          <svg className="w-4 h-4 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1a1 1 0 011 1v4a1 1 0 01-1 1zm30 5h-3.586a1 1 0 01-1-1v-4a1 1 0 011-1h1a1 1 0 011 1v4a1 1 0 01-1 1z"/></svg>
          <input
            type="range"
            min="0"
            max="1"
            step="0.1"
            value={volume}
            onChange={(e) => setVolume(parseFloat(e.target.value))}
            className="w-20 h-1 bg-slate-800 rounded-full appearance-none accent-emerald-500"
          />
        </div>
      </div>
      
      <audio
        ref={audioRef}
        src={src}
        onTimeUpdate={handleTimeUpdate}
        onLoadedMetadata={handleLoadedMetadata}
        onEnded={handleEnded}
        preload="metadata"
      />
    </div>
  );
}

export function EvidenceVaultWorkspace() {
  const { toast } = useToast();
  const [evidenceList, setEvidenceList] = useState<Evidence[]>([]);
  const [hasMoreEvidence, setHasMoreEvidence] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedEvidence, setSelectedEvidence] = useState<Evidence | null>(null);
  const [downloadUrls, setDownloadUrls] = useState<Record<string, string>>({});
  const [isRecording, setIsRecording] = useState(false);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedDurationSeconds, setRecordedDurationSeconds] = useState<number | null>(null);
  const [recordingPreviewUrl, setRecordingPreviewUrl] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingStartedAtRef = useRef<number | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const loadingRef = useRef(false);

  // Load the most recent evidence for the authenticated user.
  const loadEvidence = async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setIsLoading(true);
    try {
      const evidence = await api.listEvidence();
      setEvidenceList(evidence);
      setHasMoreEvidence(evidence.length === 20);
      const urls = await Promise.all(evidence.map(async (item) => {
        try {
          const { download_url } = await api.getEvidenceDownloadUrl(item.id);
          return [item.id, download_url] as const;
        } catch {
          return null;
        }
      }));
      setDownloadUrls(Object.fromEntries(urls.filter((entry): entry is readonly [string, string] => entry !== null)));
      setLoadError(null);
    } catch (error) {
      setLoadError((error as Error).message || "Could not load incident evidence");
    } finally {
      loadingRef.current = false;
      setIsLoading(false);
    }
  };

  const loadMoreEvidence = async () => {
    if (loadingRef.current || !hasMoreEvidence) return;
    loadingRef.current = true;
    setIsLoading(true);
    try {
      const evidence = await api.listEvidence(20, evidenceList.length);
      setEvidenceList((current) => [...current, ...evidence]);
      setHasMoreEvidence(evidence.length === 20);
      const urls = await Promise.all(evidence.map(async (item) => {
        try {
          const { download_url } = await api.getEvidenceDownloadUrl(item.id);
          return [item.id, download_url] as const;
        } catch {
          return null;
        }
      }));
      setDownloadUrls((current) => ({
        ...current,
        ...Object.fromEntries(urls.filter((entry): entry is readonly [string, string] => entry !== null)),
      }));
      setLoadError(null);
    } catch (error) {
      setLoadError((error as Error).message || "Could not load older evidence");
    } finally {
      loadingRef.current = false;
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadEvidence();
  }, []);

  useEffect(() => {
    if (!recordedBlob) {
      setRecordingPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(recordedBlob);
    setRecordingPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [recordedBlob]);

  useEffect(() => () => {
    if (mediaRecorderRef.current?.state === "recording") mediaRecorderRef.current.stop();
    recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  // Recording
  const startRecording = async () => {
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { sampleRate: 16000, channelCount: 1 } });
      const preferredType = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"]
        .find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, preferredType ? { mimeType: preferredType } : undefined);
      mediaRecorderRef.current = recorder;
      recordingStreamRef.current = stream;
      audioChunksRef.current = [];
      recordingStartedAtRef.current = Date.now();
      
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      
      recorder.onstop = () => {
        const contentType = recorder.mimeType || audioChunksRef.current[0]?.type || "";
        const blob = new Blob(audioChunksRef.current, { type: contentType });
        setRecordedBlob(blob);
        setRecordedDurationSeconds(
          recordingStartedAtRef.current === null
            ? null
            : Math.max(0, (Date.now() - recordingStartedAtRef.current) / 1000)
        );
        setIsRecording(false);
        recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
        recordingStreamRef.current = null;
      };
      
      recorder.start(100);
      setIsRecording(true);
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      toast({ title: "Recording Failed", description: (error as Error).message, variant: "error" });
    }
  };

  const stopRecording = () => {
    mediaRecorderRef.current?.stop();
  };

  const uploadRecording = async () => {
    if (!recordedBlob || isUploading) return;
    
    setIsUploading(true);
    try {
      const contentType = recordedBlob.type.split(";", 1)[0].toLowerCase();
      const extension = AUDIO_EXTENSIONS[contentType];
      if (!extension) throw new Error("This browser produced an unsupported audio format");

      const activeIncident = await api.getActiveIncident();
      if (!activeIncident) throw new Error("An active SOS incident is required to attach evidence");

      const sha256 = await computeSha256Async(recordedBlob);
      const filename = `recording_${Date.now()}.${extension}`;
      const uploadUrlResp = await api.getEvidenceUploadUrl({
        filename,
        content_type: contentType,
        byte_size: recordedBlob.size,
      });
      
      const uploadResponse = await fetch(uploadUrlResp.upload_url, {
        method: "PUT",
        body: recordedBlob,
        headers: { "Content-Type": contentType },
      });
      if (!uploadResponse.ok) throw new Error("Could not upload the recording");
      
      await api.confirmEvidenceUpload({
        storage_path: uploadUrlResp.storage_path,
        incident_id: activeIncident.id,
        original_filename: filename,
        client_sha256: sha256,
        duration_seconds: recordedDurationSeconds ?? undefined,
      });
      
      toast({ title: "Recording Uploaded", variant: "success" });
      setRecordedBlob(null);
      setRecordedDurationSeconds(null);
      void loadEvidence();
    } catch (error) {
      toast({ title: "Upload Failed", description: (error as Error).message, variant: "error" });
    } finally {
      setIsUploading(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!SUPPORTED_AUDIO_TYPES.includes(file.type)) {
      toast({ title: "Invalid File", description: "Choose a WAV, WebM, Ogg, or MP4 audio file", variant: "error" });
      e.target.value = "";
      return;
    }
    
    if (isUploading) {
      e.target.value = "";
      return;
    }
    setIsUploading(true);
    try {
      const activeIncident = await api.getActiveIncident();
      if (!activeIncident) throw new Error("An active SOS incident is required to attach evidence");

      const sha256 = await computeSha256Async(file);
      const uploadUrlResp = await api.getEvidenceUploadUrl({
        filename: file.name,
        content_type: file.type,
        byte_size: file.size,
      });
      
      const uploadResponse = await fetch(uploadUrlResp.upload_url, {
        method: "PUT",
        body: file,
        headers: { "Content-Type": file.type },
      });
      if (!uploadResponse.ok) throw new Error("Could not upload the selected file");
      
      await api.confirmEvidenceUpload({
        storage_path: uploadUrlResp.storage_path,
        incident_id: activeIncident.id,
        original_filename: file.name,
        client_sha256: sha256,
        duration_seconds: undefined,
      });
      
      toast({ title: "File Uploaded", variant: "success" });
      void loadEvidence();
    } catch (error) {
      toast({ title: "Upload Failed", description: (error as Error).message, variant: "error" });
    } finally {
      setIsUploading(false);
      e.target.value = "";
    }
  };

  const copyHash = (hash: string) => {
    navigator.clipboard.writeText(hash);
    toast({ title: "SHA-256 Copied", variant: "success" });
  };

  const verifyHash = async (evidence: Evidence) => {
    const url = downloadUrls[evidence.id];
    if (!url) {
      toast({ title: "Download URL not available", variant: "error" });
      return;
    }
    
    try {
      const response = await fetch(url);
      const blob = await response.blob();
      const computedHash = await computeSha256Async(blob);
      
      if (computedHash === evidence.server_sha256) {
        toast({ title: "Hash Verified ✓", description: "File integrity confirmed", variant: "success" });
      } else {
        toast({ title: "Hash Mismatch!", description: "File has been modified", variant: "error" });
      }
    } catch (error) {
      toast({ title: "Verification Failed", variant: "error" });
    }
  };

  return (
    <div className="space-y-6 p-4 max-w-4xl mx-auto">
      {/* Upload Section */}
      <div className="card p-4 space-y-4">
        <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
          <FileAudio className="w-5 h-5 text-cyan-500" />
          Evidence Vault
        </h3>
        
        <p className="text-sm text-slate-400">
          Upload audio evidence from ESP32-S3 SD card, record from microphone, or select a file.
          Server-side SHA-256 verification ensures tamper-evident storage.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* Record from Mic */}
          <button
            onClick={isRecording ? stopRecording : startRecording}
            disabled={isLoading || isUploading}
            className={cn(
              "btn p-4 flex flex-col items-center gap-2",
              isRecording ? "btn-danger" : "btn-cyan"
            )}
          >
            <Mic className={cn("w-6 h-6", isRecording && "animate-pulse")} />
            <span>{isRecording ? "Stop Recording" : "Record Audio"}</span>
            <span className="text-xs text-slate-400">Browser-supported audio</span>
          </button>

          {/* Upload File */}
          <label className={cn("btn p-4 flex flex-col items-center gap-2 cursor-pointer", (isLoading || isUploading) && "opacity-50")}>
            <Upload className="w-6 h-6" />
            <span>Upload File</span>
            <span className="text-xs text-slate-400">WAV, WebM, Ogg, or MP4</span>
            <input
              type="file"
              accept="audio/wav,audio/wave,audio/x-wav,audio/webm,audio/ogg,audio/mp4"
              onChange={handleFileUpload}
              className="hidden"
              disabled={isLoading || isUploading}
            />
          </label>
        </div>

        {loadError && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-red-900/60 bg-red-950/30 p-3 text-sm text-red-200" role="alert">
            <span>{loadError}</span>
            <button onClick={() => void loadEvidence()} className="btn-ghost text-xs">Retry</button>
          </div>
        )}

        {/* Recording Preview */}
        {recordedBlob && (
          <div className="p-3 rounded-lg bg-slate-900/50 border border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Activity className="w-5 h-5 text-cyan-400" />
                <span className="font-medium">Recording Ready</span>
                <span className="badge bg-cyan-500/20 text-cyan-400">{formatBytes(recordedBlob.size)}</span>
              </div>
              <div className="flex gap-2">
                <button onClick={uploadRecording} disabled={isUploading} className="btn-primary text-sm disabled:opacity-50">
                  <Upload className="w-4 h-4" />
                  Upload & Verify
                </button>
                <button onClick={() => setRecordedBlob(null)} className="btn-ghost p-2">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            {recordingPreviewUrl && <AudioPlayer src={recordingPreviewUrl} evidence={{} as Evidence} />}
          </div>
        )}
      </div>

      {/* Evidence List */}
      <div className="card">
        <div className="p-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold text-slate-100">Evidence Records ({evidenceList.length})</h3>
            <button onClick={() => void loadEvidence()} disabled={isLoading} className="btn-ghost p-2" aria-label="Refresh evidence">
              <RefreshCw className={cn("w-4 h-4", isLoading && "animate-spin")} />
            </button>
          </div>
          {isLoading && <svg className="w-5 h-5 animate-spin text-slate-400" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"/></svg>}
        </div>
        
        {evidenceList.length === 0 ? (
          <div className="p-8 text-center text-slate-500">
            <FileAudio className="w-12 h-12 mx-auto mb-2 opacity-30" />
            <p>No evidence uploaded yet</p>
            <p className="text-sm">Evidence appears here after SOS trigger or manual upload</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-800">
            {evidenceList.map((evidence) => (
              <div key={evidence.id} className="p-4 hover:bg-slate-900/50">
                <div className="flex items-start gap-4">
                  <div className="w-16 h-16 rounded-lg bg-slate-900/50 border border-slate-800 flex items-center justify-center flex-shrink-0">
                    <FileAudio className="w-8 h-8 text-cyan-400" />
                  </div>
                  
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-slate-100 truncate">{evidence.original_filename}</span>
                      <span className="badge bg-cyan-500/20 text-cyan-400">{formatBytes(evidence.byte_size)}</span>
                      <span className="badge bg-emerald-500/20 text-emerald-400">Verified</span>
                    </div>
                    
                    <div className="flex items-center gap-4 text-xs text-slate-400 flex-wrap">
                      <span className="font-mono">{evidence.server_sha256.slice(0, 16)}...</span>
                      <span>{formatDateTime(evidence.uploaded_at)}</span>
                      {evidence.duration_seconds && (
                        <span>{Math.floor(evidence.duration_seconds / 60)}:{Math.floor(evidence.duration_seconds % 60).toString().padStart(2, "0")}</span>
                      )}
                    </div>
                    
                    {/* Audio Player */}
                    {downloadUrls[evidence.id] && (
                      <AudioPlayer src={downloadUrls[evidence.id]} evidence={evidence} />
                    )}
                    
                    {/* Actions */}
                    <div className="flex items-center gap-2 pt-2">
                      <button
                        onClick={() => copyHash(evidence.server_sha256)}
                        className="btn-ghost p-1.5 text-xs"
                        title="Copy SHA-256"
                      >
                        <Copy className="w-4 h-4" />
                        <span className="hidden sm:inline">Copy Hash</span>
                      </button>
                      <button
                        onClick={() => verifyHash(evidence)}
                        className="btn-ghost p-1.5 text-xs"
                        title="Verify Integrity"
                      >
                        <Check className="w-4 h-4" />
                        <span className="hidden sm:inline">Verify</span>
                      </button>
                      {downloadUrls[evidence.id] && (
                        <a
                          href={downloadUrls[evidence.id]}
                          download={evidence.original_filename}
                          className="btn-ghost p-1.5 text-xs"
                        >
                          <Download className="w-4 h-4" />
                          <span className="hidden sm:inline">Download</span>
                        </a>
                      )}
                    </div>
                  </div>
                </div>
                
                {/* Cryptographic Scope Note */}
                <div className="mt-3 p-3 rounded-lg bg-slate-900/50 border border-slate-800">
                  <p className="text-xs text-slate-500">
                    <strong className="text-slate-400">Cryptographic Scope:</strong> 
                    SHA-256 verifies that these stored file bytes have not been altered since upload; 
                    it does not independently prove external time, location, or authorship.
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
        {hasMoreEvidence && (
          <div className="border-t border-slate-800 p-3 text-center">
            <button onClick={() => void loadMoreEvidence()} disabled={isLoading} className="btn-ghost text-sm">
              Load older evidence
            </button>
          </div>
        )}
      </div>
    </div>
  );
}