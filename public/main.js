import {
  DEFAULT_RULES, DRAW_SIZE, NEW_PILE, WOOD_CARD, OPEN_RANK, newRace, visibleCard, destinations,
  woodCount, isBlocked, flipWood, play, score,
} from './engine.js';
import { newMatch, recordRound, levelProgress } from './match.js';
import { createProfileStore, normalizeName } from './profiles.js';
import { showTally } from './tally.js';
import { playSound, playVoice, setSoundEnabled, setVoicesEnabled, unlockSounds } from './sound.js';
import { newRival, noticePileChange, reactToContact, settleRivalPlay, stepRival } from './rival-ai.js';
import { handContact, handPosition } from './hand-contact.js';
import { chooseRivalNames, voiceForName } from './rival-names.js';

const $ = selector => document.querySelector(selector);
const table = $('.table');
const pileGrid = $('#piles');
const newPileButton = $('#new-pile');
const blitzCall = $('#blitz-call');
const cardTemplate = $('#card-template').content.firstElementChild;
const backTemplate = $('#back-template').content.firstElementChild;
const seatTemplate = $('#seat-template').content.firstElementChild;
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const scheme = matchMedia('(display-mode: standalone), (display-mode: fullscreen)');
const fullscreenDisplay = matchMedia('(display-mode: fullscreen)');
const android = navigator.userAgentData?.platform === 'Android' || /Android/i.test(navigator.userAgent);
if (android) document.documentElement.dataset.android = '';
const colors = { spark: 'Yellow', tide: 'Blue', ember: 'Red', grove: 'Green' };
const cornerArt = { spark: 'girl-corners', tide: 'boy-corners', ember: 'boy-corners', grove: 'girl-corners' };
const toolNames = { wagon: 'wagon', pump: 'hand pump', barrel: 'barrel', plow: 'plow' };
const seating = [
  { side: 'south' },
  { side: 'north' },
  { side: 'west', angle: 90 },
  { side: 'east', angle: -90 },
];
const ROUND_DELAY = 10000;
const seatPan = [0, 0, -.38, .38];
const BLITZ_HOLD = 2050;
let blitzAnimation;

let race;
let match;
let roundNumber;
let seats = [];
let selected = null;
let startedAt = null;
let elapsed = 0;
let timer;
let finishTimer;
let roundStarted = false;
let blocked = false;
let bots = [];
let watched = new Set();
let message;
let installPrompt;
let drag;
let ignoreClicksUntil = 0;
const placing = new Map();
const withdrawing = new Map();
const landingRects = new Map();
let handFrame = 0;
let lastHandFrame = 0;

function readSetting(key, fallback) {
  try { return JSON.parse(localStorage.getItem(`overcurrent:${key}`)) ?? fallback; }
  catch { return fallback; }
}

function saveSetting(key, value) {
  try { localStorage.setItem(`overcurrent:${key}`, JSON.stringify(value)); }
  catch { /* The game remains playable when storage is unavailable. */ }
}

function browserStorage() {
  try { return localStorage; }
  catch { return undefined; }
}

const profiles = createProfileStore(browserStorage());
let soundsOn = readSetting('sound', true) !== false;
let voicesOn = readSetting('voices', true) !== false;
setSoundEnabled(soundsOn);
setVoicesEnabled(voicesOn);
document.addEventListener('pointerdown', unlockSounds, { capture: true, passive: true });
document.addEventListener('keydown', unlockSounds, { capture: true });
const racerName = index => index === 0 ? match.settings.name : match.rivalNames[index - 1];
const cardName = card => `${colors[card.suit]} ${card.rank}`;
const timeNow = () => elapsed + (startedAt === null ? 0 : performance.now() - startedAt);
const openDialog = () => document.querySelector('dialog[open]');
const canPlay = () => Boolean(race && roundStarted && race.finisher === null && startedAt !== null && !openDialog());
const sourceOf = button => button.dataset.source === WOOD_CARD ? WOOD_CARD : Number(button.dataset.source);
const targetsFor = card => destinations(card, race.piles, race.rules);

