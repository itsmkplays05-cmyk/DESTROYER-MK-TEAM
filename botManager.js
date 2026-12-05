const mineflayer = require('mineflayer');
const { Vec3 } = require('vec3');
const { EventEmitter } = require('events');

// Fixed 5 simple usernames - cracked server friendly
const BOT_USERNAMES = ['Steve1', 'Alex2', 'Notch3', 'Herobrine4', 'Creeper5'];

function getItemForBlock(blockName) {
  const name = blockName.replace('minecraft:', '');
  const map = {
    'redstone_wire': 'redstone', 'redstone': 'redstone',
    'observer': 'observer', 'sticky_piston': 'sticky_piston',
    'piston': 'piston', 'stone': 'stone', 'lever': 'lever',
    'repeater': 'repeater', 'comparator': 'comparator',
    'hopper': 'hopper', 'chest': 'chest', 'dispenser': 'dispenser',
    'dropper': 'dropper', 'glass': 'glass', 'oak_planks': 'oak_planks',
    'cobblestone': 'cobblestone',
  };
  return map[name] || name;
}

class BotManager extends EventEmitter {
  constructor(config) {
    super();
    this.config = config;
    this.bots = new Map();
    this.allBlocks = [];
    this.blockQueue = [];
    this.isBuilding = false;
    this.isPaused = false;
    this.logs = [];
    this.leverActivated = false;
    this.buildComplete = false;
    this.activeBuilders = 0;
  }

  log(botId, message, level = 'info') {
    const entry = { time: new Date().toISOString(), botId, message, level };
    this.logs.unshift(entry);
    if (this.logs.length > 500) this.logs.pop();
    this.emit('log', entry);
    console.log(`[${level.toUpperCase()}][${botId}] ${message}`);
  }

  setBlocks(blocks, boundMin, boundMax) {
    let filtered = blocks;
    if (boundMin && boundMax) {
      const ox = this.config.originX, oy = this.config.originY, oz = this.config.originZ;
      const bx1 = Math.min(boundMin.x, boundMax.x), bx2 = Math.max(boundMin.x, boundMax.x);
      const by1 = Math.min(boundMin.y, boundMax.y), by2 = Math.max(boundMin.y, boundMax.y);
      const bz1 = Math.min(boundMin.z, boundMax.z), bz2 = Math.max(boundMin.z, boundMax.z);
      filtered = blocks.filter(b => {
        const wx = ox + b.x, wy = oy + b.y, wz = oz + b.z;
        return wx >= bx1 && wx <= bx2 && wy >= by1 && wy <= by2 && wz >= bz1 && wz <= bz2;
      });
      this.log('SYSTEM', `Bounding box: ${blocks.length} -> ${filtered.length} blocks`);
    }
    this.allBlocks = filtered;
    this.blockQueue = [];
    this.buildComplete = false;
    this.leverActivated = false;
    this.log('SYSTEM', `Loaded ${filtered.length} blocks`);
  }

  getStats() {
    const stats = {};
    for (const [id, d] of this.bots) {
      stats[id] = {
        name: d.name, status: d.status, blocksPlaced: d.blocksPlaced,
        health: d.health, food: d.food, position: d.position, isCreative: d.isCreative
      };
    }
    return {
      bots: stats,
      totalBlocks: this.allBlocks.length,
      blocksRemaining: this.blockQueue.length,
      blocksPlaced: this.allBlocks.length - this.blockQueue.length,
      isBuilding: this.isBuilding, isPaused: this.isPaused,
      buildComplete: this.buildComplete, leverActivated: this.leverActivated
    };
  }

