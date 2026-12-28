"""Install or remove the optional T3 MCP host for Google Chrome."""
import argparse
import json
import shlex
import sys
from pathlib import Path

from install import locations
from mcp_host import EXTENSION, NAME


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--uninstall", action="store_true")
    args = parser.parse_args()
    registration, _, _ = locations()
    manifest = registration / (NAME + ".json")
    folder = Path.home() / ".local" / "share" / "t3code-pr-links-mcp"
    host = folder / "host.py"
    launcher = folder / "launch"
    if args.uninstall:
        for path in (manifest, launcher, host):
            path.unlink(missing_ok=True)
        return
    folder.mkdir(parents=True, exist_ok=True)
    registration.mkdir(parents=True, exist_ok=True)
    host.write_bytes(Path(__file__).with_name("mcp_host.py").read_bytes())
    launcher.write_text(f'#!/bin/sh\nexec {shlex.quote(sys.executable)} -I {shlex.quote(str(host))} "$@"\n')
    launcher.chmod(0o700)
    manifest.write_text(json.dumps({"name": NAME, "description": "T3Code PR Links MCP",
                                   "path": str(launcher), "type": "stdio", "allowed_origins": [EXTENSION]}))
    print("Installed T3Code PR Links MCP host for Google Chrome.")


if __name__ == "__main__":
    main()
