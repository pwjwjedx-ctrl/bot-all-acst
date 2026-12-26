const { spawn } = require('child_process');
const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  StreamType,
} = require('@discordjs/voice');
const ffmpegPath = require('ffmpeg-static');

const YTDLP = process.env.YTDLP_PATH || 'yt-dlp';
const queues = new Map(); // guildId -> queue

function getQueue(guildId) {
  return queues.get(guildId);
}

function killProcs(queue) {
  if (!queue?.currentProcs) return;
  for (const p of queue.currentProcs) {
    if (p && !p.killed) p.kill('SIGKILL');
  }
  queue.currentProcs = null;
}

function makeQueue(guild, voiceChannel, textChannel) {
  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator,
  });
  const player = createAudioPlayer();
  connection.subscribe(player);

  const queue = {
    connection,
    player,
    songs: [],
    volume: 0.5,
    playing: false,
    textChannel,
    currentProcs: null,
    currentResource: null,
  };
  queues.set(guild.id, queue);

  player.on(AudioPlayerStatus.Idle, () => {
    killProcs(queue);
    queue.songs.shift();
    playNext(guild.id);
  });

  player.on('error', (err) => {
    console.error('[music] player error:', err.message);
    queue.textChannel.send(`playback error: ${err.message}`).catch(() => {});
    killProcs(queue);
    queue.songs.shift();
    playNext(guild.id);
  });

  return queue;
}

function ytdlpJson(query) {
  return new Promise((resolve, reject) => {
    const args = ['--no-playlist', '--dump-json', '--format', 'bestaudio/best'];
    args.push(query.startsWith('http') ? query : `ytsearch1:${query}`);
    const proc = spawn(YTDLP, args);
    let out = '';
    let err = '';
    proc.stdout.on('data', (d) => (out += d));
    proc.stderr.on('data', (d) => (err += d));
    proc.on('error', (e) => reject(e));
    proc.on('close', (code) => {
      if (code !== 0 || !out.trim()) return reject(new Error(err || 'yt-dlp failed'));
      try {
        resolve(JSON.parse(out.trim().split('\n')[0]));
      } catch (e) {
        reject(e);
      }
    });
  });
}

function buildResource(url, queue) {
  // yt-dlp streams the media to stdout; ffmpeg transcodes to raw s16le PCM for @discordjs/voice.
  const ytdlp = spawn(YTDLP, ['-f', 'bestaudio', '-o', '-', '--quiet', '--no-warnings', url], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const ffmpeg = spawn(
    ffmpegPath,
    ['-i', 'pipe:0', '-analyzeduration', '0', '-loglevel', '0', '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1'],
    { stdio: ['pipe', 'pipe', 'ignore'] }
  );

  ytdlp.stdout.pipe(ffmpeg.stdin);
  ytdlp.stderr.on('data', () => {});
  ytdlp.on('error', () => {});
  ffmpeg.on('error', () => {});

  queue.currentProcs = [ytdlp, ffmpeg];

  return createAudioResource(ffmpeg.stdout, { inputType: StreamType.Raw, inlineVolume: true });
}

function playNext(guildId) {
  const queue = getQueue(guildId);
  if (!queue) return;

  const song = queue.songs[0];
  if (!song) {
    queue.playing = false;
    setTimeout(() => {
      const q = getQueue(guildId);
      if (q && !q.playing && q.songs.length === 0) {
        q.connection.destroy();
        queues.delete(guildId);
      }
    }, 60000);
    return;
  }

  queue.playing = true;
  const resource = buildResource(song.url, queue);
  resource.volume.setVolume(queue.volume);
  queue.currentResource = resource;
  queue.player.play(resource);
  queue.textChannel.send(`now playing: **${song.title}**`).catch(() => {});
}

async function play(message, query) {
  const vc = message.member.voice.channel;
  if (!vc) return message.reply('join a voice channel first.');
  if (!query) return message.reply('usage: !play <url or search terms>');

  let queue = getQueue(message.guild.id);
  if (!queue) queue = makeQueue(message.guild, vc, message.channel);

  const status = await message.reply('fetching...');
  let info;
  try {
    info = await ytdlpJson(query);
  } catch (e) {
    return status.edit(`yt-dlp failed: ${e.message}`);
  }
  status.delete().catch(() => {});

  const song = { title: info.title || query, url: info.webpage_url || info.url };
  queue.songs.push(song);
  message.channel.send(`queued: **${song.title}**`);
  if (!queue.playing) playNext(message.guild.id);
}

function skip(message) {
  const queue = getQueue(message.guild.id);
  if (!queue || !queue.songs.length) return message.reply('nothing playing.');
  queue.player.stop(); // fires Idle -> playNext
  message.reply('skipped.');
}

function stop(message) {
  const queue = getQueue(message.guild.id);
  if (!queue) return message.reply('nothing playing.');
  queue.songs = [];
  killProcs(queue);
  queue.player.stop();
  queue.connection.destroy();
  queues.delete(message.guild.id);
  message.reply('stopped, left voice channel.');
}

function queueList(message) {
  const queue = getQueue(message.guild.id);
  if (!queue || !queue.songs.length) return message.reply('queue is empty.');
  const list = queue.songs.map((s, i) => `${i === 0 ? '▶' : `${i}.`} ${s.title}`).join('\n');
  message.reply(`**queue:**\n${list}`);
}

function volume(message, args) {
  const queue = getQueue(message.guild.id);
  if (!queue) return message.reply('nothing playing.');
  const v = parseInt(args[0], 10);
  if (isNaN(v) || v < 0 || v > 200) return message.reply('usage: !volume 0-200');
  queue.volume = v / 100;
  if (queue.currentResource) queue.currentResource.volume.setVolume(queue.volume);
  message.reply(`volume set to ${v}%`);
}

module.exports = { play, skip, stop, queueList, volume };