  async spawnBot(id) {
    const name = BOT_USERNAMES[id] || `Bot${id + 1}`;

    // Track reconnect attempts
    const existing = this.bots.get(id);
    const attempts = existing ? (existing.attempts || 0) + 1 : 0;

    if (attempts > 8) {
      this.log(id, `❌ ${name} gave up after ${attempts} attempts. Disconnect & reconnect manually.`, 'error');
      const bd = this.bots.get(id);
      if (bd) bd.status = 'error';
      this.emit('stats', this.getStats());
      return;
    }

    this.log(id, `Connecting as ${name}... (attempt ${attempts + 1})`);

    this.bots.set(id, {
      name, bot: null, status: 'connecting',
      blocksPlaced: existing?.blocksPlaced || 0,
      health: 20, food: 20,
      position: null, isCreative: false,
      buildLoopActive: false,
      attempts
    });
    this.emit('stats', this.getStats());

    // Stagger join — 8s apart so server doesn't throttle
    await new Promise(r => setTimeout(r, id * 8000));

    try {
      const bot = mineflayer.createBot({
        host: this.config.host,
        port: this.config.port || 25565,
        username: name,
        auth: 'offline',          // <-- cracked / offline mode
        version: this.config.version || false,
        hideErrors: false,
        checkTimeoutInterval: 30000,
      });

      // ── Physics: prevent invalid movement packets ──
      // Clear all movement keys when bot is idle/not building
      bot.on('physicsTick', () => {
        if (!bd) return;
        const stillStatus = ['idle','connected','done','paused','error'];
        if (stillStatus.includes(bd.status)) {
          // Force stop — no accidental movement
          bot.setControlState('forward', false);
          bot.setControlState('back', false);
          bot.setControlState('left', false);
          bot.setControlState('right', false);
          bot.setControlState('jump', false);
          bot.setControlState('sprint', false);
        }
      });

      // Load pathfinder
      try {
        const pf = require('mineflayer-pathfinder');
        bot.loadPlugin(pf.pathfinder);
        const mcData = require('minecraft-data')(bot.version);
        const movements = new pf.Movements(bot, mcData);
        movements.canDig = false;
        // Allow swimming so bots don't get stuck
        movements.allowSprinting = false; // less erratic movement
        bot.pathfinder.setMovements(movements);
        bot._pf = pf;
        bot._hasPF = true;
      } catch (e) { bot._hasPF = false; }

      const bd = this.bots.get(id);
      bd.bot = bot;

      bot.on('login', () => {
        bd.status = 'connected';
        this.log(id, `✅ Joined as ${name}`);
        this.emit('stats', this.getStats());
      });

      bot.on('health', () => {
        bd.health = Math.round(bot.health || 20);
        bd.food = Math.round(bot.food || 20);
        this.emit('stats', this.getStats());
        if (bot.health <= 0) {
          bd.status = 'dead';
          this.log(id, `💀 Died! Respawning...`, 'warn');
        }
      });

      bot.on('respawn', () => {
        bd.status = 'idle';
        this.log(id, `🔄 Respawned`);
        this.emit('stats', this.getStats());
        // Resume building after respawn if build was running
        setTimeout(() => {
          if (this.isBuilding && !this.isPaused && !bd.buildLoopActive) {
            this._startBotLoop(id);
          }
        }, 3000);
      });

      bot.on('position', () => {
        if (bot.entity) {
          bd.position = {
            x: Math.round(bot.entity.position.x),
            y: Math.round(bot.entity.position.y),
            z: Math.round(bot.entity.position.z)
          };
          this.emit('stats', this.getStats());
        }
      });

      bot.on('game', () => {
        bd.isCreative = bot.game?.gameMode === 'creative';
        if (bd.isCreative) this.log(id, `🎨 Creative mode!`);
        this.emit('stats', this.getStats());
      });

      bot.on('error', err => {
        this.log(id, `❌ ${err.message}`, 'error');
        bd.status = 'error';
        this.emit('stats', this.getStats());
      });

      bot.on('kicked', reason => {
        let r = reason;
        try { r = JSON.parse(reason)?.text || reason; } catch (e) {}
        this.log(id, `🚫 Kicked: ${r}`, 'warn');
        bd.status = 'kicked'; bd.buildLoopActive = false;
        this.emit('stats', this.getStats());

        // Throttle detected — wait much longer
        const isThrottle = r && (
          r.toLowerCase().includes('throttl') ||
          r.toLowerCase().includes('wait') ||
          r.toLowerCase().includes('too many') ||
          r.toLowerCase().includes('slow down')
        );
        const baseDelay = isThrottle ? 45000 : 15000;
        // Add extra stagger per bot id so they don't all reconnect at once
        const delay = baseDelay + (id * 8000);
        this.log(id, `⏳ Reconnecting in ${Math.round(delay/1000)}s...`);
        setTimeout(() => {
          if (this.bots.has(id)) this.spawnBot(id);
        }, delay);
      });

      bot.on('end', reason => {
        this.log(id, `🔌 Disconnected: ${reason}`, 'warn');
        bd.status = 'disconnected'; bd.buildLoopActive = false;
        this.emit('stats', this.getStats());
        // Staggered reconnect — not all at once
        const delay = 20000 + (id * 6000);
        this.log(id, `⏳ Reconnecting in ${Math.round(delay/1000)}s...`);
        setTimeout(() => {
          if (this.bots.has(id)) this.spawnBot(id);
        }, delay);
      });

      bot.once('spawn', async () => {
        bd.status = 'idle';
        this.log(id, `🎮 Spawned — waiting for chunks to load...`);
        this.emit('stats', this.getStats());

        // Stop ALL movement immediately on spawn
        bot.setControlState('forward', false);
        bot.setControlState('back', false);
        bot.setControlState('left', false);
        bot.setControlState('right', false);
        bot.setControlState('jump', false);
        bot.setControlState('sprint', false);
        bot.setControlState('sneak', false);

        // Wait for chunk to load around bot before doing anything
        // This prevents "Invalid move player packet" on join
        await this._waitForGround(bot, id);

        this.log(id, `✅ Ready`);
        this.emit('stats', this.getStats());
        // Does NOT auto-start — user must press Start Building
      });

    } catch (err) {
      this.log(id, `Failed: ${err.message}`, 'error');
      const bd = this.bots.get(id);
      if (bd) bd.status = 'error';
      this.emit('stats', this.getStats());
    }
  }