function formatTime(milliseconds) {
  const seconds = Math.floor(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function cardFace(card) {
  const face = cardTemplate.cloneNode(true);
  face.classList.add(`suit-${card.suit}`);
  face.querySelector('.card-figures').setAttribute('href', `./assets/card-art.svg#${cornerArt[card.suit]}`);
  face.querySelector('.card-rank').textContent = card.rank;
  face.querySelector('.card-corner').textContent = card.rank;
  return face;
}

function cardBack(tool) {
  const back = backTemplate.cloneNode(true);
  back.classList.add(`back-${tool}`);
  back.querySelector('use').setAttribute('href', `./assets/card-art.svg#${tool}`);
  return back;
}

function showCard(element, card) {
  const key = card?.id ?? '';
  if (element.dataset.card === key) return;
  element.dataset.card = key;
  element.replaceChildren(...(card ? [cardFace(card)] : []));
}

function turningCard(card, faceUp) {
  const visual = document.createElement('span');
  visual.className = 'turning-card';
  const face = cardFace(card);
  const back = cardBack(card.tool);
  visual.append(...(faceUp ? [back, face] : [face, back]));
  return visual;
}

function announce(text, duration = 1250) {
  message = { text, ends: timeNow() + duration };
}

function makeGrip() {
  const hand = document.createElement('span');
  hand.className = 'grip';
  const image = document.createElement('img');
  image.src = './assets/card-hand.webp';
  image.alt = '';
  image.draggable = false;
  hand.append(image);
  return hand;
}

function carryCard(visual, from, to, { duration = 350, delay = 0, fromAngle = 0, toAngle = 0 } = {}) {
  if (motion.matches || !from?.width || !to?.width) return;
  const flight = document.createElement('div');
  flight.className = 'flight';
  flight.setAttribute('aria-hidden', 'true');
  const grip = android ? null : makeGrip();
  const width = toAngle ? to.height : to.width;
  const height = toAngle ? to.width : to.height;
  Object.assign(flight.style, {
    left: `${to.left + (to.width - width) / 2}px`, top: `${to.top + (to.height - height) / 2}px`,
    width: `${width}px`, height: `${height}px`,
  });
  flight.append(visual);
  if (grip) flight.append(grip);
  document.body.append(flight);
  const x = from.left - to.left + (from.width - to.width) / 2;
  const y = from.top - to.top + (from.height - to.height) / 2;
  const sourceWidth = fromAngle ? from.height : from.width;
  const start = `translate(${x}px, ${y}px) rotate(${fromAngle}deg) scale(${sourceWidth / width})`;
  const middleAngle = fromAngle * .42 + toAngle * .58 + (x < 0 ? -7 : 7);
  const middle = `translate(${x * .42}px, ${y * .42 - 7}px) rotate(${middleAngle}deg)`;
  const end = `translate(0, 0) rotate(${toAngle}deg)`;
  const frames = [
    { transform: start, opacity: 1 },
    { transform: start, opacity: 1, offset: .2 },
    { transform: middle, opacity: 1, offset: .54 },
    { transform: end, opacity: 1, offset: .88 },
    { transform: end, opacity: 0 },
  ];
  const animation = flight.animate(frames, { duration, delay, easing: 'ease-in-out' });
  grip?.animate([
    { transform: 'translate(25%, 30%)', opacity: 0 },
    { transform: 'translate(0)', opacity: 1, offset: .2 },
    { transform: 'translate(0)', opacity: 1, offset: .83 },
    { transform: 'translate(27%, 32%)', opacity: 0 },
  ], { duration, delay });
  if (visual.classList.contains('turning-card')) {
    visual.animate([
      { transform: 'rotateY(0deg)' },
      { transform: 'rotateY(0deg)', offset: .35 },
      { transform: 'rotateY(180deg)', offset: .8 },
      { transform: 'rotateY(180deg)' },
    ], { duration, delay });
  }
  animation.finished.then(() => flight.remove(), () => flight.remove());
}

function createSeats() {
  seats = race.players.map((player, index) => {
    const { side, angle = 0 } = seating[index];
    const name = racerName(index);
    const element = seatTemplate.cloneNode(true);
    element.classList.add(side);
    element.setAttribute('aria-label', index === 0 ? 'Your seat' : `${name}'s seat`);
    const nameLabel = element.querySelector('.seat-name');
    nameLabel.textContent = name;
    nameLabel.title = name;
    const stress = element.querySelector('.seat-stress');
    const meter = stress.querySelector('meter');
    stress.hidden = index === 0;
    meter.setAttribute('aria-label', `${name}’s stress`);
    const stock = element.querySelector('.wood-deck');
    const blitz = element.querySelector('.blitz-deck');
    stock.append(cardBack(player.tool));
    blitz.append(cardBack(player.tool));
    const slots = new Map([...element.querySelectorAll('.play-card')].map(button => [sourceOf(button), button]));
    if (index === 0) {
      const flip = () => {
        if (canPlay() && !stock.disabled) turnWood(0);
      };
      stock.addEventListener('click', flip);
      element.querySelector('.wood-label').addEventListener('click', flip);
    }
    return {
      element, slots, stock, blitz, angle, stress, meter, voice: voiceForName(name) ?? 'male',
      stressValue: stress.querySelector('strong'), bubble: element.querySelector('.seat-bubble'),
      bubbleText: '', bubbleAnimation: null, looking: null,
      points: element.querySelector('.seat-score'),
      woodCount: element.querySelector('.wood-count'),
      blitzCount: element.querySelector('.blitz-count'),
    };
  });
  $('#seats').replaceChildren(...seats.map(seat => seat.element));
}

function fitPiles(count, width, height, gap, labelHeight) {
  let best;
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns);
    const availableWidth = Math.floor((width - gap * (columns - 1)) / columns);
    const availableHeight = Math.floor((height - gap * (rows - 1)) / rows);
    const cardWidth = Math.min(102, availableWidth - 7, Math.floor((availableHeight - labelHeight) * 5 / 7));
    const score = cardWidth + Math.min(44, availableWidth, availableHeight) / 2;
    if (!best || score > best.score || (score === best.score && rows < best.rows)) {
      best = { columns, rows, availableWidth, cardWidth, score };
    }
  }
  return best;
}

function layoutPiles() {
  landingRects.clear();
  const { childElementCount: count, clientWidth: width, clientHeight: height } = pileGrid;
  if (!count || !width || !height) return;
  const gap = parseFloat(getComputedStyle(pileGrid).columnGap);
  const fit = fitPiles(count, width, height, gap, 17);
  const cardWidth = Math.max(1, fit.cardWidth);
  const cellWidth = Math.min(fit.availableWidth, Math.max(40, cardWidth + 14));
  pileGrid.style.setProperty('--pile-columns', fit.columns);
  pileGrid.style.setProperty('--pile-cell-width', `${cellWidth}px`);
  pileGrid.style.setProperty('--pile-cell-height', `${Math.ceil(cardWidth * 7 / 5) + 17}px`);
}

function showStack(container, pile, index) {
  const top = pile.cards.at(-1);
  container.dataset.card = top.id;
  const recent = pile.cards.slice(-3);
  const tilts = [-7, 6, -4, 7];
  container.replaceChildren(...recent.map((card, layer) => {
    const isTop = layer === recent.length - 1;
    const visual = isTop && pile.closed ? cardBack(card.tool) : cardFace(card);
    visual.classList.add('pile-layer');
    const tiltIndex = (index + pile.cards.length - recent.length + layer) % tilts.length;
    visual.style.setProperty('--tilt', `${tilts[tiltIndex]}deg`);
    visual.style.setProperty('--offset', `${(layer - (recent.length - 1) / 2) * 3}%`);
    return visual;
  }));
}

function renderPile(pile, index, active) {
  let button = pileGrid.children[index];
  if (!button) {
    button = $('#pile-template').content.firstElementChild.cloneNode(true);
    button.dataset.pile = index;
    pileGrid.append(button);
  }
  const top = pile.cards.at(-1);
  const stack = button.querySelector('.pile-card');
  if (stack.dataset.card !== top.id) {
    showStack(stack, pile, index);
    button.querySelector('.pile-cue').textContent = pile.closed ? 'Closed' : `${top.rank} on top`;
    button.setAttribute('aria-label', pile.closed ? `Pile ${index + 1}, closed` : `Pile ${index + 1}, ${cardName(top)}`);
    button.classList.toggle('closed', pile.closed);
  }
  button.disabled = !active || pile.closed;
}

function renderPileCount() {
  const count = race.piles.length;
  $('#pile-count').textContent = count;
  $('#empty-table').hidden = !roundStarted || count !== 0;
  $('#empty-table').textContent = blocked ? 'No eligible cards remain.' : 'Play a 1 to open a pile.';
}

function renderPiles(active) {
  const count = race.piles.length;
  const countChanged = count !== pileGrid.childElementCount;
  while (pileGrid.childElementCount > count) pileGrid.lastElementChild.remove();
  race.piles.forEach((pile, index) => renderPile(pile, index, active));
  renderPileCount();
  if (countChanged) layoutPiles();
}

