// Main Game Controller for Hydro Rush
import { BoatPhysics, BOAT_MODELS } from './physics.js';
import { buildTrack } from './tracks.js';
import { createBots } from './ai.js';
import { sounds } from './audio.js';

export class Game {
  constructor(renderer, network, ui) {
    this.renderer = renderer;
    this.network = network;
    this.ui = ui;

    this.state = 'idle'; // 'idle' | 'starting' | 'racing' | 'finished'
    this.track = null;
    this.localBoat = null;
    this.remoteBoats = new Map(); // playerId -> { id, name, color, model, physics, isLocal: false }
    this.botRacers = [];
    this.online = false;
    this.countdownInterval = null;
    this.podiumTimer = 0;

    this.input = {
      up: false,
      down: false,
      left: false,
      right: false,
      boost: false,
    };

    this.raceStartTime = 0;
    this.raceTimer = 0;
    this.totalLaps = 2;
    this.countdownTimeRemaining = 0;
    this.hasFinished = false;

    // Stats
    this.stats = {
      obstaclesHit: 0,
      boostsUsed: 0,
      maxSpeed: 0,
    };

    this.lastFrameTime = performance.now();
    this.setupInputListeners();
  }

  setupInputListeners() {
    const GAME_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'];
    // While racing, keys only drive the boat (Space must not also press the last button clicked)
    const claimKey = (e) => {
      const driving = (this.state === 'starting' || this.state === 'racing') && !this.hasFinished;
      if (driving && GAME_KEYS.includes(e.code)) e.preventDefault();
    };

    // Keys released while the window is in the background never send a keyup
    window.addEventListener('blur', () => {
      for (const key of Object.keys(this.input)) this.input[key] = false;
    });

    window.addEventListener('keydown', (e) => {
      claimKey(e);
      sounds.ensureContext();
      if (['ArrowUp', 'KeyW'].includes(e.code)) this.input.up = true;
      if (['ArrowDown', 'KeyS'].includes(e.code)) this.input.down = true;
      if (['ArrowLeft', 'KeyA'].includes(e.code)) this.input.left = true;
      if (['ArrowRight', 'KeyD'].includes(e.code)) this.input.right = true;
      if (['Space', 'ShiftLeft', 'ShiftRight'].includes(e.code)) {
        this.input.boost = true;
      }
    });

    window.addEventListener('keyup', (e) => {
      claimKey(e);
      if (['ArrowUp', 'KeyW'].includes(e.code)) this.input.up = false;
      if (['ArrowDown', 'KeyS'].includes(e.code)) this.input.down = false;
      if (['ArrowLeft', 'KeyA'].includes(e.code)) this.input.left = false;
      if (['ArrowRight', 'KeyD'].includes(e.code)) this.input.right = false;
      if (['Space', 'ShiftLeft', 'ShiftRight'].includes(e.code)) {
        this.input.boost = false;
      }
    });
  }

