let context;

function audioContext() {
  const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextConstructor) return null;
  context ||= new AudioContextConstructor();
  if (context.state === "suspended") void context.resume();
  return context;
}

function tone(frequency, duration, volume, type = "sine", endFrequency = frequency) {
  const audio = audioContext();
  if (!audio) return;
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, audio.currentTime);
  oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, endFrequency), audio.currentTime + duration);
  gain.gain.setValueAtTime(0.0001, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(volume, audio.currentTime + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + duration);
  oscillator.connect(gain);
  gain.connect(audio.destination);
  oscillator.start();
  oscillator.stop(audio.currentTime + duration + 0.01);
}

function noise(duration, volume, lowpassFrequency) {
  const audio = audioContext();
  if (!audio) return;
  const length = Math.ceil(audio.sampleRate * duration);
  const buffer = audio.createBuffer(1, length, audio.sampleRate);
  const data = buffer.getChannelData(0);
  for (let index = 0; index < length; index += 1) data[index] = Math.random() * 2 - 1;
  const source = audio.createBufferSource();
  const filter = audio.createBiquadFilter();
  const gain = audio.createGain();
  filter.type = "lowpass";
  filter.frequency.value = lowpassFrequency;
  gain.gain.setValueAtTime(volume, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + duration);
  source.buffer = buffer;
  source.connect(filter);
  filter.connect(gain);
  gain.connect(audio.destination);
  source.start();
}

export function playBoxOpenSound() {
  tone(132, 0.42, 0.12, "sawtooth", 42);
  noise(0.55, 0.09, 950);
  window.setTimeout(() => {
    tone(440, 0.2, 0.045, "triangle", 660);
    tone(660, 0.32, 0.04, "sine", 990);
  }, 260);
}

export function startRouletteSound() {
  let stopped = false;
  let tickCount = 0;
  const playTick = () => {
    if (stopped) return;
    const speed = Math.min(1, tickCount / 32);
    const frequency = [520, 660, 784, 988][tickCount % 4] + Math.random() * 35;
    tone(frequency, 0.045 + (1 - speed) * 0.025, 0.018 + speed * 0.014, tickCount % 4 === 0 ? "triangle" : "sine");
    if (tickCount % 5 === 0) noise(0.035, 0.009, 2200);
    tickCount += 1;
    if (tickCount < 40) window.setTimeout(playTick, 72 + tickCount * 6);
  };
  playTick();
  return () => { stopped = true; };
}

export function startLoadingSound() {
  let stopped = false;
  let tickCount = 0;
  let timer = 0;
  const playTick = () => {
    if (stopped) return;
    const note = [523.25, 659.25, 783.99, 659.25][tickCount % 4];
    tone(note, 0.12, 0.014, "sine", note * 1.08);
    if (tickCount % 4 === 0) tone(note / 2, 0.28, 0.008, "triangle", note / 2);
    tickCount += 1;
    timer = window.setTimeout(playTick, 720);
  };
  playTick();
  return () => {
    stopped = true;
    window.clearTimeout(timer);
  };
}

export function playCardRevealSound(rarityId) {
  const notes = {
    common: [392, 0.35],
    uncommon: [493.88, 0.4],
    rare: [587.33, 0.48],
    "very-rare": [698.46, 0.58],
    import: [783.99, 0.67],
    exotic: [987.77, 0.78],
    "black-market": [1174.66, 0.9],
  };
  const [frequency, volume] = notes[rarityId] || notes.common;
  tone(frequency, 0.48, volume * 0.14, "triangle", frequency * 1.35);
  tone(frequency * 1.5, 0.62, volume * 0.08, "sine", frequency * 1.8);
  window.setTimeout(() => {
    tone(frequency * 2, 0.72, volume * 0.065, "sine", frequency * 2.15);
    tone(frequency / 2, 0.55, volume * 0.055, "triangle", frequency / 1.3);
  }, 95);
  if (rarityId === "exotic" || rarityId === "black-market") {
    noise(0.48, rarityId === "black-market" ? 0.065 : 0.04, 2100);
    window.setTimeout(() => tone(frequency * 2.5, 0.52, volume * 0.055, "sine", frequency * 2.8), 180);
  }
}

// Casino-style ticking while the risk-duel wheel spins, slowing down as it approaches the
// final angle. Returns a stop function so the caller can cut the loop short on unmount.
export function startRiskWheelSpinSound(durationMs) {
  let stopped = false;
  const tickStart = Date.now();
  const playTick = () => {
    if (stopped) return;
    const progress = Math.min(1, (Date.now() - tickStart) / durationMs);
    const frequency = 920 - progress * 420 + Math.random() * 30;
    tone(frequency, 0.03, 0.02 - progress * 0.01, "square");
    noise(0.018, 0.006, 3200);
    if (progress >= 1) return;
    window.setTimeout(playTick, 40 + progress * progress * 150);
  };
  playTick();
  return () => { stopped = true; };
}

export function playRiskWinSound() {
  tone(523.25, 0.5, 0.11, "triangle", 784);
  window.setTimeout(() => tone(659.25, 0.55, 0.1, "triangle", 988), 110);
  window.setTimeout(() => tone(783.99, 0.7, 0.095, "sine", 1175), 220);
  window.setTimeout(() => tone(1046.5, 0.9, 0.08, "sine", 1568), 330);
}

export function playRiskLoseSound() {
  tone(220, 0.5, 0.12, "sawtooth", 95);
  noise(0.4, 0.06, 420);
  window.setTimeout(() => tone(150, 0.45, 0.09, "sawtooth", 60), 140);
}