  // Called only when user presses "Start Building"
  async startBuilding() {
    if (this.allBlocks.length === 0) {
      this.log('SYSTEM', '❌ No blocks loaded!', 'error'); return;
    }
    this.isBuilding = true;
    this.isPaused = false;
    this.buildComplete = false;
    this.leverActivated = false;

    // Sort: bottom-to-top, z, x
    this.blockQueue = [...this.allBlocks].sort((a, b) =>
      a.y !== b.y ? a.y - b.y : a.z !== b.z ? a.z - b.z : a.x - b.x
    );

    this.log('SYSTEM', `🏗️ Build started! ${this.blockQueue.length} blocks, ${this.bots.size} bots`);

    for (const [id, bd] of this.bots) {
      if (!['disconnected','kicked','stopped'].includes(bd.status) && !bd.buildLoopActive) {
        this._startBotLoop(id);
      }
    }
    this.emit('stats', this.getStats());
  }

  pauseBuilding() {
    this.isPaused = true;
    this.log('SYSTEM', '⏸️ Paused');
    this.emit('stats', this.getStats());
  }

  resumeBuilding() {
    this.isPaused = false;
    this.log('SYSTEM', '▶️ Resumed');
    for (const [id, bd] of this.bots) {
      if (!bd.buildLoopActive && !['disconnected','kicked','stopped'].includes(bd.status)) {
        this._startBotLoop(id);
      }
    }
    this.emit('stats', this.getStats());
  }