function renderSeat(index, active = canPlay()) {
  const seat = seats[index];
  const player = race.players[index];
  const human = index === 0;
  const busy = handBusy(index);
  const wood = woodCount(player);
  const blitz = player.blitz.length;
  const tool = toolNames[player.tool];
  const points = score(player);
  const gameTotal = match.totals[index] + points;
  seat.points.textContent = `${gameTotal} pts`;
  seat.points.title = match.settings.rounds === null ? 'Round score' : `Round ${points} · Game ${gameTotal}`;
  seat.woodCount.textContent = wood;
  seat.blitzCount.textContent = blitz;
  seat.stock.disabled = !human || !active || !wood || busy;
  const woodAction = player.wood.length >= Math.min(DRAW_SIZE, wood) ? 'Flip Wood cards.' : 'Flip and reshuffle Wood cards.';
  seat.stock.setAttribute('aria-label', `Wood pile, ${wood} cards left, ${player.wood.length} in stock. ${human && wood ? woodAction : ''}`.trim());
  seat.stock.classList.toggle('stacked', player.wood.length > 1);
  seat.stock.classList.toggle('empty', !player.wood.length);
  seat.blitz.classList.toggle('stacked', blitz > 1);
  seat.blitz.classList.toggle('empty', blitz === 0);
  seat.blitz.setAttribute('aria-label', `Blitz pile, ${blitz} cards left, ${tool} backs`);

  const inHand = (placing.get(index) ?? withdrawing.get(index))?.source;
  for (const [source, button] of seat.slots) {
    const card = visibleCard(player, source);
    const label = source === WOOD_CARD ? 'Flipped Wood card' : `Face-up card ${source + 1}`;
    showCard(button, card);
    button.disabled = !human || !active || !card || busy;
    button.classList.toggle('in-hand', inHand === source);
    button.classList.toggle('selected', human && selected === source);
    button.classList.toggle('packet', source === WOOD_CARD && player.woodShown.length > 1);
    button.setAttribute('aria-label', `${label}${card ? `, ${cardName(card)}` : ', empty'}`);
    if (human) button.setAttribute('aria-pressed', String(selected === source));
  }
  if (human) newPileButton.disabled = !active || busy;
}

function updateClock() {
  const now = timeNow();
  const seconds = Math.max(1, Math.ceil((ROUND_DELAY - now) / 1000));
  const counter = $('#countdown-value');
  if (counter.textContent !== String(seconds)) counter.textContent = seconds;
  $('#countdown').hidden = roundStarted;
  const clock = $('#clock');
  const formatted = formatTime(Math.max(0, now - ROUND_DELAY));
  if (clock.textContent !== formatted) clock.textContent = formatted;
}

function updateStatus() {
  updateClock();
  let hint = '';
  if (roundStarted) {
    if (blocked) hint = 'No legal moves. Restart from Pause.';
    else if (drag?.ghost) hint = 'Release on the table to play.';
    else if (selected !== null) hint = 'Choose a pile for this card.';
    else hint = 'Drag a card, or tap a 1 to open a pile.';
  }
  const text = message?.ends > timeNow() ? message.text : hint;
  if ($('#status').textContent !== text) $('#status').textContent = text;
}

function render() {
  const active = canPlay();
  blocked = active && isBlocked(race);
  renderPiles(active);
  seats.forEach((_, index) => renderSeat(index, active));
  updateStatus();
}

function slotRect(button) {
  return (button.firstElementChild ?? button).getBoundingClientRect();
}

function centerOf(element) {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
}

function revealOnArrival(face, duration, delay = 0) {
  if (!motion.matches) {
    face.animate([{ opacity: 0 }, { opacity: 0, offset: .8 }, { opacity: 1 }], { delay, duration, fill: 'backwards' });
  }
}

function revealTransfer(card, from, button, { delay = 0, duration = 315, angle = 0 } = {}) {
  if (motion.matches) return;
  const visual = android ? cardFace(card) : turningCard(card, true);
  carryCard(visual, from, slotRect(button), { delay, duration, fromAngle: angle, toAngle: angle });
  revealOnArrival(button.firstElementChild, duration, delay);
}

const handBusy = player => placing.has(player) || withdrawing.has(player);
const pointOf = rect => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });

function landingRect(destination) {
  if (!landingRects.has(destination)) {
    const rect = measureLandingRect(destination);
    if (rect) landingRects.set(destination, rect);
  }
  return landingRects.get(destination);
}

function measureLandingRect(destination) {
  if (destination !== NEW_PILE) return pileGrid.children[destination]?.querySelector('.pile-card').getBoundingClientRect();

  const area = pileGrid.getBoundingClientRect();
  const count = race.piles.length + 1;
  const gap = parseFloat(getComputedStyle(pileGrid).columnGap);
  const fit = fitPiles(count, area.width, area.height, gap, 17);
  if (!fit) return area;
  const width = Math.max(1, fit.cardWidth);
  const height = width * 7 / 5;
  const cellWidth = Math.min(fit.availableWidth, Math.max(40, width + 14));
  const cellHeight = Math.ceil(height) + 17;
  const column = (count - 1) % fit.columns;
  const row = fit.rows - 1;
  const left = area.left + (area.width - (cellWidth + gap) * fit.columns + gap) / 2
    + column * (cellWidth + gap) + (cellWidth - width) / 2;
  const top = area.top + (area.height - (cellHeight + gap) * fit.rows + gap) / 2
    + row * (cellHeight + gap) + 2;
  return { left, top, width, height };
}

