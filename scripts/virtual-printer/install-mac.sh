#!/bin/sh
# Install the SnapSync virtual printer on macOS.
# Run from the scripts/virtual-printer directory:  ./install-mac.sh

set -e
cd "$(dirname "$0")"

if [ "$(id -u)" -ne 0 ]; then
  echo "This script needs sudo to install the CUPS backend and create the printer."
  echo "Re-run as:  sudo $0"
  exit 1
fi

cp virtualbooth-backend.sh /usr/libexec/cups/backend/virtualbooth
chmod 755 /usr/libexec/cups/backend/virtualbooth

# Make sure the CUPS daemon picks up the new backend
launchctl stop org.cups.cupsd 2>/dev/null || true
launchctl start org.cups.cupsd 2>/dev/null || true
sleep 1

# Create (or recreate) the printer queue
lpadmin -x VirtualBooth 2>/dev/null || true
lpadmin -p VirtualBooth -E -v virtualbooth:/
lpstat -p VirtualBooth

echo
echo "Done. Every job sent to VirtualBooth is saved in ~/VirtualPrints:"
echo "  job-<id>.pdf    — the exact file a real printer would receive"
echo "  job-<id>.png    — rasterized preview of page 1"
echo "  job-<id>.txt    — resolved job options (copies, media, color, user, title)"
echo "  index.html      — visual print log with previews (open this to verify)"
echo
echo "Test it:  echo hi > /tmp/t.txt && lp -d VirtualBooth /tmp/t.txt"
echo "Then:     open ~/VirtualPrints/index.html"
