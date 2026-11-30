"""OnionSearch tools for Hermes skill"""
import json
import subprocess
import csv
import tempfile
import os

def onion_search(query: str, engines: list = None, limit: int = 3, proxy: str = "127.0.0.1:9050") -> dict:
    """Search .onion sites using OnionSearch"""
    if engines is None:
        engines = ["ahmia", "darksearchio", "onionland", "tor66", "haystack"]
    
    cmd = ["onionsearch", query, "--proxy", proxy, "--limit", str(limit)]
    if engines:
        cmd.extend(["--engines"] + engines)
    
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        if result.returncode == 0:
            # Parse output
            lines = result.stdout.strip().split('\n')
            results = []
            for line in lines:
                if line.strip() and not line.startswith("Searching") and not line.startswith("Total"):
                    parts = line.split()
                    if len(parts) >= 3:
                        results.append({
                            "engine": parts[0],
                            "name": parts[1] if len(parts) > 1 else "",
                            "link": parts[2] if len(parts) > 2 else "",
                            "domain": parts[3] if len(parts) > 3 else ""
                        })
            return {"success": True, "results": results, "count": len(results), "query": query}
        return {"success": False, "error": result.stderr}
    except subprocess.TimeoutExpired:
        return {"success": False, "error": "Search timed out (2 minutes)"}
    except Exception as e:
        return {"success": False, "error": str(e)}

def onion_search_csv(query: str, output_file: str, engines: list = None, limit: int = 2, proxy: str = "127.0.0.1:9050") -> dict:
    """Search and export results as CSV"""
    if engines is None:
        engines = ["ahmia", "darksearchio", "onionland"]
    
    cmd = ["onionsearch", query, "--proxy", proxy, "--limit", str(limit), "--output", output_file]
    if engines:
        cmd.extend(["--engines"] + engines)
    
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        if result.returncode == 0 and os.path.exists(output_file):
            # Read CSV
            rows = []
            with open(output_file, 'r') as f:
                reader = csv.DictReader(f)
                for row in reader:
                    rows.append(row)
            return {"success": True, "results": rows, "count": len(rows), "output_file": output_file}
        return {"success": False, "error": result.stderr}
    except Exception as e:
        return {"success": False, "error": str(e)}

if __name__ == "__main__":
    import sys
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Usage: python onionsearch_tools.py <tool_name> [args...]"}))
        sys.exit(1)
    
    tool = sys.argv[1]
    args = sys.argv[2:]
    
    if tool == "search":
        print(json.dumps(onion_search(args[0], args[1:] if len(args) > 1 else None, int(args[-1]) if args[-1].isdigit() else 3)))
    elif tool == "csv":
        print(json.dumps(onion_search_csv(args[0], args[1], args[2:] if len(args) > 2 else None, int(args[-1]) if args[-1].isdigit() else 2)))
