const { PermissionFlagsBits, ChannelType, AuditLogEvent } = require('discord.js');
const config = require('./config');
const store = require('./store');
const logger = require('./logger');

const spamTracker = new Map(); // userId -> timestamps[]
const joinTracker = new Map(); // guildId -> timestamps[]
const nukeTracker = new Map(); // guildId -> { channelDelete:[], roleDelete:[], ban:[] }

function isWhitelisted(guildId, userId) {
  return store.get(guildId).whitelist.includes(userId);
}

async function getOrCreateQuarantineRole(guild) {
  let role = guild.roles.cache.find((r) => r.name === config.QUARANTINE_ROLE_NAME);
  if (!role) {
    role = await guild.roles.create({
      name: config.QUARANTINE_ROLE_NAME,
      color: 0x2b2d31,
      permissions: [],
      reason: 'auto-created quarantine role',
    });
    for (const channel of guild.channels.cache.values()) {
      if (channel.isTextBased() || channel.type === ChannelType.GuildVoice) {
        await channel.permissionOverwrites
          .edit(role, { SendMessages: false, Speak: false, AddReactions: false })
          .catch(() => {});
      }
    }
  }
  return role;
}

// ---------------- message filters ----------------
// returns true if the message was actioned (caller should stop processing it as a command)
async function handleMessageFilters(message) {
  if (message.author.bot || !message.guild) return false;
  if (isWhitelisted(message.guild.id, message.author.id)) return false;
  if (message.member?.permissions.has(PermissionFlagsBits.Administrator)) return false;

  const content = message.content;

  if (config.INVITE_REGEX.test(content)) {
    await message.delete().catch(() => {});
    await logger.log(
      message.guild,
      'invite filtered',
      `${message.author.tag} posted an invite link in <#${message.channel.id}>`,
      0xed4245
    );
    return true;
  }

  const lower = content.toLowerCase();
  if (config.BAD_WORDS.some((w) => w && lower.includes(w.toLowerCase()))) {
    await message.delete().catch(() => {});
    await logger.log(
      message.guild,
      'bad word filtered',
      `${message.author.tag} in <#${message.channel.id}>`,
      0xed4245
    );
    return true;
  }

  const mentionCount = message.mentions.users.size + message.mentions.roles.size;
  if (mentionCount >= config.MASS_MENTION.maxMentions) {
    await message.delete().catch(() => {});
    await message.member?.timeout(config.SPAM.muteMs, 'mass mention').catch(() => {});
    await logger.log(
      message.guild,
      'mass mention',
      `${message.author.tag} mentioned ${mentionCount} targets, timed out`,
      0xed4245
    );
    return true;
  }

  const letters = content.replace(/[^a-zA-Z]/g, '');
  if (content.length >= config.CAPS.minLength && letters.length > 0) {
    const upper = letters.replace(/[^A-Z]/g, '').length;
    if (upper / letters.length >= config.CAPS.maxRatio) {
      await message.delete().catch(() => {});
      await logger.log(
        message.guild,
        'caps filtered',
        `${message.author.tag} in <#${message.channel.id}>`,
        0xfee75c
      );
      return true;
    }
  }

  const key = message.author.id;
  const now = Date.now();
  const arr = (spamTracker.get(key) || []).filter((t) => now - t < config.SPAM.windowMs);
  arr.push(now);
  spamTracker.set(key, arr);
  if (arr.length >= config.SPAM.maxMessages) {
    spamTracker.set(key, []);
    await message.member?.timeout(config.SPAM.muteMs, 'anti-spam').catch(() => {});
    await logger.log(
      message.guild,
      'anti-spam',
      `${message.author.tag} spammed ${arr.length} msgs/${config.SPAM.windowMs}ms, timed out ${
        config.SPAM.muteMs / 60000
      }m`,
      0xed4245
    );
    return true;
  }

  return false;
}

// ---------------- anti-raid (join flood) ----------------
async function handleMemberAdd(member) {
  const data = store.get(member.guild.id);
  if (!data.antiraid) return;

  const accountAge = Date.now() - member.user.createdTimestamp;
  if (accountAge < config.RAID.minAccountAgeMs) {
    await logger.log(
      member.guild,
      'young account joined',
      `${member.user.tag} account age ${Math.round(accountAge / 3600000)}h`,
      0xfee75c
    );
  }

  const arr = (joinTracker.get(member.guild.id) || []).filter(
    (t) => Date.now() - t < config.RAID.windowMs
  );
  arr.push(Date.now());
  joinTracker.set(member.guild.id, arr);

  if (arr.length >= config.RAID.maxJoins) {
    joinTracker.set(member.guild.id, []);
    await triggerRaidLockdown(member.guild, `${arr.length} joins in ${config.RAID.windowMs}ms`);
  }
}

