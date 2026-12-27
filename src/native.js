// Small bridge for the iOS app (Capacitor). In a normal browser everything behaves as before.
export const isNative = () => Boolean(window.Capacitor?.isNativePlatform?.());

/** Save a generated file: a download in browsers, the share sheet inside the iOS app (where downloads don't work). */
export async function saveFile(blob, filename) {
  if (isNative()) {
    const file = new File([blob], filename, { type: blob.type });
    if (!navigator.canShare?.({ files: [file] })) throw new Error('This file can’t be saved from the app. Open Mehfil in Safari to download it.');
    try { await navigator.share({ files: [file] }); }
    catch (error) {
      if (error.name === 'AbortError') return;
      throw new Error(error.name === 'NotAllowedError' ? 'The file is ready — tap the button again to save it.' : 'Could not save the file.');
    }
    return;
  }
  const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = filename; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}
