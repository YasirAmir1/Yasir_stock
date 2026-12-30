/**
 * Sound Alert Utility for Delegate & Admin Notifications
 * Uses the Web Audio API to synthesize a crisp, pleasant, high-fidelity notification chime
 * completely offline with zero external network requests or dependencies.
 */

const STORAGE_KEY = 'delegate_notification_sound_enabled';

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) return null;
  
  if (!audioCtx) {
    audioCtx = new AudioContextClass();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

// Automatically unlock AudioContext on first user interaction to satisfy browser autoplay policy
if (typeof window !== 'undefined') {
  const unlockAudio = () => {
    try {
      const ctx = getAudioContext();
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
    } catch {
      // Ignore
    }
    window.removeEventListener('pointerdown', unlockAudio);
    window.removeEventListener('keydown', unlockAudio);
  };
  window.addEventListener('pointerdown', unlockAudio, { passive: true, once: true });
  window.addEventListener('keydown', unlockAudio, { passive: true, once: true });
}

/**
 * Check if notification sounds are enabled in user settings
 */
export function isNotificationSoundEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

/**
 * Update notification sound preference
 */
export function setNotificationSoundEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {}
}

/**
 * Plays a distinct, crystal-clear notification alert chime
 * Cadence: quick attention double-bell (B5 -> E6) followed by a warm resolve (G#5 -> B5 -> E6)
 * Routed through a dynamics compressor for clean mobile speaker output.
 */
export async function playNotificationSound(force = false): Promise<boolean> {
  if (!force && !isNotificationSoundEnabled()) {
    return false;
  }

  // Trigger distinctive rhythmic haptic feedback if supported
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate([80, 45, 140]);
    } catch {
      // Ignore vibration error
    }
  }

  try {
    const ctx = getAudioContext();
    if (!ctx) return false;

    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;

    // Master dynamics compressor + gain prevents clipping on mobile speakers
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-16, now);
    compressor.knee.setValueAtTime(12, now);
    compressor.ratio.setValueAtTime(6, now);
    compressor.attack.setValueAtTime(0.005, now);
    compressor.release.setValueAtTime(0.15, now);

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.78, now);
    compressor.connect(masterGain);
    masterGain.connect(ctx.destination);

    // Distinct modern alert cadence: C6 -> G5 -> C6 -> E6 (Bright C Major chime)
    const notes = [
      { freq: 1046.5, time: 0.0, duration: 0.24, vol: 0.34 },   // C6
      { freq: 783.99, time: 0.13, duration: 0.24, vol: 0.32 },  // G5
      { freq: 1046.5, time: 0.27, duration: 0.28, vol: 0.38 },  // C6
      { freq: 1318.51, time: 0.40, duration: 0.65, vol: 0.44 }, // E6
    ];

    notes.forEach((note) => {
      const startTime = now + note.time;
      const stopTime = startTime + note.duration;

      // Pure bell fundamental (sine)
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, startTime);

      gain.gain.setValueAtTime(0.0001, startTime);
      gain.gain.linearRampToValueAtTime(note.vol, startTime + 0.009);
      gain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

      osc.connect(gain);
      gain.connect(compressor);
      osc.start(startTime);
      osc.stop(stopTime);

      // Soft warm fifth/octave shimmer
      const shimmerOsc = ctx.createOscillator();
      const shimmerGain = ctx.createGain();
      shimmerOsc.type = 'triangle';
      shimmerOsc.frequency.setValueAtTime(note.freq * 2, startTime);

      shimmerGain.gain.setValueAtTime(0.0001, startTime);
      shimmerGain.gain.linearRampToValueAtTime(note.vol * 0.16, startTime + 0.007);
      shimmerGain.gain.exponentialRampToValueAtTime(0.0001, startTime + Math.min(0.22, note.duration));

      shimmerOsc.connect(shimmerGain);
      shimmerGain.connect(compressor);
      shimmerOsc.start(startTime);
      shimmerOsc.stop(startTime + Math.min(0.22, note.duration));
    });

    return true;
  } catch (err) {
    console.warn('Could not play notification sound:', err);
    return false;
  }
}

/**
 * Test function that plays the sound immediately (ignoring mute setting)
 * Useful for user testing and unlocking audio permissions
 */
export async function testNotificationSound(): Promise<boolean> {
  return playNotificationSound(true);
}

/**
 * Triggers sensory feedback for high-priority broadcast alerts:
 * 1. Device vibration pattern: [200, 100, 200]
 * 2. Crisp two-pulse urgent lead-in followed cleanly by the notification chime
 */
export async function playBroadcastAlertToneAndVibrate(): Promise<void> {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate([200, 100, 200]);
    } catch {
      // Ignore vibration error on unsupported platforms
    }
  }

  try {
    const ctx = getAudioContext();
    if (ctx) {
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      const now = ctx.currentTime;

      const pulses = [
        { freq: 987.77, start: 0.0, dur: 0.14, vol: 0.34 },  // B5
        { freq: 1318.51, start: 0.18, dur: 0.22, vol: 0.4 }, // E6
      ];

      pulses.forEach((p) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(p.freq, now + p.start);
        gain.gain.setValueAtTime(0.0001, now + p.start);
        gain.gain.linearRampToValueAtTime(p.vol, now + p.start + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + p.start + p.dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + p.start);
        osc.stop(now + p.start + p.dur);
      });
    }
  } catch (e) {
    console.warn('Audio tone failed:', e);
  }
}

