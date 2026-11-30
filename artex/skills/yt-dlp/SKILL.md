---
name: yt-dlp
description: Download videos from YouTube and 1000+ sites using yt-dlp
---

# yt-dlp Media Extraction Skill

Download video/audio content, metadata, and search results from YouTube and 1000+ supported sites.

## Tools

| Tool | Description |
|------|-------------|
| `yt_dlp_download` | Download video/audio from URL |
| `yt_dlp_info` | Get video metadata without downloading |
| `yt_dlp_search` | Search YouTube and return results |

## Parameters

### yt_dlp_download
- `url` (required): Video URL to download
- `format`: Format selector (default: "best")
- `output_dir`: Output directory (default: "/workspace/app/downloads")
- `extract_audio`: Extract audio only (default: false)
- `audio_format`: Audio format (mp3, m4a, opus, etc.) (default: "mp3")
- `no_check_certificates`: Skip SSL certificate verification (default: true, needed in sandbox environments)

### yt_dlp_info
- `url` (required): Video URL to inspect
- `no_check_certificates`: Skip SSL certificate verification (default: true, needed in sandbox environments)

### yt_dlp_search
- `query` (required): Search query
- `max_results`: Maximum results (default: 10)
- `no_check_certificates`: Skip SSL certificate verification (default: true, needed in sandbox environments)

## Usage Examples

```
# Download best quality video (with cert skip for sandbox)
yt_dlp_download("https://youtube.com/watch?v=...")

# Extract audio as MP3
yt_dlp_download("https://youtube.com/watch?v=...", extract_audio=true, audio_format="mp3")

# Get video info
yt_dlp_info("https://youtube.com/watch?v=...")

# Search YouTube
yt_dlp_search("security tutorial", max_results=5)

# With certificate verification (production environments)
yt_dlp_download("https://youtube.com/watch?v=...", no_check_certificates=false)
```
