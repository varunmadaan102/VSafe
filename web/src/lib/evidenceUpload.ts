import { api } from "@/lib/api";
import { computeSha256Async } from "@/lib/utils";

interface EvidenceUploadOptions {
  incidentId: string;
  filename: string;
  durationSeconds?: number;
}

export async function uploadEvidenceBlob(
  blob: Blob,
  { incidentId, filename, durationSeconds }: EvidenceUploadOptions
) {
  const contentType = blob.type.split(";", 1)[0].toLowerCase();
  if (!contentType.startsWith("audio/")) {
    throw new Error("Evidence must be an audio file");
  }

  const clientSha256 = await computeSha256Async(blob);
  const upload = await api.getEvidenceUploadUrl({
    filename,
    content_type: contentType,
    byte_size: blob.size,
  });

  const response = await fetch(upload.upload_url, {
    method: "PUT",
    body: blob,
    headers: { "Content-Type": contentType },
  });
  if (!response.ok) {
    throw new Error(`Could not upload audio evidence (HTTP ${response.status})`);
  }

  return api.confirmEvidenceUpload({
    storage_path: upload.storage_path,
    incident_id: incidentId,
    original_filename: filename,
    client_sha256: clientSha256,
    duration_seconds: durationSeconds,
  });
}

export function createPcmWavBlob(
  chunks: Uint8Array[],
  sampleRate = 16_000,
): Blob {
  const dataSize = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  if (dataSize === 0 || dataSize > 0xffff_ffff - 36) {
    throw new Error("Audio recording is empty or too large");
  }

  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeText = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  };

  writeText(0, "RIFF");
  view.setUint32(4, dataSize + 36, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, "data");
  view.setUint32(40, dataSize, true);

  const parts: BlobPart[] = [header, ...chunks.map((chunk) => new Uint8Array(chunk).buffer)];
  return new Blob(parts, { type: "audio/wav" });
}
