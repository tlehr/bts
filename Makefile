default: all

help:
	@echo 'make targets:'
	@echo '  help          This message'
	@echo '  deps          Download and install all dependencies (for compiling / testing / CLI operation)'
	@echo '  test          Run tests'
	@echo '  run           Run the server in production mode'
	@echo '  dev           Run the server in development mode'
	@echo '  ticker-run    Run the ticker in production mode'
	@echo '  ticker-dev    Run the ticker in development mode'
	@echo '  install-service Install a service to automatically start bts'
	@echo '  clean         Remove temporary files'


deps:
	npm ci .

test:
	@npm test

dev:
	@./node_modules/.bin/supervisor -w bts,static/js/certificate_design.js bts/bts.js

ticker-dev:
	@./node_modules/.bin/supervisor -i static ticker/ticker.js

run:
	@node bts/bts.js

ticker-run:
	@node ticker/ticker.js

lint: eslint stylelint

eslint:
	@npm run lint:js

stylelint:
	@./node_modules/.bin/stylelint static/css/*.css

all: deps

NODE_BINARY ?= node
export NODE_BINARY

# Render using the same rule for installation and offline verification.
SYSTEMD_UNIT_DIR ?= /etc/systemd/system
$(SYSTEMD_UNIT_DIR)/%.service: deploy/systemd/%.service.template FORCE
	@set -e; temp=$$(mktemp "$@.XXXXXX"); trap 'rm -f "$$temp"' EXIT; \
	"$$NODE_BINARY" deploy/systemd/render-unit.js "$<" > "$$temp"; \
	chmod 644 "$$temp"; mv -f "$$temp" "$@"

.PHONY: FORCE
FORCE:

install-service: $(SYSTEMD_UNIT_DIR)/bts.service
	id -u bts >/dev/null 2>&1 || useradd -m --system bts
	systemctl daemon-reload
	systemctl enable bts
	systemctl start bts

ticker-install-service: $(SYSTEMD_UNIT_DIR)/btsticker.service
	id -u btsticker >/dev/null 2>&1 || useradd -m --system btsticker
	systemctl daemon-reload
	systemctl enable btsticker
	systemctl start btsticker
	mkdir -p ticker_data
	chmod a+rwx ticker_data

.PHONY: default all help deps dev test clean install-libs force-install-libs cleantestcache lint jshint eslint ticker-dev ticker-run install-service ticker-install-service
