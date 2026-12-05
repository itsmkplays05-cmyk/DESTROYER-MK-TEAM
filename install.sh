#!/data/data/com.termux/files/usr/bin/bash
# ============================================
# Schematic Builder - Termux One-Click Install
# ============================================
set -e

echo ""
echo "========================================"
echo "  🏗️  Schematic Builder - Termux Setup  "
echo "========================================"
echo ""

# 1. Update & install Node.js
echo "📦 Installing Node.js..."
pkg update -y 2>/dev/null || true
pkg install -y nodejs 2>/dev/null || pkg install -y nodejs-lts

echo "✅ Node: $(node --version)"
echo "✅ NPM:  $(npm --version)"

# 2. Create project folder
echo ""
echo "📁 Creating project folder..."
mkdir -p ~/schematic-builder/schematics
cd ~/schematic-builder

# 3. Write package.json
cat > package.json << 'PKG'
{
  "name": "schematic-builder",
  "version": "1.0.0",
  "main": "index.js",
  "scripts": { "start": "node index.js" },
  "dependencies": {
    "mineflayer": "^4.19.0",
    "mineflayer-pathfinder": "^2.4.5",
    "minecraft-data": "^3.56.0",
    "express": "^4.18.2",
    "socket.io": "^4.6.1",
    "vec3": "^0.1.10",
    "cors": "^2.8.5"
  }
}
PKG

# 4. Install npm packages
echo ""
echo "📥 Installing packages (may take 2-3 mins)..."
npm install --prefer-offline 2>&1 | tail -5

echo ""
echo "✅ Packages installed!"

# 5. Check if JS files exist, if not prompt user
if [ ! -f "index.js" ]; then
  echo ""
  echo "⚠️  index.js not found!"
  echo "    Copy these files into ~/schematic-builder/:"
  echo "    index.js, botManager.js, schematicParser.js, index.html"
  echo "    farm.schem → ~/schematic-builder/schematics/farm.schem"
  echo ""
  echo "    Then run:  cd ~/schematic-builder && node index.js"
else
  echo ""
  echo "========================================"
  echo "  🚀 Starting Panel..."
  echo "  Open in browser: http://localhost:3000"
  echo "========================================"
  echo ""
  node index.js
fi
