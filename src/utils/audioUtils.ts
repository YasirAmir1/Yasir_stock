/**
 * Web Audio API synthesizer for local UI feedback sound effects.
 * Requires no external audio files or network requests.
 */

let sharedAudioCtx: AudioContext | null = null;

function getSharedAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

/**
 * Plays a pleasant, warm dual-tone chime sound effect upon saving an invoice/order successfully
 */
export const playSuccessChimeSound = () => {
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;

    // First Tone: Warm C5 (523.25 Hz)
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(523.25, now);
    gain1.gain.setValueAtTime(0.18, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.35);

    // Second Tone: Clear G5 (783.99 Hz) with 80ms offset
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(783.99, now + 0.08);
    gain2.gain.setValueAtTime(0.2, now + 0.08);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.08);
    osc2.stop(now + 0.5);
  } catch (e) {
    console.warn('Notice playing audio feedback chime:', e);
  }
};

/**
 * Plays a crisp, unmistakable two-note bell confirmation ("pop-ding")
 * when saving a product into a customer invoice.
 * Notes: A5 (880Hz) -> E6 (1318.51Hz)
 */
export const playProductSavedSound = () => {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(40);
    } catch {}
  }

  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const tones = [
      { freq: 880.0, offset: 0.0, dur: 0.11, vol: 0.24 },     // Crisp A5
      { freq: 1318.51, offset: 0.075, dur: 0.28, vol: 0.28 }, // Bright E6
    ];

    tones.forEach(({ freq, offset, dur, vol }) => {
      const start = now + offset;
      const stop = start + dur;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(vol, start + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, stop);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(stop);

      // Soft harmonic sparkle on the bell attack
      const harmonic = ctx.createOscillator();
      const harmonicGain = ctx.createGain();
      harmonic.type = 'triangle';
      harmonic.frequency.setValueAtTime(freq * 2, start);

      harmonicGain.gain.setValueAtTime(0.0001, start);
      harmonicGain.gain.linearRampToValueAtTime(vol * 0.18, start + 0.005);
      harmonicGain.gain.exponentialRampToValueAtTime(0.0001, start + Math.min(0.1, dur));

      harmonic.connect(harmonicGain);
      harmonicGain.connect(ctx.destination);
      harmonic.start(start);
      harmonic.stop(start + Math.min(0.1, dur));
    });
  } catch {}
};

/**
 * Plays a subtle single tap sound effect for UI button feedback
 */
export const playTapSound = () => {
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(600, now);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.08);
  } catch {}
};