async function triggerRaidLockdown(guild, reason) {
  const data = store.get(guild.id);
  if (data.raidmode) return;
  data.raidmode = true;
  store.save(guild.id);
  for (const channel of guild.channels.cache.values()) {
    if (channel.isTextBased()) {
      await channel.permissionOverwrites
        .edit(guild.roles.everyone, { SendMessages: false })
        .catch(() => {});
    }
  }
  await logger.log(
    guild,
    'RAID MODE ENGAGED',
    `auto-triggered: ${reason}. all text channels locked. use !raidmode off to lift.`,
    0xed4245
  );
}

// ---------------- anti-nuke (audit log watch) ----------------
async function handleAuditLogEntry(entry, guild) {
  const executor = entry.executor;
  if (!executor) return;
  if (executor.id === guild.ownerId) return;
  if (isWhitelisted(guild.id, executor.id)) return;

  const buckets = nukeTracker.get(guild.id) || { channelDelete: [], roleDelete: [], ban: [] };
  const now = Date.now();
  const push = (k) => {
    buckets[k] = (buckets[k] || []).filter((t) => now - t < config.NUKE.windowMs);
    buckets[k].push(now);
    nukeTracker.set(guild.id, buckets);
    return buckets[k].length;
  };

  let count = 0;
  let kind = null;
  let threshold = 0;

  if (entry.action === AuditLogEvent.ChannelDelete) {
    count = push('channelDelete');
    kind = 'channel deletes';
    threshold = config.NUKE.channelDeleteThreshold;
  } else if (entry.action === AuditLogEvent.RoleDelete) {
    count = push('roleDelete');
    kind = 'role deletes';
    threshold = config.NUKE.roleDeleteThreshold;
  } else if (entry.action === AuditLogEvent.MemberBanAdd) {
    count = push('ban');
    kind = 'bans';
    threshold = config.NUKE.banThreshold;
  } else {
    return;
  }

  if (count >= threshold) {
    const member = await guild.members.fetch(executor.id).catch(() => null);
    if (member) {
      const removable = member.roles.cache.filter((r) => r.id !== guild.id && r.editable);
      await member.roles.remove(removable, 'anti-nuke: role stripped').catch(() => {});
    }
    await logger.log(
      guild,
      'ANTI-NUKE TRIGGERED',
      `${executor.tag} hit ${count} ${kind} in ${config.NUKE.windowMs}ms. roles stripped.`,
      0xed4245
    );
  }
}

// ---------------- commands ----------------
async function cmdLock(message) {
  await message.channel.permissionOverwrites.edit(message.guild.roles.everyone, {
    SendMessages: false,
  });
  await message.reply('channel locked.');
  await logger.log(message.guild, 'channel locked', `<#${message.channel.id}> by ${message.author.tag}`);
}

async function cmdUnlock(message) {
  await message.channel.permissionOverwrites.edit(message.guild.roles.everyone, {
    SendMessages: null,
  });
  await message.reply('channel unlocked.');
  await logger.log(message.guild, 'channel unlocked', `<#${message.channel.id}> by ${message.author.tag}`);
}

async function cmdAntiraid(message, args) {
  const data = store.get(message.guild.id);
  if (args[0] === 'on') data.antiraid = true;
  else if (args[0] === 'off') data.antiraid = false;
  else return message.reply('usage: !antiraid on|off');
  store.save(message.guild.id);
  await message.reply(`antiraid detection: ${data.antiraid ? 'on' : 'off'}`);
}

async function cmdWhitelist(message, args) {
  const data = store.get(message.guild.id);
  const sub = args[0];
  const targetUser = message.mentions.users.first();
  const id = targetUser?.id || args[1];
  if (!id) return message.reply('usage: !whitelist add|remove @user');

  if (sub === 'add') {
    if (!data.whitelist.includes(id)) data.whitelist.push(id);
  } else if (sub === 'remove') {
    data.whitelist = data.whitelist.filter((x) => x !== id);
  } else {
    return message.reply('usage: !whitelist add|remove @user');
  }
  store.save(message.guild.id);
  await message.reply(`whitelist ${sub}: <@${id}>`);
}

