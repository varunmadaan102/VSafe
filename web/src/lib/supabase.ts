import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

// Storage helpers
export const STORAGE_BUCKETS = {
  EVIDENCE: "sos-evidence",
  CCTV: "cctv-footage",
  PHOTOS: "safety-photos",
} as const;

export async function uploadToStorage(
  bucket: string,
  path: string,
  file: Blob,
  options?: { contentType?: string; upsert?: boolean }
): Promise<{ data: { path: string } | null; error: Error | null }> {
  const { data, error } = await supabase.storage.from(bucket).upload(path, file, {
    contentType: options?.contentType,
    upsert: options?.upsert ?? false,
  });
  return { data, error: error ? new Error(error.message) : null };
}

export async function getSignedUploadUrl(
  bucket: string,
  path: string,
  expiresIn = 3600
): Promise<{ data: { signedUrl: string } | null; error: Error | null }> {
  const { data, error } = await supabase.storage.from(bucket).createSignedUploadUrl(path);
  return { data: data ? { signedUrl: data.signedUrl } : null, error: error ? new Error(error.message) : null };
}

export async function getSignedDownloadUrl(
  bucket: string,
  path: string,
  expiresIn = 3600
): Promise<{ data: { signedUrl: string } | null; error: Error | null }> {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, expiresIn);
  return { data: data ? { signedUrl: data.signedUrl } : null, error: error ? new Error(error.message) : null };
}

export function getPublicUrl(bucket: string, path: string): string {
  const { data } = supabase.storage.from(bucket).getPublicUrl(path);
  return data.publicUrl;
}