function startPlacement(player, source, destination, cardId, from, decision) {
  if (handBusy(player)) return false;
  const seat = seats[player];
  const card = visibleCard(race.players[player], source);
  const target = landingRect(destination);
  if (!target || !card || card.id !== cardId) return false;

  const stock = slotRect(seat.slots.get(source));
  const origin = from ?? stock;
  const fromPoint = pointOf(origin);
  const toPoint = pointOf(target);
  const home = pointOf(stock);
  const distance = Math.hypot(toPoint.x - fromPoint.x, toPoint.y - fromPoint.y);
  const width = Math.max(23, Math.min(fromAngleWidth(seat, origin, from), target.width));
  const distanceHome = Math.hypot(home.x - toPoint.x, home.y - toPoint.y) || 1;
  const gripOffset = { x: (home.x - toPoint.x) / distanceHome * width * .29, y: (home.y - toPoint.y) / distanceHome * width * .29 };
  const flight = document.createElement('div');
  flight.className = 'flight placement-flight';
  flight.setAttribute('aria-hidden', 'true');
  const face = cardFace(card);
  const grip = makeGrip();
  const facing = Math.atan2(home.y - toPoint.y, home.x - toPoint.x) * 180 / Math.PI - 46;
  grip.style.rotate = `${facing}deg`;
  grip.style.left = `calc(50% + ${gripOffset.x}px)`;
  grip.style.top = `calc(50% + ${gripOffset.y}px)`;
  flight.style.width = `${width}px`;
  flight.append(grip, face);
  flight.hidden = motion.matches;
  document.body.append(flight);
  const start = performance.now();
  if (!placing.size) lastHandFrame = start;
  const offset = point => ({ x: point.x + gripOffset.x, y: point.y + gripOffset.y });
  const move = {
    player, source, destination, cardId, decision, flight, face, home, gripOffset,
    from: offset(fromPoint), to: offset(toPoint), radius: Math.max(8, width * .39),
    initialAngle: from ? -5 : seat.angle,
    start, duration: Math.min(555, Math.max(260, 235 + distance * .78)),
  };
  placing.set(player, move);
  paintHand(move, move.from, move.initialAngle);
  if (!handFrame) handFrame = requestAnimationFrame(updateHands);
  if (player === 0) selected = null;
  renderSeat(player);
  updateStatus();
  return true;
}

function fromAngleWidth(seat, rect, from) {
  return seat.angle && !from ? rect.height : rect.width;
}

function paintHand(move, point, angle) {
  move.flight.style.transform = `translate3d(${point.x - move.gripOffset.x}px, ${point.y - move.gripOffset.y}px, 0) translate(-50%, -50%)`;
  move.face.style.rotate = `${angle}deg`;
}

function settlePlacement(move, applied, now) {
  const bot = bots.find(rival => rival.player === move.player);
  if (bot && move.decision) {
    const moreWood = race.players[move.player].woodShown.length > 0;
    settleRivalPlay(bot, move.decision, applied, moreWood, now);
  }
}

function returnHand(move, when, hasCard) {
  const point = handPosition(move, when);
  placing.delete(move.player);
  if (!hasCard) move.face.hidden = true;
  move.flight.classList.toggle('returning-card', hasCard);
  withdrawing.set(move.player, {
    ...move, source: hasCard ? move.source : null, from: point,
    to: { x: move.home.x + move.gripOffset.x, y: move.home.y + move.gripOffset.y },
    start: when, duration: hasCard ? 225 : 170,
  });
}

function handImpact(a, b, when) {
  const hit = handPosition(a, when);
  const box = table.getBoundingClientRect();
  playSound('bump', { level: .8, pan: (hit.x - box.left) / box.width * 1.3 - .65 });
  for (const move of [a, b]) {
    returnHand(move, when, true);
    settlePlacement(move, false, timeNow());
    const bot = bots.find(rival => rival.player === move.player);
    if (bot) reactToContact(bot, timeNow());
    renderSeat(move.player);
  }
  if (a.player === 0 || b.player === 0) announce('Hands bumped. Try the play again.');
  renderRivals();
  updateStatus();
}

function updateHands(now) {
  handFrame = 0;
  const live = [...placing.values()];
  const events = [];
  for (const [index, first] of live.entries()) {
    const landing = first.start + first.duration;
    if (landing <= now) events.push({ first, when: landing });
    for (const second of live.slice(index + 1)) {
      const when = handContact(first, second, lastHandFrame, now);
      if (when !== null) events.push({ first, second, when });
    }
  }
  lastHandFrame = now;
  for (const { first, second, when } of events.sort((a, b) => a.when - b.when)) {
    if (placing.get(first.player) !== first || (second && placing.get(second.player) !== second)) continue;
    if (second) {
      handImpact(first, second, when);
      continue;
    }
    const applied = !first.decision?.mistake && commitPlacement(first, when);
    if (race.finisher !== null) return; // The round clears all outstanding hands.
    settlePlacement(first, applied, timeNow());
    if (!applied) {
      returnHand(first, when, true);
      renderSeat(first.player);
      playSound('catch', { level: .59, pan: seatPan[first.player] });
      if (first.player === 0) announce('The card went back. Try another pile.');
    }
    updateStatus();
  }
  for (const move of placing.values()) {
    const destination = landingRect(move.destination);
    if (destination) {
      const point = pointOf(destination);
      const target = { x: point.x + move.gripOffset.x, y: point.y + move.gripOffset.y };
      if (Math.hypot(target.x - move.to.x, target.y - move.to.y) > 5) {
        move.from = handPosition(move, now);
        move.duration = Math.max(115, move.start + move.duration - now);
        move.start = now;
        move.to = target;
      }
    }
    const angle = move.initialAngle * Math.max(0, 1 - (now - move.start) / move.duration);
    paintHand(move, handPosition(move, now), angle);
  }
  for (const [player, move] of withdrawing) {
    if (now >= move.start + move.duration) {
      move.flight.remove();
      withdrawing.delete(player);
      renderSeat(player);
    } else {
      paintHand(move, handPosition(move, now), 0);
    }
  }
  if (placing.size || withdrawing.size) handFrame = requestAnimationFrame(updateHands);
}

function clearHands() {
  if (handFrame) cancelAnimationFrame(handFrame);
  handFrame = 0;
  for (const move of placing.values()) {
    move.flight.remove();
    if (race?.finisher === null && move.decision) {
      const bot = bots.find(rival => rival.player === move.player);
      if (bot) {
        bot.focus = move.decision;
        bot.next = timeNow() + 120;
      }
    }
  }
  for (const move of withdrawing.values()) move.flight.remove();
  placing.clear();
  withdrawing.clear();
}

