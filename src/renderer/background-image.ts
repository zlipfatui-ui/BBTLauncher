const maxSourceBytes = 15 * 1024 * 1024;
// Both sides, not only the width: a very tall picture would otherwise pass main's 4 MB limit with ease.
const maxSide = 1920;
let lastPreview = "";

/**
 * Browser-only. Decodes a PNG, JPG or WebP and re-encodes it as a JPEG of at most 1920 px a side,
 * because main's decoder reads only PNG and JPEG. The returned preview URL lives until the next call.
 */
export async function backgroundJpeg(file: Blob): Promise<{ bytes: Uint8Array; url: string }> {
  if (file.size > maxSourceBytes) throw new Error("รูปใหญ่เกินไป (สูงสุด 15 MB)");
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("เปิดไฟล์นี้เป็นรูปไม่ได้ ใช้ PNG, JPG หรือ WebP");
  });
  const scale = Math.min(1, maxSide / bitmap.width, maxSide / bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw new Error("แปลงรูปไม่สำเร็จ");
  if (lastPreview) URL.revokeObjectURL(lastPreview);
  lastPreview = URL.createObjectURL(blob);
  return { bytes: new Uint8Array(await blob.arrayBuffer()), url: lastPreview };
}
