const mineflayer = require('mineflayer');
const { Vec3 } = require('vec3');
const { EventEmitter } = require('events');

const BOT_NAMES = [
  'Raju_Builder', 'Pappu_Dev', 'Chintu_Craft', 'Bunty_Mine',
  'Guddu_Block', 'Pintu_Stone', 'Chotu_Build', 'Bablu_Red',
  'Rinku_Place', 'Sonu_Craft', 'Monu_Block', 'Ramu_Dev',
  'Shyamu_Mine', 'Lalu_Build', 'Kalu_Craft', 'Bhola_Block',
  'Deepu_Mine', 'Vicky_Build', 'Rocky_Dev', 'Happy_Craft'
];

function getRandomName() {
  const base = BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)];
  const num = Math.floor(Math.random() * 999);
  return `${base}_${num}`;
}

// Map block name -> common inventory item names
function getItemForBlock(blockName) {
  const name = blockName.replace('minecraft:', '');
  const map = {
    'redstone_wire': 'redstone',
    'redstone': 'redstone',
    'observer': 'observer',
    'sticky_piston': 'sticky_piston',
    'piston': 'piston',
    'stone': 'stone',
    'lever': 'lever',
    'repeater': 'repeater',
    'comparator': 'comparator',
    'hopper': 'hopper',
    'chest': 'chest',
    'dispenser': 'dispenser',
    'dropper': 'dropper',
    'glass': 'glass',
    'oak_planks': 'oak_planks',
    'cobblestone': 'cobblestone',
  };
  return map[name] || name;
}

class BotManager extends EventEmitter {
  constructor(config) {
    super();
    // config: { host, port, numBots, originX, originY, originZ, version,
    //           boundX1,boundY1,boundZ1, boundX2,boundY2,boundZ2 }
    this.config = config;
    this.bots = new Map(); // id -> botData
    this.allBlocks = [];
    this.blockQueue = [];
    this.isBuilding = false;
    this.isPaused = false;
    this.logs = [];
    this.leverActivated = false;
    this.buildComplete = false;
    this.activeBuilders = 0; // how many bots currently in build loop
  }

  log(botId, message, level = 'info') {
    const entry = { time: new Date().toISOString(), botId, message, level };
    this.logs.unshift(entry);
    if (this.logs.length > 500) this.logs.pop();
    this.emit('log', entry);
    console.log(`[${level.toUpperCase()}][Bot${botId}] ${message}`);
  }

  setBlocks(blocks, boundMin, boundMax) {
    let filtered = blocks;

    // If bounding box set, filter blocks within it
    if (boundMin && boundMax) {
      const bx1 = Math.min(boundMin.x, boundMax.x);
      const bx2 = Math.max(boundMin.x, boundMax.x);
      const by1 = Math.min(boundMin.y, boundMax.y);
      const by2 = Math.max(boundMin.y, boundMax.y);
      const bz1 = Math.min(boundMin.z, boundMax.z);
      const bz2 = Math.max(boundMin.z, boundMax.z);

      // Convert world coords back to schematic-local coords
      const ox = this.config.originX;
      const oy = this.config.originY;
      const oz = this.config.originZ;

      filtered = blocks.filter(b => {
        const wx = ox + b.x;
        const wy = oy + b.y;
        const wz = oz + b.z;
        return wx >= bx1 && wx <= bx2
            && wy >= by1 && wy <= by2
            && wz >= bz1 && wz <= bz2;
      });
      this.log('SYSTEM', `Bounding box filter: ${blocks.length} -> ${filtered.length} blocks`);
    }

    this.allBlocks = filtered;
    this.blockQueue = [];
    this.buildComplete = false;
    this.leverActivated = false;
    this.log('SYSTEM', `Loaded ${filtered.length} blocks to place`);
  }

  getStats() {
    const stats = {};
    for (const [id, data] of this.bots) {
      stats[id] = {
        name: data.name,
        status: data.status,
        blocksPlaced: data.blocksPlaced,
        health: data.health,
        food: data.food,
        position: data.position,
        isCreative: data.isCreative,
        isOp: data.isOp
      };
    }
    return {
      bots: stats,
      totalBlocks: this.allBlocks.length,
      blocksRemaining: this.blockQueue.length,
      blocksPlaced: this.allBlocks.length - this.blockQueue.length,
      isBuilding: this.isBuilding,
      isPaused: this.isPaused,
      buildComplete: this.buildComplete,
      leverActivated: this.leverActivated
    };
  }

