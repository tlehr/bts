#!/bin/bash
set -e
cd "$(dirname "$(realpath "$0")")"
git pull
sudo systemctl restart bts
