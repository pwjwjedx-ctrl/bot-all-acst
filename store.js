const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR);

const cache = new Map();

function file(guildId) {
  return path.join(DATA_DIR, `${guildId}.json`);
}

function load(guildId) {
  if (cache.has(guildId)) return cache.get(guildId);
  let data = { whitelist: [], warns: {}, antiraid: true, raidmode: false };
  const f = file(guildId);
  if (fs.existsSync(f)) {
    try {
      data = { ...data, ...JSON.parse(fs.readFileSync(f, 'utf8')) };
    } catch (e) {
      console.error(`[store] corrupt data file for ${guildId}, resetting:`, e.message);
    }
  }
  cache.set(guildId, data);
  return data;
}

function save(guildId) {
  const data = cache.get(guildId);
  if (!data) return;
  fs.writeFileSync(file(guildId), JSON.stringify(data, null, 2));
}

function get(guildId) {
  return load(guildId);
}

module.exports = { get, save };