  initRace(trackId, obstacleDensity, laps, botCount, seed, players, localPlayerId, online = false) {
    this.state = 'starting';
    this.online = online;
    this.hasFinished = false;
    this.bestLap = null;
    this.lapStart = 0;
    this.lapsDone = 0;
    this.totalLaps = laps || 2;
    this.raceTimer = 0;
    this.stats = { obstaclesHit: 0, boostsUsed: 0, maxSpeed: 0 };

    // Build course with obstacles
    this.track = buildTrack(trackId, obstacleDensity, seed);
    // Visualize track line in renderer
    if (this.renderer && typeof this.renderer.setTrack === 'function') {
      this.renderer.setTrack(this.track);
    }

    // Setup local boat and remote boats
    this.remoteBoats.clear();
    this.botRacers = [];

    // Find local player slot
    let localSlot = 0;
    players.forEach((p, index) => {
      if (p.id === localPlayerId) {
        localSlot = index;
      }
    });

    const startPos = this.track.starterGrid[localSlot] || this.track.starterGrid[0];
    const localPlayerData = players.find(p => p.id === localPlayerId) || {
      id: localPlayerId,
      name: 'Racer',
      color: '#00e5ff',
      model: 'viper',
    };

    this.localBoat = {
      id: localPlayerId,
      name: localPlayerData.name,
      color: localPlayerData.color,
      model: localPlayerData.model,
      physics: new BoatPhysics({
        model: localPlayerData.model,
        x: startPos.x,
        y: startPos.y,
        angle: startPos.angle,
      }),
      stats: this.stats,
      finishTime: null,
      isLocal: true,
    };

    // Setup other real players
    players.forEach((p, index) => {
      if (p.id !== localPlayerId) {
        const slot = index;
        const pos = this.track.starterGrid[slot] || this.track.starterGrid[0];
        this.remoteBoats.set(p.id, {
          id: p.id,
          name: p.name,
          color: p.color,
          model: p.model,
          physics: new BoatPhysics({
            model: p.model,
            x: pos.x,
            y: pos.y,
            angle: pos.angle,
          }),
          stats: null, // arrives when they finish
          finishTime: null,
          isLocal: false,
        });
      }
    });

    // Add AI bot racers if requested, on the grid slots left free
    const bots = Math.min(botCount, this.track.starterGrid.length - players.length);
    if (bots > 0) {
      this.botRacers = createBots(bots, this.track, players.length);
    }
  }

  startCountdown(targetStartTime) {
    clearInterval(this.countdownInterval);
    this.raceStartTime = targetStartTime;
    this.state = 'starting';

    let lastBeepSec = 4;
    this.countdownInterval = setInterval(() => {
      const remainingMs = this.raceStartTime - Date.now();
      const sec = Math.ceil(remainingMs / 1000);

      if (sec !== lastBeepSec && sec > 0 && sec <= 3) {
        lastBeepSec = sec;
        sounds.playCountdownBeep(false);
      }

      if (remainingMs <= 0) {
        this.beginRacing();
      }
    }, 100);
  }

  beginRacing() {
    if (this.state !== 'starting') return;
    clearInterval(this.countdownInterval);
    this.raceStartTime = Date.now();
    this.state = 'racing';
    sounds.playCountdownBeep(true);
  }

  // Leaves the race: back to the menu or lobby
  stop() {
    clearInterval(this.countdownInterval);
    this.state = 'idle';
    sounds.stopEngine();
  }

  // In a room only the host drives the bots; everyone else is sent their positions
  simulatesBots() {
    return !this.online || this.network.isHost;
  }

  // Every boat, best placed first: finishers by time, then the rest by distance raced
  standings() {
    const boats = [this.localBoat, ...this.remoteBoats.values(), ...this.botRacers];
    return boats.sort((a, b) => {
      const aDone = a.finishTime != null;
      const bDone = b.finishTime != null;
      if (aDone && bDone) return a.finishTime - b.finishTime;
      if (aDone !== bDone) return aDone ? -1 : 1;
      return b.physics.progress - a.physics.progress;
    });
  }

