// Billederne fylder højst 260 pt (ca. 9 cm) i PDF'en, så 1200 px giver godt 300 dpi.
const MAX_SIDE = 1200;
const JPEG_QUALITY = 0.85;

// Retter rotation (EXIF), skalerer ned og gør gennemsigtige områder hvide.
export async function shrink(file) {
  const url = URL.createObjectURL(file);
  const canvas = document.createElement('canvas');
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
    if (!blob) throw new Error('Billedet kunne ikke komprimeres');
    return blob;
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0; // Safari frigiver ellers først hukommelsen senere
  }
}