  async _startBotLoop(botId) {
    const bd = this.bots.get(botId);
    if (!bd?.bot || bd.buildLoopActive) return;

    bd.buildLoopActive = true;
    bd.status = 'building';
    this.activeBuilders++;
    this.emit('stats', this.getStats());

    const bot = bd.bot;

    if (bd.isCreative) {
      this.log(botId, `🎨 Creative - filling inventory...`);
      await this._fillCreativeInventory(bot, botId);
    }

    while (this.isBuilding && !this.isPaused) {
      const block = this.blockQueue.shift();
      if (!block) break;

      const wx = this.config.originX + block.x;
      const wy = this.config.originY + block.y;
      const wz = this.config.originZ + block.z;

      try {
        const target = new Vec3(wx, wy, wz);
        const botPos = bot.entity?.position;

        // Move if too far — human-like, no invalid packets
        if (botPos && botPos.distanceTo(target) > 4) {
          bd.status = 'moving';
          this.emit('stats', this.getStats());
          await this._humanMove(bot, wx, wy, wz);
          bd.status = 'building';
        }

        // Skip if already filled
        const existing = bot.blockAt(target);
        if (existing && existing.name !== 'air' && existing.name !== 'cave_air') continue;

        // Need solid block below to place against
        const below = bot.blockAt(new Vec3(wx, wy - 1, wz));
        if (!below || below.name === 'air' || below.name === 'cave_air') {
          this.blockQueue.push(block); // retry later
          await new Promise(r => setTimeout(r, 150));
          continue;
        }

        const itemName = getItemForBlock(block.blockName);
        let item = bot.inventory.items().find(i =>
          i.name === itemName || i.name.includes(itemName) || itemName.includes(i.name)
        );

        if (!item && bd.isCreative) {
          await this._creativeGetItem(bot, itemName).catch(() => {});
          item = bot.inventory.items().find(i => i.name === itemName || i.name.includes(itemName));
        }

        if (!item) {
          this.log(botId, `⚠️ No ${itemName} in inventory`, 'warn');
          this.blockQueue.push(block);
          await new Promise(r => setTimeout(r, 300));
          continue;
        }

        await bot.lookAt(target.offset(0.5, 0.5, 0.5), true).catch(() => {});
        await bot.equip(item, 'hand').catch(() => {});
        await bot.placeBlock(below, new Vec3(0, 1, 0)).catch(() => {});

        bd.blocksPlaced++;
        this.emit('stats', this.getStats());
        await new Promise(r => setTimeout(r, 120));

      } catch (err) {
        this.blockQueue.unshift(block);
        await new Promise(r => setTimeout(r, 400));
      }
    }

    bd.buildLoopActive = false;
    this.activeBuilders--;
    bd.status = this.isPaused ? 'paused' : (this.blockQueue.length === 0 ? 'done' : 'idle');
    this.log(botId, bd.status === 'done' ? `✅ Done!` : `⏹️ Stopped`);
    this.emit('stats', this.getStats());
    this._checkBuildComplete();
  }

  // Wait until bot has solid ground and valid position
  // Prevents "Invalid move player packet" on spawn
  async _waitForGround(bot, id) {
    const timeout = 15000; // max 15s wait
    const start = Date.now();

    while (Date.now() - start < timeout) {
      await new Promise(r => setTimeout(r, 250));

      const pos = bot.entity?.position;
      if (!pos) continue;

      // Check position is valid (not NaN, not 0,0,0 which means not loaded)
      if (isNaN(pos.x) || isNaN(pos.y) || isNaN(pos.z)) continue;
      if (pos.x === 0 && pos.y === 0 && pos.z === 0) continue;

      // Check chunk is loaded at bot position
      const chunk = bot.world?.getColumnAt?.(pos);
      if (!chunk) continue;

      // Check block below exists (ground loaded)
      try {
        const below = bot.blockAt(pos.offset(0, -1, 0));
        if (below !== null) {
          this.log(id, `📦 Chunks loaded at ${Math.round(pos.x)},${Math.round(pos.y)},${Math.round(pos.z)}`);
          // Extra safety wait — let physics settle
          await new Promise(r => setTimeout(r, 1500));
          return;
        }
      } catch (e) { /* still loading */ }
    }
    // Timed out but continue anyway
    this.log(id, `⚠️ Chunk wait timed out, continuing...`, 'warn');
    await new Promise(r => setTimeout(r, 1000));
  }