  async spawnBot(id) {
    const name = getRandomName();
    this.log(id, `Spawning as ${name}...`);

    this.bots.set(id, {
      name,
      bot: null,
      status: 'connecting',
      blocksPlaced: 0,
      health: 20,
      food: 20,
      position: null,
      isCreative: false,
      isOp: false,
      buildLoopActive: false
    });

    this.emit('stats', this.getStats());

    // Stagger join 3s apart so it looks natural
    await new Promise(r => setTimeout(r, id * 3000));

    try {
      const bot = mineflayer.createBot({
        host: this.config.host,
        port: this.config.port || 25565,
        username: name,
        auth: 'offline',
        version: this.config.version || false,
        hideErrors: false,
        checkTimeoutInterval: 30000,
        pingInterval: 5000
      });

      // Try to load pathfinder
      try {
        const pathfinder = require('mineflayer-pathfinder');
        bot.loadPlugin(pathfinder.pathfinder);
        const mcData = require('minecraft-data')(bot.version);
        const movements = new pathfinder.Movements(bot, mcData);
        movements.canDig = false; // don't break blocks
        bot.pathfinder.setMovements(movements);
        bot._hasPathfinder = true;
      } catch (e) {
        bot._hasPathfinder = false;
      }

      const botData = this.bots.get(id);
      botData.bot = bot;

      bot.on('login', () => {
        botData.status = 'connected';
        this.log(id, `✅ Joined as ${name}`);
        this.emit('stats', this.getStats());
      });

      bot.on('health', () => {
        botData.health = Math.round(bot.health || 20);
        botData.food = Math.round(bot.food || 20);
        this.emit('stats', this.getStats());
        if (bot.health <= 0) {
          botData.status = 'dead';
          this.log(id, `💀 Died! Respawning...`, 'warn');
        }
      });

      bot.on('respawn', () => {
        botData.status = 'respawned';
        this.log(id, `🔄 Respawned! Going back to build site...`);
        this.emit('stats', this.getStats());
        setTimeout(() => {
          if (this.isBuilding && !this.isPaused && !botData.buildLoopActive) {
            this._startBotLoop(id);
          }
        }, 4000);
      });

      bot.on('position', () => {
        if (bot.entity) {
          botData.position = {
            x: Math.round(bot.entity.position.x),
            y: Math.round(bot.entity.position.y),
            z: Math.round(bot.entity.position.z)
          };
        }
        this.emit('stats', this.getStats());
      });

      // Detect gamemode (creative = 1)
      bot.on('game', () => {
        const isCreative = bot.game?.gameMode === 'creative';
        botData.isCreative = isCreative;
        if (isCreative) {
          this.log(id, `🎨 Creative mode detected!`);
          this.emit('stats', this.getStats());
        }
      });

      bot.on('error', (err) => {
        this.log(id, `❌ ${err.message}`, 'error');
        botData.status = 'error';
        this.emit('stats', this.getStats());
      });

      bot.on('kicked', (reason) => {
        let r = reason;
        try { r = JSON.parse(reason)?.text || reason; } catch(e){}
        this.log(id, `🚫 Kicked: ${r}`, 'warn');
        botData.status = 'kicked';
        botData.buildLoopActive = false;
        this.emit('stats', this.getStats());
        setTimeout(() => this.spawnBot(id), 10000);
      });

      bot.on('end', (reason) => {
        this.log(id, `🔌 Disconnected: ${reason}`, 'warn');
        botData.status = 'disconnected';
        botData.buildLoopActive = false;
        this.emit('stats', this.getStats());
        setTimeout(() => this.spawnBot(id), 5000);
      });

      bot.once('spawn', async () => {
        botData.status = 'idle';
        this.log(id, `🎮 Spawned in world`);
        this.emit('stats', this.getStats());

        // If creative/op bot (bot 0), give items to others
        await new Promise(r => setTimeout(r, 2000));

        if (this.isBuilding && !this.isPaused && !botData.buildLoopActive) {
          this._startBotLoop(id);
        }
      });

    } catch (err) {
      this.log(id, `Failed to create: ${err.message}`, 'error');
      const bd = this.bots.get(id);
      if (bd) bd.status = 'error';
      this.emit('stats', this.getStats());
    }
  }

