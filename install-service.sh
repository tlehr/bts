#!/usr/bin/env bash
set -euo pipefail

# Check if node is installed
if ! command -v node >/dev/null 2>&1; then

# If not, install it
  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
  \. "$HOME/.nvm/nvm.sh"
  nvm install 18
fi

# Install BTS to home
cd ~
if [ ! -d "bts" ]; then
    git clone https://github.com/tlehr/bts.git
fi

cd bts
git fetch
git switch feat/automaticCall
make deps

# Use the independently provisioned BUP checkout.
if [ ! -e static/bup/dev ] && [ ! -L static/bup/dev ]; then
    ln -s "$HOME/bup" static/bup/dev
fi
if [ ! -r static/bup/dev/bup.html ] || [ ! -r static/bup/dev/js/calc.js ]; then
    echo "Provide a prepared BUP checkout at $PWD/static/bup/dev before installing the service." >&2
    exit 1
fi

if [ ! -e config.json ]; then
cat > config.json <<'EOF'
{
  "port": 4000,
  "bup_location": "static/bup/dev",
  "bup_index": "bup.html",
  "report_errors": true,
  "enable_https": false
}
EOF
fi

# use node version that works
nvm install 22.18.0
sudo make install-service NODE_BINARY="$(command -v node)"