function commitPlacement(move, when) {
  const { player, source, destination, cardId } = move;
  const seat = seats[player];
  const blitzOrigin = source !== WOOD_CARD && !motion.matches ? slotRect(seat.blitz) : null;
  const opening = destination === NEW_PILE;
  const index = opening ? race.piles.length : destination;
  const card = play(race, player, source, destination, cardId);
  if (!card) return false;
  returnHand(move, when, false);
  const now = timeNow();
  if (player === 0) {
    selected = null;
    message = null;
    if (opening) announce(`Opened pile ${index + 1}.`);
  }
  const active = canPlay();
  const wasBlocked = blocked;
  blocked = active && isBlocked(race);
  renderSeat(player, active);
  renderPile(race.piles[index], index, active);
  if (opening || blocked !== wasBlocked) renderPileCount();
  if (opening) layoutPiles();
  const changed = centerOf(pileGrid.children[index]);
  const view = pileGrid.getBoundingClientRect();
  for (const bot of bots) {
    const gaze = pileGrid.children[bot.focus?.pile ?? bot.glance] ?? seats[bot.player].element;
    const point = centerOf(gaze);
    const distance = Math.min(1, Math.hypot((changed.x - point.x) / Math.max(1, view.width),
      (changed.y - point.y) / Math.max(1, view.height)));
    noticePileChange(bot, index, player, now, distance);
  }
  const pan = seatPan[player];
  playSound('place', { level: player === 0 ? .88 : .48, pan });
  if (source !== WOOD_CARD) {
    const replacement = visibleCard(race.players[player], source);
    if (replacement) {
      revealTransfer(replacement, blitzOrigin, seat.slots.get(source), { delay: 135, angle: seat.angle });
      playSound('flip', { level: player === 0 ? .54 : .26, delay: motion.matches ? 75 : 185, pan });
    }
  } else if (visibleCard(race.players[player], WOOD_CARD)) {
    playSound('flip', { level: player === 0 ? .52 : .24, delay: 55, pan });
  }
  if (race.finisher !== null) finishRace();
  return true;
}

function turnWood(player) {
  if (handBusy(player)) return;
  const seat = seats[player];
  const origin = motion.matches ? null : slotRect(seat.stock);
  const racer = race.players[player];
  const reshuffled = racer.wood.length < Math.min(DRAW_SIZE, woodCount(racer));
  const drawn = flipWood(race, player);
  if (!drawn) return;
  const volume = player === 0 ? .67 : .28;
  const pan = seatPan[player];
  if (reshuffled) playSound('shuffle', { level: volume * .63, pan });
  playSound(drawn.length > 1 ? 'fan' : 'flip', { level: volume, delay: reshuffled ? 90 : 0, pan });
  if (player === 0) {
    if (drag?.source === WOOD_CARD) cancelDrag();
    selected = null;
    const action = reshuffled ? 'Reshuffled Wood and flipped' : 'Flipped';
    announce(`${action} ${drawn.length} ${drawn.length === 1 ? 'card' : 'cards'}.`, 800);
  }
  renderSeat(player);
  if (player === 0) updateStatus();
  if (!origin) return;

  const receiver = seat.slots.get(WOOD_CARD);
  const top = drawn.at(-1);
  const fanCards = android ? 0 : drawn.length - 1;
  if (fanCards) {
    const target = slotRect(receiver);
    for (let index = 0; index < fanCards; index++) {
      carryCard(cardBack(top.tool), origin, target, { delay: index * 55, duration: 215, fromAngle: seat.angle, toAngle: seat.angle });
    }
  }
  revealTransfer(top, origin, receiver, { delay: fanCards * 55, duration: 280, angle: seat.angle });
}

function showBubble(seat, text = '') {
  if (seat.bubbleText === text) return;
  const { bubble } = seat;
  seat.bubbleText = text;
  seat.bubbleAnimation?.cancel();

  if (text) {
    bubble.textContent = text;
    bubble.hidden = false;
    if (motion.matches) return;
    seat.bubbleAnimation = bubble.animate([
      { opacity: 0, translate: '0 11px', scale: .78 },
      { opacity: 1, translate: '0 -2px', scale: 1.035, offset: .74 },
      { opacity: 1, translate: '0 0', scale: 1 },
    ], { duration: 325, easing: 'cubic-bezier(.18,.72,.32,1)' });
  } else if (motion.matches) {
    bubble.hidden = true;
    bubble.textContent = '';
  } else {
    const dismiss = bubble.animate([
      { opacity: 1, translate: '0 0' },
      { opacity: 0, translate: '0 -4px' },
    ], { duration: 165, easing: 'ease-out', fill: 'forwards' });
    seat.bubbleAnimation = dismiss;
    dismiss.finished.then(() => {
      if (seat.bubbleAnimation !== dismiss) return;
      bubble.hidden = true;
      bubble.textContent = '';
      dismiss.cancel();
    }, () => {});
  }
}

function hideBlitzCall() {
  blitzAnimation?.cancel();
  blitzCall.hidden = true;
}

function showBlitzCall(player) {
  const seat = seats[player];
  const origin = centerOf(seat.element);
  const center = centerOf(pileGrid);
  blitzCall.dataset.side = seating[player].side;
  blitzCall.querySelector('small').textContent = player === 0 ? 'You' : racerName(player);
  blitzCall.style.left = `${origin.x + (center.x - origin.x) * .66}px`;
  blitzCall.style.top = `${origin.y + (center.y - origin.y) * .66}px`;
  blitzCall.hidden = false;
  const end = centerOf(blitzCall);
  if (!motion.matches) {
    blitzAnimation = blitzCall.animate([
      { opacity: 0, translate: `${origin.x - end.x}px ${origin.y - end.y}px`, scale: .45 },
      { opacity: 1, translate: '0 0', scale: 1.06, offset: .83 },
      { opacity: 1, translate: '0 0', scale: 1 },
    ], { duration: 520, delay: 160, fill: 'backwards', easing: 'cubic-bezier(.18,.75,.25,1)' });
  }
  playVoice('blitz', seat.voice, { pan: seatPan[player], delay: motion.matches ? 0 : 250 });
}

function renderRivals() {
  const nextWatched = new Set();
  for (const bot of bots) {
    const seat = seats[bot.player];
    const level = Math.round(bot.stress);
    if (seat.meter.value !== level) {
      seat.meter.value = level;
      seat.stressValue.textContent = level;
      seat.stress.dataset.level = level >= 75 ? 'high' : level >= 44 ? 'medium' : 'low';
    }
    const looking = bot.focus?.kind === 'card' ? seat.slots.get(bot.focus.source) : null;
    if (seat.looking !== looking) {
      seat.looking?.classList.remove('rival-looking');
      seat.looking = looking;
      looking?.classList.add('rival-looking');
    }
    if (bot.focus?.kind === 'pile') {
      const pile = pileGrid.children[bot.focus.pile];
      if (pile) nextWatched.add(pile);
    }
    if (seat.spoken !== bot.speech) {
      seat.spoken = bot.speech;
      if (bot.speech) playVoice(bot.speech.line, seat.voice, { pan: seatPan[bot.player] });
      showBubble(seat, bot.speech?.text);
    }
  }
  for (const pile of watched) if (!nextWatched.has(pile)) pile.classList.remove('rival-watched');
  for (const pile of nextWatched) if (!watched.has(pile)) pile.classList.add('rival-watched');
  watched = nextWatched;
}

