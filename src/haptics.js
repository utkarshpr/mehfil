import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { isNative } from './native.js';

/** A light tap (or success buzz): real haptics in the iOS app, vibration where browsers support it. */
export function haptic(kind = 'tap') {
  if (isNative()) {
    const run = kind === 'success' ? Haptics.notification({ type: NotificationType.Success }) : Haptics.impact({ style: ImpactStyle.Light });
    run.catch(() => {});
  } else navigator.vibrate?.(kind === 'success' ? [20, 40, 20] : 10);
}
