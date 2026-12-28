import asyncio
import json
import os
import discord
from discord.ext import commands
from dotenv import load_dotenv
import websockets

load_dotenv("bot.env")
TOKEN = os.getenv("DISCORD_TOKEN")

intents = discord.Intents.default()
intents.voice_states = True

bot = commands.Bot(command_prefix="!", intents=intents)
active_vcs: dict[int, discord.VoiceClient] = {}
synced_once = False


@bot.event
async def on_ready():
    global synced_once
    print(f"FREQ Bot online as {bot.user} (ID: {bot.user.id})")
    if not synced_once:
        synced = await bot.tree.sync()
        print(f"Synced {len(synced)} slash command(s).")
        synced_once = True


@bot.tree.command(name="join", description="Pull FREQ Bot into your current voice channel")
async def join(interaction: discord.Interaction):
    if not interaction.user.voice or not interaction.user.voice.channel:
        return await interaction.response.send_message(
            "Join a voice channel first.", ephemeral=True
        )

    channel = interaction.user.voice.channel
    guild_id = interaction.guild_id

    if guild_id in active_vcs and active_vcs[guild_id].is_connected():
        await active_vcs[guild_id].move_to(channel)
    else:
        active_vcs[guild_id] = await channel.connect()

    await interaction.response.send_message(
        f"Connected to **{channel.name}** — ready for freq."
    )


@bot.tree.command(name="leave", description="Disconnect FREQ Bot from voice")
async def leave(interaction: discord.Interaction):
    vc = active_vcs.pop(interaction.guild_id, None)
    if vc and vc.is_connected():
        await vc.disconnect()
        await interaction.response.send_message("Disconnected from voice.")
    else:
        await interaction.response.send_message("I'm not in a voice channel.", ephemeral=True)


@bot.tree.command(name="pause", description="Pause playback")
async def pause(interaction: discord.Interaction):
    vc = active_vcs.get(interaction.guild_id)
    if vc and vc.is_playing():
        vc.pause()
        await interaction.response.send_message("Paused.")
    else:
        await interaction.response.send_message("Nothing is currently playing.", ephemeral=True)


@bot.tree.command(name="resume", description="Resume playback")
async def resume(interaction: discord.Interaction):
    vc = active_vcs.get(interaction.guild_id)
    if vc and vc.is_paused():
        vc.resume()
        await interaction.response.send_message("Resumed.")
    else:
        await interaction.response.send_message("Playback isn't paused.", ephemeral=True)


@bot.tree.command(name="stop", description="Stop the current track")
async def stop(interaction: discord.Interaction):
    vc = active_vcs.get(interaction.guild_id)
    if vc and (vc.is_playing() or vc.is_paused()):
        vc.stop()
        await interaction.response.send_message("Stopped playback.")
    else:
        await interaction.response.send_message("Nothing is playing.", ephemeral=True)


async def handle_freq_command(websocket):
    print("freq desktop app connected to WebSocket bridge.")
    async for raw in websocket:
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            continue

        action = data.get("action")
        guild_id = int(data["guild_id"]) if "guild_id" in data else None

        if action == "join" and guild_id and "channel_id" in data:
            channel = bot.get_channel(int(data["channel_id"]))
            if isinstance(channel, discord.VoiceChannel):
                if guild_id in active_vcs and active_vcs[guild_id].is_connected():
                    await active_vcs[guild_id].move_to(channel)
                else:
                    active_vcs[guild_id] = await channel.connect()
                await websocket.send(json.dumps({"status": "joined", "channel": channel.name}))
            continue

        vc = active_vcs.get(guild_id) if guild_id else next(iter(active_vcs.values()), None)
        if not vc or not vc.is_connected():
            await websocket.send(json.dumps({"status": "error", "message": "Bot not in a voice channel"}))
            continue

        if action == "play" and "stream_url" in data:
            source = discord.FFmpegPCMAudio(
                data["stream_url"],
                before_options="-reconnect 1 -reconnect_streamed 1 -reconnect_delay_max 5",
                options="-vn",
            )
            if vc.is_playing() or vc.is_paused():
                vc.stop()
            vc.play(source)
            await websocket.send(json.dumps({"status": "playing"}))

        elif action == "pause" and vc.is_playing():
            vc.pause()
            await websocket.send(json.dumps({"status": "paused"}))

        elif action == "resume" and vc.is_paused():
            vc.resume()
            await websocket.send(json.dumps({"status": "resumed"}))

        elif action == "stop":
            vc.stop()
            await websocket.send(json.dumps({"status": "stopped"}))


async def main():
    if not TOKEN:
        raise RuntimeError("Missing DISCORD_TOKEN in bot.env file.")
    async with websockets.serve(handle_freq_command, "127.0.0.1", 47291):
        print("WebSocket bridge listening on ws://127.0.0.1:47291")
        await bot.start(TOKEN)


if __name__ == "__main__":
    asyncio.run(main())