function tick() {
  if (!race || startedAt === null || race.finisher !== null) return;
  const now = timeNow();
  if (!roundStarted) {
    if (now < ROUND_DELAY) return updateStatus();
    roundStarted = true;
    render();
  }
  if (blocked) return updateStatus();

  for (const bot of [...bots].sort((a, b) => a.next - b.next)) {
    if (handBusy(bot.player)) continue;
    const move = stepRival(bot, race, now);
    if (move?.kind === 'flip') turnWood(bot.player);
    if (move?.kind === 'play' && !startPlacement(bot.player, move.source, move.pile, move.cardId, undefined, move)) {
      settleRivalPlay(bot, move, false, false, now);
    }
    if (race.finisher !== null) return;
  }
  renderRivals();
  updateStatus();
}

function setTableControls(disabled) {
  for (const button of table.querySelectorAll('.table-controls button')) button.disabled = disabled;
}

function stopClock() {
  elapsed = timeNow();
  startedAt = null;
  clearInterval(timer);
  cancelDrag();
  clearHands();
}

function resumeClock() {
  if (!race || race.finisher !== null || startedAt !== null || document.hidden || openDialog()) return;
  startedAt = performance.now();
  timer = setInterval(tick, 48);
  render();
}

function startRace() {
  stopClock();
  clearTimeout(finishTimer);
  hideBlitzCall();
  openDialog()?.close();
  roundNumber = match.completed + 1;
  race = newRace(match.settings.players, Math.random, variants);
  $('#match-round').textContent = match.settings.rounds === null ? 'Free Play' : `Round ${roundNumber}/${match.settings.rounds}`;
  selected = null;
  message = null;
  elapsed = 0;
  roundStarted = false;
  ignoreClicksUntil = 0;
  bots = race.players.slice(1).map((_, index) => newRival(index + 1, match.settings.difficulty, ROUND_DELAY));
  watched.clear();
  setTableControls(false);
  $('#lobby').hidden = true;
  $('#arena').hidden = false;
  landingRects.clear();
  createSeats();
  resumeClock();
}

function showSetup() {
  stopClock();
  clearTimeout(finishTimer);
  hideBlitzCall();
  race = null;
  match = null;
  refreshProfiles();
  openDialog()?.close();
  $('#arena').hidden = true;
  $('#lobby').hidden = false;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  $('.start').focus();
}

function beginMatch(settings, previousNames = []) {
  match = newMatch(settings, crypto.randomUUID());
  match.rivalNames = chooseRivalNames(settings.players - 1, [settings.name, ...previousNames]);
  startRace();
}

function nextRound() {
  if (match.completed === match.settings.rounds) return beginMatch(match.settings, match.rivalNames);
  startRace();
}

function finishRace() {
  stopClock();
  render();
  const result = recordRound(match, roundNumber, race.players.map(score));
  if (!result) return;
  setTableControls(true);
  seats.forEach(seat => {
    seat.looking?.classList.remove('rival-looking');
    showBubble(seat);
  });
  showBlitzCall(race.finisher);
  for (const pile of watched) pile.classList.remove('rival-watched');
  watched.clear();

  const racers = race.players.map((racer, index) => ({
    name: racerName(index), tool: racer.tool, played: racer.played, remaining: racer.blitz.length,
  }));
  const cards = race.piles.flatMap(pile => [...pile.cards].reverse());
  const profile = result.xp ? profiles.award(match.settings.name, result.awardId, result.xp) : null;
  const finishTime = formatTime(Math.max(0, elapsed - ROUND_DELAY));
  const caller = race.finisher === 0 ? 'You' : racerName(race.finisher);
  $('#result-round').textContent = result.freePlay ? 'Free Play' : `Round ${roundNumber} of ${match.settings.rounds}`;
  $('#finish-title').textContent = result.final ? 'Game complete' : 'Round complete';
  $('#finish-summary').textContent = `${caller} called Blitz in ${finishTime}.`;
  $('#next-label').textContent = result.final ? 'Play again' : result.freePlay ? 'Play another round' : 'Next round';
  $('#result-progress').hidden = true;

  finishTimer = setTimeout(() => {
    hideBlitzCall();
    openDialog()?.close();
    showTally($('#finish-dialog'), {
      result, racers, cards, face: cardFace, back: cardBack, reducedMotion: motion.matches,
      onSettled() {
        if (!profile) return;
        const place = ['1st', '2nd', '3rd', '4th'][result.placement - 1];
        const progress = $('#result-progress');
        $('#result-xp').textContent = `+${result.xp} XP · ${place} place`;
        paintProgress(progress, profile);
        progress.hidden = false;
      },
    });
  }, BLITZ_HOLD);
}

function playFromSeat(source, pile, from) {
  if (!canPlay() || handBusy(0)) return;
  const card = visibleCard(race.players[0], source);
  if (card && targetsFor(card).includes(pile) && startPlacement(0, source, pile, card.id, from)) return;
  announce(pile === NEW_PILE ? 'Play a 1 to open a pile.' : 'That card does not fit this pile.');
  renderSeat(0);
  updateStatus();
}

function activateCard(button, keyboard) {
  const source = sourceOf(button);
  const card = visibleCard(race.players[0], source);
  if (card?.rank === OPEN_RANK) return playFromSeat(source, NEW_PILE);
  selected = keyboard && selected !== source ? source : null;
  if (!keyboard) announce('Drag the card onto the table.', 900);
  renderSeat(0);
  updateStatus();
}

function nearestTarget(source, x, y) {
  const bounds = table.getBoundingClientRect();
  if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null;

  const card = visibleCard(race.players[0], source);
  let best = null;
  let bestDistance = Infinity;
  for (const index of targetsFor(card)) {
    const button = index === NEW_PILE ? newPileButton : pileGrid.children[index];
    const rect = button.getBoundingClientRect();
    if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return button;
    const distance = (x - (rect.left + rect.width / 2)) ** 2 + (y - (rect.top + rect.height / 2)) ** 2;
    if (distance < bestDistance) {
      best = button;
      bestDistance = distance;
    }
  }
  return best;
}

function cancelDrag() {
  if (!drag) return false;
  const hadGhost = Boolean(drag.ghost);
  drag.button.classList.remove('dragging');
  drag.ghost?.remove();
  if (hadGhost) selected = null;
  drag = null;
  return hadGhost;
}

function dragRect(x, y) {
  const { width, height } = drag;
  return { left: x - width / 2, top: y - height / 2, width, height };
}

