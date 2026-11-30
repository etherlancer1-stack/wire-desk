---
name: onionsearch
description: Search Tor hidden services (.onion sites) using OnionSearch
---

# OnionSearch Tor Discovery Skill

Search and discover .onion hidden services using multiple Tor search engines.

## Tools

| Tool | Description |
|------|-------------|
| `onion_search` | Search .onion sites |
| `onion_search_csv` | Search and export as CSV |

## Parameters

### onion_search
- `query` (required): Search query for onion sites
- `engines`: Search engines to use (default: ["ahmia", "darksearchio", "onionland", "tor66", "haystack"])
- `limit`: Max pages per engine (default: 3)
- `proxy`: Tor proxy (default: "127.0.0.1:9050")

### onion_search_csv
- `query` (required): Search query
- `output_file` (required): Output CSV file path
- `engines`: Search engines to use (default: ["ahmia", "darksearchio", "onionland"])
- `limit`: Max pages per engine (default: 2)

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

## Usage Examples

```
# Search onion sites
onion_search("marketplace", engines=["ahmia", "tor66"], limit=3)

# Export to CSV
onion_search_csv("forum", "/workspace/app/onion_results.csv", engines=["ahmia", "onionland"])
```
