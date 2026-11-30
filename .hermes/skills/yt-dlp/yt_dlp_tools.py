"""yt-dlp tools for Hermes skill"""
import json
import subprocess
import os
from pathlib import Path

def yt_dlp_download(url: str, format: str = "best", output_dir: str = "/workspace/app/downloads", extract_audio: bool = False, audio_format: str = "mp3") -> dict:
    """Download video/audio from URL using yt-dlp"""
    Path(output_dir).mkdir(parents=True, exist_ok=True)
    
    cmd = ["yt-dlp", "-f", format, "-o", f"{output_dir}/%(title)s.%(ext)s"]
    
    if extract_audio:
        cmd.extend(["-x", "--audio-format", audio_format])
    
    cmd.append(url)
    
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
        return {
            "success": result.returncode == 0,
            "output": result.stdout,
            "error": result.stderr if result.returncode != 0 else None,
            "files": list(Path(output_dir).glob("*")) if result.returncode == 0 else []
        }
    except subprocess.TimeoutExpired:
        return {"success": False, "error": "Download timed out (5 minutes)"}
    except Exception as e:
        return {"success": False, "error": str(e)}

def yt_dlp_info(url: str) -> dict:
    """Get video info without downloading"""
    cmd = ["yt-dlp", "--dump-json", "--no-download", url]
    
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
        if result.returncode == 0:
            info = json.loads(result.stdout)
            return {
                "success": True,
                "title": info.get("title"),
                "duration": info.get("duration"),
                "uploader": info.get("uploader"),
                "view_count": info.get("view_count"),
                "formats": len(info.get("formats", [])),
                "description": info.get("description", "")[:500]
            }
        return {"success": False, "error": result.stderr}
    except Exception as e:
        return {"success": False, "error": str(e)}

def yt_dlp_search(query: str, max_results: int = 10) -> dict:
    """Search YouTube and return results"""
    cmd = ["yt-dlp", f"ytsearch{max_results}:{query}", "--dump-json", "--no-download"]
    
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
        if result.returncode == 0:
            results = []
            for line in result.stdout.strip().split('\n'):
                if line:
                    try:
                        info = json.loads(line)
                        results.append({
                            "title": info.get("title"),
                            "url": info.get("webpage_url"),
                            "duration": info.get("duration"),
                            "uploader": info.get("uploader"),
                            "view_count": info.get("view_count")
                        })
                    except:
                        pass
            return {"success": True, "results": results, "count": len(results)}
        return {"success": False, "error": result.stderr}
    except Exception as e:
        return {"success": False, "error": str(e)}

if __name__ == "__main__":
    import sys
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Usage: python yt_dlp_tools.py <tool_name> [args...]"}))
        sys.exit(1)
    
    tool = sys.argv[1]
    args = sys.argv[2:]
    
    if tool == "download":
        print(json.dumps(yt_dlp_download(args[0], *args[1:])))
    elif tool == "info":
        print(json.dumps(yt_dlp_info(args[0])))
    elif tool == "search":
        print(json.dumps(yt_dlp_search(args[0], int(args[1]) if len(args) > 1 else 10)))
