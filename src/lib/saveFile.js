import { notify } from './notify.js';
import { isIOS } from './native.js';

/**
 * Hand a file the app made to the person. On an iPhone that's the share sheet (Save to Files,
 * AirDrop, Mail): a plain download link in a home-screen app opens a preview with no way back.
 * Everywhere else it's an ordinary download.
 */
export async function saveFile(blob, name) {
  if (isIOS() && typeof navigator.share === 'function') {
    const file = new File([blob], name, { type: blob.type.split(';')[0] });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return; // closed the share sheet
        if (err?.name === 'NotAllowedError') {
          // iOS only opens the share sheet right after a tap: ask for one.
          notify({ id: 'save-file', tone: 'info', title: 'Your file is ready', action: { label: 'Save', onClick: () => saveFile(blob, name) }, duration: 15000 });
          return;
        }
      }
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
