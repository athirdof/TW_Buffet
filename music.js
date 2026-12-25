// Keep one music player alive across title, gameplay and results.
const music = new Audio();
music.volume = 0.18;
music.loop = true;
music.preload = 'auto';
music.src = new URL('./Audio/game/bon-appetit.mp3', import.meta.url).href;

const checkoutSound = new Audio();
checkoutSound.volume = 0.675;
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

const buttonSound = new Audio();
buttonSound.volume = 0.45;
buttonSound.preload = 'auto';
buttonSound.src = new URL('./Audio/game/button-stomp.wav', import.meta.url).href;

const scoopSound = new Audio();
scoopSound.volume = 0.45;
scoopSound.preload = 'auto';
scoopSound.src = new URL('./Audio/game/scoop-spring.wav', import.meta.url).href;

const pourSound = new Audio();
pourSound.volume = 0.45;
pourSound.preload = 'auto';
pourSound.src = new URL('./Audio/game/pour-spring.wav', import.meta.url).href;

const traySlideSound = new Audio();
traySlideSound.volume = 0.45;
traySlideSound.preload = 'auto';
traySlideSound.src = new URL('./Audio/game/tray-slide-page-turn.wav', import.meta.url).href;

const rotationSound = new Audio();
rotationSound.volume = 0.45;
rotationSound.preload = 'auto';
rotationSound.src = new URL('./Audio/game/spoon-rotate.wav', import.meta.url).href;

// A gain node also controls loudness on mobile browsers that ignore audio.volume.
let audioContext;
let traySlideBuffer;
let traySlideGain;
let activeTraySlide;
let rotationBuffer;
let rotationGain;
let activeRotation;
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
    checkoutGain.gain.value = 0.675;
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
    const buttonSource = audioContext.createMediaElementSource(buttonSound);
    const buttonGain = audioContext.createGain();
    buttonGain.gain.value = 0.45;
    buttonSource.connect(buttonGain).connect(audioContext.destination);
    buttonSound.volume = 1;
    const scoopSource = audioContext.createMediaElementSource(scoopSound);
    const scoopGain = audioContext.createGain();
    scoopGain.gain.value = 0.45;
    scoopSource.connect(scoopGain).connect(audioContext.destination);
    scoopSound.volume = 1;
    const pourSource = audioContext.createMediaElementSource(pourSound);
    const pourGain = audioContext.createGain();
    pourGain.gain.value = 0.45;
    pourSource.connect(pourGain).connect(audioContext.destination);
    pourSound.volume = 1;
    rotationGain = audioContext.createGain();
    rotationGain.gain.value = 0.45;
    rotationGain.connect(audioContext.destination);
    fetch(rotationSound.src)
      .then(response => {
        if (!response.ok) throw new Error('Rotation sound download failed');
        return response.arrayBuffer();
      })
      .then(bytes => audioContext.decodeAudioData(bytes))
      .then(buffer => { rotationBuffer = buffer; })
      .catch(() => {});
    // A decoded buffer uses the already-unlocked context on mobile, even after a swipe.
    traySlideGain = audioContext.createGain();
    traySlideGain.gain.value = 0.45;
    traySlideGain.connect(audioContext.destination);
    fetch(traySlideSound.src)
      .then(response => {
        if (!response.ok) throw new Error('Tray sound download failed');
        return response.arrayBuffer();
      })
      .then(bytes => audioContext.decodeAudioData(bytes))
      .then(buffer => { traySlideBuffer = buffer; })
      .catch(() => {});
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

export function playScoopSound() {
  if (document.hidden) return;
  if (audioContext?.state === 'suspended') audioContext.resume().catch(() => {});
  scoopSound.currentTime = 0;
  scoopSound.play().catch(() => {});
}

export function playPourSound() {
  if (document.hidden) return;
  if (audioContext?.state === 'suspended') audioContext.resume().catch(() => {});
  pourSound.currentTime = 0;
  pourSound.play().catch(() => {});
}

export function playTraySlideSound() {
  if (document.hidden) return;
  if (audioContext?.state === 'suspended') audioContext.resume().catch(() => {});
  if (traySlideBuffer && traySlideGain && audioContext.state === 'running') {
    activeTraySlide?.stop();
    const source = audioContext.createBufferSource();
    source.buffer = traySlideBuffer;
    source.connect(traySlideGain);
    activeTraySlide = source;
    source.onended = () => {
      source.disconnect();
      if (activeTraySlide === source) activeTraySlide = null;
    };
    source.start();
  } else {
    traySlideSound.currentTime = 0;
    traySlideSound.play().catch(() => {});
  }
}

export function playRotationSound() {
  if (document.hidden) return;
  if (audioContext?.state === 'suspended') audioContext.resume().catch(() => {});
  if (rotationBuffer && rotationGain && audioContext.state === 'running') {
    activeRotation?.stop();
    const source = audioContext.createBufferSource();
    source.buffer = rotationBuffer;
    source.connect(rotationGain);
    activeRotation = source;
    source.onended = () => {
      source.disconnect();
      if (activeRotation === source) activeRotation = null;
    };
    source.start();
  } else {
    rotationSound.currentTime = 0;
    rotationSound.play().catch(() => {});
  }
}

function playMusic() {
  if (document.hidden) return;
  if (audioContext?.state === 'suspended') audioContext.resume().catch(() => {});
  if (!music.paused) return;
  // Browsers may require a user gesture before playing audible media.
  // Keep the gesture listeners so the next interaction can unlock playback.
  music.play().catch(() => {});
}

// Capture before button handlers hide or replace the clicked element.
// Ignore internal .click() calls so one player action produces one button sound.
document.addEventListener('click', event => {
  if (!event.isTrusted || document.hidden) return;
  const button = event.target instanceof Element ? event.target.closest('button') : null;
  if (!button || button.matches(':disabled, #rotate-left, #rotate-right, #weigh, .pan-left, .pan-right, .pan-up, .pan-down')) return;
  if (audioContext?.state === 'suspended') audioContext.resume().catch(() => {});
  buttonSound.currentTime = 0;
  buttonSound.play().catch(() => {});
}, { capture: true });

document.addEventListener('pointerdown', playMusic, { passive: true });
document.addEventListener('keydown', playMusic);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    music.pause();
    checkoutSound.pause();
    selectTraySound.pause();
    aimSound.pause();
    buttonSound.pause();
    scoopSound.pause();
    pourSound.pause();
    traySlideSound.pause();
    activeTraySlide?.stop();
    rotationSound.pause();
    activeRotation?.stop();
  }
  else playMusic();
});
window.addEventListener('pagehide', () => {
  music.pause();
  checkoutSound.pause();
  selectTraySound.pause();
  aimSound.pause();
  buttonSound.pause();
  scoopSound.pause();
  pourSound.pause();
  traySlideSound.pause();
  activeTraySlide?.stop();
  rotationSound.pause();
  activeRotation?.stop();
});
window.addEventListener('pageshow', playMusic);
playMusic();