function checkDraggingHand(origin, now) {
  const { source, cardId, handPoint } = drag;
  const current = pointOf(origin);
  drag.handPoint = { ...current, at: now };
  if (!handPoint || now <= handPoint.at || !placing.size) return;

  const target = nearestTarget(source, current.x, current.y);
  if (!target) return;
  const pile = Number(target.dataset.pile);
  const landing = pointOf(landingRect(pile));
  const before = Math.hypot(landing.x - handPoint.x, landing.y - handPoint.y);
  const after = Math.hypot(landing.x - current.x, landing.y - current.y);
  if (after >= before - 1) return;

  const start = Math.max(handPoint.at, now - 80);
  const sweep = { from: handPoint, to: current, start, duration: now - start, linear: true,
    radius: Math.max(8, origin.width * .39) };
  let firstHit;
  for (const rival of placing.values()) {
    const when = handContact(sweep, rival, start, now);
    if (when !== null && (!firstHit || when < firstHit.when)) firstHit = { rival, when };
  }
  if (!firstHit) return;

  const point = handPosition(sweep, firstHit.when);
  const contact = { left: point.x - origin.width / 2, top: point.y - origin.height / 2,
    width: origin.width, height: origin.height };
  cancelDrag();
  ignoreClicksUntil = Infinity;
  if (startPlacement(0, source, pile, cardId, contact)) handImpact(placing.get(0), firstHit.rival, firstHit.when);
}

table.addEventListener('pointerdown', event => {
  const button = event.target.closest('.south .play-card');
  if (!button || !event.isPrimary || event.button !== 0 || button.disabled || !canPlay()) return;
  if (ignoreClicksUntil === Infinity) ignoreClicksUntil = 0;
  const source = sourceOf(button);
  drag = {
    id: event.pointerId, x: event.clientX, y: event.clientY, button, source,
    cardId: visibleCard(race.players[0], source).id,
  };
  button.setPointerCapture(event.pointerId);
});

table.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId || !canPlay()) return;
  const { clientX, clientY } = event;
  if (!drag.ghost) {
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 9) return;
    const { width, height } = slotRect(drag.button);
    drag.width = width;
    drag.height = height;
    drag.ghost = document.createElement('div');
    drag.ghost.className = 'flight drag-ghost';
    drag.ghost.setAttribute('aria-hidden', 'true');
    drag.ghost.style.width = `${width}px`;
    drag.ghost.append(cardFace(visibleCard(race.players[0], drag.source)));
    if (!motion.matches) drag.ghost.append(makeGrip());
    document.body.append(drag.ghost);
    selected = drag.source;
    message = null;
    drag.button.classList.add('dragging');
    renderSeat(0);
    updateStatus();
  }
  drag.ghost.style.transform = `translate3d(${clientX}px, ${clientY}px, 0) translate(-50%, -50%) rotate(-5deg)`;
  checkDraggingHand(dragRect(clientX, clientY), performance.now());
});

table.addEventListener('pointerup', event => {
  if (drag?.id !== event.pointerId) return;
  if (!drag.ghost) return cancelDrag();
  const { source, cardId } = drag;
  const origin = dragRect(event.clientX, event.clientY);
  const sameCard = visibleCard(race.players[0], source)?.id === cardId;
  const target = sameCard ? nearestTarget(source, event.clientX, event.clientY) : null;
  ignoreClicksUntil = performance.now() + 350;
  cancelDrag();
  if (target) playFromSeat(source, Number(target.dataset.pile), origin);
  else {
    renderSeat(0);
    updateStatus();
  }
});

for (const eventName of ['pointercancel', 'lostpointercapture']) {
  table.addEventListener(eventName, event => {
    if (drag?.id !== event.pointerId || !cancelDrag() || !canPlay()) return;
    renderSeat(0);
    updateStatus();
  });
}
table.addEventListener('click', event => {
  if (!canPlay()) return;
  const cardButton = event.target.closest('.south .play-card');
  const keyboard = event.detail === 0;
  if (!keyboard && ignoreClicksUntil === Infinity) {
    ignoreClicksUntil = 0;
    return;
  }
  if (cardButton) {
    if (keyboard || performance.now() >= ignoreClicksUntil) activateCard(cardButton, keyboard);
    return;
  }
  const button = event.target.closest('[data-pile]');
  if (!button) return;
  const pile = Number(button.dataset.pile);
  if (keyboard && selected !== null && !drag) return playFromSeat(selected, pile);
  if (pile === NEW_PILE) {
    const player = race.players[0];
    const sources = [...player.posts.keys(), WOOD_CARD];
    const source = sources.find(option => visibleCard(player, option)?.rank === OPEN_RANK);
    if (source !== undefined) return playFromSeat(source, pile);
  }
  announce('Drag a face-up card onto the table.');
  updateStatus();
});

new ResizeObserver(layoutPiles).observe(pileGrid);
window.addEventListener('resize', layoutPiles);

function showDialog(dialog) {
  if (openDialog()) return;
  stopClock();
  dialog.showModal();
}

const previous = readSetting('setup', {});
const savedVariants = readSetting('variants', {});
const variants = Object.fromEntries(Object.keys(DEFAULT_RULES).map(key => [key, savedVariants[key] === true]));
const variantsForm = $('#variant-settings');
variantsForm.addEventListener('submit', () => {
  for (const key of Object.keys(variants)) variants[key] = variantsForm.elements[key].checked;
  saveSetting('variants', variants);
  soundsOn = variantsForm.elements.sound.checked;
  saveSetting('sound', soundsOn);
  setSoundEnabled(soundsOn);
  voicesOn = variantsForm.elements.voices.checked;
  saveSetting('voices', voicesOn);
  setVoicesEnabled(voicesOn);
  unlockSounds();
});

const lobbyArt = $('.lobby-art');
for (const card of [{ suit: 'grove', rank: 6 }, { suit: 'tide', rank: 2 }, { suit: 'ember', rank: 7 }, { suit: 'spark', rank: 10 }]) {
  const face = cardFace(card);
  face.classList.add(`art-${card.suit}`);
  lobbyArt.append(face);
}
const setupForm = $('#setup');
const nameInput = $('#profile-name');
const roundsInput = $('#rounds');
const freePlay = $('#free-play');
const profileTemplate = $('#profile-template').content.firstElementChild;
const savedPlayers = previous.players ?? (Number.isInteger(previous.opponents) ? previous.opponents + 1 : 4);
if ([2, 3, 4].includes(savedPlayers)) setupForm.elements.players.value = String(savedPlayers);
if (['standard', 'quick', 'expert'].includes(previous.difficulty)) setupForm.elements.difficulty.value = previous.difficulty;
if (Number.isSafeInteger(previous.rounds) && previous.rounds > 0) roundsInput.value = previous.rounds;
setupForm.elements.mode.value = previous.rounds === null ? 'free' : 'match';
roundsInput.disabled = freePlay.checked;
nameInput.value = readSetting('player-name', '');

