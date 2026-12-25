// Keep one music player alive across title, gameplay and results.
const music = new Audio();
music.volume = 0.18;
music.loop = true;
music.preload = 'auto';
music.src = new URL('./Audio/game/bon-appetit.mp3', import.meta.url).href;

const checkoutSound = new Audio();
checkoutSound.volume = 0.45;
checkoutSound.preload = 'auto';
checkoutSound.src = new URL('./Audio/game/checkout-kaching.mp3', import.meta.url).href;

const selectTraySound = new Audio();
selectTraySound.volume = 0.45;
selectTraySound.preload = 'auto';
selectTraySound.src = new URL('./Audio/game/select-tray.wav', import.meta.url).href;


const aimSound = new Audio();
aimSound.volume = 0.45;
aimSound.preload = 'auto';
aimSound.src = new URL('./Audio/game/aim-pop.wav', import.meta.url).href;

// A gain node also controls loudness on mobile browsers that ignore audio.volume.
let audioContext;
try {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (AudioContext) {
    audioContext = new AudioContext();
    const source = audioContext.createMediaElementSource(music);
    const gain = audioContext.createGain();
    gain.gain.value = 0.18;
    source.connect(gain).connect(audioContext.destination);
    music.volume = 1;
    const checkoutSource = audioContext.createMediaElementSource(checkoutSound);
    const checkoutGain = audioContext.createGain();
    checkoutGain.gain.value = 0.45;
    checkoutSource.connect(checkoutGain).connect(audioContext.destination);
    checkoutSound.volume = 1;
    const selectSource = audioContext.createMediaElementSource(selectTraySound);
    const selectGain = audioContext.createGain();
    selectGain.gain.value = 0.45;
    selectSource.connect(selectGain).connect(audioContext.destination);
    selectTraySound.volume = 1;
    const aimSource = audioContext.createMediaElementSource(aimSound);
    const aimGain = audioContext.createGain();
    aimGain.gain.value = 0.45;
    aimSource.connect(aimGain).connect(audioContext.destination);
    aimSound.volume = 1;
  }
} catch {
  // Retain the media element's low-volume fallback if Web Audio is unavailable.
}

export function playCheckoutSound() {
  if (document.hidden) return;
  if (audioContext?.state === 'suspended') audioContext.resume().catch(() => {});
  checkoutSound.currentTime = 0;
  checkoutSound.play().catch(() => {});
}

export function playSelectTraySound() {
  if (document.hidden) return;
  if (audioContext?.state === 'suspended') audioContext.resume().catch(() => {});
  selectTraySound.currentTime = 0;
  selectTraySound.play().catch(() => {});
}


export function playAimSound() {
  if (document.hidden) return;
  if (audioContext?.state === 'suspended') audioContext.resume().catch(() => {});
  aimSound.currentTime = 0;
  aimSound.play().catch(() => {});
}

function playMusic() {
  if (document.hidden) return;
  if (audioContext?.state === 'suspended') audioContext.resume().catch(() => {});
  if (!music.paused) return;
  // Browsers may require a user gesture before playing audible media.
  // Keep the gesture listeners so the next interaction can unlock playback.
  music.play().catch(() => {});
}

document.addEventListener('pointerdown', playMusic, { passive: true });
document.addEventListener('keydown', playMusic);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    music.pause();
    checkoutSound.pause();
    selectTraySound.pause();
    aimSound.pause();
  }
  else playMusic();
});
window.addEventListener('pagehide', () => {
  music.pause();
  checkoutSound.pause();
  selectTraySound.pause();
  aimSound.pause();
});
window.addEventListener('pageshow', playMusic);
playMusic();
