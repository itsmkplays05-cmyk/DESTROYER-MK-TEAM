const fs = require('fs');
const zlib = require('zlib');

/**
 * Parse a .schem (Sponge Schematic v2) file
 * Returns array of {x, y, z, blockName, blockState}
 */
function parseSchem(filePath) {
  const compressed = fs.readFileSync(filePath);
  const data = zlib.gunzipSync(compressed);
  
  // NBT parser (manual, lightweight)
  let offset = 0;

  function readByte() {
    return data.readInt8(offset++);
  }
  function readUByte() {
    return data.readUInt8(offset++);
  }
  function readShort() {
    const v = data.readInt16BE(offset);
    offset += 2;
    return v;
  }
  function readInt() {
    const v = data.readInt32BE(offset);
    offset += 4;
    return v;
  }
  function readLong() {
    // Read as two 32-bit ints (JS can't handle 64-bit ints perfectly)
    const hi = data.readInt32BE(offset);
    const lo = data.readUInt32BE(offset + 4);
    offset += 8;
    return hi * 0x100000000 + lo;
  }
  function readString() {
    const len = data.readUInt16BE(offset);
    offset += 2;
    const str = data.toString('utf8', offset, offset + len);
    offset += len;
    return str;
  }
  function readFloat() {
    const v = data.readFloatBE(offset);
    offset += 4;
    return v;
  }
  function readDouble() {
    const v = data.readDoubleBE(offset);
    offset += 8;
    return v;
  }

  function readTag(type) {
    if (type === undefined) {
      type = readByte();
    }
    switch (type) {
      case 0: return null; // TAG_End
      case 1: return readByte(); // TAG_Byte
      case 2: return readShort(); // TAG_Short
      case 3: return readInt(); // TAG_Int
      case 4: return readLong(); // TAG_Long
      case 5: return readFloat(); // TAG_Float
      case 6: return readDouble(); // TAG_Double
      case 7: { // TAG_Byte_Array
        const len = readInt();
        const arr = data.slice(offset, offset + len);
        offset += len;
        return arr;
      }
      case 8: return readString(); // TAG_String
      case 9: { // TAG_List
        const listType = readByte();
        const listLen = readInt();
        const list = [];
        for (let i = 0; i < listLen; i++) {
          list.push(readTag(listType));
        }
        return list;
      }
      case 10: { // TAG_Compound
        const compound = {};
        while (true) {
          const tagType = readByte();
          if (tagType === 0) break;
          const name = readString();
          compound[name] = readTag(tagType);
        }
        return compound;
      }
      case 11: { // TAG_Int_Array
        const len = readInt();
        const arr = [];
        for (let i = 0; i < len; i++) arr.push(readInt());
        return arr;
      }
      case 12: { // TAG_Long_Array
        const len = readInt();
        const arr = [];
        for (let i = 0; i < len; i++) arr.push(readLong());
        return arr;
      }
      default:
        throw new Error(`Unknown NBT tag type: ${type}`);
    }
  }

  // Root compound
  const rootType = readByte(); // should be 10
  const rootName = readString(); // "Schematic"
  const root = readTag(10);

  const width = root.Width;
  const height = root.Height;
  const length = root.Length;

  console.log(`[Schematic] Size: ${width} x ${height} x ${length}`);

  // Build palette: id -> blockstate string
  const palette = {};
  if (root.Palette) {
    for (const [blockState, id] of Object.entries(root.Palette)) {
      palette[id] = blockState;
    }
  }

  // Parse block data (variable-length encoded)
  const blockData = root.BlockData; // TAG_Byte_Array
  const blocks = [];

  let dataOffset = 0;
  let blockIndex = 0;

  while (dataOffset < blockData.length) {
    // Variable-length int decoding
    let value = 0;
    let shift = 0;
    while (true) {
      const b = blockData[dataOffset++];
      value |= (b & 0x7F) << shift;
      shift += 7;
      if ((b & 0x80) === 0) break;
    }

    const paletteId = value;
    const blockState = palette[paletteId] || 'minecraft:air';

    if (blockState !== 'minecraft:air') {
      // Convert index to x,y,z
      const y = Math.floor(blockIndex / (width * length));
      const z = Math.floor((blockIndex % (width * length)) / width);
      const x = blockIndex % width;

      const bracketIdx = blockState.indexOf('[');
      const blockName = bracketIdx >= 0 
        ? blockState.substring(0, bracketIdx) 
        : blockState;
      const stateStr = bracketIdx >= 0 
        ? blockState.substring(bracketIdx + 1, blockState.length - 1) 
        : '';

      // Parse state properties
      const properties = {};
      if (stateStr) {
        for (const prop of stateStr.split(',')) {
          const [k, v] = prop.split('=');
          if (k && v) properties[k.trim()] = v.trim();
        }
      }

      blocks.push({ x, y, z, blockName, properties, blockState });
    }

    blockIndex++;
  }

  console.log(`[Schematic] Total non-air blocks: ${blocks.length}`);
  return { width, height, length, blocks };
}

module.exports = { parseSchem };