async function cmdQuarantine(message) {
  const target = message.mentions.members.first();
  if (!target) return message.reply('usage: !quarantine @user');
  if (!target.roles.highest.editable && target.id !== message.guild.ownerId) {
    // still allow adding our own role even if target has higher roles, as long as our quarantine
    // role itself is addable (role hierarchy only blocks removing their existing higher roles)
  }
  const role = await getOrCreateQuarantineRole(message.guild);
  await target.roles.add(role, `quarantined by ${message.author.tag}`);
  await message.reply(`quarantined ${target.user.tag}`);
  await logger.log(message.guild, 'quarantine', `${target.user.tag} quarantined by ${message.author.tag}`);
}

async function cmdPurge(message, args) {
  const n = parseInt(args[0], 10);
  if (!n || n < 1 || n > 100) return message.reply('usage: !purge N (1-100)');
  const deleted = await message.channel.bulkDelete(n, true).catch(() => null);
  const reply = await message.channel.send(`purged ${deleted?.size ?? 0} messages.`);
  setTimeout(() => reply.delete().catch(() => {}), 3000);
  await logger.log(
    message.guild,
    'purge',
    `${deleted?.size ?? 0} msgs in <#${message.channel.id}> by ${message.author.tag}`
  );
}

async function cmdKick(message) {
  const target = message.mentions.members.first();
  if (!target) return message.reply('usage: !kick @user [reason]');
  if (!target.kickable) return message.reply('cannot kick: role too high or missing permission.');
  const reason = message.content.split(' ').slice(2).join(' ') || 'no reason';
  await target.kick(reason);
  await message.reply(`kicked ${target.user.tag}`);
  await logger.log(message.guild, 'kick', `${target.user.tag} kicked by ${message.author.tag}: ${reason}`);
}

async function cmdBan(message) {
  const target = message.mentions.members.first();
  if (!target) return message.reply('usage: !ban @user [reason]');
  if (!target.bannable) return message.reply('cannot ban: role too high or missing permission.');
  const reason = message.content.split(' ').slice(2).join(' ') || 'no reason';
  await target.ban({ reason });
  await message.reply(`banned ${target.user.tag}`);
  await logger.log(message.guild, 'ban', `${target.user.tag} banned by ${message.author.tag}: ${reason}`);
}

async function cmdWarn(message) {
  const target = message.mentions.users.first();
  if (!target) return message.reply('usage: !warn @user [reason]');
  const data = store.get(message.guild.id);
  data.warns[target.id] = (data.warns[target.id] || 0) + 1;
  store.save(message.guild.id);
  const reason = message.content.split(' ').slice(2).join(' ') || 'no reason';
  await message.reply(`warned ${target.tag} (${data.warns[target.id]} total)`);
  await logger.log(
    message.guild,
    'warn',
    `${target.tag} warned by ${message.author.tag}: ${reason} [total: ${data.warns[target.id]}]`
  );
}

async function cmdClear(message) {
  const target = message.mentions.users.first();
  if (!target) return message.reply('usage: !clear @user  (clears warnings)');
  const data = store.get(message.guild.id);
  delete data.warns[target.id];
  store.save(message.guild.id);
  await message.reply(`cleared warns for ${target.tag}`);
}

async function cmdRaidmode(message, args) {
  const data = store.get(message.guild.id);
  if (args[0] === 'off') {
    data.raidmode = false;
    store.save(message.guild.id);
    for (const channel of message.guild.channels.cache.values()) {
      if (channel.isTextBased()) {
        await channel.permissionOverwrites
          .edit(message.guild.roles.everyone, { SendMessages: null })
          .catch(() => {});
      }
    }
    await message.reply('raid mode lifted, channels unlocked.');
    await logger.log(message.guild, 'raid mode lifted', `by ${message.author.tag}`);
  } else {
    await triggerRaidLockdown(message.guild, `manual trigger by ${message.author.tag}`);
    await message.reply('raid mode engaged, all text channels locked.');
  }
}

module.exports = {
  handleMessageFilters,
  handleMemberAdd,
  handleAuditLogEntry,
  cmdLock,
  cmdUnlock,
  cmdAntiraid,
  cmdWhitelist,
  cmdQuarantine,
  cmdPurge,
  cmdKick,
  cmdBan,
  cmdWarn,
  cmdClear,
  cmdRaidmode,
};