  update(now) {
    const dt = Math.min(0.06, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;

    if (!this.track || !this.localBoat) return;

    // Update obstacles
    if (this.track.obstacles) {
      this.track.obstacles.forEach(obs => obs.update(dt));
    }

    // Update renderer particle systems
    this.renderer.update(dt);

    if (this.state === 'starting') {
      const rem = Math.max(0, (this.raceStartTime - Date.now()) / 1000);
      this.countdownTimeRemaining = rem;
    } else if (this.state === 'racing') {
      // Online everyone races the same clock, even if a slow or hidden tab drops frames
      if (this.online) this.raceTimer = (Date.now() - this.raceStartTime) / 1000;
      else this.raceTimer += dt;

      // Local player input & physics
      let throttle = 0;
      const input = this.hasFinished ? {} : this.input; // coast once over the finish line
      if (input.up) throttle += 1;
      if (input.down) throttle -= 0.8;

      let steer = 0;
      if (input.left) steer -= 1;
      if (input.right) steer += 1;

      const boostRequest = Boolean(input.boost);
      if (boostRequest && this.localBoat.physics.boostGauge > 10 && !this.localBoat.physics.isBoosting) {
        sounds.playBoost();
        this.stats.boostsUsed++;
      }

      this.localBoat.physics.applyInput(throttle, steer, boostRequest, dt);
      this.localBoat.physics.update(dt, this.track);

      // Track max speed
      if (!this.hasFinished && this.localBoat.physics.speed > this.stats.maxSpeed) {
        this.stats.maxSpeed = Math.round(this.localBoat.physics.speed);
      }

      // Engine audio modulation
      const speedNorm = this.localBoat.physics.speed / this.localBoat.physics.specs.maxSpeed;
      sounds.updateEngine(speedNorm, throttle, this.localBoat.physics.isBoosting);

      // Wake trails
      this.renderer.addWakePoint(
        this.localBoat.physics.x,
        this.localBoat.physics.y,
        this.localBoat.physics.angle,
        this.localBoat.physics.speed,
        this.localBoat.physics.isDrifting
      );

      // Landing splash check
      if (this.localBoat.physics.justLanded) {
        this.localBoat.physics.justLanded = false;
        sounds.playSplash();
        this.renderer.createSplash(this.localBoat.physics.x, this.localBoat.physics.y, 35, 180);
      }

      // Check Obstacle Collisions
      this.handleObstacleCollisions(this.localBoat.physics, 'local', dt);

      // Update AI bots
      if (this.simulatesBots()) this.botRacers.forEach(bot => {
        bot.update(dt, this.track.obstacles);
        if (bot.finishTime == null) bot.stats.maxSpeed = Math.max(bot.stats.maxSpeed, Math.round(bot.physics.speed));
        this.handleObstacleCollisions(bot.physics, bot.id, dt);
        this.renderer.addWakePoint(
          bot.physics.x,
          bot.physics.y,
          bot.physics.angle,
          bot.physics.speed,
          bot.physics.isDrifting
        );
      });

      // Handle Boat vs Boat collisions
      this.handleBoatCollisions();

      // Check Lap / Finish Line
      this.checkRaceFinish();

      // Broadcast position to network
      this.network.syncBoat({
        ...this.packBoat(this.localBoat.physics),
        bots: this.online && this.simulatesBots()
          ? this.botRacers.map(b => ({ ...this.packBoat(b.physics), finishTime: b.finishTime, stats: b.stats }))
          : undefined,
      });
    }

    // Collect all boats for rendering & leaderboard
    const allBoats = this.standings();

    // Render frame
    const isCountdown = this.state === 'starting';
    this.renderer.render(this.track, this.localBoat, allBoats, isCountdown, this.countdownTimeRemaining);

    // Update HUD & UI
    this.ui.updateHUD(this.localBoat, allBoats, this.raceTimer, this.totalLaps, this.state, this.countdownTimeRemaining);
    this.renderer.renderMinimap(this.ui.minimapCanvas, this.track, allBoats, this.localBoat.id);

    // The results fill in as the others cross the line
    if (this.state === 'racing' && this.hasFinished) {
      this.podiumTimer -= dt;
      if (this.podiumTimer <= 0) {
        this.podiumTimer = 0.25;
        this.ui.updatePodium();
      }
    }
  }

  handleObstacleCollisions(p, entityId = 'local', dt = 1 / 60) {
    if (!this.track || !this.track.obstacles) return;
    const racer = entityId === 'local' ? this.localBoat : this.botRacers.find(b => b.id === entityId);
    const countHit = () => {
      if (racer?.stats && racer.finishTime == null) racer.stats.obstaclesHit++;
    };

    for (const obs of this.track.obstacles) {
      if (!obs.active) continue;

      const dx = p.x - obs.x;
      const dy = p.y - obs.y;
      const dist = Math.hypot(dx, dy);

      // A boat high enough off a ramp jump flies right over surface obstacles!
      // (a ramp launch peaks around z = 11). Shoreline rocks and tentacles are too tall to clear.
      if (p.isAirborne && p.z > 6 && obs.type !== 'tentacle' && obs.type !== 'rock') {
        continue;
      }

      switch (obs.type) {
        case 'rock': {
          const minDist = obs.radius + p.specs.hullWidth / 2;
          if (dist < minDist) {
            // Elastic ricochet
            const nx = dx / (dist || 1);
            const ny = dy / (dist || 1);
            p.x = obs.x + nx * minDist;
            p.y = obs.y + ny * minDist;

            const dot = p.vx * nx + p.vy * ny;
            if (dot < 0) {
              p.vx = (p.vx - 1.6 * dot * nx) * 0.65;
              p.vy = (p.vy - 1.6 * dot * ny) * 0.65;
              countHit();
              if (entityId === 'local') {
                sounds.playRockHit();
                p.screenShake = 12;
                this.renderer.createSplash(p.x, p.y, 16, 120);
              }
            }
          }
          break;
        }

        case 'buoy': {
          const minDist = obs.radius + p.specs.hullWidth / 2;
          if (dist < minDist) {
            // Separate, then bounce once (only while still moving into the buoy)
            const nx = dx / (dist || 1);
            const ny = dy / (dist || 1);
            p.x = obs.x + nx * minDist;
            p.y = obs.y + ny * minDist;
            const dot = p.vx * nx + p.vy * ny;
            if (dot < 0) {
              obs.vx += dot * nx * 0.5;
              obs.vy += dot * ny * 0.5;
              p.vx -= 1.4 * dot * nx;
              p.vy -= 1.4 * dot * ny;
              if (entityId === 'local') {
                sounds.playBump();
                this.renderer.createSplash(obs.x, obs.y, 8, 80);
              }
            }
          }
          break;
        }

        case 'crate': {
          const minDist = obs.radius + p.specs.hullWidth / 2;
          if (dist < minDist) {
            obs.smash();
            this.renderer.createCrateSplinters(obs.x, obs.y);
            sounds.playRockHit();
            p.vx *= 0.85;
            p.vy *= 0.85;
            countHit();
            this.network.sendObstacleEvent(obs.id, 'crate_smash');
          }
          break;
        }

        case 'mine': {
          const minDist = obs.radius + p.specs.hullWidth / 2;
          if (dist < minDist) {
            obs.detonate();
            this.renderer.createExplosion(obs.x, obs.y);
            sounds.playExplosion();
            p.applyExplosion(obs.x, obs.y, 180);
            countHit();
            this.network.sendObstacleEvent(obs.id, 'mine_detonate', { x: obs.x, y: obs.y });
          }
          break;
        }

        case 'whirlpool': {
          if (dist < obs.pullRadius) {
            // Gravitational suction toward vortex center
            const pullFactor = (1 - dist / obs.pullRadius);
            const suction = obs.pullStrength * pullFactor;
            const nx = -dx / (dist || 1);
            const ny = -dy / (dist || 1);

            // Lateral swirl vector
            const swirlX = -ny;
            const swirlY = nx;

            // (tuned at 60 fps; scaled by dt so the pull is the same at any frame rate)
            p.vx += (nx * suction + swirlX * suction * 0.8) * 1.2 * dt;
            p.vy += (ny * suction + swirlY * suction * 0.8) * 1.2 * dt;

            // Reaching the eye spins you out once, then the vortex flings you clear
            // (otherwise the pull would hold a spun-out boat in the eye forever)
            if (dist < obs.radius * 0.4 && p.spinOutTimer <= 0) {
              p.spinOutTimer = 0.8;
              const ox = -nx;
              const oy = -ny;
              p.vx = (ox * 0.8 + swirlX * 0.6) * 300;
              p.vy = (oy * 0.8 + swirlY * 0.6) * 300;
            }
          }
          break;
        }

        case 'log': {
          // Capsule along the log: shoves the boat aside and scrubs off some speed
          const ax = Math.cos(obs.rotation);
          const ay = Math.sin(obs.rotation);
          const along = Math.max(-obs.length / 2, Math.min(obs.length / 2, dx * ax + dy * ay));
          const ox = dx - ax * along;
          const oy = dy - ay * along;
          const od = Math.hypot(ox, oy) || 1;
          const minDist = obs.width / 2 + p.specs.hullWidth / 2;
          if (od < minDist) {
            const nx = ox / od;
            const ny = oy / od;
            p.x += nx * (minDist - od);
            p.y += ny * (minDist - od);
            const dot = p.vx * nx + p.vy * ny;
            if (dot < 0) {
              p.vx = (p.vx - 1.3 * dot * nx) * 0.8;
              p.vy = (p.vy - 1.3 * dot * ny) * 0.8;
              countHit();
              if (entityId === 'local') {
                sounds.playBump();
                this.renderer.createSplash(p.x, p.y, 10, 90);
              }
            }
          }
          break;
        }

        case 'ramp': {
          // Check if boat is driving on ramp from the back
          const rampAngle = obs.angle;
          const toObsX = p.x - obs.x;
          const toObsY = p.y - obs.y;
          // Rotate into ramp local space
          const cosA = Math.cos(-rampAngle);
          const sinA = Math.sin(-rampAngle);
          const localX = toObsX * cosA - toObsY * sinA;
          const localY = toObsX * sinA + toObsY * cosA;

          if (Math.abs(localX) < obs.width / 2 + 10 && Math.abs(localY) < obs.height / 2 + 10) {
            if (!p.isAirborne && p.speed > 160) {
              p.launchRamp(1.1);
              sounds.playJump();
              this.renderer.createSplash(p.x, p.y, 25, 140);
            }
          }
          break;
        }

        case 'boost_pad': {
          const toObsX = p.x - obs.x;
          const toObsY = p.y - obs.y;
          const distPad = Math.hypot(toObsX, toObsY);
          // Fires once per pass, not again on every frame spent over the pad
          if (distPad < 35 && !p.isAirborne && p.boostTimer < 2) {
            p.triggerBoost(2.5);
            sounds.playBoost();
            this.renderer.createSplash(p.x, p.y, 20, 160, 'rgba(0, 245, 212, 0.8)');
          }
          break;
        }

        case 'oil_slick': {
          if (dist < obs.radius && !p.isAirborne) {
            p.enterOil();
          }
          break;
        }

        case 'tentacle': {
          const minDist = obs.radius + p.specs.hullWidth / 2;
          if (dist < minDist) {
            if (p.spinOutTimer <= 0) countHit();
            p.vx += (dx / (dist || 1)) * 280;
            p.vy += (dy / (dist || 1)) * 280;
            p.spinOutTimer = 0.5;
            sounds.playRockHit();
            this.renderer.createSplash(p.x, p.y, 20, 140);
          }
          break;
        }
      }
    }
  }

  handleBoatCollisions() {
    const boats = [this.localBoat, ...this.remoteBoats.values(), ...this.botRacers];

    for (let i = 0; i < boats.length; i++) {
      for (let j = i + 1; j < boats.length; j++) {
        const b1 = boats[i].physics;
        const b2 = boats[j].physics;

        // Ignore boats if one is flying high above the other
        if (Math.abs(b1.z - b2.z) > 15) continue;

        const dx = b2.x - b1.x;
        const dy = b2.y - b1.y;
        const dist = Math.hypot(dx, dy);
        const minDist = 28;

        if (dist < minDist && dist > 0) {
          const nx = dx / dist;
          const ny = dy / dist;

          // Push apart
          const overlap = minDist - dist;
          b1.x -= nx * overlap * 0.5;
          b1.y -= ny * overlap * 0.5;
          b2.x += nx * overlap * 0.5;
          b2.y += ny * overlap * 0.5;

          // Momentum bounce
          const relVx = b2.vx - b1.vx;
          const relVy = b2.vy - b1.vy;
          const velAlongNormal = relVx * nx + relVy * ny;

          if (velAlongNormal < 0) {
            const restitution = 0.7;
            const impulse = -(1 + restitution) * velAlongNormal;
            b1.vx -= nx * impulse * 0.5;
            b1.vy -= ny * impulse * 0.5;
            b2.vx += nx * impulse * 0.5;
            b2.vy += ny * impulse * 0.5;

            if (boats[i].isLocal || boats[j].isLocal) {
              sounds.playBump();
              this.renderer.createSplash((b1.x + b2.x) / 2, (b1.y + b2.y) / 2, 12, 100);
            }
          }
        }
      }
    }
  }

  checkRaceFinish() {
    if (this.simulatesBots()) {
      for (const bot of this.botRacers) {
        if (bot.finishTime == null && bot.physics.lap > this.totalLaps) bot.finishTime = this.raceTimer;
      }
    }

    if (this.hasFinished) return;

    const lapsDone = this.localBoat.physics.lap - 1;
    if (lapsDone > this.lapsDone) {
      const lapTime = this.raceTimer - this.lapStart;
      this.bestLap = this.bestLap == null ? lapTime : Math.min(this.bestLap, lapTime);
      this.lapStart = this.raceTimer;
      this.lapsDone = lapsDone;
    }

    if (lapsDone >= this.totalLaps) {
      this.hasFinished = true;
      this.localBoat.finishTime = this.raceTimer;
      sounds.playCheer();
      this.network.finishRace(this.raceTimer, this.bestLap, this.stats);
      this.ui.showRaceFinished();
    }
  }

  // Another player's official time and stats, from the server
  recordFinish(entry) {
    const boat = this.remoteBoats.get(entry.id);
    if (!boat) return;
    boat.finishTime = Number.isFinite(entry.totalTime) ? entry.totalTime : this.raceTimer;
    boat.stats = entry.stats;
  }

  // A racer who leaves mid-race is taken off the course; a finisher keeps their result
  removeRemoteBoat(playerId) {
    if (this.remoteBoats.get(playerId)?.finishTime == null) this.remoteBoats.delete(playerId);
  }

  formatTime(seconds) {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    const ms = Math.floor((seconds * 100) % 100);
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(2, '0')}`;
  }

  syncRemoteBoat(playerId, state) {
    const boat = this.remoteBoats.get(playerId);
    if (!boat) return;

    this.applySync(boat.physics, state);

    // The host's updates also carry the bots
    if (Array.isArray(state.bots) && !this.simulatesBots()) {
      state.bots.forEach((botState, i) => {
        const bot = this.botRacers[i];
        if (!bot) return;
        this.applySync(bot.physics, botState);
        bot.finishTime = botState.finishTime;
        bot.stats = botState.stats;
      });
    }
  }

  packBoat(p) {
    return {
      x: p.x,
      y: p.y,
      vx: p.vx,
      vy: p.vy,
      z: p.z,
      angle: p.angle,
      speed: p.speed,
      drift: p.isDrifting,
      boost: p.isBoosting,
      lap: p.lap,
      checkpoint: p.currentCp,
      cpPassed: p.cpPassed,
      progress: p.progress,
    };
  }

  applySync(p, state) {
    // Smooth interpolation to avoid teleporting
    p.x += (state.x - p.x) * 0.45;
    p.y += (state.y - p.y) * 0.45;
    p.vx = state.vx;
    p.vy = state.vy;
    p.z = state.z || 0;
    p.isAirborne = p.z > 0;
    p.angle = state.angle;
    p.speed = state.speed;
    p.isDrifting = state.drift;
    p.isBoosting = state.boost;
    p.lap = state.lap;
    p.currentCp = state.checkpoint;
    p.cpPassed = state.cpPassed;
    p.progress = state.progress;

    // Remote wake points
    this.renderer.addWakePoint(p.x, p.y, p.angle, p.speed, p.isDrifting);
  }

  handleObstacleNetworkEvent(event) {
    if (!this.track || !this.track.obstacles) return;
    const obs = this.track.obstacles.find(o => o.id === event.obstacleId);
    if (!obs) return;

    if (event.action === 'mine_detonate') {
      if (!obs.detonate()) return;
      this.renderer.createExplosion(obs.x, obs.y);
      sounds.playExplosion();
    } else if (event.action === 'crate_smash') {
      if (!obs.smash()) return;
      this.renderer.createCrateSplinters(obs.x, obs.y);
      sounds.playRockHit();
    }
  }
}
