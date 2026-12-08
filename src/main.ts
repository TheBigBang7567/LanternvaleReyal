import { Game } from './game/Game';
import './style.css';

const canvas = document.getElementById('renderCanvas') as HTMLCanvasElement;
const startScreen = document.getElementById('start-screen')!;
const playBtn = document.getElementById('play-btn') as HTMLButtonElement;

let game: Game;
try {
  game = new Game(canvas);
} catch (err) {
  console.error(err);
  const card = startScreen.querySelector('.title-card')!;
  card.innerHTML =
    '<h1 style="font-size:34px">WebGL required</h1>' +
    '<p class="desc">Lantern Vale needs WebGL, which this browser or preview frame did not provide. ' +
    'Try opening the preview in a new tab, or enable hardware acceleration.</p>' +
    '<p class="small">' + String(err) + '</p>';
  throw err;
}

// Swap procedural placeholders for the real GLB art, then enable Play.
const playLabel = playBtn.textContent ?? '▶  Enter the Vale';
playBtn.disabled = true;
playBtn.textContent = 'Loading art…';
game
  .initAssets()
  .catch((err) => console.warn('asset init failed', err))
  .finally(() => {
    playBtn.disabled = false;
    playBtn.textContent = playLabel;
  });

playBtn.addEventListener('click', () => {
  startScreen.classList.add('hidden');
  game.start();
});

// Resume prompt when pointer lock is lost (Esc)
const resumeHint = document.createElement('div');
resumeHint.id = 'resume-hint';
resumeHint.className = 'hidden';
resumeHint.innerHTML = '<b>Click to resume</b><small>Esc released the mouse &middot; or drag to look</small>';
document.body.appendChild(resumeHint);

canvas.addEventListener('click', () => {
  if (!startScreen.classList.contains('hidden')) return;
  if (!game.input.locked) game.input.lockPointer();
});

document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  if (!startScreen.classList.contains('hidden')) return;
  resumeHint.classList.toggle('hidden', locked);
});

// Add damage numbers + resume hint styles
const style = document.createElement('style');
style.textContent = `
.dmg-number {
  position: fixed; transform: translate(-50%, -50%); pointer-events: none; z-index: 12;
  font-weight: 900; font-size: 20px; color: #fff2c4;
  text-shadow: 0 0 10px rgba(255,180,60,.9), 0 2px 3px #000;
  animation: dmgFloat .65s ease-out forwards;
}
@keyframes dmgFloat {
  0% { opacity: 1; margin-top: 0; }
  100% { opacity: 0; margin-top: -46px; }
}
#resume-hint {
  position: fixed; inset: 0; z-index: 15; display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 6px; cursor: pointer;
  background: rgba(5,6,16,.55); color: #fff; font-size: 22px; letter-spacing: 1px;
}
#resume-hint small { font-size: 13px; color: #9aa3c8; letter-spacing: 2px; }
`;
document.head.appendChild(style);

// Wheel zoom
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
}, { passive: false });
