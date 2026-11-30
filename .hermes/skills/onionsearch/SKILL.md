---
name: onionsearch
description: Search Tor hidden services (.onion sites) using OnionSearch
version: 1.0.0
author: Wire Desk
license: MIT
dependencies: []
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [tor, onion, darkweb, osint, search]
    related_skills: []
---

# OnionSearch Tor Discovery Skill

Search and discover .onion hidden services using multiple Tor search engines via the `onionsearch` command-line tool.

## Prerequisites

- `onionsearch` installed (`pip install onionsearch`)
- Tor proxy running (default: 127.0.0.1:9050)

## Tools Available

This skill uses Hermes' built-in `terminal` tool to execute onionsearch commands.

## Usage Examples

### Search onion sites
```bash
onionsearch "marketplace" --engines ahmia tor66 haystack --limit 3 --proxy 127.0.0.1:9050
```

### Export results to CSV
```bash
onionsearch "forum" --engines ahmia onionland --limit 2 --output "/workspace/app/onion_results.csv" --proxy 127.0.0.1:9050
```

## Supported Engines

- ahmia
- darksearchio
- onionland
- notevil
- darksearchenginer
- phobos
- onionsearchserver
- torgle
- torgle1
- onionsearchengine
- tordex
- tor66
- tormax
- haystack
- multivac
- evosearch
- deeplink

## Default Proxy

Tor proxy: `127.0.0.1:9050` (configure Tor service before searching)

## Notes

- Requires Tor service to be running
- Results may vary by engine availability
- Use responsibly and legally
