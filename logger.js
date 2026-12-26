const { ChannelType, PermissionFlagsBits, EmbedBuilder } = require('discord.js');

const logChannels = new Map(); // guildId -> channelId

async function ensureLogChannel(guild) {
  if (logChannels.has(guild.id)) {
    const cached = guild.channels.cache.get(logChannels.get(guild.id));
    if (cached) return cached;
  }

  let channel = guild.channels.cache.find(
    (c) => c.name === 'guard-logs' && c.type === ChannelType.GuildText
  );

  if (!channel) {
    try {
      channel = await guild.channels.create({
        name: 'guard-logs',
        type: ChannelType.GuildText,
        permissionOverwrites: [
          { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
          {
            id: guild.members.me.id,
            allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages],
          },
        ],
        reason: 'auto-created guard log channel',
      });
    } catch (e) {
      console.error(`[logger] failed to create guard-logs in ${guild.id}:`, e.message);
      return null;
    }
  }

  logChannels.set(guild.id, channel.id);
  return channel;
}

async function log(guild, title, description, color = 0x5865f2) {
  const channel = await ensureLogChannel(guild);
  if (!channel) return;
  const embed = new EmbedBuilder()
    .setTitle(title)
    .setDescription(description)
    .setColor(color)
    .setTimestamp();
  channel.send({ embeds: [embed] }).catch(() => {});
}

module.exports = { ensureLogChannel, log };
