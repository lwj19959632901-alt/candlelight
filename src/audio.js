/**
 * Generated WebAudio for Candlelight. No audio files, no network.
 *
 * - Ambient: a very quiet, low-passed noise loop while the timer runs.
 * - Puff: a short noise burst with a downward filter sweep on give-up.
 * - Chime: soft sine partials on completion.
 *
 * The AudioContext is created lazily on the first user gesture and reused.
 * When muted, no context is created and no node is started.
 */

function disconnectAll(nodes) {
  for (const node of nodes) {
    try {
      node.disconnect();
    } catch {
      // Already disconnected or not connected.
    }
  }
}

export function createAudio({ muted = false } = {}) {
  let isMuted = Boolean(muted);
  let context = null;
  let master = null;
  let ambient = null;
  let destroyed = false;

  const AudioContextCtor =
    typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;

  function ensureContext() {
    if (destroyed || isMuted || !AudioContextCtor) return null;

    if (!context) {
      try {
        context = new AudioContextCtor();
        master = context.createGain();
        master.gain.value = 0.9;
        master.connect(context.destination);
      } catch {
        context = null;
        master = null;
        return null;
      }
    }

    if (context.state === 'suspended') {
      context.resume().catch(() => {});
    }
    return context;
  }

  function makeNoiseBuffer(ac, seconds, kind = 'white') {
    const length = Math.max(1, Math.floor(ac.sampleRate * seconds));
    const buffer = ac.createBuffer(1, length, ac.sampleRate);
    const data = buffer.getChannelData(0);

    if (kind === 'brown') {
      let last = 0;
      for (let i = 0; i < length; i += 1) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.2;
      }
    } else {
      for (let i = 0; i < length; i += 1) {
        data[i] = Math.random() * 2 - 1;
      }
    }
    return buffer;
  }

  function startAmbient() {
    if (destroyed || isMuted) return;
    const ac = ensureContext();
    if (!ac || ambient) return;

    try {
      const source = ac.createBufferSource();
      source.buffer = makeNoiseBuffer(ac, 2, 'brown');
      source.loop = true;

      const filter = ac.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 420;
      filter.Q.value = 0.7;

      const gain = ac.createGain();
      const now = ac.currentTime;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.03, now + 1.6);

      const lfo = ac.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.07;
      const lfoGain = ac.createGain();
      lfoGain.gain.value = 95;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);

      source.connect(filter);
      filter.connect(gain);
      gain.connect(master);

      source.start();
      lfo.start();

      ambient = { source, filter, gain, lfo, lfoGain };
    } catch {
      ambient = null;
    }
  }

  function stopAmbient(fade = 0.45) {
    if (!ambient || !context) return;
    const { source, filter, gain, lfo, lfoGain } = ambient;
    ambient = null;

    const now = context.currentTime;
    try {
      if (typeof gain.gain.cancelAndHoldAtTime === 'function') {
        gain.gain.cancelAndHoldAtTime(now);
      } else {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
      }
      gain.gain.exponentialRampToValueAtTime(0.0001, now + fade);
    } catch {
      // Ignore automation failures; nodes are stopped below.
    }

    const stopAt = now + fade + 0.05;
    try {
      source.stop(stopAt);
    } catch {
      // Already stopped.
    }
    try {
      lfo.stop(stopAt);
    } catch {
      // Already stopped.
    }

    source.onended = () => disconnectAll([source, filter, gain, lfo, lfoGain]);
  }

  function puff() {
    if (destroyed || isMuted) return;
    const ac = ensureContext();
    if (!ac) return;

    try {
      const duration = 0.45;
      const source = ac.createBufferSource();
      source.buffer = makeNoiseBuffer(ac, duration, 'white');

      const filter = ac.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 0.9;

      const gain = ac.createGain();
      const now = ac.currentTime;

      filter.frequency.setValueAtTime(2400, now);
      filter.frequency.exponentialRampToValueAtTime(140, now + 0.4);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.16, now + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);

      source.connect(filter);
      filter.connect(gain);
      gain.connect(master);

      source.start(now);
      source.stop(now + duration + 0.05);
      source.onended = () => disconnectAll([source, filter, gain]);
    } catch {
      // Audio is a nicety; never break the session over it.
    }
  }

  function chime() {
    if (destroyed || isMuted) return;
    const ac = ensureContext();
    if (!ac) return;

    const partials = [261.63, 523.25, 659.25, 783.99];
    const now = ac.currentTime + 0.02;

    partials.forEach((frequency, index) => {
      try {
        const oscillator = ac.createOscillator();
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(frequency, now);

        const gain = ac.createGain();
        const startAt = now + index * 0.085;
        const peak = index === 0 ? 0.05 : 0.07 / (1 + index * 0.45);

        gain.gain.setValueAtTime(0.0001, startAt);
        gain.gain.exponentialRampToValueAtTime(peak, startAt + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 2.5);

        oscillator.connect(gain);
        gain.connect(master);
        oscillator.start(startAt);
        oscillator.stop(startAt + 2.7);
        oscillator.onended = () => disconnectAll([oscillator, gain]);
      } catch {
        // Ignore individual partial failures.
      }
    });
  }

  function setMuted(nextMuted) {
    isMuted = Boolean(nextMuted);
    if (isMuted) {
      stopAmbient(0.15);
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (ambient) stopAmbient(0.05);
    if (master) {
      try {
        master.disconnect();
      } catch {
        // Ignore.
      }
      master = null;
    }
    if (context) {
      const closing = context;
      context = null;
      try {
        const result = closing.close();
        if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch {
        // Ignore.
      }
    }
  }

  return {
    get muted() {
      return isMuted;
    },
    setMuted,
    startAmbient,
    stopAmbient,
    puff,
    chime,
    destroy,
  };
}
