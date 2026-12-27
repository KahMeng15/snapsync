#!/bin/sh
# SnapSync virtual printer backend for CUPS (macOS).
# Emulates a printer that "prints" by saving each job to ~/VirtualPrints.
#
# Install (run in Terminal, needs your password):
#   sudo cp virtualbooth-backend.sh /usr/libexec/cups/backend/virtualbooth
#   sudo chmod 755 /usr/libexec/cups/backend/virtualbooth
#   sudo launchctl stop org.cups.cupsd 2>/dev/null; sudo launchctl start org.cups.cupsd
#   lpadmin -p VirtualBooth -E -v virtualbooth:/
#
# Then:  lpstat -p            -> shows "printer VirtualBooth"
#        lp -d VirtualBooth file.pdf   -> file appears in ~/VirtualPrints
#
# CUPS invokes backends as: <job-id> <user> <title> <copies> <options> [filename]

JOB_ID="$1"; shift
USER="$2"; shift
TITLE="$1"; shift
SPOOL_DIR="$HOME/VirtualPrints"
mkdir -p "$SPOOL_DIR"

if [ -n "$1" ]; then
  # CUPS handed us a spool file (usually a PDF after filtering)
  EXT="${1##*.}"
  OUT="$SPOOL_DIR/job-${JOB_ID}-${USER}-${TITLE}.${EXT:-pdf}"
  cp "$1" "$OUT"
else
  # Job came over stdin
  OUT="$SPOOL_DIR/job-${JOB_ID}-${USER}-${TITLE}.pdf"
  cat > "$OUT"
fi

echo "Saved $OUT"
exit 0
