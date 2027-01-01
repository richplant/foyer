#!/bin/sh
# Runs when the app is installed or Firefox is updated, inside /app/extra.
# Unpacks the official Firefox release and adds Foyer's policies.
set -e
tar -xJf firefox.tar.xz
rm -f firefox.tar.xz
mkdir -p firefox/distribution
cp /app/share/foyer/policies.json firefox/distribution/policies.json