  async startBuilding() {
    if (this.allBlocks.length === 0) {
      this.log('SYSTEM', '❌ No blocks loaded!', 'error');
      return;
    }

    this.isBuilding = true;
    this.isPaused = false;
    this.buildComplete = false;
    this.leverActivated = false;

    // Sort: y ascending (bottom first), then z, then x
    this.blockQueue = [...this.allBlocks].sort((a, b) => {
      if (a.y !== b.y) return a.y - b.y;
      if (a.z !== b.z) return a.z - b.z;
      return a.x - b.x;
    });

    this.log('SYSTEM', `🏗️ Build started! ${this.blockQueue.length} blocks, ${this.bots.size} bots`);

    for (const [id, data] of this.bots) {
      if (data.status !== 'disconnected' && data.status !== 'kicked' && !data.buildLoopActive) {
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
    for (const [id, data] of this.bots) {
      if (!data.buildLoopActive && data.status !== 'disconnected') {
        this._startBotLoop(id);
      }
    }
    this.emit('stats', this.getStats());
  }

  async _startBotLoop(botId) {
    const botData = this.bots.get(botId);
    if (!botData || !botData.bot) return;
    if (botData.buildLoopActive) return;

    botData.buildLoopActive = true;
    botData.status = 'building';
    this.activeBuilders++;
    this.emit('stats', this.getStats());

    const bot = botData.bot;

    // If creative, fill inventory with needed blocks
    if (botData.isCreative) {
      this.log(botId, `🎨 Creative mode - filling inventory...`);
      await this._fillCreativeInventory(bot, botId);
    }

    while (this.isBuilding && !this.isPaused) {
      const block = this.blockQueue.shift();
      if (!block) {
        // Queue empty - this bot is done
        break;
      }

      const wx = this.config.originX + block.x;
      const wy = this.config.originY + block.y;
      const wz = this.config.originZ + block.z;

      try {
        // Move close to target
        const targetPos = new Vec3(wx, wy, wz);
        const botPos = bot.entity?.position;

        if (botPos && botPos.distanceTo(targetPos) > 4) {
          botData.status = 'moving';
          this.emit('stats', this.getStats());

          if (bot._hasPathfinder) {
            const { goals } = require('mineflayer-pathfinder');
            await bot.pathfinder.goto(
              new goals.GoalNear(wx, wy, wz, 3)
            ).catch(() => {});
          } else {
            // Simple look & walk
            await bot.lookAt(targetPos, true).catch(() => {});
            bot.setControlState('forward', true);
            await new Promise(r => setTimeout(r, 800));
            bot.setControlState('forward', false);
          }
          botData.status = 'building';
        }

        // Check if block already placed
        const existingBlock = bot.blockAt(new Vec3(wx, wy, wz));
        const desiredName = block.blockName.replace('minecraft:', '');

        if (existingBlock && existingBlock.name !== 'air' && existingBlock.name !== 'cave_air') {
          // Already has something here - skip
          continue;
        }

        // Find support block below
        const below = bot.blockAt(new Vec3(wx, wy - 1, wz));
        const faceUp = new Vec3(0, 1, 0);

        if (!below || below.name === 'air') {
          // No support - put block back
          this.blockQueue.push(block);
          await new Promise(r => setTimeout(r, 200));
          continue;
        }

        // Get item from inventory
        const itemName = getItemForBlock(block.blockName);
        let item = bot.inventory.items().find(i =>
          i.name === itemName || i.name.includes(itemName) || itemName.includes(i.name)
        );

        // Creative: get from creative menu
        if (!item && botData.isCreative) {
          await this._creativeGetItem(bot, itemName).catch(() => {});
          item = bot.inventory.items().find(i =>
            i.name === itemName || i.name.includes(itemName)
          );
        }

        if (!item) {
          this.log(botId, `⚠️ No ${itemName} in inventory`, 'warn');
          this.blockQueue.push(block); // put back
          await new Promise(r => setTimeout(r, 300));
          continue;
        }

        // Look at target position
        await bot.lookAt(new Vec3(wx, wy, wz), true).catch(() => {});

        // Equip item
        await bot.equip(item, 'hand').catch(() => {});

        // Place block
        await bot.placeBlock(below, faceUp).catch(() => {});

        botData.blocksPlaced++;
        this.emit('stats', this.getStats());

        // Small delay between placements
        await new Promise(r => setTimeout(r, 120));

      } catch (err) {
        // Put block back and retry later
        this.blockQueue.unshift(block);
        await new Promise(r => setTimeout(r, 500));
      }
    }

    botData.buildLoopActive = false;
    this.activeBuilders--;

    if (this.blockQueue.length === 0 && this.isBuilding) {
      botData.status = 'done';
      this.log(botId, `✅ Finished building!`);
    } else if (this.isPaused) {
      botData.status = 'paused';
    } else {
      botData.status = 'idle';
    }

    this.emit('stats', this.getStats());

    // Check if ALL bots done and queue empty
    this._checkBuildComplete();
  }

  async _checkBuildComplete() {
    if (!this.isBuilding) return;
    if (this.blockQueue.length > 0) return;
    if (this.activeBuilders > 0) return;

    this.buildComplete = true;
    this.isBuilding = false;
    this.log('SYSTEM', `🎉 BUILD COMPLETE! All blocks placed.`);
    this.emit('stats', this.getStats());
    this.emit('buildComplete');

    // Find and activate lever
    await this._activateLever();
  }

  async _activateLever() {
    this.log('SYSTEM', `🔍 Searching for lever to activate...`);

    for (const [id, botData] of this.bots) {
      if (!botData.bot || botData.status === 'disconnected') continue;
      const bot = botData.bot;

      // Find lever in built area
      const lever = bot.findBlock({
        matching: bot.registry.blocksByName['lever']?.id,
        maxDistance: 200,
        count: 1
      });

      if (lever) {
        this.log(id, `🔧 Found lever at ${lever.position}! Activating...`);
        try {
          if (bot._hasPathfinder) {
            const { goals } = require('mineflayer-pathfinder');
            await bot.pathfinder.goto(
              new goals.GoalNear(lever.position.x, lever.position.y, lever.position.z, 3)
            );
          }
          await bot.lookAt(lever.position.offset(0.5, 0.5, 0.5), true);
          await bot.activateBlock(lever);
          this.leverActivated = true;
          this.log(id, `✅ Lever activated! Farm is ON!`);
          this.emit('stats', this.getStats());
          return;
        } catch (e) {
          this.log(id, `⚠️ Could not activate lever: ${e.message}`, 'warn');
        }
      }
    }

    if (!this.leverActivated) {
      this.log('SYSTEM', `ℹ️ No lever found nearby. If your build has one, activate it manually.`);
    }
  }

  // Fill creative inventory with all needed block types
  async _fillCreativeInventory(bot, botId) {
    const needed = new Set(this.allBlocks.map(b => getItemForBlock(b.blockName)));
    this.log(botId, `🎨 Need: ${[...needed].join(', ')}`);
    for (const itemName of needed) {
      await this._creativeGetItem(bot, itemName).catch(() => {});
      await new Promise(r => setTimeout(r, 100));
    }
  }

  async _creativeGetItem(bot, itemName) {
    // In creative mode, use creative inventory to get item
    const mcData = require('minecraft-data')(bot.version);
    const item = mcData.itemsByName[itemName];
    if (!item) return;

    // Find empty slot
    const emptySlot = bot.inventory.firstEmptyInventorySlot();
    if (emptySlot === null) return;

    await bot.creative.setInventorySlot(emptySlot, {
      type: item.id,
      count: 64,
      metadata: 0
    }).catch(() => {});
  }

  sendChat(botId, message) {
    const bd = this.bots.get(botId);
    if (bd?.bot) {
      try { bd.bot.chat(message); } catch(e){}
    }
  }

  async stopAll() {
    this.isBuilding = false;
    this.isPaused = false;
    this.log('SYSTEM', '🛑 Stopping all bots...');
    for (const [id, data] of this.bots) {
      data.buildLoopActive = false;
      if (data.bot) {
        try { data.bot.quit('Panel stopped'); } catch(e){}
        data.status = 'stopped';
      }
    }
    this.bots.clear();
    this.activeBuilders = 0;
    this.emit('stats', this.getStats());
  }
}

module.exports = { BotManager };