function paintProgress(element, profile) {
  const { level, xp, goal } = levelProgress(profile.totalXp);
  element.querySelector('.profile-level').textContent = `Level ${level}`;
  element.querySelector('.profile-xp').textContent = `${xp} / ${goal} XP`;
  const meter = element.querySelector('progress');
  meter.max = goal;
  meter.value = xp;
  meter.setAttribute('aria-label', `${profile.name}'s level ${level} progress`);
}

function refreshProfileProgress() {
  const name = normalizeName(nameInput.value);
  const element = $('#setup-progress');
  element.hidden = !name;
  if (name) paintProgress(element, profiles.find(name) ?? { name, totalXp: 0 });
}

function refreshProfiles() {
  const saved = profiles.list();
  const content = saved.map(profile => {
    const option = document.createElement('option');
    option.value = profile.name;
    return option;
  });
  $('#profile-names').replaceChildren(...content);
  $('#profiles').hidden = !saved.length;
  const choices = saved.map(profile => {
    const option = profileTemplate.cloneNode(true);
    option.querySelector('.saved-name').textContent = profile.name;
    paintProgress(option, profile);
    option.addEventListener('click', () => {
      nameInput.value = profile.name;
      nameInput.setCustomValidity('');
      refreshProfileProgress();
      $('#profiles-dialog').close();
      nameInput.focus();
    });
    return option;
  });
  $('#profile-list').replaceChildren(...choices);
  refreshProfileProgress();
}

nameInput.addEventListener('input', () => {
  nameInput.setCustomValidity('');
  refreshProfileProgress();
});
$('.mode-setting').addEventListener('change', () => {
  roundsInput.disabled = freePlay.checked;
});
roundsInput.addEventListener('input', () => roundsInput.setCustomValidity(''));
$('#profiles').addEventListener('click', () => {
  refreshProfiles();
  showDialog($('#profiles-dialog'));
});
window.addEventListener('storage', event => {
  if (event.key === null || event.key.startsWith('overcurrent:profile:') || event.key.startsWith('overcurrent:award:')) refreshProfiles();
});
refreshProfiles();

setupForm.addEventListener('submit', event => {
  event.preventDefault();
  const name = normalizeName(nameInput.value);
  if (!name) {
    nameInput.setCustomValidity('Enter a player name.');
    return nameInput.reportValidity();
  }
  const form = new FormData(setupForm);
  const settings = {
    players: Number(form.get('players')),
    difficulty: form.get('difficulty'),
    rounds: freePlay.checked ? null : Number(form.get('rounds')),
  };
  if (settings.rounds !== null && (!Number.isSafeInteger(settings.rounds) || settings.rounds < 1)) {
    roundsInput.setCustomValidity('Enter a positive whole number of rounds.');
    return roundsInput.reportValidity();
  }
  const profile = profiles.ensure(name);
  nameInput.value = profile.name;
  saveSetting('setup', settings);
  saveSetting('player-name', profile.name);
  unlockSounds();
  if (android) {
    nameInput.blur();
    enterFullscreen();
  }
  beginMatch({ ...settings, name: profile.name });
});

for (const button of [$('#help'), $('#lobby-rules')]) {
  button.addEventListener('click', () => showDialog($('#rules-dialog')));
}
for (const button of [$('#settings'), $('#lobby-settings')]) {
  button.addEventListener('click', () => {
    for (const [key, value] of Object.entries(variants)) variantsForm.elements[key].checked = value;
    variantsForm.elements.sound.checked = soundsOn;
    variantsForm.elements.voices.checked = voicesOn;
    showDialog($('#settings-dialog'));
  });
}
$('#pause').addEventListener('click', () => {
  $('#fullscreen-status').hidden = true;
  showDialog($('#pause-dialog'));
});
$('#resume').addEventListener('click', () => $('#pause-dialog').close());
$('#restart').addEventListener('click', startRace);
$('#exit').addEventListener('click', showSetup);
$('#rematch').addEventListener('click', nextRound);
$('#setup-again').addEventListener('click', showSetup);
$('#finish-dialog').addEventListener('cancel', event => event.preventDefault());
document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('close', resumeClock));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopClock();
  else resumeClock();
});

async function enterFullscreen() {
  if (fullscreenDisplay.matches || document.fullscreenElement) return true;
  if (!document.fullscreenEnabled) return false;
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  } catch {
    return false;
  }
  if (android) screen.orientation?.lock?.('landscape').catch(() => {});
  return true;
}

const fullscreenButton = $('#fullscreen');
function updateFullscreenButton() {
  const fullscreen = Boolean(document.fullscreenElement);
  fullscreenButton.hidden = !android || !document.fullscreenEnabled || (fullscreenDisplay.matches && !fullscreen);
  fullscreenButton.textContent = fullscreen ? 'Exit fullscreen' : 'Enter fullscreen';
}

fullscreenButton.addEventListener('click', async () => {
  const status = $('#fullscreen-status');
  status.hidden = true;
  if (document.fullscreenElement) {
    await document.exitFullscreen().catch(() => {});
  } else if (!(await enterFullscreen())) {
    status.textContent = 'Fullscreen is unavailable in this browser.';
    status.hidden = false;
  }
});
document.addEventListener('fullscreenchange', () => {
  updateFullscreenButton();
  layoutPiles();
});
fullscreenDisplay.addEventListener('change', updateFullscreenButton);
updateFullscreenButton();

function updateInstallButton() {
  $('#install').hidden = scheme.matches || navigator.standalone === true;
}

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  $('#install').hidden = true;
});
$('#install').addEventListener('click', async () => {
  if (!installPrompt) return showDialog($('#install-dialog'));
  stopClock();
  const prompt = installPrompt;
  installPrompt = null;
  try { await prompt.prompt(); }
  finally { resumeClock(); }
});
scheme.addEventListener('change', updateInstallButton);
updateInstallButton();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(error => console.error('Offline setup failed', error));
}

for (const gesture of ['gesturestart', 'gesturechange']) {
  document.addEventListener(gesture, event => event.preventDefault(), { passive: false });
}
document.addEventListener('wheel', event => {
  if (event.ctrlKey || event.metaKey) event.preventDefault();
}, { passive: false });
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && ['+', '=', '-', '0'].includes(event.key)) event.preventDefault();
});