  // Move bot to near (wx,wy,wz) in a human-like way
  // Uses pathfinder if available, else manual walk with proper
  // look + forward so physics packets stay valid
  async _humanMove(bot, wx, wy, wz) {
    if (bot._hasPF) {
      await bot.pathfinder.goto(
        new bot._pf.goals.GoalNear(wx, wy, wz, 3)
      ).catch(() => {});
      return;
    }
    // Manual fallback: look then walk in short steps
    const target = new Vec3(wx, wy, wz);
    await bot.lookAt(target, true).catch(() => {});
    // Walk in 0.5s bursts, re-check distance each time
    for (let i = 0; i < 8; i++) {
      const pos = bot.entity?.position;
      if (!pos || pos.distanceTo(target) <= 4) break;
      await bot.lookAt(target, true).catch(() => {});
      bot.setControlState('forward', true);
      bot.setControlState('sprint', false); // no sprint = less packet variance
      await new Promise(r => setTimeout(r, 500));
      bot.setControlState('forward', false);
      await new Promise(r => setTimeout(r, 100)); // brief pause between steps
    }
    bot.setControlState('forward', false);
    bot.setControlState('sprint', false);
  }

  _checkBuildComplete() {
    if (!this.isBuilding || this.blockQueue.length > 0 || this.activeBuilders > 0) return;
    this.buildComplete = true;
    this.isBuilding = false;
    this.log('SYSTEM', `🎉 BUILD COMPLETE!`);
    this.emit('stats', this.getStats());
    this.emit('buildComplete');
    this._activateLever();
  }

  async _activateLever() {
    this.log('SYSTEM', `🔍 Looking for lever...`);
    for (const [id, bd] of this.bots) {
      if (!bd.bot || ['disconnected','kicked','stopped'].includes(bd.status)) continue;
      const bot = bd.bot;
      const leverId = bot.registry.blocksByName['lever']?.id;
      if (!leverId) continue;
      const lever = bot.findBlock({ matching: leverId, maxDistance: 200, count: 1 });
      if (lever) {
        this.log(id, `🔧 Lever at ${lever.position}! Activating...`);
        try {
          await this._humanMove(bot, lever.position.x, lever.position.y, lever.position.z);
          await bot.lookAt(lever.position.offset(0.5, 0.5, 0.5), true);
          await bot.activateBlock(lever);
          this.leverActivated = true;
          this.log(id, `✅ Lever activated! Farm ON!`);
          this.emit('stats', this.getStats());
          return;
        } catch (e) {
          this.log(id, `⚠️ Lever activate failed: ${e.message}`, 'warn');
        }
      }
    }
    this.log('SYSTEM', `ℹ️ No lever found - activate manually if needed`);
  }

  async _fillCreativeInventory(bot, botId) {
    const needed = new Set(this.allBlocks.map(b => getItemForBlock(b.blockName)));
    for (const itemName of needed) {
      await this._creativeGetItem(bot, itemName).catch(() => {});
      await new Promise(r => setTimeout(r, 80));
    }
  }

  async _creativeGetItem(bot, itemName) {
    const mcData = require('minecraft-data')(bot.version);
    const item = mcData.itemsByName[itemName];
    if (!item) return;
    const slot = bot.inventory.firstEmptyInventorySlot();
    if (slot === null) return;
    await bot.creative.setInventorySlot(slot, { type: item.id, count: 64, metadata: 0 }).catch(() => {});
  }

  sendChat(botId, message) {
    const bd = this.bots.get(botId);
    if (bd?.bot) try { bd.bot.chat(message); } catch (e) {}
  }

  async stopAll() {
    this.isBuilding = false;
    this.isPaused = false;
    this.log('SYSTEM', '🛑 Stopping all bots...');
    for (const [, bd] of this.bots) {
      bd.buildLoopActive = false;
      if (bd.bot) try { bd.bot.quit('Stopped'); } catch (e) {}
      bd.status = 'stopped';
    }
    this.bots.clear();
    this.activeBuilders = 0;
    this.emit('stats', this.getStats());
  }
}

module.exports = { BotManager };
