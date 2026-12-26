require('dotenv').config();
const { Client, GatewayIntentBits, Partials } = require('discord.js');
const mod = require('./moderation');
const commands = require('./commands');
const logger = require('./logger');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildModeration, // covers ban events + guildAuditLogEntryCreate
  ],
  partials: [Partials.Message, Partials.Channel],
});

client.once('ready', async () => {
  console.log(`logged in as ${client.user.tag}`);
  for (const guild of client.guilds.cache.values()) {
    await logger.ensureLogChannel(guild).catch((e) => console.error('[ready]', e));
  }
});

client.on('guildCreate', (guild) => {
  logger.ensureLogChannel(guild).catch((e) => console.error('[guildCreate]', e));
});

client.on('messageCreate', async (message) => {
  try {
    const filtered = await mod.handleMessageFilters(message);
    if (filtered) return;
    await commands.handleCommand(message);
  } catch (e) {
    console.error('[messageCreate]', e);
  }
});

client.on('guildMemberAdd', (member) => {
  mod.handleMemberAdd(member).catch((e) => console.error('[guildMemberAdd]', e));
});

client.on('guildAuditLogEntryCreate', (entry, guild) => {
  mod.handleAuditLogEntry(entry, guild).catch((e) => console.error('[auditLogEntryCreate]', e));
});

client.login(process.env.TOKEN);
