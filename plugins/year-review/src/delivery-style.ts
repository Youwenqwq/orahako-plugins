export const deliveryStyle = `
.post-delivery[data-slot] {
  inset: 0; translate: none; display: grid; place-items: center;
  width: 100%; height: 100%; max-width: none; max-height: none; border-radius: 0;
  padding: calc(3.5rem + var(--safe-area-inset-top,0px)) 0 calc(1rem + var(--safe-area-inset-bottom,0px));
  overflow: hidden; isolation: isolate; animation: none; color: #253c61;
  background: radial-gradient(ellipse at 50% 57%, #fffde0 0%, #b7efed 33%, #63c7e5 67%, #3982bc);
}
.post-sky, .post-flash { position: absolute; inset: 0; pointer-events: none }
.post-sky { z-index: -1; color: #fffcef }
.post-sky::before {
  content: ''; position: absolute; inset: 0; opacity: .32;
  background: repeating-conic-gradient(from 18deg at 50% 52%, #fff8d8 0deg, transparent 6deg 24deg);
  mask-image: radial-gradient(ellipse, black, transparent 76%);
}
.post-sky svg { position: absolute; width: clamp(12px, 3vmin, 30px); height: auto }
.post-diamond {
  position: absolute; left: 50%; top: 52%; width: 66vmin; aspect-ratio: 1; translate: -50% -50%;
  border: 2px solid #fff9; border-radius: 6%; rotate: 45deg; outline: 1px solid #fff7; outline-offset: 10px;
}
.post-diamond + .post-diamond { width: 88vmin; border-style: dashed }
.post-stage {
  position: relative; width: min(95vw, 62dvh, 31rem); aspect-ratio: 4 / 5;
  perspective: 900px; transform-style: preserve-3d;
}
.post-gull { position: absolute; width: 77%; left: 11.5%; top: 0; filter: drop-shadow(0 12px 12px #24699930) }
.post-head, .post-eyes, .post-wing, .post-scarf { transform-box: fill-box; transform-origin: center }
.post-wing { transform-origin: right top }
.post-scarf { transform-origin: left bottom }
.post-mail {
  position: absolute; top: 35%; left: 30%; width: 40%; aspect-ratio: 1.6; transform: rotate(-9deg);
  border: 3px solid #243e64; border-radius: 8px; background: #fff6d8; overflow: hidden;
}
.post-mail::before {
  content: ''; position: absolute; top: -70%; width: 100%; height: 120%; rotate: 45deg;
  background: #fffdf0; border: 2px solid #ca9869;
}
.post-mail span {
  position: absolute; left: 50%; top: 50%; translate: -50% -50%; width: 20%; aspect-ratio: 1;
  display: grid; place-items: center; border-radius: 50%; background: #ee6241; color: white; font-weight: bold;
}
.post-paper {
  position: absolute; bottom: 2%; left: 5%; width: 90%; height: 48%; display: flex; flex-direction: column;
  align-items: center; justify-content: space-evenly; border-radius: 6px; transform-origin: 50% 0%;
  background: linear-gradient(#fffdf0, #fff6dd) padding-box, repeating-linear-gradient(120deg,#ed7655 0 14px,#fffae7 14px 23px,#528bb8 23px 37px,#fffae7 37px 46px) border-box;
  border-block: 7px solid transparent; box-shadow: 0 18px 36px #1d639640,0 3px 0 #edc981;
}
.post-paper p { font-size: clamp(15px, 3.1vmin, 24px) }
.post-mark { color: #d36338; rotate: 12deg; height: 19%; aspect-ratio: 1 }
.post-mark svg { width: 100%; height: 100% }
.post-sign {
  position: relative; width: 87%; height: 44%; touch-action: none; user-select: none; cursor: crosshair;
  border-bottom: 2px dashed #ba825f; color: #945137; background: linear-gradient(transparent, #fdebc5);
}
.post-sign circle:not([cx]), .post-sign:has(> svg > path[d]) span { opacity: 0 }
.post-actions {
  position: absolute; top: calc(.6rem + var(--safe-area-inset-top,0px)); inset-inline: 1rem;
  display: flex; align-items: center; justify-content: space-between;
}
.post-actions button { display: flex; align-items: center; gap: 5px; padding: 0 14px; height: 44px; border-radius: 24px; color: white; background: #18365f99 }
.post-actions button:first-child { padding: 0 12px }
@media (max-height: 490px) and (orientation: landscape) {
  .post-stage { width: min(84vw, 130dvh); aspect-ratio: 2 }
  .post-gull { width: 49%; left: 0 }
  .post-mail { left: 14%; top: 57%; width: 24% }
  .post-paper { width: 56%; height: 86%; left: 44%; bottom: 6% }
}
@keyframes post-arrive {
  0% { transform: translate(-110%,45%) scale(.3) rotate(-32deg) }
  65% { transform: translate(5%,-6%) scale(1.08) rotate(6deg) }
  84% { transform: translate(-2%,2%) rotate(-3deg) }
}
@keyframes post-bob { 50% { transform: translateY(-2.5%) } }
@keyframes post-blink { 45%,55% { transform: none } 50% { transform: scaleY(.05) } }
@keyframes post-wind { 50% { transform: rotate(12deg) } }
@keyframes post-nod { 50% { transform: translateY(4%) rotate(-6deg) } }
@keyframes post-throw {
  0% { transform: translate(-95vw,42vh) scale(.35) rotate(-56deg) }
  50% { transform: translateY(25%) scale(.8) rotate(-16deg) }
  80% { transform: translateY(-75%) scale(1.5) rotate(8deg) }
}
@keyframes post-unfold {
  0% { transform: translateY(-25%) rotateX(-96deg) scale(.45); opacity: 0; visibility: hidden }
  1% { visibility: visible }
  35% { opacity: 1 }
  72% { transform: rotateX(14deg) scale(1.04) }
}
@keyframes post-glitter { 50% { scale: .25; opacity: .18; rotate: 45deg } }
@keyframes post-expand { from { scale: .1; opacity: 0 } 42% { opacity: 1 } to { scale: 1.7; opacity: 0 } }
@keyframes post-turn {
  0%, 20% { transform: none }
  38% { transform: translateY(10%) rotate(-6deg) }
  75% { transform: translateY(-35%) rotateY(180deg) rotateZ(8deg) scale(1.4) }
  100% { transform: translateY(-55%) rotateY(360deg) scale(3.8) }
}
@keyframes post-light { from { opacity: 0 } to { opacity: 1 } }
.post-flash { background: #fff6e5; animation: post-light 1ms both }
@media (prefers-reduced-motion: no-preference) {
  .post-gull { animation: post-arrive .85s ease-out backwards, post-bob 2.3s .85s ease-in-out infinite }
  .post-eyes { animation: post-blink 3.3s infinite }
  .post-head { animation: post-nod .55s .8s }
  .post-wing { animation: post-wind .3s 6 }
  .post-scarf { animation: post-wind 1s infinite }
  .post-mail { animation: post-throw 1.25s ease-out backwards }
  .post-paper { animation: post-unfold .64s 1.07s ease-out backwards }
  .post-sky svg { animation: post-glitter 2.5s ease-in-out infinite }
  .post-diamond { animation: post-expand 3.6s ease-out infinite }
  .post-diamond + .post-diamond { animation-delay: -1.8s }
  .post-delivery[data-signed=true] .post-paper { animation: post-turn .92s ease-in forwards; pointer-events: none }
  .post-delivery[data-signed=true] .post-head { animation: post-nod .4s }
  .post-flash { animation: post-light .38s .53s ease-out both }
}
`
