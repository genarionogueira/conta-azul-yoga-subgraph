#!/bin/bash
set -euo pipefail

export TEMPORAL_BROADCAST_ADDRESS="$(hostname -i | awk '{print $1}')"
exec /etc/temporal/entrypoint.sh autosetup
