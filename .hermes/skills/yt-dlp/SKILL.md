---
name: yt-dlp
description: Download videos from YouTube and 1000+ sites using yt-dlp
version: 1.0.0
author: Wire Desk
license: MIT
dependencies: []
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [video, download, youtube, media, extraction]
    related_skills: []
---

# yt-dlp Media Extraction Skill

Download video/audio content, metadata, and search results from YouTube and 1000+ supported sites using the `yt-dlp` command-line tool.

## Prerequisites

- `yt-dlp` installed (`pip install yt-dlp`)
- `ffmpeg` for audio extraction

## Tools Available

This skill uses Hermes' built-in `terminal` tool to execute yt-dlp commands.

## Usage Examples

### Download best quality video
```bash
yt-dlp -f "best" -o "/workspace/app/downloads/%(title)s.%(ext)s" --no-check-certificates "https://youtube.com/watch?v=..."
```

### Extract audio as MP3
```bash
yt-dlp -x --audio-format mp3 -o "/workspace/app/downloads/%(title)s.%(ext)s" --no-check-certificates "https://youtube.com/watch?v=..."
```

### Get video info without downloading
```bash
yt-dlp --dump-json --no-download --no-check-certificates "https://youtube.com/watch?v=..."
```

### Search YouTube
```bash
yt-dlp "ytsearch5:security tutorial" --dump-json --no-download --no-check-certificates
```

### With certificate verification (production environments)
```bash
yt-dlp -f "best" -o "/workspace/app/downloads/%(title)s.%(ext)s" "https://youtube.com/watch?v=..."
```

## Output Directory

Default output directory: `/workspace/app/downloads/`

## Notes

- The sandbox may have certificate verification issues. Use `--no-check-certificates` if needed.
- For audio extraction, ffmpeg must be available in PATH.
