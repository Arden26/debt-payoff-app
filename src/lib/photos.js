/**
 * Photos for the assistant: shrink what the camera or library gives us to a JPEG the AI can read
 * (long side at most 1568px, the size Claude reads best) so a 4 MB iPhone photo becomes ~250 KB.
 * Photos stay in memory for the chat only: never saved or synced.
 */
export const MAX_PHOTOS = 3;
const MAX_SIDE = 1568;
const MAX_B64 = 1_500_000;

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, done: () => URL.revokeObjectURL(url) });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unreadable')); };
    img.src = url;
  });
}

/** File → { type: 'image/jpeg', data: base64, url: data URL for the thumbnail }. Throws if it isn't an image we can read. */
export async function shrinkPhoto(file) {
  if (!file || !/^image\//.test(file.type || 'image/')) throw new Error('not_image');
  const { img, done } = await loadImage(file);
  try {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) throw new Error('unreadable');
    const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; // transparent PNG screenshots read better on white
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    let url = canvas.toDataURL('image/jpeg', 0.82);
    for (const q of [0.7, 0.55]) {
      if (url.length - 23 <= MAX_B64) break;
      url = canvas.toDataURL('image/jpeg', q);
    }
    const data = url.slice(url.indexOf(',') + 1);
    if (data.length > MAX_B64) throw new Error('too_big');
    return { type: 'image/jpeg', data, url };
  } finally {
    done();
  }
}
