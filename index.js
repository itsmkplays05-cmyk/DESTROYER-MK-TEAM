const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const { BotManager } = require('./botManager');
const { parseSchem } = require('./schematicParser');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.json({ limit: '50mb' }));

// Serve panel from same directory
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

// Schematics folder (auto-created)
const SCHEM_DIR = path.join(__dirname, 'schematics');
if (!fs.existsSync(SCHEM_DIR)) fs.mkdirSync(SCHEM_DIR, { recursive: true });

let botManager = null;
let serverConfig = {
  host: '', port: 25565, numBots: 5, version: false,
  originX: 0, originY: 64, originZ: 0,
  boundMin: null, boundMax: null
};
let loadedSchem = null;

function listSchematics() {
  return fs.readdirSync(SCHEM_DIR)
    .filter(f => f.endsWith('.schem'))
    .map(f => ({ name: f, path: path.join(SCHEM_DIR, f) }));
}

function loadSchemFile(filePath, name) {
  const result = parseSchem(filePath);
  loadedSchem = {
    blocks: result.blocks, name,
    info: { width: result.width, height: result.height, length: result.length, totalBlocks: result.blocks.length }
  };
  if (botManager) botManager.setBlocks(loadedSchem.blocks, serverConfig.boundMin, serverConfig.boundMax);
  return loadedSchem.info;
}

app.get('/api/status', (req, res) => res.json({
  connected: botManager !== null, config: serverConfig,
  schematics: listSchematics().map(s => s.name),
  loadedSchem: loadedSchem ? { name: loadedSchem.name, info: loadedSchem.info } : null,
  stats: botManager ? botManager.getStats() : null
}));

app.post('/api/config', (req, res) => {
  const { host, port, numBots, version, originX, originY, originZ, boundMin, boundMax } = req.body;
  if (host !== undefined) serverConfig.host = host;
  if (port !== undefined) serverConfig.port = parseInt(port);
  if (numBots !== undefined) serverConfig.numBots = Math.min(Math.max(parseInt(numBots), 1), 5);
  if (version !== undefined) serverConfig.version = version || false;
  if (originX !== undefined) serverConfig.originX = parseInt(originX);
  if (originY !== undefined) serverConfig.originY = parseInt(originY);
  if (originZ !== undefined) serverConfig.originZ = parseInt(originZ);
  if (boundMin !== undefined) serverConfig.boundMin = boundMin;
  if (boundMax !== undefined) serverConfig.boundMax = boundMax;
  res.json({ success: true, config: serverConfig });
});

app.get('/api/schematics', (req, res) => res.json(listSchematics().map(s => s.name)));

app.post('/api/schem/load', (req, res) => {
  const { name } = req.body;
  const schem = listSchematics().find(s => s.name === name);
  if (!schem) return res.status(404).json({ error: `${name} not found` });
  try { res.json({ success: true, info: loadSchemFile(schem.path, name) }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/schem/upload', (req, res) => {
  try {
    const { data, filename } = req.body;
    const safeName = path.basename(filename || 'uploaded.schem').replace(/[^a-zA-Z0-9_.\-]/g, '_');
    const dest = path.join(SCHEM_DIR, safeName);
    fs.writeFileSync(dest, Buffer.from(data, 'base64'));
    const info = loadSchemFile(dest, safeName);
    res.json({ success: true, info, name: safeName });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/connect', async (req, res) => {
  if (!serverConfig.host) return res.status(400).json({ error: 'Server IP not set!' });
  if (botManager) await botManager.stopAll();
  botManager = new BotManager(serverConfig);
  if (loadedSchem) botManager.setBlocks(loadedSchem.blocks, serverConfig.boundMin, serverConfig.boundMax);
  botManager.on('log', e => io.emit('log', e));
  botManager.on('stats', s => io.emit('stats', s));
  botManager.on('buildComplete', () => io.emit('buildComplete'));
  for (let i = 0; i < serverConfig.numBots; i++) botManager.spawnBot(i);
  res.json({ success: true, message: `Spawning ${serverConfig.numBots} bots...` });
});

app.post('/api/disconnect', async (req, res) => {
  if (botManager) { await botManager.stopAll(); botManager = null; }
  res.json({ success: true });
});

app.post('/api/build/start', async (req, res) => {
  if (!botManager) return res.status(400).json({ error: 'Not connected!' });
  if (!loadedSchem) return res.status(400).json({ error: 'No schematic loaded!' });
  await botManager.startBuilding();
  res.json({ success: true });
});

app.post('/api/build/pause', (req, res) => {
  if (!botManager) return res.status(400).json({ error: 'Not connected' });
  botManager.pauseBuilding(); res.json({ success: true });
});

app.post('/api/build/resume', (req, res) => {
  if (!botManager) return res.status(400).json({ error: 'Not connected' });
  botManager.resumeBuilding(); res.json({ success: true });
});

app.post('/api/chat', (req, res) => {
  const { botId, message } = req.body;
  if (!botManager) return res.status(400).json({ error: 'Not connected' });
  botManager.sendChat(parseInt(botId), message); res.json({ success: true });
});

app.get('/api/logs', (req, res) => res.json(botManager ? botManager.logs : []));

io.on('connection', (socket) => {
  socket.emit('status', {
    connected: botManager !== null, config: serverConfig,
    schematics: listSchematics().map(s => s.name),
    loadedSchem: loadedSchem ? { name: loadedSchem.name, info: loadedSchem.info } : null
  });
  if (botManager) {
    socket.emit('stats', botManager.getStats());
    socket.emit('logs', botManager.logs.slice(0, 100));
  }
});

// Auto-load first schem in schematics/ folder
const existing = listSchematics();
if (existing.length > 0) {
  try {
    loadSchemFile(existing[0].path, existing[0].name);
    console.log(`✅ Auto-loaded: ${existing[0].name} (${loadedSchem.info.totalBlocks} blocks)`);
  } catch (e) { console.error('Auto-load failed:', e.message); }
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`\n🚀 Panel: http://localhost:${PORT}`);
  console.log(`📁 Schematics folder: ${SCHEM_DIR}\n`);
});
